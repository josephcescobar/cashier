import type { BuiltTx } from "@meshsdk/core";
import { type Pool, type Terms, type TicketUtxo, Vault, vaultStatus, waitForTx } from "cashier-off-chain";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { type Chain, getChain, hasChain, isDevnet } from "./env";
import { errorText } from "./format";
import {
  closeSavedVault,
  currentVault,
  forgetVault,
  knowsVault,
  retireOldVaults,
  type SavedVault,
  saveVault,
  selectVault,
} from "./storage";
import type { Phase } from "./creation";
import {
  type Balance,
  balanceOf,
  type Connected,
  connectWallet as openWallet,
  disconnect,
  restore,
  type Role,
} from "./wallets";

// The page's shared state: the chain, the connected wallets, the vault being
// looked at and what is on chain for it, and the one action in flight.

export type VaultData = {
  pool: Pool;
  terms: Terms;
  pending: { terms: Terms; applyAfter: number } | null;
  tickets: TicketUtxo[];
  keys: string[];
};

export type Activity = { at: number; text: string; txHash?: string };

/** Says where an action has got to; for a transaction, also what it is waiting on. */
export type Report = (step: string, phase?: Phase) => void;

type App = {
  chain: Chain | null;
  chainError: string | null;
  wallets: Partial<Record<Role, Connected>>;
  balances: Partial<Record<Role, Balance>>;
  /** Connect an installed wallet for a role. Rejects, with the reason, if the wallet says no. */
  connectWallet: (role: Role, id: string) => Promise<void>;
  disconnectRole: (role: Role) => void;
  saved: SavedVault | null;
  vault: Vault | null;
  data: VaultData | null;
  dataError: string | null;
  openVault: (vault: SavedVault) => void;
  closeVault: (forget: boolean) => void;
  refresh: () => Promise<void>;
  /** The title of the action in flight, and the step it is on. */
  busy: { title: string; step: string } | null;
  error: string | null;
  clearError: () => void;
  /** Run one action at a time; failures land in `error`. Resolves to whether it succeeded. */
  run: (title: string, action: (report: Report) => Promise<void>) => Promise<boolean>;
  /** Sign with each wallet in turn, submit, and wait until the chain shows it. */
  send: (what: string, built: BuiltTx, signers: Connected[], report?: Report) => Promise<void>;
  activity: Activity[];
  /** Milliseconds since the epoch, ticking once a second. */
  now: number;
};

const AppContext = createContext<App | null>(null);

export function useApp(): App {
  const app = useContext(AppContext);
  if (app === null) throw new Error("useApp outside AppProvider");
  return app;
}

const POLL_MS = isDevnet ? 5_000 : 30_000;
/** Coming back to the page reads again, unless the last reading is this fresh. */
const WAKE_MS = 3_000;
/** A public network's indexer can trail a new transaction: read once more after this. */
const SETTLE_MS = 8_000;

export function AppProvider({ children }: { children: ReactNode }) {
  const [chain, setChain] = useState<Chain | null>(null);
  const [chainError, setChainError] = useState<string | null>(null);
  const [wallets, setWallets] = useState<Partial<Record<Role, Connected>>>({});
  const [balances, setBalances] = useState<Partial<Record<Role, Balance>>>({});
  const [saved, setSaved] = useState<SavedVault | null>(() => {
    retireOldVaults();
    return currentVault();
  });
  // What was last read from the chain, and for which vault: a reading is
  // shown only for the vault it was taken from.
  const [reading, setReading] = useState<{ of: Vault; data: VaultData | null; error: string | null } | null>(null);
  const [busy, setBusy] = useState<App["busy"]>(null);
  const [error, setError] = useState<string | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const running = useRef(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // The chain, then whatever wallets this browser used last.
  useEffect(() => {
    if (!hasChain) return;
    let cancelled = false;
    (async () => {
      try {
        const ready = await getChain();
        if (cancelled) return;
        setChain(ready);
        for (const role of ["business", "member"] as Role[]) {
          const wallet = await restore(ready, role).catch(() => null);
          if (wallet && !cancelled) setWallets((w) => ({ ...w, [role]: wallet }));
        }
      } catch (e) {
        if (!cancelled) setChainError(errorText(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const vault = useMemo(
    () => (chain && saved ? new Vault(chain, saved.deployment) : null),
    [chain, saved],
  );

  const walletsRef = useRef(wallets);
  walletsRef.current = wallets;
  const vaultRef = useRef(vault);
  vaultRef.current = vault;
  const data = reading !== null && reading.of === vault ? reading.data : null;
  const dataError = reading !== null && reading.of === vault ? reading.error : null;

  // Readings can come back out of order. Each is numbered as it starts, and
  // one that started before what is already shown is dropped, so an older
  // answer never replaces a newer one.
  const started = useRef(0);
  const shown = useRef({ vault: 0, balances: {} as Partial<Record<Role, number>> });
  const lastRead = useRef(0);

  const refresh = useCallback(async () => {
    if (chain === null) return;
    const turn = ++started.current;
    lastRead.current = Date.now();
    const current = vaultRef.current;
    const readBalances = Promise.all(
      Object.values(walletsRef.current).map(async (w) => {
        let balance: Balance | null = null;
        try {
          balance = await balanceOf(chain, w.address);
        } catch {
          // An address the indexer has never seen reads as an error: leave it.
        }
        if (walletsRef.current[w.role]?.address !== w.address) return;
        if (turn < (shown.current.balances[w.role] ?? 0)) return;
        shown.current.balances[w.role] = turn;
        setBalances((b) => ({ ...b, [w.role]: balance ?? b[w.role] ?? { lovelace: 0n, demo: 0n } }));
      }),
    );
    if (current !== null) {
      let next: VaultData | null = null;
      let problem: string | null = null;
      try {
        const [pool, terms, tickets, keys] = await Promise.all([
          current.pool(),
          current.terms(),
          current.tickets(),
          current.approvalKeys(),
        ]);
        next = { pool, terms: terms.terms, pending: terms.pending, tickets, keys };
      } catch (e) {
        problem = errorText(e);
      }
      if (vaultRef.current === current && turn >= shown.current.vault) {
        shown.current.vault = turn;
        // A failed reading keeps what was read before, next to the problem.
        setReading((r) => ({ of: current, data: next ?? (r?.of === current ? r.data : null), error: problem }));
      }
    }
    await readBalances;
  }, [chain]);

  // Read now, when the vault or a wallet changes, and then on a timer while
  // the page is visible.
  const walletKey = Object.values(wallets)
    .map((w) => w.address)
    .join(",");
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden && !running.current) void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [refresh, vault, walletKey]);

  // A closed vault with nothing left in it, no fee owed and nobody in its line
  // has nothing more to do: it moves to the history, and the page moves on to
  // the next vault in use, if there is one.
  useEffect(() => {
    if (saved === null || vault === null || data === null) return;
    const { pool, tickets } = data;
    if (vaultStatus(pool, saved.deployment.closingPeriod, now) !== "closed") return;
    if (pool.balance > 0n || pool.state.feesOwed > 0n || tickets.length > 0) return;
    closeSavedVault(saved.deployment, {
      at: Number(pool.state.closingSince) + saved.deployment.closingPeriod,
      claims: Number(pool.state.nextTicket),
      poolAddress: vault.scripts.wallet.address,
    });
    setSaved(currentVault());
  }, [saved, vault, data, now]);

  // Coming back to the page reads again at once, instead of waiting for the timer.
  useEffect(() => {
    const wake = () => {
      if (document.hidden || running.current || Date.now() - lastRead.current < WAKE_MS) return;
      void refresh();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    };
  }, [refresh]);

  // The list of vaults lives in the browser's storage, which another tab of
  // this page can change: follow it.
  useEffect(() => {
    const follow = (e: StorageEvent) => {
      if (e.key !== null && !e.key.endsWith(".vaults")) return;
      // Keep the vault this tab has open for as long as it is still known.
      setSaved((mine) => (mine !== null && knowsVault(mine.deployment) ? mine : currentVault()));
    };
    window.addEventListener("storage", follow);
    return () => window.removeEventListener("storage", follow);
  }, []);

  const connectWallet = useCallback(
    async (role: Role, id: string) => {
      if (chain === null) throw new Error("The chain is not connected yet");
      const wallet = await openWallet(chain, role, id);
      setWallets((w) => ({ ...w, [role]: wallet }));
    },
    [chain],
  );

  const disconnectRole = useCallback((role: Role) => {
    disconnect(role);
    setWallets((w) => {
      const { [role]: _gone, ...rest } = w;
      return rest;
    });
    setBalances((b) => {
      const { [role]: _gone, ...rest } = b;
      return rest;
    });
  }, []);

  const openVault = useCallback((next: SavedVault) => {
    saveVault(next);
    selectVault(next.deployment);
    setSaved(next);
  }, []);

  const closeVault = useCallback(
    (forget: boolean) => {
      if (forget && saved) forgetVault(saved.deployment);
      setSaved(forget ? currentVault() : null);
    },
    [saved],
  );

  const run = useCallback<App["run"]>(
    async (title, action) => {
      if (running.current) return false;
      running.current = true;
      setError(null);
      setBusy({ title, step: "" });
      try {
        await action((step) => setBusy({ title, step }));
        return true;
      } catch (e) {
        setError(`${title}: ${errorText(e)}`);
        return false;
      } finally {
        running.current = false;
        setBusy(null);
        void refresh();
        if (!isDevnet) setTimeout(() => void refresh(), SETTLE_MS);
      }
    },
    [refresh],
  );

  const send = useCallback<App["send"]>(
    async (what, built, signers, report) => {
      if (chain === null) throw new Error("No chain");
      report?.(`${what}: waiting for a signature`, "sign");
      // One wallet playing two parts signs once.
      const each = signers.filter((s, i) => signers.findIndex((o) => o.address === s.address) === i);
      await built.sign({ signers: each.map((s) => s.wallet) });
      report?.(`${what}: submitting`, "submit");
      await built.submit();
      report?.(`${what}: waiting for the chain to confirm`, "confirm");
      await waitForTx(chain.provider, built.txHash, signers[0]?.address);
      setActivity((a) => [{ at: Date.now(), text: what, txHash: built.txHash }, ...a].slice(0, 30));
    },
    [chain],
  );

  const value: App = {
    chain,
    chainError,
    wallets,
    balances,
    connectWallet,
    disconnectRole,
    saved,
    vault,
    data,
    dataError,
    openVault,
    closeVault,
    refresh,
    busy,
    error,
    clearError: () => setError(null),
    run,
    send,
    activity,
    now,
  };
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

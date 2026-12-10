import type { BuiltTx } from "@meshsdk/core";
import { type Pool, type Terms, type TicketUtxo, Vault, waitForTx } from "cashier-off-chain";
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
import { currentVault, forgetVault, type SavedVault, saveVault, selectVault } from "./storage";
import {
  type Balance,
  balanceOf,
  type Connected,
  disconnect,
  restore,
  type Role,
  useExtension,
  useTestWallet,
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

type Report = (step: string) => void;

type App = {
  chain: Chain | null;
  chainError: string | null;
  wallets: Partial<Record<Role, Connected>>;
  balances: Partial<Record<Role, Balance>>;
  connectTest: (role: Role) => Promise<void>;
  connectExtension: (role: Role, id: string) => Promise<void>;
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

export function AppProvider({ children }: { children: ReactNode }) {
  const [chain, setChain] = useState<Chain | null>(null);
  const [chainError, setChainError] = useState<string | null>(null);
  const [wallets, setWallets] = useState<Partial<Record<Role, Connected>>>({});
  const [balances, setBalances] = useState<Partial<Record<Role, Balance>>>({});
  const [saved, setSaved] = useState<SavedVault | null>(() => currentVault());
  const [data, setData] = useState<VaultData | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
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
        for (const role of ["business", "member", "protocol"] as Role[]) {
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

  const refresh = useCallback(async () => {
    if (chain === null) return;
    const current = vaultRef.current;
    const readBalances = Promise.all(
      Object.values(walletsRef.current).map(async (w) => {
        try {
          const balance = await balanceOf(chain, w.address);
          setBalances((b) => ({ ...b, [w.role]: balance }));
        } catch {
          // An address the indexer has never seen reads as an error: leave it.
          setBalances((b) => ({ ...b, [w.role]: b[w.role] ?? { lovelace: 0n, demo: 0n } }));
        }
      }),
    );
    if (current !== null) {
      try {
        const [pool, terms, tickets, keys] = await Promise.all([
          current.pool(),
          current.terms(),
          current.tickets(),
          current.approvalKeys(),
        ]);
        if (vaultRef.current === current) {
          setData({ pool, terms: terms.terms, pending: terms.pending, tickets, keys });
          setDataError(null);
        }
      } catch (e) {
        if (vaultRef.current === current) setDataError(errorText(e));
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
    setData(null);
    setDataError(null);
  }, [vault]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden && !running.current) void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [refresh, vault, walletKey]);

  const connectTest = useCallback(
    async (role: Role) => {
      if (chain === null) return;
      const wallet = await useTestWallet(chain, role);
      setWallets((w) => ({ ...w, [role]: wallet }));
    },
    [chain],
  );

  const connectExtension = useCallback(
    async (role: Role, id: string) => {
      if (chain === null) return;
      try {
        const wallet = await useExtension(chain, role, id);
        setWallets((w) => ({ ...w, [role]: wallet }));
      } catch (e) {
        setError(errorText(e));
      }
    },
    [chain],
  );

  const disconnectRole = useCallback((role: Role) => {
    disconnect(role, false);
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
      }
    },
    [refresh],
  );

  const send = useCallback<App["send"]>(
    async (what, built, signers, report) => {
      if (chain === null) throw new Error("No chain");
      report?.(`${what}: waiting for a signature`);
      await built.sign({ signers: signers.map((s) => s.wallet) });
      report?.(`${what}: submitting`);
      await built.submit();
      report?.(`${what}: waiting for the chain to confirm`);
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
    connectTest,
    connectExtension,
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

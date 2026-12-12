import type { BuiltTx } from "@meshsdk/core";
import {
  findVaults,
  isCurrentDeployment,
  openApiKey,
  parseApiKey,
  payFee,
  paymentKeyHash,
  type Pool,
  type Terms,
  type TicketUtxo,
  Vault,
  vaultStatus,
  waitForTx,
} from "cashier-off-chain";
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

import { nextAutoJob } from "./autofill";
import { type Chain, getChain, hasChain, isDevnet, networkId } from "./env";
import { errorText } from "./format";
import {
  closeSavedVault,
  createdBy,
  currentVault,
  forgetVault,
  hasVault,
  knowsVault,
  rememberVaults,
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
  NO_BALANCE,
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

/**
 * Auto fill: the page pays the claims on queue by itself, signing with an API
 * key of the open vault. The key is held in memory only, so a reload ends it.
 */
export type AutoFill = {
  /** The API key's wallet. It pays the network fees. */
  address: string;
  lovelace: bigint | null;
  /**
   * Several tries in a row failed. Auto fill stays on: it tries again by
   * itself after a wait, or as soon as the vault changes, or when resumed.
   */
  stopped: boolean;
};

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
  /**
   * The vaults the business wallet has recorded on chain, by seed
   * (`txHash#index`), or null until they have been looked up.
   */
  recorded: Set<string> | null;
  /** Why the business wallet's vaults could not be looked up on chain, if they could not. */
  lookupError: string | null;
  /** How many of the wallet's recorded vaults this version of the contract cannot read. */
  earlierVaults: number;
  /** Look the business wallet's vaults up on chain again. */
  findMyVaults: () => Promise<void>;
  /** Count a vault as recorded on chain, for one just created or recorded, ahead of the indexer. */
  noteRecorded: (deployment: SavedVault["deployment"]) => void;
  /** Auto fill for the open vault, or null while claims are filled by hand. */
  autoFill: AutoFill | null;
  /** Turn auto fill on for the open vault. Rejects, with the reason, if the key is not one of its approval keys. */
  startAutoFill: (apiKey: string) => Promise<void>;
  resumeAutoFill: () => void;
  /** Turn auto fill off and forget the key. */
  stopAutoFill: () => void;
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
/** How many tries in a row Auto fill makes at the head of the queue before it holds off. */
const AUTO_TRIES = 3;
/** How long Auto fill holds off after those tries before it tries again by itself. */
const AUTO_RETRY_MS = isDevnet ? 15_000 : 120_000;

/**
 * A vault found on chain, as this browser keeps it: one that has closed with
 * nothing left in it goes straight to the history. One that cannot be read is
 * kept as it is, to be read again when it is opened.
 */
async function withHistory(vault: Vault, found: SavedVault): Promise<SavedVault> {
  try {
    const pool = await vault.pool();
    const { state } = pool;
    if (vaultStatus(pool, found.deployment.closingPeriod, Date.now()) !== "closed") return found;
    if (pool.balance > 0n || state.feesOwed > 0n || state.waitingTotal > 0n) return found;
    return {
      ...found,
      closed: {
        at: Number(state.closingSince) + found.deployment.closingPeriod,
        claims: Number(state.nextTicket),
        poolAddress: vault.scripts.wallet.address,
      },
    };
  } catch {
    return found;
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [chain, setChain] = useState<Chain | null>(null);
  const [chainError, setChainError] = useState<string | null>(null);
  const [wallets, setWallets] = useState<Partial<Record<Role, Connected>>>({});
  const [balances, setBalances] = useState<Partial<Record<Role, Balance>>>({});
  // The vault open on the page. Until the wallets this browser used last are
  // restored, none is: which vaults are listed depends on the business wallet.
  const [saved, setSaved] = useState<SavedVault | null>(() => {
    retireOldVaults();
    return null;
  });
  const [walletsReady, setWalletsReady] = useState(false);
  // What was last read from the chain, and for which vault: a reading is
  // shown only for the vault it was taken from.
  const [reading, setReading] = useState<{ of: Vault; data: VaultData | null; error: string | null } | null>(null);
  const [busy, setBusy] = useState<App["busy"]>(null);
  const [error, setError] = useState<string | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const running = useRef(false);
  // Auto fill: the vault it is on for, the key's wallet, and the last claim it dealt with.
  const [auto, setAuto] = useState<{ of: string; signer: Connected; lovelace: bigint | null; stopped: boolean } | null>(null);
  const autoRef = useRef(auto);
  autoRef.current = auto;
  const autoHandled = useRef(-1n);
  // Tries that failed in a row, and the reading the last one was made from.
  const autoFails = useRef(0);
  const autoFailedOn = useRef<VaultData | null>(null);
  // The state of the vault Auto fill held off on, as the output that held it.
  const autoHeldOn = useRef<string | null>(null);
  // The state of the vault the fees were last sent from, as the output that held it.
  const autoFeesFrom = useRef<string | null>(null);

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
        // Only the business's wallet is used: the demo rewards site is an illustration and connects none.
        for (const role of ["business"] as Role[]) {
          const wallet = await restore(ready, role).catch(() => null);
          if (wallet && !cancelled) setWallets((w) => ({ ...w, [role]: wallet }));
        }
        if (!cancelled) setWalletsReady(true);
      } catch (e) {
        if (!cancelled) setChainError(errorText(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // A vault belongs to the business wallet that created it. When that wallet
  // changes (or is first known), the page opens its vault, or none.
  const creator = wallets.business?.keyHash ?? null;
  const creatorRef = useRef(creator);
  creatorRef.current = creator;
  useEffect(() => {
    if (!walletsReady) return;
    setSaved((open) => (open !== null && createdBy(open, creator) ? open : currentVault(creator)));
  }, [walletsReady, creator]);

  // The business wallet's vaults are recorded on chain: look them up whenever
  // it connects, add any this browser lacks (a closed one straight to the
  // history), and open one if none is open.
  const [recorded, setRecorded] = useState<Set<string> | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  // How many of the wallet's recorded vaults were made for an earlier version of the contract.
  const [earlier, setEarlier] = useState(0);
  const findMyVaults = useCallback(async () => {
    const who = creatorRef.current;
    if (chain === null || who === null) return;
    try {
      const found = await findVaults(chain, who);
      const fresh: SavedVault[] = [];
      for (const f of found) {
        // A vault made for an earlier version of the contract cannot be read by this one.
        if (!isCurrentDeployment(f.deployment) || hasVault(f.deployment)) continue;
        fresh.push(await withHistory(new Vault(chain, f.deployment), { name: f.name, deployment: f.deployment }));
      }
      if (creatorRef.current !== who) return;
      rememberVaults(fresh);
      setRecorded(new Set(found.map((f) => `${f.deployment.seedUtxo.txHash}#${f.deployment.seedUtxo.outputIndex}`)));
      setEarlier(found.filter((f) => !isCurrentDeployment(f.deployment)).length);
      setLookupError(null);
      setSaved((open) => (open !== null && createdBy(open, who) ? open : currentVault(who)));
    } catch (e) {
      if (creatorRef.current === who) setLookupError(errorText(e));
    }
  }, [chain]);
  const noteRecorded = useCallback((d: SavedVault["deployment"]) => {
    setRecorded((r) => new Set([...(r ?? []), `${d.seedUtxo.txHash}#${d.seedUtxo.outputIndex}`]));
  }, []);
  useEffect(() => {
    setRecorded(null);
    setLookupError(null);
    setEarlier(0);
    if (walletsReady && creator !== null) void findMyVaults();
  }, [walletsReady, creator, findMyVaults]);

  const vault = useMemo(
    () => (chain && saved && isCurrentDeployment(saved.deployment) ? new Vault(chain, saved.deployment) : null),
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
        setBalances((b) => ({ ...b, [w.role]: balance ?? b[w.role] ?? NO_BALANCE }));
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
      // Auto fill keeps watching the queue while the tab is in the background.
      if ((!document.hidden || autoRef.current !== null) && !running.current) void refresh();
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
    setSaved(currentVault(creatorRef.current));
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
      setSaved((mine) => (mine !== null && knowsVault(mine.deployment) ? mine : currentVault(creatorRef.current)));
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
      setSaved(forget ? currentVault(creatorRef.current) : null);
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

  // ---------------------------------------------------------------- auto fill

  const vaultId = vault?.scripts.cashier.hash ?? null;

  const startAutoFill = useCallback(
    async (apiKey: string) => {
      if (chain === null || vault === null || data === null) throw new Error("Open a vault first");
      // A key that cannot be read says so without repeating what was pasted.
      const wallet = await openApiKey({ apiKey, networkId, provider: chain.provider }).catch(() => {
        throw new Error("That is not a Cashier API key. Check that all of it was pasted.");
      });
      // A key says which vault it was made for: one made for another vault is refused by name.
      const named = parseApiKey(apiKey).vault;
      const { seedUtxo } = vault.deployment;
      if (named !== null && (named.txHash !== seedUtxo.txHash || named.outputIndex !== seedUtxo.outputIndex)) {
        throw new Error("That API key was made for another vault");
      }
      const address = await wallet.getChangeAddress();
      const keyHash = paymentKeyHash(address);
      if (!data.keys.includes(keyHash)) throw new Error("That key is not one of this vault's approval keys");
      autoHandled.current = -1n;
      autoFails.current = 0;
      autoFailedOn.current = null;
      autoFeesFrom.current = null;
      setAuto({
        of: vault.scripts.cashier.hash,
        signer: { role: "business", label: "API key", wallet, address, keyHash },
        lovelace: null,
        stopped: false,
      });
    },
    [chain, vault, data],
  );

  // It belongs to one vault: opening another ends it.
  useEffect(() => {
    if (auto !== null && auto.of !== vaultId) setAuto(null);
  }, [auto, vaultId]);

  // What the key's wallet holds, for the page to show: it pays the network fees.
  const autoAddress = auto?.signer.address ?? null;
  useEffect(() => {
    if (chain === null || autoAddress === null || busy !== null) return;
    let cancelled = false;
    balanceOf(chain, autoAddress).then(
      (b) => {
        if (!cancelled) setAuto((a) => (a === null || a.signer.address !== autoAddress ? a : { ...a, lovelace: b.lovelace }));
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [chain, autoAddress, busy]);

  // With auto fill on, do the next job whenever there is one and nothing else
  // is running: pay a waiting claim, clear a cancelled one, and with no claim
  // to deal with, send on the fees owed.
  useEffect(() => {
    if (auto === null || auto.stopped || vault === null || data === null || busy !== null) return;
    if (auto.of !== vaultId || running.current) return;
    // After a failed try, wait for a fresh reading: the queue may have changed
    // under it, as when a member cancels the claim being paid.
    if (data === autoFailedOn.current) return;
    const head = data.tickets[0]?.ticket;
    const poolAt = `${data.pool.utxo.input.txHash}#${data.pool.utxo.input.outputIndex}`;
    const job = nextAutoJob({
      head:
        head === undefined
          ? null
          : {
              number: head.number,
              waiting: head.status === "waiting",
              cost: head.amount + payFee(head.amount, vault.deployment.payFeeBps),
            },
      handled: autoHandled.current,
      balance: data.pool.balance,
      feesOwed: data.pool.state.feesOwed,
      feesFloor: BigInt(vault.deployment.feeSendFloor),
      feesSent: autoFeesFrom.current === poolAt,
    });
    if (job === null) {
      // Nothing to do on a fresh reading, as when the vault cannot cover the
      // next claim yet: Auto fill waits. What failed before was out of date.
      autoFails.current = 0;
      return;
    }
    const { signer } = auto;
    void (async () => {
      const ok = await run("Auto fill", async (report) => {
        if (job === "pay") {
          const paid = await vault.pay(signer.wallet, signer.keyHash);
          await send(`Auto fill: claim #${paid.ticket.number} paid`, paid.built, [signer], report);
        } else if (job === "skip") {
          const skipped = await vault.skip(signer.wallet, signer.keyHash);
          await send(`Auto fill: cancelled claim #${skipped.ticket.number} removed from the queue`, skipped.built, [signer], report);
        } else {
          await send("Auto fill: fees owed sent to the fee address", await vault.collectFees(signer.wallet, signer.keyHash), [signer], report);
          autoFeesFrom.current = poolAt;
        }
        if (job !== "fees" && head !== undefined) autoHandled.current = head.number;
        autoFails.current = 0;
      });
      if (ok) return;
      autoFailedOn.current = data;
      autoFails.current += 1;
      if (autoFails.current >= AUTO_TRIES) {
        autoHeldOn.current = poolAt;
        setAuto((a) => (a === null ? a : { ...a, stopped: true }));
      }
    })();
  }, [auto, vault, vaultId, data, busy, run, send]);

  const resumeAutoFill = useCallback(() => {
    autoFails.current = 0;
    autoFailedOn.current = null;
    setAuto((a) => (a === null ? a : { ...a, stopped: false }));
  }, []);

  // Auto fill never turns itself off. After tries that failed it holds off,
  // then tries again by itself: at once when the vault changes, as when it is
  // funded, and otherwise after a wait.
  const autoHeld = auto !== null && auto.stopped;
  const poolNow = data === null ? null : `${data.pool.utxo.input.txHash}#${data.pool.utxo.input.outputIndex}`;
  useEffect(() => {
    if (!autoHeld) return;
    if (poolNow !== null && autoHeldOn.current !== null && poolNow !== autoHeldOn.current) {
      resumeAutoFill();
      return;
    }
    const timer = setTimeout(resumeAutoFill, AUTO_RETRY_MS);
    return () => clearTimeout(timer);
  }, [autoHeld, poolNow, resumeAutoFill]);

  const autoFill: AutoFill | null =
    auto !== null && auto.of === vaultId
      ? { address: auto.signer.address, lovelace: auto.lovelace, stopped: auto.stopped }
      : null;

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
    recorded,
    lookupError,
    earlierVaults: earlier,
    findMyVaults,
    noteRecorded,
    autoFill,
    startAutoFill,
    resumeAutoFill,
    stopAutoFill: () => setAuto(null),
    now,
  };
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

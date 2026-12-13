import { type DemoCoin, isCurrentDeployment, type SettingsRecord, type Units, type VaultDeployment } from "cashier-off-chain";

import { config, isDevnet } from "./env";

// Everything this interface remembers lives in the browser's local storage,
// and nowhere else. Clearing the site's data removes all of it.
//
// It is kept apart per chain: a vault from a local devnet
// means nothing on preprod, and the other way round.
const SPACE = `cashier.${isDevnet ? "devnet" : config.network}.`;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value));
}

// ---------------------------------------------------------------- vaults

/** What is kept about a vault that has closed, for the history. */
export type ClosedRecord = {
  /** When its closing period ended (ms). */
  at: number;
  /** How many claims were placed on it over its life. */
  claims: number;
  poolAddress: string;
};

export type SavedVault = { name: string; deployment: VaultDeployment; closed?: ClosedRecord };

const VAULTS = `${SPACE}vaults`;
const CURRENT = `${SPACE}currentVault`;

const allVaults = (): SavedVault[] => read<SavedVault[]>(VAULTS, []);

/**
 * Whether a vault was created by the wallet with this payment key hash. A
 * vault belongs to the wallet that created it: lists show only that wallet's
 * vaults, and none while no wallet is connected (`null`).
 */
export const createdBy = (vault: SavedVault, creator: string | null): boolean =>
  creator !== null && vault.deployment.creatorKeyHash === creator;

/**
 * The vaults in use that this wallet created and this browser knows. A vault
 * made for an earlier version of the contract is kept, and left out: this
 * version cannot read it.
 */
export const savedVaults = (creator: string | null): SavedVault[] =>
  allVaults().filter((v) => !v.closed && createdBy(v, creator) && isCurrentDeployment(v.deployment));

/** The vaults this wallet created that have closed, the latest to close first. */
export const closedVaults = (creator: string | null): SavedVault[] =>
  allVaults()
    .filter((v) => v.closed && createdBy(v, creator))
    .sort((a, b) => b.closed!.at - a.closed!.at);

const sameVault = (a: VaultDeployment, b: VaultDeployment) =>
  a.seedUtxo.txHash === b.seedUtxo.txHash && a.seedUtxo.outputIndex === b.seedUtxo.outputIndex;

export function saveVault(vault: SavedVault): void {
  const others = allVaults().filter((v) => !sameVault(v.deployment, vault.deployment));
  write(VAULTS, [...others, vault]);
  write(CURRENT, vault.deployment.seedUtxo);
}

/**
 * Add vaults found on chain that this browser does not have yet, without
 * changing the one that is open. A vault already here keeps what is known of it.
 */
export function rememberVaults(found: SavedVault[]): number {
  const known = allVaults();
  const fresh = found.filter((f) => !known.some((v) => sameVault(v.deployment, f.deployment)));
  if (fresh.length > 0) write(VAULTS, [...known, ...fresh]);
  return fresh.length;
}

/** Whether this browser has the vault in its list, closed or not. */
export const hasVault = (deployment: VaultDeployment): boolean =>
  allVaults().some((v) => sameVault(v.deployment, deployment));

/** Whether this browser still has the vault, not closed, in its list. */
export const knowsVault = (deployment: VaultDeployment): boolean =>
  allVaults().some((v) => !v.closed && sameVault(v.deployment, deployment));

export function forgetVault(deployment: VaultDeployment): void {
  write(VAULTS, allVaults().filter((v) => !sameVault(v.deployment, deployment)));
}

/** Move a vault that has closed out of the vaults in use and into the history. */
export function closeSavedVault(deployment: VaultDeployment, closed: ClosedRecord): void {
  write(VAULTS, allVaults().map((v) => (sameVault(v.deployment, deployment) ? { ...v, closed } : v)));
}

// The first demo vault on preprod was offered by this page and saved by the
// browsers that opened it. The page no longer offers it. Once per browser it
// is taken out of the list.
const RETIRED = `${SPACE}retired`;
const RETIRED_SEEDS = ["e15409c9175a6fc5de769e794445874482e6a483d30df720b1640cabcd57dd75#0"];

export function retireOldVaults(): void {
  const done = read<string[]>(RETIRED, []);
  const due = RETIRED_SEEDS.filter((seed) => !done.includes(seed));
  if (due.length === 0) return;
  const kept = allVaults().filter((v) => !due.includes(`${v.deployment.seedUtxo.txHash}#${v.deployment.seedUtxo.outputIndex}`));
  if (kept.length !== allVaults().length) write(VAULTS, kept);
  write(RETIRED, [...done, ...due]);
}

/** The vault to open for this wallet: the one last opened, or its newest. */
export function currentVault(creator: string | null): SavedVault | null {
  const vaults = savedVaults(creator);
  const seed = read<VaultDeployment["seedUtxo"] | null>(CURRENT, null);
  const found = seed && vaults.find((v) => sameVault(v.deployment, { seedUtxo: seed } as VaultDeployment));
  return found || vaults[vaults.length - 1] || null;
}

export function selectVault(deployment: VaultDeployment): void {
  write(CURRENT, deployment.seedUtxo);
}

// ---------------------------------------------------------------- setup

/** How far the creation of a vault has got, so a stopped run can continue. */
export type Setup = {
  name: string;
  /** How the new vault's numbers are written. Absent on a setup begun before units existed. */
  units?: Units;
  /** The demo stablecoin the vault pays in. Absent on a setup begun when there was only tUSDCx. */
  coin?: DemoCoin;
  keys?: SettingsRecord;
  terms?: SettingsRecord;
  /** The UTxO the vault is created from, once chosen. */
  seedUtxo?: VaultDeployment["seedUtxo"];
  /** Complete once the scripts are published. */
  deployment?: VaultDeployment;
};

const SETUP = `${SPACE}setup`;

/** The setup under way. One whose vault was drafted for an earlier version of the contract is not resumed. */
export function loadSetup(): Setup | null {
  const setup = read<Setup | null>(SETUP, null);
  return setup?.deployment && !isCurrentDeployment(setup.deployment) ? null : setup;
}
export const saveSetup = (setup: Setup) => write(SETUP, setup);
export const clearSetup = () => localStorage.removeItem(SETUP);

// ---------------------------------------------------------------- API keys
// Only what is public about an API key is kept: the address of its wallet, by
// key hash, so the page can say where to send the ADA its server needs. The
// key itself is shown once when it is made and is never stored.

const API_KEY_ADDRESSES = `${SPACE}apiKeyAddresses`;

export const apiKeyAddress = (keyHash: string): string | null =>
  read<Record<string, string>>(API_KEY_ADDRESSES, {})[keyHash] ?? null;

export function saveApiKeyAddress(keyHash: string, address: string): void {
  write(API_KEY_ADDRESSES, { ...read<Record<string, string>>(API_KEY_ADDRESSES, {}), [keyHash]: address });
}

// ---------------------------------------------------------------- delegations
// The hot wallets a cold wallet has delegated assets to from this browser, by
// the cold wallet's payment key hash: their stake addresses, which are public.
// What is delegated is always read from the chain; this is one of the ways
// the desk knows where to look (see `findProxied` in the off-chain library).

const HOT_WALLETS = `${SPACE}hotWallets`;

export const hotWalletsOf = (coldKeyHash: string): string[] =>
  read<Record<string, string[]>>(HOT_WALLETS, {})[coldKeyHash] ?? [];

export function rememberHotWallet(coldKeyHash: string, stakeAddress: string): void {
  const all = read<Record<string, string[]>>(HOT_WALLETS, {});
  const known = all[coldKeyHash] ?? [];
  if (!known.includes(stakeAddress)) write(HOT_WALLETS, { ...all, [coldKeyHash]: [...known, stakeAddress] });
}

// ---------------------------------------------------------------- wallets
// Which installed wallet each role connected last, by the wallet's id. No key
// is ever kept: the wallet holds its own.

const EXTENSION = `${SPACE}extension.`;
export const loadExtension = (role: string): string | null => read<string | null>(EXTENSION + role, null);
export const saveExtension = (role: string, name: string | null) =>
  name === null ? localStorage.removeItem(EXTENSION + role) : write(EXTENSION + role, name);

// ---------------------------------------------------------------- language
// The language chosen with the header's button, by its code. It is the same
// on every chain, so it is not kept apart per chain. Until one is chosen the
// page follows the browser's own languages and keeps nothing.

const LANGUAGE = "cashier.language";

export const loadLanguage = (): string | null => read<string | null>(LANGUAGE, null);

/** Keep the choice. Where the browser gives the page no storage, the choice lasts for this visit. */
export function saveLanguage(code: string): void {
  try {
    write(LANGUAGE, code);
  } catch {
    // Nothing to do: the page still changes language.
  }
}

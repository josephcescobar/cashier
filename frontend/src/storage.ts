import type { SettingsRecord, Units, VaultDeployment } from "cashier-off-chain";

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

/** The vaults in use that this wallet created and this browser knows. */
export const savedVaults = (creator: string | null): SavedVault[] =>
  allVaults().filter((v) => !v.closed && createdBy(v, creator));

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
// is taken out of the list; it can still be opened with its code.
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

/** A vault as text that can be shared: everything in it is public chain data. */
export function vaultCode(vault: SavedVault): string {
  const { name, deployment } = vault;
  return btoa(unescape(encodeURIComponent(JSON.stringify({ name, deployment }))));
}

export function parseVaultCode(code: string): SavedVault {
  let parsed: SavedVault;
  try {
    const text = code.trim();
    parsed = JSON.parse(text.startsWith("{") ? text : decodeURIComponent(escape(atob(text)))) as SavedVault;
  } catch {
    throw new Error("That is not a vault code");
  }
  // A deployment on its own, as the command-line tool saves it, is a vault too.
  if (parsed && !parsed.deployment && (parsed as unknown as VaultDeployment).seedUtxo) {
    parsed = { name: "Shared vault", deployment: parsed as unknown as VaultDeployment };
  }
  const d = parsed?.deployment;
  if (!d?.seedUtxo?.txHash || !d.keys || !d.terms || !d.stable || !d.refs) {
    throw new Error("That vault code is incomplete");
  }
  return { name: String(parsed.name || "Shared vault"), deployment: d };
}

// ---------------------------------------------------------------- setup

/** How far the creation of a vault has got, so a stopped run can continue. */
export type Setup = {
  name: string;
  /** How the new vault's numbers are written. Absent on a setup begun before units existed. */
  units?: Units;
  keys?: SettingsRecord;
  terms?: SettingsRecord;
  /** The UTxO the vault is created from, once chosen. */
  seedUtxo?: VaultDeployment["seedUtxo"];
  /** Complete once the scripts are published. */
  deployment?: VaultDeployment;
};

const SETUP = `${SPACE}setup`;

export const loadSetup = (): Setup | null => read<Setup | null>(SETUP, null);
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

// ---------------------------------------------------------------- merchant demo
// The simulated merchant keeps its members' points and its record of approved
// claims here. A real business keeps both on its own systems.

const POINTS = `${SPACE}demo.points`;
const APPROVALS = `${SPACE}demo.approvals`;
const STARTING_POINTS = 5_000;

export function pointsOf(member: string): number {
  return read<Record<string, number>>(POINTS, {})[member] ?? STARTING_POINTS;
}

export function setPoints(member: string, points: number): void {
  write(POINTS, { ...read<Record<string, number>>(POINTS, {}), [member]: points });
}

/** Times (ms) at which the merchant approved a claim for `member` in `vault`. */
export function approvalsOf(vault: string, member: string): number[] {
  return read<Record<string, number[]>>(APPROVALS, {})[`${vault}:${member}`] ?? [];
}

export function recordApproval(vault: string, member: string, at: number): void {
  const all = read<Record<string, number[]>>(APPROVALS, {});
  const key = `${vault}:${member}`;
  write(APPROVALS, { ...all, [key]: [...(all[key] ?? []), at] });
}

export function clearApprovals(vault: string, member: string): void {
  const all = read<Record<string, number[]>>(APPROVALS, {});
  delete all[`${vault}:${member}`];
  write(APPROVALS, all);
}

// ---------------------------------------------------------------- wallets
// Which installed wallet each role connected last, by the wallet's id. No key
// is ever kept: the wallet holds its own.

const EXTENSION = `${SPACE}extension.`;
export const loadExtension = (role: string): string | null => read<string | null>(EXTENSION + role, null);
export const saveExtension = (role: string, name: string | null) =>
  name === null ? localStorage.removeItem(EXTENSION + role) : write(EXTENSION + role, name);

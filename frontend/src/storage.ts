import type { SettingsRecord, Units, VaultDeployment } from "cashier-off-chain";

import { config, isDevnet } from "./env";

// Everything this interface remembers lives in the browser's local storage,
// and nowhere else. Clearing the site's data removes all of it.
//
// It is kept apart per chain: a vault or a test wallet from a local devnet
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

export type SavedVault = { name: string; deployment: VaultDeployment };

const VAULTS = `${SPACE}vaults`;
const CURRENT = `${SPACE}currentVault`;

export const savedVaults = (): SavedVault[] => read<SavedVault[]>(VAULTS, []);

const sameVault = (a: VaultDeployment, b: VaultDeployment) =>
  a.seedUtxo.txHash === b.seedUtxo.txHash && a.seedUtxo.outputIndex === b.seedUtxo.outputIndex;

export function saveVault(vault: SavedVault): void {
  const others = savedVaults().filter((v) => !sameVault(v.deployment, vault.deployment));
  write(VAULTS, [...others, vault]);
  write(CURRENT, vault.deployment.seedUtxo);
}

export function forgetVault(deployment: VaultDeployment): void {
  write(VAULTS, savedVaults().filter((v) => !sameVault(v.deployment, deployment)));
}

export function currentVault(): SavedVault | null {
  const vaults = savedVaults();
  const seed = read<VaultDeployment["seedUtxo"] | null>(CURRENT, null);
  const found = seed && vaults.find((v) => sameVault(v.deployment, { seedUtxo: seed } as VaultDeployment));
  return found || vaults[vaults.length - 1] || null;
}

export function selectVault(deployment: VaultDeployment): void {
  write(CURRENT, deployment.seedUtxo);
}

/** A vault as text that can be shared: everything in it is public chain data. */
export function vaultCode(vault: SavedVault): string {
  return btoa(unescape(encodeURIComponent(JSON.stringify(vault))));
}

export function parseVaultCode(code: string): SavedVault {
  let parsed: SavedVault;
  try {
    const text = code.trim();
    parsed = JSON.parse(text.startsWith("{") ? text : decodeURIComponent(escape(atob(text)))) as SavedVault;
  } catch {
    throw new Error("That is not a vault code");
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

// ---------------------------------------------------------------- test wallets

const TEST_WALLET = `${SPACE}testWallet.`;

export const loadTestWords = (role: string): string[] | null =>
  read<string[] | null>(TEST_WALLET + role, null);
export const saveTestWords = (role: string, words: string[]) => write(TEST_WALLET + role, words);
export const clearTestWords = (role: string) => localStorage.removeItem(TEST_WALLET + role);

const EXTENSION = `${SPACE}extension.`;
export const loadExtension = (role: string): string | null => read<string | null>(EXTENSION + role, null);
export const saveExtension = (role: string, name: string | null) =>
  name === null ? localStorage.removeItem(EXTENSION + role) : write(EXTENSION + role, name);

import { type BuiltTx, metadata, type MetadataPart, type NetworkInput, TxBuilder, type TxWallet } from "@meshsdk/core";

import { type CashierProvider, paymentKeyHash, type VaultDeployment } from "./cashier.js";

type Chain = { provider: CashierProvider; network: NetworkInput };

// Which vaults a wallet created is written on chain, so any page a wallet
// connects to can list them: the transaction that creates a vault carries a
// record of it under one metadata label, naming its creator. A vault created
// before records existed can be recorded later with `recordVault`.
//
// A record is only a pointer. The vault's state is always read from its
// scripts, and a record is believed only when the creator's own wallet paid
// for the transaction that carries it (see `findVaults`), so nobody can put a
// vault in someone else's list.

/** The metadata label of a vault record. */
export const VAULT_RECORD_LABEL = 61_211n;

/** What a record holds: the vault's name and everything needed to find it. */
export type VaultRecord = { name: string; deployment: VaultDeployment };

/** A record found on chain, and the transaction that carries it. */
export type FoundVault = VaultRecord & { txHash: string };

/** Metadata strings hold at most 64 bytes. */
const CHUNK = 64;

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(text: string): string {
  const binary = atob(text);
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

/** The metadata value of a record: version, creator and the vault in 64-byte pieces of base64. */
export function encodeVaultRecord(record: VaultRecord): { v: number; creator: string; vault: string[] } {
  const text = toBase64(JSON.stringify({ name: record.name, deployment: record.deployment }));
  const vault: string[] = [];
  for (let i = 0; i < text.length; i += CHUNK) vault.push(text.slice(i, i + CHUNK));
  return { v: 1, creator: record.deployment.creatorKeyHash, vault };
}

/** A record read back from its metadata value, or null when it is not one. */
export function decodeVaultRecord(value: unknown): VaultRecord | null {
  try {
    const entry = value as { v?: unknown; creator?: unknown; vault?: unknown };
    if (Number(entry.v) !== 1 || typeof entry.creator !== "string" || !Array.isArray(entry.vault)) return null;
    const parsed = JSON.parse(fromBase64(entry.vault.join(""))) as VaultRecord;
    const d = parsed?.deployment;
    if (!d?.seedUtxo?.txHash || !d.keys || !d.terms || !d.stable || !d.refs) return null;
    if (d.creatorKeyHash !== entry.creator) return null;
    return { name: String(parsed.name || "Vault"), deployment: d };
  } catch {
    return null;
  }
}

/** The part that records a vault in the transaction it goes into. */
export function vaultRecordPart(record: VaultRecord): MetadataPart {
  return metadata({ metadataLabel: VAULT_RECORD_LABEL, value: encodeVaultRecord(record) });
}

/**
 * Build a transaction that only records a vault, for one created before
 * records existed. The creator pays for it, which is what makes it believed.
 */
export async function recordVault(chain: Chain, payer: TxWallet, record: VaultRecord): Promise<BuiltTx> {
  return new TxBuilder(chain).build([vaultRecordPart(record)], { payer });
}

const seedId = (d: VaultDeployment) => `${d.seedUtxo.txHash}#${d.seedUtxo.outputIndex}`;

/** Pages of records read at most, 100 to a page, the newest first. */
const MAX_PAGES = 20;

/**
 * Every vault the wallet with payment key hash `creator` has recorded on
 * chain, the newest record of each vault first. A record counts only when an
 * input of its transaction belongs to the creator, so it was the creator who
 * signed it.
 */
export async function findVaults(chain: Chain, creator: string): Promise<FoundVault[]> {
  const { provider } = chain;
  const found = new Map<string, FoundVault>();
  for (let page = 1; page <= MAX_PAGES; page++) {
    let entries: { tx_hash: string; json_metadata: unknown }[];
    try {
      entries = await provider.get(`metadata/txs/labels/${VAULT_RECORD_LABEL}?count=100&page=${page}&order=desc`);
    } catch (error) {
      // No record under the label yet.
      if (isNotFound(error)) break;
      throw error;
    }
    if (!Array.isArray(entries)) break;
    for (const entry of entries) {
      const record = decodeVaultRecord(entry.json_metadata);
      if (record === null || record.deployment.creatorKeyHash !== creator) continue;
      const id = seedId(record.deployment);
      if (found.has(id)) continue;
      if (!(await paidBy(chain, entry.tx_hash, creator))) continue;
      found.set(id, { ...record, txHash: entry.tx_hash });
    }
    if (entries.length < 100) break;
  }
  return [...found.values()];
}

/**
 * The record of the vault created from `seed`, or null when it has none yet.
 * A vault's creation spends its seed and carries its record, so the record is
 * looked for there first; one recorded later is found among all records, and
 * counts only when the creator named in it paid for it.
 */
export async function findVaultBySeed(
  chain: Chain,
  seed: { txHash: string; outputIndex: number },
): Promise<FoundVault | null> {
  const { provider } = chain;
  const isIt = (record: VaultRecord | null): record is VaultRecord =>
    record !== null &&
    record.deployment.seedUtxo.txHash === seed.txHash &&
    record.deployment.seedUtxo.outputIndex === seed.outputIndex;

  try {
    const made = (await provider.get(`txs/${seed.txHash}/utxos`)) as {
      outputs?: { output_index: number; consumed_by_tx?: string | null }[];
    };
    const spentBy = made.outputs?.find((o) => o.output_index === seed.outputIndex)?.consumed_by_tx;
    if (spentBy) {
      const entries = (await provider.get(`txs/${spentBy}/metadata`)) as { label: string; json_metadata: unknown }[];
      const entry = entries.find((e) => String(e.label) === String(VAULT_RECORD_LABEL));
      const record = entry ? decodeVaultRecord(entry.json_metadata) : null;
      if (isIt(record)) return { ...record, txHash: spentBy };
    }
  } catch {
    // An indexer that does not say what spent an output: look among the records instead.
  }

  for (let page = 1; page <= MAX_PAGES; page++) {
    let entries: { tx_hash: string; json_metadata: unknown }[];
    try {
      entries = await provider.get(`metadata/txs/labels/${VAULT_RECORD_LABEL}?count=100&page=${page}&order=desc`);
    } catch (error) {
      if (isNotFound(error)) break;
      throw error;
    }
    if (!Array.isArray(entries)) break;
    for (const entry of entries) {
      const record = decodeVaultRecord(entry.json_metadata);
      if (!isIt(record)) continue;
      if (await paidBy(chain, entry.tx_hash, record.deployment.creatorKeyHash)) return { ...record, txHash: entry.tx_hash };
    }
    if (entries.length < 100) break;
  }
  return null;
}

/** Whether a provider error is a 404. Mesh's providers throw it as JSON text with a `status`. */
export function isNotFound(error: unknown): boolean {
  if ((error as { status?: unknown })?.status === 404) return true;
  if (typeof error !== "string") return false;
  try {
    return (JSON.parse(error) as { status?: unknown })?.status === 404;
  } catch {
    return false;
  }
}

/** Whether the transaction spends an input at an address of the payment key `creator`, which that key must have signed. */
export async function paidBy(chain: Chain, txHash: string, creator: string): Promise<boolean> {
  const utxos = (await chain.provider.get(`txs/${txHash}/utxos`)) as {
    inputs?: { address: string; reference?: boolean }[];
  };
  return (utxos.inputs ?? []).some((input) => {
    // A reference input is only read: anyone can name anyone's UTxO as one,
    // with no signature. Only an input the transaction spends, or puts up as
    // collateral, shows that its key signed.
    if (input.reference) return false;
    try {
      return paymentKeyHash(input.address) === creator;
    } catch {
      return false;
    }
  });
}

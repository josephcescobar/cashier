import {
  type BuiltTx,
  deserializeAddress,
  type NetworkInput,
  output,
  pubKeyAddress,
  serializeAddressObj,
  serializeRewardAddress,
  spend,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";

import type { CashierProvider } from "./cashier.js";
import { isNotFound } from "./registry.js";

// Asset Proxy: a holder keeps an asset under one wallet's payment key and
// another wallet's stake key.
//
// A Cardano base address has two parts. The payment part says who can spend
// what is at the address; the stake part says whose stake it counts as. They
// need not come from the same wallet. An asset sent to
//
//   payment key of the cold wallet + stake key of the hot wallet
//
// can still be moved only by the cold wallet, and is counted under the hot
// wallet's stake key by everything that looks holdings up by stake key:
// token-gated access, holder checks, snapshots. No script is involved, and
// nothing is registered: the address itself is the whole arrangement. To end
// it, the cold wallet sends the asset back to an address of its own.
//
// Two things follow from the stake part, and the interface says both: ADA at
// the address is staked by the hot wallet, which also gets its rewards; and
// the hot wallet is not asked, since an address can name any stake key.

type Chain = { provider: CashierProvider; network: NetworkInput };

/** A stake key, as its hash and as the stake address that names it. */
export type StakeHolder = { stakeKeyHash: string; stakeAddress: string };

/**
 * The stake key a wallet is known by, from what its owner can copy out of it:
 * its stake address (`stake…`) or any of its addresses (`addr…`). It must be a
 * key's, on the network given (0 for a test network, 1 for mainnet).
 */
export function stakeHolder(text: string, networkId: 0 | 1): StakeHolder {
  const given = text.trim();
  if (given === "") throw new Error("Enter the hot wallet's stake address or one of its addresses");
  const isStake = given.startsWith("stake");
  if (!isStake && !given.startsWith("addr")) {
    throw new Error("That is not a Cardano address: it should begin with stake or addr");
  }
  const onTestnet = given.startsWith("stake_test") || given.startsWith("addr_test");
  if (onTestnet !== (networkId === 0)) {
    throw new Error(networkId === 0 ? "That address is for the main network, not a test network" : "That address is for a test network");
  }
  let parts: ReturnType<typeof deserializeAddress>;
  try {
    parts = deserializeAddress(given);
  } catch {
    throw new Error("That is not a valid Cardano address");
  }
  // A stake address read as an address gives its one credential as the first.
  const keyHash = isStake ? parts.pubKeyHash : parts.stakeCredentialHash;
  const scriptHash = isStake ? parts.scriptHash : parts.stakeScriptCredentialHash;
  if (!keyHash) {
    throw new Error(
      scriptHash
        ? "That stake address belongs to a script, not to a wallet"
        : "That address has no stake part. Use the wallet's stake address instead",
    );
  }
  return { stakeKeyHash: keyHash, stakeAddress: serializeRewardAddress(keyHash, false, networkId) };
}

/** The payment and stake key hashes of a wallet's own address. */
function ownKeys(address: string): { payment: string; stake: string } {
  const { pubKeyHash, stakeCredentialHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error("That address is not a wallet's: it has no payment key");
  return { payment: pubKeyHash, stake: stakeCredentialHash };
}

/**
 * The proxy address: the payment key of `coldAddress` with the stake key of
 * the hot wallet. Only the cold wallet can spend from it.
 */
export function proxyAddress(coldAddress: string, hot: StakeHolder, networkId: 0 | 1): string {
  const cold = ownKeys(coldAddress);
  if (cold.stake === hot.stakeKeyHash) {
    throw new Error("That is this wallet's own stake key. Enter the hot wallet's");
  }
  return serializeAddressObj(pubKeyAddress(cold.payment, hot.stakeKeyHash, false), networkId);
}

// -------------------------------------------------------------- bech32 (BIP-173)

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function polymod(values: number[]): number {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i]!;
  }
  return chk;
}

/** Bytes (hex) under a prefix, as bech32. */
function bech32(prefix: string, hex: string): string {
  const bytes = hex.match(/.{2}/g)?.map((b) => parseInt(b, 16)) ?? [];
  const words: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((acc >>> bits) & 31);
    }
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  const expanded = [...prefix].map((ch) => ch.charCodeAt(0) >>> 5).concat(0, [...prefix].map((ch) => ch.charCodeAt(0) & 31));
  const mod = polymod([...expanded, ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const checksum = [0, 1, 2, 3, 4, 5].map((i) => (mod >>> (5 * (5 - i))) & 31);
  return `${prefix}1${[...words, ...checksum].map((w) => CHARSET[w]).join("")}`;
}

/** A payment key hash as indexers take it in place of an address (CIP-5 `addr_vkh`). */
export const paymentCredential = (keyHash: string): string => bech32("addr_vkh", keyHash);

// ------------------------------------------------------------------- reading

/** What one cold wallet holds for one hot wallet: everything at one proxy address. */
export type Proxied = {
  /** The proxy address. */
  address: string;
  /** The hot wallet whose stake key the assets count under. */
  holder: StakeHolder;
  utxos: UTxO[];
  /** The tokens held there, by unit (policy id and asset name, in hex), without ADA. */
  assets: Record<string, bigint>;
  lovelace: bigint;
};

/** Pages of a wallet's outputs read at most, 100 to a page. */
const MAX_PAGES = 5;

/**
 * Everything the wallet of `coldAddresses` holds at proxy addresses, read from
 * the chain: outputs under one of its payment keys whose stake key is another
 * wallet's. Nothing is kept anywhere else, so this is also how a wallet finds
 * its proxies again in another browser.
 */
export async function findProxied(chain: Chain, coldAddresses: string[], networkId: 0 | 1): Promise<Proxied[]> {
  const own = coldAddresses.map(ownKeys);
  const ownStakes = new Set(own.map((k) => k.stake));
  const paymentKeys = [...new Set(own.map((k) => k.payment))];

  const addresses = new Map<string, string>();
  for (const key of paymentKeys) {
    for (let page = 1; page <= MAX_PAGES; page++) {
      let outputs: { address: string }[];
      try {
        outputs = await chain.provider.get(`addresses/${paymentCredential(key)}/utxos?count=100&page=${page}`);
      } catch (error) {
        // A key nothing was ever sent to.
        if (isNotFound(error)) break;
        throw error;
      }
      if (!Array.isArray(outputs)) break;
      for (const { address } of outputs) {
        if (addresses.has(address)) continue;
        const { pubKeyHash, stakeCredentialHash } = deserializeAddress(address);
        if (pubKeyHash === key && stakeCredentialHash && !ownStakes.has(stakeCredentialHash)) {
          addresses.set(address, stakeCredentialHash);
        }
      }
      if (outputs.length < 100) break;
    }
  }

  const found: Proxied[] = [];
  for (const [address, stakeKeyHash] of addresses) {
    const utxos = await chain.provider.fetchAddressUTxOs(address);
    if (utxos.length === 0) continue;
    const assets: Record<string, bigint> = {};
    let lovelace = 0n;
    for (const { unit, quantity } of utxos.flatMap((u) => u.output.amount)) {
      if (unit === "lovelace") lovelace += BigInt(quantity);
      else assets[unit] = (assets[unit] ?? 0n) + BigInt(quantity);
    }
    found.push({
      address,
      holder: { stakeKeyHash, stakeAddress: serializeRewardAddress(stakeKeyHash, false, networkId) },
      utxos,
      assets,
      lovelace,
    });
  }
  return found.sort((a, b) => a.holder.stakeAddress.localeCompare(b.holder.stakeAddress));
}

// -------------------------------------------------------------- transactions

/** Most kinds of asset one transaction moves, so that it stays within a transaction's size. */
export const MAX_PROXY_ASSETS = 20;

/**
 * Build the transaction that sends `assets` (quantities by unit) from the
 * payer, the cold wallet, to a proxy address. The output holds the least ADA
 * an output with those assets needs, and no more: ADA there is staked by the
 * hot wallet.
 */
export async function proxyAssets(
  chain: Chain,
  payer: TxWallet,
  to: string,
  assets: Record<string, bigint>,
): Promise<BuiltTx> {
  const chosen = Object.entries(assets).filter(([, quantity]) => quantity > 0n);
  if (chosen.length === 0) throw new Error("Choose at least one asset");
  if (chosen.length > MAX_PROXY_ASSETS) throw new Error(`Choose at most ${MAX_PROXY_ASSETS} assets at a time`);
  if (chosen.some(([unit]) => unit === "lovelace")) throw new Error("ADA is not proxied: it would be staked by the hot wallet");
  return new TxBuilder(chain).build([output({ address: to, value: Object.fromEntries(chosen) })], { payer });
}

/**
 * Build the transaction that brings proxied outputs back: it spends them and
 * everything in them goes to the payer's own address. Only the wallet whose
 * payment key the proxy address names can sign it.
 */
export async function returnAssets(chain: Chain, payer: TxWallet, utxos: UTxO[]): Promise<BuiltTx> {
  if (utxos.length === 0) throw new Error("There is nothing to bring back");
  return new TxBuilder(chain).build(
    utxos.map((utxo) => spend.pubKey({ utxo })),
    { payer },
  );
}

import {
  type BuiltTx,
  deserializeAddress,
  guard,
  metadata,
  mint,
  type NativeScript,
  type NetworkInput,
  output,
  pubKeyAddress,
  resolveNativeScriptHash,
  serializeAddressObj,
  serializeRewardAddress,
  spend,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";

import type { CashierProvider } from "./cashier.js";
import { isNotFound } from "./registry.js";

// The Delegation Desk (first named Asset Proxy, which the names in this file
// keep): a holder keeps an asset under one wallet's payment key and another
// wallet's stake key.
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
 * Whether `address` is a proxy address of the wallet whose own address is
 * `coldAddress`: it has a stake key, and not the wallet's own. Asked of an
 * address the wallet lists outputs at, where the payment key is the wallet's
 * by the wallet's own word.
 */
export function hasForeignStake(coldAddress: string, address: string): boolean {
  try {
    const { stakeCredentialHash } = deserializeAddress(address);
    return Boolean(stakeCredentialHash) && stakeCredentialHash !== ownKeys(coldAddress).stake;
  } catch {
    return false;
  }
}

/**
 * Everything a wallet holds at proxy addresses, read from the chain. The
 * wallet is known by `coldAddress`, an address of its own (the one it takes
 * change at), which gives its stake key.
 *
 * Proxy addresses are looked for in three places, because none of them is
 * sure by itself:
 *
 * - `listed`, the addresses the wallet itself lists outputs at. A wallet that
 *   follows its payment keys lists what it has proxied, at an address with
 *   another wallet's stake key; many wallets do not.
 * - the indexer, asked for every output under the wallet's payment keys
 *   (`addr_vkh…` in place of an address). Not every indexer answers this.
 *   One that does not is passed over: it is not an error.
 * - `hot`, stake keys the wallet is known to have delegated to, for instance
 *   from this browser before. Their proxy addresses are read directly.
 *
 * Whatever is found is read at its own address, so an address that holds
 * nothing any more is left out.
 */
export async function findProxied(
  chain: Chain,
  coldAddress: string,
  listed: string[],
  networkId: 0 | 1,
  hot: StakeHolder[] = [],
): Promise<Proxied[]> {
  const cold = ownKeys(coldAddress);
  // A proxy address, and the stake key it names.
  const addresses = new Map<string, string>();
  const paymentKeys = new Set([cold.payment]);

  for (const address of listed) {
    let parts: ReturnType<typeof deserializeAddress>;
    try {
      parts = deserializeAddress(address);
    } catch {
      continue;
    }
    if (!parts.pubKeyHash) continue;
    if (parts.stakeCredentialHash && parts.stakeCredentialHash !== cold.stake) addresses.set(address, parts.stakeCredentialHash);
    else paymentKeys.add(parts.pubKeyHash);
  }

  for (const holder of hot) {
    if (holder.stakeKeyHash === cold.stake) continue;
    addresses.set(serializeAddressObj(pubKeyAddress(cold.payment, holder.stakeKeyHash, false), networkId), holder.stakeKeyHash);
  }

  for (const key of paymentKeys) {
    for (let page = 1; page <= MAX_PAGES; page++) {
      let outputs: { address: string }[];
      try {
        outputs = await chain.provider.get(`addresses/${paymentCredential(key)}/utxos?count=100&page=${page}`);
      } catch {
        // A key nothing was ever sent to, or an indexer that does not look outputs up by key.
        break;
      }
      if (!Array.isArray(outputs)) break;
      for (const { address } of outputs) {
        if (addresses.has(address)) continue;
        try {
          const { pubKeyHash, stakeCredentialHash } = deserializeAddress(address);
          if (pubKeyHash === key && stakeCredentialHash && stakeCredentialHash !== cold.stake) {
            addresses.set(address, stakeCredentialHash);
          }
        } catch {
          // Not an address this desk reads.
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

/** What one cold wallet has delegated to a hot wallet: the other side of a `Proxied`. */
export type Received = {
  /** The delegation address: the cold wallet's payment key, the hot wallet's stake key. */
  address: string;
  /** The cold wallet's payment key hash: whose assets these are, and the only key that moves them. */
  from: string;
  /** That key as an address, with no stake part, to show and to look up. */
  fromAddress: string;
  utxos: UTxO[];
  /** Every token there, by unit, summed. */
  assets: Record<string, bigint>;
  lovelace: bigint;
};

/**
 * Everything other wallets have delegated to the wallet whose own address is
 * `hotAddress`: the outputs at addresses with its stake key and a payment key
 * that is not its own. A wallet does not list these, since it cannot spend
 * them, so they are read from the indexer by stake address.
 *
 * `listed` is every address the wallet lists outputs at: those are its own,
 * whatever their payment key. An address paid to a script is left out too: a
 * contract that holds a wallet's funds under its stake key, as an exchange's
 * orders do, is not a delegation.
 */
export async function findReceived(chain: Chain, hotAddress: string, listed: string[], networkId: 0 | 1): Promise<Received[]> {
  const own = ownKeys(hotAddress);
  if (!own.stake) return [];
  const mine = new Set([hotAddress, ...listed]);
  const stakeAddress = serializeRewardAddress(own.stake, false, networkId);

  const candidates = new Map<string, string>();
  for (let page = 1; page <= MAX_PAGES; page++) {
    let rows: { address: string }[];
    try {
      rows = await chain.provider.get(`accounts/${stakeAddress}/addresses?count=100&page=${page}`);
    } catch (e) {
      // A stake key the chain has never seen has no addresses.
      if (isNotFound(e)) break;
      throw e;
    }
    if (!Array.isArray(rows)) break;
    for (const { address } of rows) {
      if (mine.has(address)) continue;
      try {
        const { pubKeyHash, stakeCredentialHash } = deserializeAddress(address);
        if (pubKeyHash && pubKeyHash !== own.payment && stakeCredentialHash === own.stake) candidates.set(address, pubKeyHash);
      } catch {
        // Not an address this desk reads.
      }
    }
    if (rows.length < 100) break;
  }

  const found: Received[] = [];
  for (const [address, from] of candidates) {
    const utxos = await chain.provider.fetchAddressUTxOs(address);
    const assets: Record<string, bigint> = {};
    let lovelace = 0n;
    for (const { unit, quantity } of utxos.flatMap((u) => u.output.amount)) {
      if (unit === "lovelace") lovelace += BigInt(quantity);
      else assets[unit] = (assets[unit] ?? 0n) + BigInt(quantity);
    }
    // An address of the wallet's own that holds only ADA, or nothing, is not a delegation.
    if (Object.keys(assets).length === 0) continue;
    found.push({ address, from, fromAddress: serializeAddressObj(pubKeyAddress(from), networkId), utxos, assets, lovelace });
  }
  return found.sort((a, b) => a.address.localeCompare(b.address));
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
  if (chosen.some(([unit]) => unit === "lovelace")) throw new Error("ADA is not delegated here: it would be staked by the hot wallet");
  return new TxBuilder(chain).build([output({ address: to, value: Object.fromEntries(chosen) })], { payer });
}

/**
 * Build the transaction that brings proxied outputs back: it spends them and
 * everything in them goes to the payer's own address. Only the wallet whose
 * payment key the proxy address names can sign it.
 */
export async function returnAssets(chain: Chain, payer: TxWallet, utxos: UTxO[]): Promise<BuiltTx> {
  if (utxos.length === 0) throw new Error("There is nothing to bring back");
  // A wallet signs for the outputs it knows as its own. One at a proxy
  // address it may not know, so the transaction also names the key that must
  // sign: a wallet signs for a key of its own that a transaction asks for.
  const keys = [...new Set(utxos.map((utxo) => ownKeys(utxo.output.address).payment))];
  return new TxBuilder(chain).build(
    [...utxos.map((utxo) => spend.pubKey({ utxo })), ...keys.map((keyHash) => guard.pubKey({ keyHash }))],
    { payer },
  );
}

// ------------------------------------------------------------------ test NFTs
// Something to delegate on a test network. The policy is a native script with
// no conditions, so anyone can mint under it, as with the demo stablecoins;
// it is a policy of its own, so that what looks holdings up by policy sees
// the NFTs and nothing else. They have no value and must never be minted on
// mainnet.

const TEST_NFT_SCRIPT: NativeScript = { type: "atLeast", required: 0, scripts: [] };

/** The policy id of the test NFTs. */
export function testNftPolicy(): string {
  return resolveNativeScriptHash(TEST_NFT_SCRIPT);
}

/** Most test NFTs one transaction mints. */
export const MAX_TEST_NFTS = 10;

const toHex = (text: string) => Array.from(text, (ch) => ch.charCodeAt(0).toString(16).padStart(2, "0")).join("");

/** `text` in pieces of at most 64 characters, as transaction metadata holds long strings. */
const pieces = (text: string) => text.match(/.{1,64}/g) ?? [];

/**
 * A picture for a test NFT, as a data URI: a square in a colour of its own
 * with its number on it, so that the NFTs can be told apart in a wallet.
 */
function testNftImage(id: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#${id}"/>` +
    `<text x="100" y="92" font-family="sans-serif" font-size="22" text-anchor="middle" fill="#fff">Test NFT</text>` +
    `<text x="100" y="128" font-family="monospace" font-size="26" text-anchor="middle" fill="#fff">${id}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

/**
 * Build the transaction that mints `count` test NFTs to the payer: one of
 * each, under names of their own (`TestNFT-` and six random hex digits), with
 * the metadata wallets show an NFT by (CIP-25). Returns their units too.
 */
export async function mintTestNfts(
  chain: Chain,
  payer: TxWallet,
  count = 3,
): Promise<{ built: BuiltTx; units: string[] }> {
  if (!Number.isInteger(count) || count < 1 || count > MAX_TEST_NFTS) {
    throw new Error(`Mint between 1 and ${MAX_TEST_NFTS} test NFTs at a time`);
  }
  const ids = new Set<string>();
  while (ids.size < count) {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(3));
    ids.add(Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase());
  }
  const policy = testNftPolicy();
  const names = [...ids].map((id) => `TestNFT-${id}`);
  const described = Object.fromEntries(
    [...ids].map((id) => [
      `TestNFT-${id}`,
      {
        name: `Test NFT ${id}`,
        image: pieces(testNftImage(id)),
        mediaType: "image/svg+xml",
        description: "A test NFT with no value, for trying the Delegation Desk.",
      },
    ]),
  );
  const parts = [
    mint.native({ script: TEST_NFT_SCRIPT, assets: Object.fromEntries(names.map((name) => [toHex(name), 1n])) }),
    metadata({ metadataLabel: 721n, value: { [policy]: described, version: "1.0" } }),
  ];
  return { built: await new TxBuilder(chain).build(parts, { payer }), units: names.map((name) => policy + toHex(name)) };
}

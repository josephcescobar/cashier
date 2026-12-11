import {
  BlockfrostProvider,
  customNetwork,
  MeshWallet,
  type NetworkInput,
  type YaciProvider,
} from "@meshsdk/core";

import { chainTime } from "./cashier.js";

// Helpers for talking to a chain that work the same in Node and in a browser:
// no `fs`, no environment access.

/** A provider with a Blockfrost-compatible API: Blockfrost, Demeter or a Yaci devnet. */
export type ChainProvider = BlockfrostProvider | YaciProvider;

// An API key is what a business puts on its own server so that the server can
// approve its members' claims. It is the root private key of a wallet made for
// that one job, written as a single string ("xprv1…"). The wallet's payment
// key is named among the vault's approval keys, so it can sign claims and
// payments and nothing else: pausing, closing, withdrawing and changing the
// keys all need the vault's creator as well.
//
// There is no service behind it. Whoever holds the string holds the key, and
// it stops working the moment the creator replaces it on the vault.

/** Make a new API key. Nothing is registered until its key hash is named on a vault. */
export function newApiKey(): string {
  return MeshWallet.brew(true) as string;
}

/** A UTxO by transaction and output index. */
type Ref = { txHash: string; outputIndex: number };

// As an admin gets it, an API key also names the vault it was made for: the
// signing key, then the vault's seed, `xprv1….<seed tx hash>.<output index>`.
// The seed is public; it only says where to look. A key made before this is
// the signing key alone.

/** The signing key in an API key, and the seed of the vault it names, if it names one. */
export function parseApiKey(apiKey: string): { key: string; vault: Ref | null } {
  const match = /^(xprv1[0-9a-z]{50,})(?:\.([0-9a-f]{64})\.(\d{1,5}))?$/.exec(apiKey.trim());
  if (match === null) throw new Error("That is not a Cashier API key");
  const [, key, txHash, index] = match;
  return { key: key!, vault: txHash === undefined ? null : { txHash, outputIndex: Number(index) } };
}

/** An API key as an admin gets it: the signing key, naming the vault with this seed. */
export function apiKeyFor(key: string, seed: Ref): string {
  return `${parseApiKey(key).key}.${seed.txHash}.${seed.outputIndex}`;
}

/** Open the wallet an API key stands for. Without a provider it can sign but not look anything up. */
export async function openApiKey(options: {
  apiKey: string;
  networkId: 0 | 1;
  provider?: ChainProvider;
}): Promise<MeshWallet> {
  const bech32 = parseApiKey(options.apiKey).key;
  const wallet = new MeshWallet({
    networkId: options.networkId,
    fetcher: options.provider,
    submitter: options.provider,
    key: { type: "root", bech32 },
  });
  await wallet.init();
  return wallet;
}

/**
 * The network to build for. A public network is known by name. A local
 * devnet is described as a `customNetwork` with its own slot clock (it
 * restarts with a new genesis): its slot length and epoch length from the
 * indexer's `/genesis` when it serves one (else 1 s slots), and its start from
 * the latest block's time and slot.
 */
export async function resolveNetwork(
  env: { network: NetworkInput; provider: { kind: string } },
  provider: ChainProvider,
): Promise<NetworkInput> {
  if (env.provider.kind !== "yaci") return env.network;

  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await provider.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch {
    // No genesis endpoint (Yaci Store): keep the devnet default of 1 s slots.
  }
  const block = await provider.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("The devnet returned no latest block to derive its slot timing");
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type RetriedRequest = { retries?: number };
type HttpClient = {
  interceptors?: {
    response: { use(onOk: undefined, onError: (error: unknown) => Promise<unknown>): void };
  };
  request(config: unknown): Promise<unknown>;
};

/**
 * Where Demeter (https://demeter.run) serves a network: its Blockfrost-compatible
 * API, with the key of a Blockfrost port on that network in the hostname.
 */
export const demeterUrl = (apiKey: string, network = "preprod"): string =>
  `https://${apiKey.trim()}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;

/**
 * A connection to Cardano through Demeter, patient with its rate limits. The
 * key is that of a Blockfrost port on `network` in a Demeter project.
 */
export function demeterProvider(apiKey: string, network: "preprod" | "preview" | "mainnet" = "preprod"): BlockfrostProvider {
  if (!/^[A-Za-z0-9_-]+$/.test(apiKey.trim())) throw new Error("That is not a Demeter API key");
  return patient(new BlockfrostProvider(demeterUrl(apiKey, network)));
}

/**
 * Make a provider patient. A public provider limits how fast it may be asked
 * and answers "429 Too Many Requests" beyond that; such a request is sent
 * again after a pause that doubles each time (1 s up to 32 s) before it is
 * allowed to fail. Returns the same provider.
 */
export function patient<P extends ChainProvider>(provider: P): P {
  const http = (provider as unknown as { _axiosInstance?: HttpClient })._axiosInstance;
  if (!http?.interceptors) return provider;
  http.interceptors.response.use(undefined, async (error) => {
    const failed = error as { config?: RetriedRequest; response?: { status?: number } };
    const request = failed.config;
    if (!request || failed.response?.status !== 429) throw error;
    request.retries = (request.retries ?? 0) + 1;
    if (request.retries > 6) throw error;
    await wait(500 * 2 ** request.retries);
    return http.request(request);
  });
  return provider;
}

/**
 * Wait until a submitted tx is on chain (its outputs are queryable). Indexers
 * return 404 for a not-yet-included tx, so errors are retried. With `address`,
 * also wait until that address lists the tx's outputs: a public indexer can
 * serve a tx before its address index catches up, and the next command would
 * see a stale wallet. A public provider answers from several servers that do
 * not catch up at the same moment, so there the address must show the tx a
 * few times in a row before it counts.
 */
export async function waitForTx(
  provider: ChainProvider,
  txHash: string,
  address?: string,
  timeoutMs = 180_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  // Only a local devnet (Yaci) has a faucet; it is a single server.
  const needed = address === undefined || "addressTopup" in provider ? 1 : 3;
  let seen = 0;
  while (Date.now() < deadline) {
    try {
      if (
        (await provider.fetchUTxOs(txHash)).length > 0 &&
        (address === undefined ||
          (await provider.fetchAddressUTxOs(address)).some((u) => u.input.txHash === txHash))
      ) {
        seen += 1;
        if (seen >= needed) return;
      } else {
        seen = 0;
      }
    } catch {
      // not indexed yet
      seen = 0;
    }
    // A public network makes a block every 20 s or so: ask it less often.
    await wait("addressTopup" in provider ? 2000 : 5000);
  }
  throw new Error(`tx ${txHash} was not confirmed in time`);
}

/**
 * Wait until the chain (its latest block) reaches `time` (POSIX ms), so a
 * validity range starting there is accepted.
 */
export async function waitUntil(
  provider: ChainProvider,
  time: number,
  timeoutMs = 600_000,
): Promise<void> {
  const ms = time - Date.now();
  if (ms > 0) await wait(ms);
  const deadline = Date.now() + timeoutMs;
  while ((await chainTime(provider)) < time) {
    if (Date.now() > deadline) throw new Error("the chain did not advance in time");
    await wait(2000);
  }
}

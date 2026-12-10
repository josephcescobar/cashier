import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { BlockfrostProvider, MeshWallet, YaciProvider } from "@meshsdk/core";

import type { VaultDeployment } from "./cashier.js";
import { type ChainProvider, openApiKey, patient } from "./chain.js";

export { type ChainProvider, resolveNetwork, waitForTx, waitUntil } from "./chain.js";

// Node-only helpers: reading configuration from the environment, persisting a
// vault's deployment, and wiring up a provider + wallet. Importing this in a
// browser bundle would pull in `node:fs` (via dotenv); frontends import the
// package root ("." → ./cashier), which already carries the bundled blueprint,
// and bring their own wallet.

const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
export type Network = keyof typeof NETWORK_IDS;

// Demeter's Blockfrost-compatible API, authenticated by the key in the hostname.
const demeterUrl = (network: Network, apiKey: string) =>
  `https://${apiKey}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;

// How this project reaches the chain. The choice is driven entirely by the
// environment, which is the cardano-init interface contract's connection seam —
// this code never names the tool that wrote it:
//
//   • INDEXER_URL set → a local devnet is up (e.g. Yaci DevKit). Use a
//     YaciProvider against its Blockfrost-compatible API; no API key is
//     needed, and the devnet's faucet (YACI_ADMIN_URL) can fund wallets.
//   • otherwise DEMETER_API_KEY → Demeter's Blockfrost-compatible API.
//   • otherwise BLOCKFROST_PROJECT_ID → Blockfrost.

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost"; projectId: string }
  | { kind: "demeter"; url: string };

export type ChainEnv = {
  network: Network;
  networkId: 0 | 1;
  provider: ProviderConfig;
  mnemonic: string[];
  /** A Cashier API key. When set, it is the wallet, and MNEMONIC is not used. */
  apiKey?: string;
};

export type EnvResult = { ok: true; env: ChainEnv } | { ok: false; missing: string[] };

/**
 * Load configuration from the environment. Reads the given dotenv files (the
 * shared `../.env` for CARDANO_NETWORK + the infrastructure connection details,
 * and the gitignored `.env.local` for secrets) without overriding anything
 * already set in `process.env`.
 *
 * Needs a way to reach the chain (INDEXER_URL, DEMETER_API_KEY or
 * BLOCKFROST_PROJECT_ID) and, unless `needsWallet` is false, a wallet:
 * MNEMONIC, or CASHIER_API_KEY on a business's server (which wins if both are
 * set).
 * CARDANO_NETWORK is optional (preview | preprod | mainnet; default preprod).
 */
export function loadEnv(
  options: { needsWallet?: boolean; envFiles?: string[] } = {},
): EnvResult {
  for (const path of options.envFiles ?? ["../.env", ".env.local", ".env"]) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }

  const network = (process.env.CARDANO_NETWORK ?? "preprod") as Network;
  const mnemonicRaw = process.env.MNEMONIC ?? "";
  const apiKey = (process.env.CASHIER_API_KEY ?? "").trim();
  const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
  const blockfrostId = (process.env.BLOCKFROST_PROJECT_ID ?? "").trim();
  const demeterKey = (process.env.DEMETER_API_KEY ?? "").trim();

  const missing: string[] = [];
  if (!(network in NETWORK_IDS)) missing.push("CARDANO_NETWORK (one of preview|preprod|mainnet)");

  // The connection seam: a local devnet (INDEXER_URL) wins over a public provider.
  let provider: ProviderConfig = { kind: "blockfrost", projectId: blockfrostId };
  if (indexerUrl) {
    const adminUrl = (process.env.YACI_ADMIN_URL ?? "").trim();
    provider = { kind: "yaci", url: indexerUrl, adminUrl: adminUrl || undefined };
  } else if (demeterKey) {
    provider = {
      kind: "demeter",
      url: demeterUrl(network in NETWORK_IDS ? network : "preprod", demeterKey),
    };
  } else if (blockfrostId) {
    provider = { kind: "blockfrost", projectId: blockfrostId };
  } else {
    missing.push("DEMETER_API_KEY or BLOCKFROST_PROJECT_ID (or start a local devnet: INDEXER_URL)");
  }

  if (options.needsWallet !== false && !mnemonicRaw.trim() && !apiKey) {
    missing.push("MNEMONIC (or CASHIER_API_KEY, on a business's server)");
  }
  if (missing.length > 0) return { ok: false, missing };

  return {
    ok: true,
    env: {
      network,
      networkId: NETWORK_IDS[network],
      provider,
      mnemonic: mnemonicRaw.trim() ? mnemonicRaw.trim().split(/\s+/) : [],
      ...(apiKey ? { apiKey } : {}),
    },
  };
}

/** Construct the chain provider described by the resolved environment. */
export function createProvider(config: ProviderConfig): ChainProvider {
  if (config.kind === "yaci") {
    // Two-arg form wires up the faucet/topup admin API when available.
    return config.adminUrl
      ? new YaciProvider(config.url, config.adminUrl)
      : new YaciProvider(config.url);
  }
  // A project id selects Blockfrost itself; a URL selects Mesh's
  // custom-endpoint mode.
  return patient(
    new BlockfrostProvider(config.kind === "blockfrost" ? config.projectId : config.url),
  );
}

/**
 * Where a vault's deployment is persisted. It names public chain data (seed
 * UTxOs, key hashes, the terms a vault was created with), so committing it is
 * safe. It is per network, and a reset devnet needs a fresh vault.
 */
export const DEPLOYMENT_FILE = "vault.json";

export function loadDeployment(path = DEPLOYMENT_FILE): VaultDeployment | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as VaultDeployment;
}

export function saveDeployment(deployment: VaultDeployment, path = DEPLOYMENT_FILE): void {
  writeFileSync(path, `${JSON.stringify(deployment, null, 2)}\n`);
}

/**
 * Wire up a provider (devnet, Blockfrost or Demeter, per the environment) and a
 * MeshWallet: the one an API key stands for when CASHIER_API_KEY is set, else
 * the one behind MNEMONIC. The wallet is initialized and ready to use.
 */
export async function createWalletFromEnv(env: ChainEnv): Promise<{
  wallet: MeshWallet;
  provider: ChainProvider;
}> {
  // The wallet and the vault share this one provider object on purpose:
  // MeshWallet reads its UTxOs through the provider's shared cache (kept for
  // 10 s), and a submit clears that cache, so the next build sees the UTxOs
  // the last one spent as gone.
  const provider = createProvider(env.provider);
  if (env.apiKey) {
    return { wallet: await openApiKey({ apiKey: env.apiKey, networkId: env.networkId, provider }), provider };
  }
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await wallet.init();
  return { wallet, provider };
}

/**
 * On a local Yaci devnet, fund an address from the built-in faucet so a fresh
 * wallet has something to spend. No-op on a public network (use a funded
 * wallet there). Requires YACI_ADMIN_URL to have been published to ../.env by
 * the devnet's `just dev`.
 *
 * `ada` is the amount in **ADA** (Yaci's topup unit), not lovelace.
 */
export async function topupOnDevnet(
  provider: ChainProvider,
  address: string,
  ada: string,
): Promise<boolean> {
  if (provider instanceof YaciProvider) {
    await provider.addressTopup(address, ada);
    return true;
  }
  return false;
}

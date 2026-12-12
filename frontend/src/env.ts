import { BlockfrostProvider, type NetworkInput, YaciProvider } from "@meshsdk/core";
import { type ChainProvider, patient, resolveNetwork } from "cashier-off-chain";

// What the dev server tells the page about its surroundings (see
// ../vite.config.ts). The page never sees a provider key: it reads and submits
// through the server's /chain path.
declare const __CASHIER__: {
  network: "preview" | "preprod" | "mainnet";
  source: "devnet" | "blockfrost" | "demeter" | "none";
  feeAddress: string;
};

export const config = __CASHIER__;

/** A local devnet with a faucet, as opposed to a public network. */
export const isDevnet = config.source === "devnet";

/** Whether the page can reach a chain at all. */
export const hasChain = config.source !== "none";

export const networkName = isDevnet ? "local devnet" : config.network;

/** How often a screen reads the chain again while it is open: a devnet makes a block every second, a public network every 20 or so. */
export const POLL_MS = isDevnet ? 5_000 : 30_000;

/** How soon a list is read again when a reading left out something that is on screen (see ./steady). */
export const RECHECK_MS = isDevnet ? 2_000 : 6_000;

/** Test networks only: this prototype must never hold funds with value. */
export const networkId = 0 as const;

export type Chain = { provider: ChainProvider; network: NetworkInput };

let chain: Promise<Chain> | undefined;

/**
 * The one provider and network every wallet and vault in the page share. Mesh
 * caches a wallet's UTxOs per provider and clears that cache on submit, so
 * sharing it keeps one transaction from re-spending what the last one spent.
 */
export function getChain(): Promise<Chain> {
  chain ??= (async () => {
    const base = `${location.origin}/chain`;
    const provider: ChainProvider = isDevnet
      ? new YaciProvider(`${base}/`, `${location.origin}/devnet-admin`)
      : patient(new BlockfrostProvider(base));
    const network = await resolveNetwork(
      { network: config.network, provider: { kind: isDevnet ? "yaci" : config.source } },
      provider,
    );
    return { provider, network };
  })();
  return chain;
}

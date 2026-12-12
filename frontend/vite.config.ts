import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type ProxyOptions } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

// How the interface reaches the chain. The browser only ever talks to this
// server, at /chain, which forwards to whichever source the environment names.
// A provider key therefore stays on this machine and never reaches the page.
//
//   • INDEXER_URL set (a local devnet is running) → that devnet; no key needed.
//   • DEMETER_API_KEY set → Demeter's Blockfrost-compatible API.
//   • BLOCKFROST_PROJECT_ID set → Blockfrost.
//
// CARDANO_NETWORK and INDEXER_URL come from the project's shared ../.env; keys
// go in frontend/.env.local (see .env.example).

// The OTC Desk also asks, at /price, what one ADA is worth, to show how far
// each order is from the market. That goes to CoinMarketCap: with CMC_API_KEY
// set, with that key; without, through its keyless access. The hosted copy's
// api/price.js asks for the same thing: keep the two the same.

type Source = "devnet" | "blockfrost" | "demeter" | "none";

function priceProxy(env: Record<string, string>): Record<string, ProxyOptions> {
  const key = (env.CMC_API_KEY ?? "").trim();
  const quote = "/v3/cryptocurrency/quotes/latest?slug=cardano&convert=USD";
  return {
    "/price": {
      target: "https://pro-api.coinmarketcap.com",
      changeOrigin: true,
      headers: key ? { "X-CMC_PRO_API_KEY": key } : undefined,
      // One fixed request, whatever the page sends.
      rewrite: () => (key ? quote : `/public-api${quote}`),
    },
  };
}

const NETWORKS = ["preview", "preprod", "mainnet"];

function chainProxy(env: Record<string, string>): { source: Source; proxy: Record<string, ProxyOptions> } {
  const network = NETWORKS.includes(env.CARDANO_NETWORK ?? "") ? env.CARDANO_NETWORK! : "preprod";
  const indexer = (env.INDEXER_URL ?? "").trim();
  const blockfrost = (env.BLOCKFROST_PROJECT_ID ?? "").trim();
  const demeter = (env.DEMETER_API_KEY ?? "").trim();

  const forward = (url: string, headers?: Record<string, string>): ProxyOptions => {
    const target = new URL(url);
    const base = target.pathname.replace(/\/$/, "");
    return {
      target: target.origin,
      changeOrigin: true,
      headers,
      rewrite: (path) => base + path.replace(/^\/(chain|devnet-admin)/, ""),
    };
  };

  if (indexer) {
    const admin = (env.YACI_ADMIN_URL ?? "").trim() || "http://localhost:10000";
    return {
      source: "devnet",
      proxy: { "/chain": forward(indexer), "/devnet-admin": forward(admin) },
    };
  }
  if (demeter) {
    return {
      source: "demeter",
      proxy: {
        "/chain": forward(`https://${demeter}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`),
      },
    };
  }
  if (blockfrost) {
    return {
      source: "blockfrost",
      proxy: {
        "/chain": forward(`https://cardano-${network}.blockfrost.io/api/v0`, { project_id: blockfrost }),
      },
    };
  }
  return { source: "none", proxy: {} };
}

export default defineConfig(({ mode }) => {
  // The shared ../.env first, then this component's own files; the process
  // environment wins over both.
  const env = { ...loadEnv(mode, "..", ""), ...loadEnv(mode, ".", "") };
  const chain = chainProxy(env);
  const { source } = chain;
  const proxy = { ...chain.proxy, ...priceProxy(env) };
  const network = NETWORKS.includes(env.CARDANO_NETWORK ?? "") ? env.CARDANO_NETWORK! : "preprod";

  return {
    plugins: [react(), nodePolyfills()],
    resolve: {
      alias: {
        // The off-chain component, as the library its build produces.
        "cashier-off-chain": fileURLToPath(new URL("../off-chain/dist/index.js", import.meta.url)),
      },
      // One copy of each, shared with the off-chain library.
      dedupe: ["@meshsdk/core", "@contracts-library/meshjs"],
    },
    define: {
      __CASHIER__: JSON.stringify({
        network,
        source,
        feeAddress: (env.FEE_ADDRESS ?? "").trim(),
      }),
    },
    server: { port: 5173, strictPort: true, proxy, fs: { allow: [".."] } },
    preview: { port: 5173, strictPort: true, proxy },
    build: {
      target: "es2022",
      chunkSizeWarningLimit: 8000,
      // Some of Mesh's dependencies are CommonJS packages whose files require
      // each other in a circle (@harmoniclabs/cbor), and only work when loaded
      // in the order Node would load them. Keep that order in the bundle too.
      commonjsOptions: { strictRequires: true },
    },
    optimizeDeps: { esbuildOptions: { target: "es2022" } },
  };
});

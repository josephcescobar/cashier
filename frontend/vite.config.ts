import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type ProxyOptions } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

// How the interface reaches the chain. The browser only ever talks to this
// server, at /chain, which forwards to whichever source the environment names.
// A provider key therefore stays on this machine and never reaches the page.
//
//   • INDEXER_URL set (a local devnet is running) → that devnet; no key needed.
//   • BLOCKFROST_PROJECT_ID set → Blockfrost.
//   • DEMETER_API_KEY set → Demeter's Blockfrost-compatible API.
//
// CARDANO_NETWORK and INDEXER_URL come from the project's shared ../.env; keys
// go in frontend/.env.local (see .env.example).

type Source = "devnet" | "blockfrost" | "demeter" | "none";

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
  if (blockfrost) {
    return {
      source: "blockfrost",
      proxy: {
        "/chain": forward(`https://cardano-${network}.blockfrost.io/api/v0`, { project_id: blockfrost }),
      },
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
  return { source: "none", proxy: {} };
}

export default defineConfig(({ mode }) => {
  // The shared ../.env first, then this component's own files; the process
  // environment wins over both.
  const env = { ...loadEnv(mode, "..", ""), ...loadEnv(mode, ".", "") };
  const { source, proxy } = chainProxy(env);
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
    build: { target: "es2022", chunkSizeWarningLimit: 8000 },
    optimizeDeps: { esbuildOptions: { target: "es2022" } },
  };
});

import { describe, expect, it } from "vitest";

import { route } from "../api/chain.js";

// The hosted copy's /chain function (../api/chain.js): where it sends a
// request, and what it refuses. Nothing here reaches a network.

const demeter = { DEMETER_API_KEY: "key123" };
const get = (url) => new Request(url);
const post = (url) => new Request(url, { method: "POST", body: "00" });

describe("the hosted /chain function", () => {
  it("forwards a read to Demeter on preprod, keeping the query", () => {
    const to = route(get("https://site/api/chain?path=addresses/addr_test1x/utxos&page=2&count=100"), demeter);
    expect(to.url).toBe(
      "https://key123.cardano-preprod.blockfrost-m1.demeter.run/api/v0/addresses/addr_test1x/utxos?page=2&count=100",
    );
    expect(to.headers).toEqual({});
  });

  it("reads the path from the address when the host did not hand it over", () => {
    expect(route(get("https://site/chain/blocks/latest"), demeter).url).toBe(
      "https://key123.cardano-preprod.blockfrost-m1.demeter.run/api/v0/blocks/latest",
    );
  });

  it("uses Blockfrost when that is the key it has", () => {
    const to = route(get("https://site/api/chain?path=blocks/latest"), { BLOCKFROST_PROJECT_ID: "preprodabc" });
    expect(to.url).toBe("https://cardano-preprod.blockfrost.io/api/v0/blocks/latest");
    expect(to.headers).toEqual({ project_id: "preprodabc" });
  });

  it("never forwards to mainnet", () => {
    const to = route(get("https://site/api/chain?path=blocks/latest"), { ...demeter, CARDANO_NETWORK: "mainnet" });
    expect(to.url).toContain(".cardano-preprod.");
  });

  it("says so when the host has no key", async () => {
    const { refusal } = route(get("https://site/api/chain?path=blocks/latest"), {});
    expect(refusal.status).toBe(503);
    expect((await refusal.json()).message).toMatch(/No provider key/);
  });

  it("refuses what is not a provider path", () => {
    for (const path of ["", "../x", "blocks/../../x", "a//b", "https://evil.example/x", "blocks/latest%00"]) {
      const { refusal } = route(get(`https://site/api/chain?path=${encodeURIComponent(path)}`), demeter);
      expect(refusal?.status, path).toBe(400);
    }
  });

  it("forwards reads of the chain, and nothing else the provider offers", () => {
    for (const path of ["txs/abc/utxos", "accounts/stake_test1x/addresses", "metadata/txs/labels/61212", "epochs/latest/parameters"]) {
      expect(route(get(`https://site/api/chain?path=${path}`), demeter).url, path).toContain(`/api/v0/${path}`);
    }
    for (const path of ["metrics", "metrics/endpoints", "health", "ipfs/gateway/abc", "tx/submit", "utils/txs/evaluate"]) {
      expect(route(get(`https://site/api/chain?path=${path}`), demeter).refusal?.status, path).toBe(403);
    }
  });

  it("lets only transactions be sent", () => {
    expect(route(post("https://site/api/chain?path=tx/submit"), demeter).url).toMatch(/\/tx\/submit$/);
    expect(route(post("https://site/api/chain?path=utils/txs/evaluate/utxos"), demeter).url).toMatch(
      /\/utils\/txs\/evaluate\/utxos$/,
    );
    expect(route(post("https://site/api/chain?path=blocks/latest"), demeter).refusal.status).toBe(405);
  });
});

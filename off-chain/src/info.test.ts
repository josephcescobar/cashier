import { describe, expect, it } from "vitest";

import { paymentKeyHash, type Pool, type Terms, type VaultDeployment, type VaultState } from "./cashier.js";
import { apiKeyFor, newApiKey, parseApiKey } from "./chain.js";
import { summarizeVault } from "./info.js";
import { encodeVaultRecord, findVaultBySeed, VAULT_RECORD_LABEL } from "./registry.js";

const settings = { seedUtxo: { txHash: "aa".repeat(32), outputIndex: 1 }, authKeyHash: "bb".repeat(28), applyDelay: 60_000 };
const deployment: VaultDeployment = {
  seedUtxo: { txHash: "cc".repeat(32), outputIndex: 2 },
  keys: { ...settings, applyDelay: 0 },
  terms: settings,
  stable: { policyId: "dd".repeat(28), name: "745553444378" },
  creatorKeyHash: "bb".repeat(28),
  closingPeriod: 60_000,
  feeAddress: "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp",
  payFeeBps: 100,
  placeFee: 0,
  feeSendFloor: 25_000_000,
  contract: 2,
  refs: { cashier: { txHash: "ee".repeat(32), outputIndex: 0 }, wallet: { txHash: "ee".repeat(32), outputIndex: 1 } },
  units: { stableDecimals: 6, pointDecimals: 2 },
};
// 10 points are worth 1; the largest claim is 25 while 2,500 or less is available.
const terms: Terms = {
  rateNum: 1_000_000n,
  rateDen: 1_000n,
  lowBalanceLevel: 2_500_000_000n,
  maxClaimAtLow: 25_000_000n,
  claimsPerCycle: 1n,
  cycleDays: 7n,
};
const state: VaultState = {
  nextTicket: 3n,
  nextToServe: 1n,
  waitingTotal: 150_500_000n,
  feesOwed: 1_000_000n,
  paused: false,
  closingSince: null,
};
const pool = (over: Partial<VaultState> = {}): Pool =>
  ({ utxo: {}, state: { ...state, ...over }, balance: 10_000_000_000n, available: 9_848_500_000n }) as unknown as Pool;
const tickets = [{ ticket: { status: "waiting" } }, { ticket: { status: "cancelled" } }, { ticket: { status: "waiting" } }] as never;

describe("a vault's figures", () => {
  it("are the four the interface shows, written as people write them", () => {
    const info = summarizeVault(deployment, { pool: pool(), terms, tickets }, 1_000, "Rewards");
    expect(info).toEqual({
      name: "Rewards",
      token: "tUSDCx",
      vaultBalance: "10000",
      available: "9848.5",
      // Above the low balance level the limit is the same share of what is available: 1%.
      maxUsdPerClaim: "98.485",
      claimsOnQueue: 2,
      claimsOnQueueTotal: "150.5",
      status: "open",
      acceptingClaims: true,
      decimals: 6,
      readAt: new Date(1_000).toISOString(),
    });
    expect(() => JSON.stringify(info)).not.toThrow();
  });

  it("say when no claim can be placed", () => {
    const paused = summarizeVault(deployment, { pool: pool({ paused: true }), terms, tickets }, 1_000);
    expect([paused.status, paused.acceptingClaims]).toEqual(["paused", false]);
    const ended = summarizeVault(deployment, { pool: pool({ closingSince: 0n }), terms, tickets }, 60_000);
    expect([ended.status, ended.acceptingClaims, ended.maxUsdPerClaim]).toEqual(["closing", false, "0"]);
  });
});

describe("an API key", () => {
  const key = newApiKey();

  it("names its vault, and still reads without one", () => {
    const full = apiKeyFor(key, deployment.seedUtxo);
    expect(parseApiKey(full)).toEqual({ key, vault: deployment.seedUtxo });
    expect(parseApiKey(` ${key}\n`)).toEqual({ key, vault: null });
    // Naming another vault replaces the one named.
    expect(parseApiKey(apiKeyFor(full, { txHash: "ab".repeat(32), outputIndex: 0 })).vault?.outputIndex).toBe(0);
  });

  it("is refused when it is not one", () => {
    expect(() => parseApiKey("hello")).toThrow("not a Cashier API key");
    expect(() => parseApiKey(`${key}.zz.0`)).toThrow("not a Cashier API key");
  });
});

describe("finding a vault from its seed", () => {
  const record = encodeVaultRecord({ name: "Rewards", deployment });
  const creatorAddress = "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp";
  const notFound = () => {
    throw JSON.stringify({ status: 404 });
  };
  const chainOf = (get: (url: string) => unknown) =>
    ({ provider: { get: async (url: string) => get(url) }, network: "preprod" }) as never;

  it("reads the record in the transaction that spent the seed", async () => {
    const found = await findVaultBySeed(
      chainOf((url) => {
        if (url === `txs/${deployment.seedUtxo.txHash}/utxos`) {
          return { outputs: [{ output_index: 0 }, { output_index: 2, consumed_by_tx: "f1".repeat(32) }] };
        }
        if (url === `txs/${"f1".repeat(32)}/metadata`) return [{ label: String(VAULT_RECORD_LABEL), json_metadata: record }];
        return notFound();
      }),
      deployment.seedUtxo,
    );
    expect(found).toEqual({ name: "Rewards", deployment, txHash: "f1".repeat(32) });
  });

  // A vault recorded after its creation: the seed's spender carries no record.
  const later = (json: unknown) => (url: string) => {
    if (url === `txs/${deployment.seedUtxo.txHash}/utxos`) return { outputs: [{ output_index: 2, consumed_by_tx: "f1".repeat(32) }] };
    if (url.startsWith("metadata/txs/labels/")) return [{ tx_hash: "f2".repeat(32), json_metadata: json }];
    if (url === `txs/${"f2".repeat(32)}/utxos`) return { inputs: [{ address: creatorAddress }] };
    return notFound();
  };

  it("finds a vault recorded later, when its creator paid for the record", async () => {
    const mine = { ...deployment, creatorKeyHash: paymentKeyHash(creatorAddress) };
    const found = await findVaultBySeed(chainOf(later(encodeVaultRecord({ name: "Rewards", deployment: mine }))), mine.seedUtxo);
    expect(found).toEqual({ name: "Rewards", deployment: mine, txHash: "f2".repeat(32) });
  });

  it("does not believe a later record somebody else paid for", async () => {
    expect(await findVaultBySeed(chainOf(later(record)), deployment.seedUtxo)).toBeNull();
  });

  it("is null for a vault with no record", async () => {
    expect(await findVaultBySeed(chainOf(notFound), deployment.seedUtxo)).toBeNull();
  });
});

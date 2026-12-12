import { describe, expect, it } from "vitest";

import type { VaultDeployment } from "./cashier.js";
import { decodeVaultRecord, encodeVaultRecord, findVaults, isNotFound, paidBy, vaultRecordPart } from "./registry.js";

const record = { seedUtxo: { txHash: "aa".repeat(32), outputIndex: 1 }, authKeyHash: "bb".repeat(28), applyDelay: 60_000 };
const deployment: VaultDeployment = {
  seedUtxo: { txHash: "cc".repeat(32), outputIndex: 0 },
  keys: { ...record, applyDelay: 0 },
  terms: record,
  stable: { policyId: "dd".repeat(28), name: "745553444378" },
  creatorKeyHash: "bb".repeat(28),
  closingPeriod: 60_000,
  feeAddress: "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp",
  payFeeBps: 100,
  placeFee: 0,
  feeSendFloor: 25_000_000,
  contract: 2,
  refs: {
    cashier: { txHash: "ee".repeat(32), outputIndex: 0 },
    wallet: { txHash: "ee".repeat(32), outputIndex: 1 },
  },
  units: { stableDecimals: 6, pointDecimals: 2 },
};

describe("vault records", () => {
  it("round-trip a vault, with a name that is not plain ASCII", () => {
    const vault = { name: "Café “Rewards”", deployment };
    expect(decodeVaultRecord(encodeVaultRecord(vault))).toEqual(vault);
  });

  it("keep every metadata string within 64 bytes and name the creator", () => {
    const value = encodeVaultRecord({ name: "A".repeat(300), deployment });
    expect(value.creator).toBe(deployment.creatorKeyHash);
    for (const piece of value.vault) expect(new TextEncoder().encode(piece).length).toBeLessThanOrEqual(64);
    expect(() => vaultRecordPart({ name: "A", deployment })).not.toThrow();
  });

  it("refuse a record whose named creator is not the vault's", () => {
    const value = { ...encodeVaultRecord({ name: "A", deployment }), creator: "ff".repeat(28) };
    expect(decodeVaultRecord(value)).toBeNull();
  });

  it("refuse what is not a record", () => {
    expect(decodeVaultRecord(null)).toBeNull();
    expect(decodeVaultRecord({ v: 1, creator: "bb", vault: ["!!"] })).toBeNull();
    expect(decodeVaultRecord({ v: 2, creator: "bb", vault: [] })).toBeNull();
  });
});

// A record is believed when its creator signed the transaction that carries
// it. A provider lists a transaction's reference inputs beside the ones it
// spends, and a reference input needs no signature.
describe("who paid for a record", () => {
  const CREATOR =
    "addr_test1qr2ha8jjvqvtnpzg6tn26mr3430teh730jh9cwqex0a6d40ksknpvvzn2patw6hekf73pr08evsy47k6gsfhqekrcq8qq9e58g";
  const SOMEONE =
    "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp";
  const creator = "d57e9e526018b98448d2e6ad6c71ac5ebcdfd17cae5c381933fba6d5";
  const tx = "ab".repeat(32);
  type In = { address: string; reference?: boolean; collateral?: boolean };
  const chainOf = (inputs: In[], entries: unknown[] = []) =>
    ({
      network: "preprod",
      provider: {
        get: async (url: string) => {
          if (url.startsWith("metadata/txs/labels/")) return url.includes("page=1") ? entries : [];
          if (url === `txs/${tx}/utxos`) return { inputs };
          throw JSON.stringify({ status: 404 });
        },
      },
    }) as never;

  it("is the key of an input the transaction spends", async () => {
    expect(await paidBy(chainOf([{ address: SOMEONE }, { address: CREATOR }]), tx, creator)).toBe(true);
    expect(await paidBy(chainOf([{ address: SOMEONE }]), tx, creator)).toBe(false);
  });

  it("is not the key of an input the transaction only reads", async () => {
    const inputs = [{ address: SOMEONE }, { address: CREATOR, reference: true }];
    expect(await paidBy(chainOf(inputs), tx, creator)).toBe(false);
  });

  it("so a vault cannot be put in a wallet's list by naming one of its UTxOs as a reference", async () => {
    const mine = { ...deployment, creatorKeyHash: creator, keys: { ...deployment.keys, authKeyHash: creator } };
    const entries = [{ tx_hash: tx, json_metadata: encodeVaultRecord({ name: "Not yours", deployment: mine }) }];
    const forged = chainOf([{ address: SOMEONE }, { address: CREATOR, reference: true }], entries);
    expect(await findVaults(forged, creator)).toEqual([]);
    const real = chainOf([{ address: CREATOR }], entries);
    expect((await findVaults(real, creator)).map((v) => v.name)).toEqual(["Not yours"]);
  });
});

describe("provider errors", () => {
  it("know a 404, as Mesh's providers throw it", () => {
    expect(isNotFound(JSON.stringify({ data: {}, headers: {}, status: 404 }))).toBe(true);
    expect(isNotFound({ status: 404 })).toBe(true);
    expect(isNotFound(JSON.stringify({ status: 500 }))).toBe(false);
    expect(isNotFound(new Error("x"))).toBe(false);
  });
});

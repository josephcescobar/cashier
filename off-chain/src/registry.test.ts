import { describe, expect, it } from "vitest";

import type { VaultDeployment } from "./cashier.js";
import { decodeVaultRecord, encodeVaultRecord, isNotFound, vaultRecordPart } from "./registry.js";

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

describe("provider errors", () => {
  it("know a 404, as Mesh's providers throw it", () => {
    expect(isNotFound(JSON.stringify({ data: {}, headers: {}, status: 404 }))).toBe(true);
    expect(isNotFound({ status: 404 })).toBe(true);
    expect(isNotFound(JSON.stringify({ status: 500 }))).toBe(false);
    expect(isNotFound(new Error("x"))).toBe(false);
  });
});

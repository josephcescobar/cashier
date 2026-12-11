import type { VaultDeployment } from "cashier-off-chain";
import { describe, expect, it } from "vitest";

import { CASHIER_FEE_ADDRESS, paysServiceFee, SERVICE_FEE_BPS, serviceFee } from "./fees";
import { amount, duration, percent, short, tokenLabel, untilText } from "./format";
import { createdBy, parseVaultCode, vaultCode } from "./storage";

const record = { seedUtxo: { txHash: "aa".repeat(32), outputIndex: 1 }, authKeyHash: "bb".repeat(28), applyDelay: 60_000 };
const deployment: VaultDeployment = {
  seedUtxo: { txHash: "cc".repeat(32), outputIndex: 0 },
  keys: { ...record, applyDelay: 0 },
  terms: record,
  stable: { policyId: "dd".repeat(28), name: "74555344" },
  creatorKeyHash: "bb".repeat(28),
  closingPeriod: 60_000,
  feeAddress: "addr_test1example",
  payFeeBps: 100,
  placeFee: 0,
  refs: {
    cashier: { txHash: "ee".repeat(32), outputIndex: 0 },
    wallet: { txHash: "ee".repeat(32), outputIndex: 1 },
  },
};

describe("vault codes", () => {
  it("round-trip a vault, with a name that is not plain ASCII", () => {
    const vault = { name: "Café “Rewards”", deployment };
    expect(parseVaultCode(vaultCode(vault))).toEqual(vault);
  });

  it("accept the deployment as plain JSON too", () => {
    expect(parseVaultCode(JSON.stringify({ name: "A", deployment })).deployment).toEqual(deployment);
  });

  it("accept a deployment on its own, as the command-line tool saves it", () => {
    expect(parseVaultCode(JSON.stringify(deployment))).toEqual({ name: "Shared vault", deployment });
  });

  it("leave out what only this browser keeps about a vault", () => {
    const closed = { at: 1, claims: 2, poolAddress: "addr_test1…" };
    expect(parseVaultCode(vaultCode({ name: "A", deployment, closed }))).toEqual({ name: "A", deployment });
  });

  it("refuse text that is not a vault", () => {
    expect(() => parseVaultCode("hello")).toThrow("not a vault code");
  });

  it("refuse a vault whose scripts were never published", () => {
    const { refs: _refs, ...unfinished } = deployment;
    expect(() => parseVaultCode(JSON.stringify({ name: "A", deployment: unfinished }))).toThrow("incomplete");
  });
});

describe("whose vault", () => {
  it("is the wallet's that created it, and nobody's while no wallet is connected", () => {
    const vault = { name: "A", deployment };
    expect(createdBy(vault, "bb".repeat(28))).toBe(true);
    expect(createdBy(vault, "ff".repeat(28))).toBe(false);
    expect(createdBy(vault, null)).toBe(false);
  });
});

describe("formatting", () => {
  it("shows amounts, shares and identifiers", () => {
    expect(amount(1234567n)).toBe("1,234,567");
    expect(percent(100)).toBe("1%");
    expect(percent(25)).toBe("0.25%");
    expect(short("abcdefghijklmnopqrstuvwxyz", 4)).toBe("abcd…wxyz");
    expect(short("short")).toBe("short");
  });

  it("names a token by its text when it has one", () => {
    expect(tokenLabel("74555344")).toBe("tUSD");
    expect(tokenLabel("00ff")).toBe("00ff");
    expect(tokenLabel("")).toBe("tokens");
  });

  it("describes lengths of time", () => {
    expect(duration(60_000)).toBe("1 minute");
    expect(duration(7 * 24 * 60 * 60 * 1000)).toBe("7 days");
    expect(duration(0)).toBe("no time");
    expect(untilText(2_000, 1_000)).toBe("1 second");
    expect(untilText(1_000, 2_000)).toBeNull();
  });
});

describe("service fee", () => {
  it("is Cashier's rate and address unless this copy of the page names another address", () => {
    expect(serviceFee.payFeeBps).toBe(SERVICE_FEE_BPS);
    expect(serviceFee.address.startsWith("addr_test1")).toBe(true);
    expect(CASHIER_FEE_ADDRESS.startsWith("addr_test1")).toBe(true);
  });

  it("is paid only by a vault with both that rate and that address", () => {
    const standard = { feeAddress: serviceFee.address, payFeeBps: serviceFee.payFeeBps };
    expect(paysServiceFee(standard)).toBe(true);
    expect(paysServiceFee({ ...standard, payFeeBps: 0 })).toBe(false);
    expect(paysServiceFee({ ...standard, feeAddress: "addr_test1other" })).toBe(false);
  });
});

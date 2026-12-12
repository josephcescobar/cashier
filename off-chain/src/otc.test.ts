import { describe, expect, it } from "vitest";

import { demoToken } from "./cashier.js";
import {
  deskScript,
  feeBps,
  fillTerms,
  hasDeskValidator,
  MIN_NOTIONAL,
  notionalOf,
  type Offer,
  offerToData,
  otcFee,
  pricePerAda,
} from "./otc.js";

// Unit tests of the OTC Desk's arithmetic. It mirrors on-chain/lib/otc/rules.ak,
// and the fee cases are the same as in the validator's tests.

const USD = 1_000_000n;
const ADA = 1_000_000n;

const sellAda: Offer = {
  maker: "addr_test1qpcrq9lzumkzvur6e5f80r0e799lhwrwkdh5c0ujxfmve7gaunwmvk88vl86dtfdqctutus2k37sjtrjkfh2k69fgwsq5tq74u",
  side: "sellAda",
  give: 50_000n * ADA,
  ask: 25_000n * USD,
  taker: null,
  expiresAt: null,
};

describe("fees", () => {
  it("are 25 bps below $100,000", () => {
    expect(feeBps(99_999n * USD)).toBe(25);
    expect(otcFee(25_000n * USD)).toBe(62_500_000n);
  });

  it("are 15 bps from $100,000", () => {
    expect(feeBps(100_000n * USD)).toBe(15);
    expect(otcFee(100_000n * USD)).toBe(150_000_000n);
  });

  it("are 10 bps from $1,000,000", () => {
    expect(feeBps(1_000_000n * USD)).toBe(10);
    expect(otcFee(1_000_000n * USD)).toBe(1_000_000_000n);
  });

  it("round down", () => {
    expect(otcFee(399n)).toBe(0n);
    expect(otcFee(400n)).toBe(1n);
  });
});

describe("a trade", () => {
  it("is worth its stablecoin side", () => {
    expect(notionalOf(sellAda)).toBe(25_000n * USD);
    expect(notionalOf({ side: "sellStable", give: 25_000n * USD, ask: 50_000n * ADA })).toBe(25_000n * USD);
  });

  it("starts at the desk minimum of $25,000", () => {
    expect(MIN_NOTIONAL).toBe(25_000n * USD);
  });

  it("has a price per ADA", () => {
    expect(pricePerAda(sellAda)).toBe(0.5);
  });

  it("has the taker pay the fee on top when buying ADA", () => {
    expect(fillTerms(sellAda)).toEqual({ fee: 62_500_000n, pays: 25_062_500_000n, gets: 50_000n * ADA });
  });

  it("has the taker pay the fee out of what they get when buying the stablecoin", () => {
    const terms = fillTerms({ side: "sellStable", give: 25_000n * USD, ask: 50_000n * ADA });
    expect(terms).toEqual({ fee: 62_500_000n, pays: 50_000n * ADA, gets: 24_937_500_000n });
  });
});

describe("offer data", () => {
  it("encodes every field, options included", () => {
    const data = offerToData({ ...sellAda, taker: "ab".repeat(28), expiresAt: 1_000 }) as {
      alternative: number;
      fields: unknown[];
    };
    expect(data.alternative).toBe(0);
    expect(data.fields).toHaveLength(6);
  });
});

describe.skipIf(!hasDeskValidator())("the desk script", () => {
  it("has a testnet address that depends on the stablecoin", () => {
    const feeAddress = sellAda.maker;
    const one = deskScript({ stable: demoToken(), feeAddress }, 0);
    const other = deskScript({ stable: { policyId: demoToken().policyId, name: "00" }, feeAddress }, 0);
    expect(one.address.startsWith("addr_test1")).toBe(true);
    expect(one.hash).not.toBe(other.hash);
  });
});

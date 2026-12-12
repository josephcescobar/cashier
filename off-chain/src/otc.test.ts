import { describe, expect, it } from "vitest";

import { demoToken } from "./cashier.js";
import {
  deskScript,
  feeBps,
  fillTerms,
  hasDeskValidator,
  makerHalf,
  makerPrepaid,
  MIN_NOTIONAL,
  notionalOf,
  type Offer,
  offerToData,
  otcDatum,
  otcFee,
  platformCut,
  pricePerAda,
  REVIEW_WINDOW_MS,
  takerContribution,
  takerHalf,
  witnessFee,
} from "./otc.js";

// Unit tests of the OTC Desk's arithmetic. It mirrors on-chain/lib/otc/rules.ak,
// and the fee cases are the same as in the validator's tests.

const USD = 1_000_000n;
const ADA = 1_000_000n;

const ADDRESS =
  "addr_test1qpcrq9lzumkzvur6e5f80r0e799lhwrwkdh5c0ujxfmve7gaunwmvk88vl86dtfdqctutus2k37sjtrjkfh2k69fgwsq5tq74u";

const sellAda: Offer = {
  maker: ADDRESS,
  side: "sellAda",
  give: 50_000n * ADA,
  ask: 25_000n * USD,
  taker: null,
  expiresAt: null,
  witness: null,
};

const sellStable: Offer = { ...sellAda, side: "sellStable", give: 25_000n * USD, ask: 50_000n * ADA };

describe("desk fees", () => {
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

describe("witness fees", () => {
  it("have a $100 minimum", () => {
    expect(witnessFee(25_000n * USD)).toBe(100n * USD);
  });

  it("are 0.10% above it", () => {
    expect(witnessFee(200_000n * USD)).toBe(200n * USD);
  });

  it("split in halves between the parties, and 80/20 between the witness and the platform", () => {
    const fee = witnessFee(25_000n * USD);
    expect(makerHalf(fee) + takerHalf(fee)).toBe(fee);
    expect(platformCut(fee)).toBe(20n * USD);
  });

  it("give the witness 96 hours", () => {
    expect(REVIEW_WINDOW_MS).toBe(345_600_000);
  });
});

describe("a trade", () => {
  it("is worth its stablecoin side", () => {
    expect(notionalOf(sellAda)).toBe(25_000n * USD);
    expect(notionalOf(sellStable)).toBe(25_000n * USD);
  });

  it("starts at the desk minimum of $25,000", () => {
    expect(MIN_NOTIONAL).toBe(25_000n * USD);
  });

  it("has a price per ADA", () => {
    expect(pricePerAda(sellAda)).toBe(0.5);
  });

  it("has the taker pay the fee on top when buying ADA", () => {
    const terms = fillTerms(sellAda);
    expect(terms.fee).toBe(62_500_000n);
    expect(terms.pays).toBe(25_062_500_000n);
    expect(terms.gets).toBe(50_000n * ADA);
    expect(terms.makerGets).toBe(25_000n * USD);
  });

  it("has the taker pay the fee out of what they get when buying the stablecoin", () => {
    const terms = fillTerms(sellStable);
    expect(terms.pays).toBe(50_000n * ADA);
    expect(terms.gets).toBe(24_937_500_000n);
  });

  it("with a witness, splits the witness fee between both parties", () => {
    const terms = fillTerms({ ...sellAda, witness: ADDRESS });
    expect(terms.witnessFee).toBe(100n * USD);
    expect(terms.pays).toBe(25_000n * USD + 62_500_000n + 50n * USD);
    expect(terms.makerGets).toBe(25_000n * USD - 50n * USD);
    expect(takerContribution({ ...sellAda, witness: ADDRESS })).toBe(terms.pays);
  });

  it("with a witness, has a maker selling the stablecoin lock their half up front", () => {
    expect(makerPrepaid({ ...sellStable, witness: ADDRESS })).toBe(50n * USD);
    expect(makerPrepaid(sellStable)).toBe(0n);
    expect(makerPrepaid({ ...sellAda, witness: ADDRESS })).toBe(0n);
  });
});

describe("desk data", () => {
  it("encodes every field of an offer, options included", () => {
    const data = offerToData({ ...sellAda, taker: "ab".repeat(28), expiresAt: 1_000, witness: ADDRESS }) as {
      alternative: number;
      fields: unknown[];
    };
    expect(data.alternative).toBe(0);
    expect(data.fields).toHaveLength(7);
  });

  it("wraps an offer and an escrow in the desk datum", () => {
    expect((otcDatum.offer(sellAda) as { alternative: number }).alternative).toBe(0);
    const escrow = otcDatum.escrow({
      offer: { ...sellAda, witness: ADDRESS },
      offerRef: { txHash: "00".repeat(32), outputIndex: 0 },
      taker: ADDRESS,
      deposit: 50_000n * ADA,
      deadline: 1_000 + REVIEW_WINDOW_MS,
    }) as { alternative: number };
    expect(escrow.alternative).toBe(1);
  });
});

describe.skipIf(!hasDeskValidator())("the desk script", () => {
  it("has a testnet address that depends on the stablecoin", () => {
    const one = deskScript({ stable: demoToken(), feeAddress: ADDRESS }, 0);
    const other = deskScript({ stable: { policyId: demoToken().policyId, name: "00" }, feeAddress: ADDRESS }, 0);
    expect(one.address.startsWith("addr_test1")).toBe(true);
    expect(one.hash).not.toBe(other.hash);
  });
});

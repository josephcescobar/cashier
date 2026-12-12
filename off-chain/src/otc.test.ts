import { describe, expect, it } from "vitest";

import { demoToken, TX_TTL_MS } from "./cashier.js";
import {
  ACCEPT_RANGE_MS,
  deskConfigToData,
  deskScript,
  feeBps,
  fillTerms,
  priceAgainstMarket,
  takerEdge,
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
  priceOf,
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

const sellBase: Offer = {
  maker: ADDRESS,
  side: "sellBase",
  give: 50_000n * ADA,
  ask: 25_000n * USD,
  taker: null,
  expiresAt: null,
  witness: null,
};

const sellStable: Offer = { ...sellBase, side: "sellStable", give: 25_000n * USD, ask: 50_000n * ADA };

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

  it("accept within the range the contract allows", () => {
    // `accept_range` in the rules: the review window starts no more than this before the acceptance lands.
    expect(ACCEPT_RANGE_MS).toBe(1_800_000);
    expect(TX_TTL_MS).toBeLessThanOrEqual(ACCEPT_RANGE_MS);
  });
});

describe("a trade", () => {
  it("is worth its stablecoin side", () => {
    expect(notionalOf(sellBase)).toBe(25_000n * USD);
    expect(notionalOf(sellStable)).toBe(25_000n * USD);
  });

  it("starts at the desk minimum of $10,000", () => {
    expect(MIN_NOTIONAL).toBe(10_000n * USD);
  });

  it("has a price per unit of the base asset", () => {
    expect(priceOf(sellBase)).toBe(0.5);
  });

  it("has the taker pay the fee on top when buying ADA", () => {
    const terms = fillTerms(sellBase);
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

  it("says how far from the market a trade is for whoever takes it, fees included", () => {
    // 50,000 ADA for $25,000 is $0.50 an ADA. With ADA at $0.50 the taker is behind by the fee alone.
    expect(takerEdge(sellBase, 500_000n)).toBeCloseTo(-62.5 / 25_062.5, 6);
    // With ADA at $0.55 the same order is a bargain: $27,500 of ADA for $25,062.50.
    expect(takerEdge(sellBase, 550_000n)).toBeCloseTo((27_500 - 25_062.5) / 25_062.5, 6);
    // With ADA at $0.45 it is dear.
    expect(takerEdge(sellBase, 450_000n)!).toBeLessThan(-0.1);
    // The other way round: the taker pays 50,000 ADA and gets $24,937.50.
    expect(takerEdge(sellStable, 500_000n)).toBeCloseTo(-0.0025, 6);
    expect(takerEdge(sellStable, 450_000n)).toBeCloseTo((24_937.5 - 22_500) / 22_500, 6);
    // Two stablecoins trade one for one, so an order at 1.0000 is behind by the fee, in either coin.
    const swap = { side: "sellBase" as const, give: 25_000n * USD, ask: 25_000n * USD, witness: null };
    expect(takerEdge(swap, 1_000_000n)).toBeCloseTo(-62.5 / 25_062.5, 6);
    expect(takerEdge(swap, 1_000_000n, "base")).toBeCloseTo(-0.0025, 6);
  });

  it("prices an offer a given distance from the market, whichever side it sells", () => {
    // ADA at $0.1252. Selling ADA 5% below its value is a price 5% lower.
    expect(priceAgainstMarket("sellBase", 125_200n, -500)).toBe(118_940n);
    expect(priceAgainstMarket("sellBase", 125_200n, 500)).toBe(131_460n);
    // Selling a stablecoin 5% below its value asks for less ADA per coin: a higher price for ADA.
    expect(priceAgainstMarket("sellStable", 125_200n, -500)).toBe(131_789n);
    expect(priceAgainstMarket("sellStable", 125_200n, 500)).toBe(119_238n);
    expect(priceAgainstMarket("sellBase", 125_200n, 0)).toBe(125_200n);
    // Nothing sells 100% below its value.
    expect(priceAgainstMarket("sellBase", 125_200n, -10_000)).toBeNull();
    expect(priceAgainstMarket("sellStable", 125_200n, -10_000)).toBeNull();

    // Whoever takes an offer priced 5% below the market is 5% ahead, less the desk fee.
    const give = 10_000n * USD;
    const price = priceAgainstMarket("sellStable", 125_200n, -500)!;
    const offer = { side: "sellStable" as const, give, ask: (give * 1_000_000n) / price, witness: null };
    expect(takerEdge(offer, 125_200n)!).toBeCloseTo(9_975 / 9_500 - 1, 4);
    const selling = { side: "sellBase" as const, give: 80_000n * ADA, ask: (80_000n * ADA * 118_940n) / 1_000_000n, witness: null };
    expect(takerEdge(selling, 125_200n)!).toBeCloseTo((80_000 * 0.1252) / (80_000 * 0.11894 * 1.0025) - 1, 4);
  });

  it("can have the fee in the base coin instead, on a desk that trades two stablecoins", () => {
    // Selling the base: the taker pays the price alone and gets the base less the fee.
    const selling = fillTerms(sellBase, "base");
    expect(selling.feeIn).toBe("base");
    expect(selling.pays).toBe(sellBase.ask);
    expect(selling.gets).toBe(sellBase.give - 62_500_000n);
    // Buying the base: the taker pays the fee on top, in the base, and gets the stablecoin whole.
    const buying = fillTerms(sellStable, "base");
    expect(buying.pays).toBe(sellStable.ask + 62_500_000n);
    expect(buying.gets).toBe(sellStable.give);
    // The maker is paid the same either way.
    expect(selling.makerGets).toBe(fillTerms(sellBase).makerGets);
    expect(buying.makerGets).toBe(fillTerms(sellStable).makerGets);
  });

  it("keeps a witnessed trade's fees in the stablecoin", () => {
    const terms = fillTerms({ ...sellBase, witness: ADDRESS }, "base");
    expect(terms.feeIn).toBe("stable");
    expect(terms.pays).toBe(fillTerms({ ...sellBase, witness: ADDRESS }).pays);
  });

  it("with a witness, splits the witness fee between both parties", () => {
    const terms = fillTerms({ ...sellBase, witness: ADDRESS });
    expect(terms.witnessFee).toBe(100n * USD);
    expect(terms.pays).toBe(25_000n * USD + 62_500_000n + 50n * USD);
    expect(terms.makerGets).toBe(25_000n * USD - 50n * USD);
    expect(takerContribution({ ...sellBase, witness: ADDRESS })).toBe(terms.pays);
  });

  it("with a witness, has a maker selling the stablecoin lock their half up front", () => {
    expect(makerPrepaid({ ...sellStable, witness: ADDRESS })).toBe(50n * USD);
    expect(makerPrepaid(sellStable)).toBe(0n);
    expect(makerPrepaid({ ...sellBase, witness: ADDRESS })).toBe(0n);
  });
});

describe("desk data", () => {
  it("encodes every field of an offer, options included", () => {
    const data = offerToData({ ...sellBase, taker: "ab".repeat(28), expiresAt: 1_000, witness: ADDRESS }) as {
      alternative: number;
      fields: unknown[];
    };
    expect(data.alternative).toBe(0);
    expect(data.fields).toHaveLength(7);
  });

  it("wraps an offer and an escrow in the desk datum", () => {
    expect((otcDatum.offer(sellBase) as { alternative: number }).alternative).toBe(0);
    const escrow = otcDatum.escrow({
      offer: { ...sellBase, witness: ADDRESS },
      offerRef: { txHash: "00".repeat(32), outputIndex: 0 },
      taker: ADDRESS,
      deposit: 50_000n * ADA,
      deadline: 1_000 + REVIEW_WINDOW_MS,
    }) as { alternative: number };
    expect(escrow.alternative).toBe(1);
  });
});

describe("a desk's pair", () => {
  it("is ADA, or another stablecoin, against the desk's stablecoin", () => {
    const ada = deskConfigToData({ base: "ada", stable: demoToken(), feeAddress: ADDRESS }) as {
      fields: { alternative: number; fields: unknown[] }[];
    };
    expect(ada.fields).toHaveLength(4);
    expect(ada.fields[0]).toMatchObject({ alternative: 0, fields: [] });
    const coins = deskConfigToData({ base: demoToken("tUSDM"), stable: demoToken(), feeAddress: ADDRESS }) as typeof ada;
    expect(coins.fields[0]).toMatchObject({
      alternative: 1,
      fields: [demoToken("tUSDM").policyId, demoToken("tUSDM").name],
    });
  });

  it("names both demo stablecoins under one policy", () => {
    expect(demoToken().policyId).toBe(demoToken("tUSDM").policyId);
    expect(Buffer.from(demoToken().name, "hex").toString()).toBe("tUSDCx");
    expect(Buffer.from(demoToken("tUSDM").name, "hex").toString()).toBe("tUSDM");
  });
});

describe.skipIf(!hasDeskValidator())("the desk script", () => {
  it("has a testnet address of its own for each pair", () => {
    const adaUsdcx = deskScript({ base: "ada", stable: demoToken(), feeAddress: ADDRESS }, 0);
    const adaUsdm = deskScript({ base: "ada", stable: demoToken("tUSDM"), feeAddress: ADDRESS }, 0);
    const coins = deskScript({ base: demoToken("tUSDM"), stable: demoToken(), feeAddress: ADDRESS }, 0);
    expect(adaUsdcx.address.startsWith("addr_test1")).toBe(true);
    expect(new Set([adaUsdcx.hash, adaUsdm.hash, coins.hash]).size).toBe(3);
  });
});

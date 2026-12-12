import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  serializeData,
  type UTxO,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { demoToken, paymentKeyHash } from "./cashier.js";
import {
  Desk,
  type DeskConfig,
  type EscrowUtxo,
  type FeeIn,
  fillTerms,
  hasDeskValidator,
  type Offer,
  OFFER_DEPOSIT,
  otcDatum,
  otcFee,
  type Side,
  takerContribution,
} from "./otc.js";
import { orderHistory } from "./history.js";
import { closeRequestPart, quoteFor } from "./rfq.js";

// Every trade of the desk, built against a chain that exists only in this
// file. Building a transaction that spends an offer runs the desk's real
// validator over it (the builder evaluates scripts locally), so a trade that
// builds here is one the contract accepts, and the last test shows that one it
// refuses does not build.

const USD = 1_000_000n;
const ADA = 1_000_000n;

// Four unrelated preprod wallets.
const MAKER =
  "addr_test1qr2ha8jjvqvtnpzg6tn26mr3430teh730jh9cwqex0a6d40ksknpvvzn2patw6hekf73pr08evsy47k6gsfhqekrcq8qq9e58g";
const TAKER =
  "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp";
const FEES =
  "addr_test1qpcrq9lzumkzvur6e5f80r0e799lhwrwkdh5c0ujxfmve7gaunwmvk88vl86dtfdqctutus2k37sjtrjkfh2k69fgwsq5tq74u";
const WITNESS =
  "addr_test1qr2ha8jjvqvtnpzg6tn26mr3430teh730jh9cwqex0a6d4fjcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwqq9k4rl";

const usdcx = demoToken();
const usdm = demoToken("tUSDM");

/** When the chain of this file says it is. */
const NOW = 1_700_000_000_000;

type Out = { address: string; value: Record<string, bigint>; change?: boolean };
const outputsOf = (built: unknown) => (built as { outputs: Out[] }).outputs;

const amountOf = (value: Record<string, bigint>) =>
  Object.entries(value)
    .filter(([, quantity]) => quantity > 0n)
    .map(([unit, quantity]) => ({ unit, quantity: quantity.toString() }));

/** A chain with one desk on it, and whatever sits at the desk's address. */
function world(config: DeskConfig) {
  const known: UTxO[] = [];
  const atDesk: UTxO[] = [];
  let clock = NOW;
  const chain = {
    network: "preprod",
    provider: {
      fetchProtocolParameters: async () => DEFAULT_PROTOCOL_PARAMETERS,
      fetchCostModels: async () => [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST],
      fetchAddressUTxOs: async (address: string) => (address === desk.script.address ? atDesk : []),
      fetchUTxOs: async (hash: string, index?: number) =>
        [...known, ...atDesk].filter(
          (u) => u.input.txHash === hash && (index === undefined || u.input.outputIndex === index),
        ),
      get: async () => ({ time: clock / 1000, slot: 100 }),
    },
  } as never;
  const desk: Desk = new Desk(chain, config);
  let next = 0;
  const utxo = (address: string, value: Record<string, bigint>, plutusData?: string): UTxO => ({
    input: { txHash: (++next).toString(16).padStart(64, "0"), outputIndex: 0 },
    output: { address, amount: amountOf(value), ...(plutusData ? { plutusData } : {}) },
  });
  /** A wallet at `address` holding `value`, in the form the builders take. */
  const wallet = (address: string, value: Record<string, bigint>) => {
    const held = utxo(address, value);
    known.push(held);
    return { changeAddress: address, utxos: [held] } as never;
  };
  /** Put the desk output of a built transaction on the chain. */
  const land = (built: unknown, datum: unknown): UTxO => {
    const out = outputsOf(built).find((o) => o.address === desk.script.address)!;
    const placed = utxo(desk.script.address, out.value, serializeData(datum as never));
    atDesk.length = 0;
    atDesk.push(placed);
    return placed;
  };
  return { desk, chain, wallet, land, pass: (ms: number) => (clock += ms) };
}

const rich = { lovelace: 200_000n * ADA, [usdcx.unit]: 100_000n * USD, [usdm.unit]: 100_000n * USD };

const refOf = (u: UTxO) => ({ txHash: u.input.txHash, outputIndex: u.input.outputIndex });

/** Post an offer on a fresh desk and put it on the chain. */
async function posted(config: DeskConfig, side: Side, give: bigint, ask: bigint, witness: string | null = null) {
  const w = world(config);
  const { built, offer } = await w.desk.post(w.wallet(MAKER, rich), {
    side,
    give,
    ask,
    taker: null,
    expiresAt: null,
    witness,
  });
  const placed = w.land(built, otcDatum.offer(offer));
  return { ...w, offer, placed, ref: refOf(placed) };
}

const to = (built: unknown, address: string) => outputsOf(built).filter((o) => o.address === address && !o.change);

const PAIRS: [string, DeskConfig][] = [
  ["ADA / tUSDCx", { base: "ada", stable: usdcx, feeAddress: FEES }],
  ["ADA / tUSDM", { base: "ada", stable: usdm, feeAddress: FEES }],
  ["tUSDM / tUSDCx", { base: usdm, stable: usdcx, feeAddress: FEES }],
];

describe.skipIf(!hasDeskValidator())("a trade without a witness", () => {
  for (const [name, config] of PAIRS) {
    const stable = config.stable.policyId + config.stable.name;
    const base = config.base === "ada" ? "lovelace" : config.base.policyId + config.base.name;
    // 50,000 ADA for $25,000, or $25,000 of one coin for $25,010 of the other.
    const baseSize = config.base === "ada" ? 50_000n * ADA : 25_000n * USD;
    const stableSize = config.base === "ada" ? 25_000n * USD : 25_010n * USD;

    it(`${name}: an offer selling the base is filled, and the contract accepts it`, async () => {
      const { desk, wallet, ref, offer } = await posted(config, "sellBase", baseSize, stableSize);
      const { built, fee } = await desk.fill(wallet(TAKER, rich), ref);
      expect(fee).toBe(otcFee(stableSize));
      const [maker] = to(built, MAKER);
      expect(maker!.value[stable]).toBe(offer.ask);
      // A maker who sold a token gets the deposit back with the payment.
      if (config.base !== "ada") expect(maker!.value.lovelace).toBe(OFFER_DEPOSIT);
      expect(to(built, FEES)[0]!.value[stable]).toBe(fee);
      expect(built.missing.length).toBe(1);
    });

    it(`${name}: an offer buying the base is filled, and the contract accepts it`, async () => {
      const { desk, wallet, ref, offer } = await posted(config, "sellStable", stableSize, baseSize);
      const { built, fee } = await desk.fill(wallet(TAKER, rich), ref);
      const [maker] = to(built, MAKER);
      if (config.base === "ada") {
        expect(maker!.value.lovelace).toBe(offer.ask + OFFER_DEPOSIT);
      } else {
        expect(maker!.value[base]).toBe(offer.ask);
        expect(maker!.value.lovelace).toBe(OFFER_DEPOSIT);
      }
      expect(to(built, FEES)[0]!.value[stable]).toBe(fee);
    });
  }

  const [, coins] = PAIRS[2]!;

  for (const side of ["sellBase", "sellStable"] as Side[]) {
    it(`tUSDM / tUSDCx: the fee can be paid in tUSDM instead (${side})`, async () => {
      const { desk, wallet, ref, offer } = await posted(coins, side, 25_000n * USD, 25_010n * USD);
      const taker = wallet(TAKER, rich);
      const { built, fee } = await desk.fill(taker, ref, "base");
      const [paid] = to(built, FEES);
      expect(paid!.value[usdm.unit]).toBe(fee);
      expect(paid!.value[usdcx.unit]).toBeUndefined();
      // What the taker ends with is what the terms say.
      const terms = fillTerms(offer, "base");
      const change = outputsOf(built).find((o) => o.address === TAKER && o.change)!;
      const [paysUnit, getsUnit] = side === "sellBase" ? [usdcx.unit, usdm.unit] : [usdm.unit, usdcx.unit];
      expect(change.value[paysUnit]).toBe(100_000n * USD - terms.pays);
      expect(change.value[getsUnit]).toBe(100_000n * USD + terms.gets);
    });
  }

  it("an ADA desk takes its fee in its stablecoin only", async () => {
    const { desk, wallet, ref } = await posted(PAIRS[0]![1], "sellBase", 50_000n * ADA, 25_000n * USD);
    await expect(desk.fill(wallet(TAKER, rich), ref, "base" as FeeIn)).rejects.toThrow("its stablecoin only");
  });

  it("a quote is an offer private to the client, and accepting it can close the request in the same transaction", async () => {
    // The client sells 19,000 tUSDCx; a maker quotes 0.50 per ADA, privately, for ten minutes.
    const request = { sells: "stable" as const, amount: 19_000n * USD };
    const quote = quoteFor(request, 500_000n)!;
    const w = world(PAIRS[0]![1]);
    const { built: sent, offer } = await w.desk.post(w.wallet(MAKER, rich), {
      ...quote,
      taker: paymentKeyHash(TAKER),
      expiresAt: Date.now() + 600_000,
      witness: null,
    });
    const placed = w.land(sent, otcDatum.offer(offer));
    const { built, fee } = await w.desk.fill(w.wallet(TAKER, rich), refOf(placed), "stable", [
      closeRequestPart("ab".repeat(32), TAKER),
    ]);
    // The maker is paid exactly what the client said they sell; the client pays the fee on top.
    expect(to(built, MAKER)[0]!.value[usdcx.unit]).toBe(19_000n * USD);
    expect(to(built, FEES)[0]!.value[usdcx.unit]).toBe(fee);
    expect(fee).toBe(otcFee(19_000n * USD));
    // Nobody but the client can take it.
    await expect(w.desk.fill(w.wallet(WITNESS, rich), refOf(placed))).rejects.toThrow("private to another wallet");
  });

  it("the maker cancels, and gets everything the offer held", async () => {
    const { desk, wallet, ref, placed } = await posted(coins, "sellBase", 25_000n * USD, 25_010n * USD);
    const built = await desk.cancel(wallet(MAKER, { lovelace: 10n * ADA }), ref);
    const back = to(built, MAKER)[0]!;
    for (const a of placed.output.amount) expect(back.value[a.unit]).toBe(BigInt(a.quantity));
  });

  it("a fee sent anywhere but the desk's fee address is refused by the contract", async () => {
    const { desk, wallet, ref } = await posted(coins, "sellBase", 25_000n * USD, 25_010n * USD);
    // The desk's script is still the one made for FEES.
    (desk as unknown as { config: DeskConfig }).config = { ...coins, feeAddress: WITNESS };
    const refused = await desk.fill(wallet(TAKER, rich), ref).then(
      () => null,
      (e: unknown) => e as { code?: string; message: string },
    );
    expect(refused?.code).toBe("EVALUATION_FAILED");
  });
});

describe.skipIf(!hasDeskValidator())("a witnessed trade", () => {
  for (const [name, config] of PAIRS) {
    const stable = config.stable.policyId + config.stable.name;
    const base = config.base === "ada" ? "lovelace" : config.base.policyId + config.base.name;
    const baseSize = config.base === "ada" ? 50_000n * ADA : 25_000n * USD;
    const stableSize = config.base === "ada" ? 25_000n * USD : 25_010n * USD;

    for (const side of ["sellBase", "sellStable"] as Side[]) {
      const [give, ask] = side === "sellBase" ? [baseSize, stableSize] : [stableSize, baseSize];

      /** An offer with a witness, accepted into its escrow. */
      const accepted = async () => {
        const w = await posted(config, side, give, ask, WITNESS);
        const { built, escrow } = await w.desk.accept(w.wallet(TAKER, rich), w.ref);
        const placed = w.land(built, otcDatum.escrow(escrow));
        const [found] = (await w.desk.escrows()) as EscrowUtxo[];
        expect(found!.escrow).toEqual(escrow);
        return { ...w, escrow, ref: refOf(placed) };
      };

      it(`${name}, ${side}: accepted, then approved by the witness`, async () => {
        const { desk, wallet, ref, offer } = await accepted();
        const built = await desk.approve(wallet(WITNESS, { lovelace: 20n * ADA }), ref);
        const terms = fillTerms(offer);
        const [maker] = to(built, MAKER);
        const [taker] = to(built, TAKER);
        if (side === "sellBase") {
          expect(maker!.value[stable]).toBe(terms.makerGets);
          expect(taker!.value[base]).toBe(terms.gets);
        } else {
          expect(taker!.value[stable]).toBe(terms.gets);
          expect(maker!.value[base]).toBe(config.base === "ada" ? terms.makerGets + OFFER_DEPOSIT : terms.makerGets);
        }
        // The desk and the witness are paid in the desk's stablecoin.
        expect(to(built, FEES)[0]!.value[stable]).toBeGreaterThan(terms.fee);
        expect(to(built, WITNESS)[0]!.value[stable]).toBeGreaterThan(0n);
      });

      it(`${name}, ${side}: accepted, then rejected, and each party gets their own coin back`, async () => {
        const { desk, wallet, ref, offer } = await accepted();
        const built = await desk.reject(wallet(WITNESS, { lovelace: 20n * ADA }), ref);
        const [maker] = to(built, MAKER);
        const [taker] = to(built, TAKER);
        expect(maker!.value[side === "sellBase" ? base : stable]).toBeGreaterThanOrEqual(offer.give);
        expect(taker!.value[side === "sellBase" ? stable : base]).toBeGreaterThanOrEqual(takerContribution(offer));
        expect(to(built, FEES)).toHaveLength(0);
      });
    }
  }

  it("is refunded by anyone once the witness has had 96 hours", async () => {
    const config = PAIRS[2]![1];
    const w = await posted(config, "sellBase", 25_000n * USD, 25_010n * USD, WITNESS);
    const { built, escrow } = await w.desk.accept(w.wallet(TAKER, rich), w.ref);
    const ref = refOf(w.land(built, otcDatum.escrow(escrow)));
    await expect(w.desk.refund(w.wallet(FEES, { lovelace: 20n * ADA }), ref)).rejects.toThrow("review window is open");
    w.pass(97 * 60 * 60 * 1000);
    const refund = await w.desk.refund(w.wallet(FEES, { lovelace: 20n * ADA }), ref);
    expect(to(refund, MAKER)[0]!.value[usdm.unit]).toBe(25_000n * USD);
    expect(to(refund, TAKER)[0]!.value[usdcx.unit]).toBe(takerContribution(escrow.offer));
  });
});

// Anyone can send a UTxO to the desk's address, with any datum. An escrow
// that holds less than it says would be settled out of the settler's own
// wallet, so the library never lists one, and the contract refuses to settle it.
describe.skipIf(!hasDeskValidator())("an escrow nobody accepted", () => {
  const config = PAIRS[0]![1];
  const offer: Offer = {
    maker: MAKER,
    side: "sellBase",
    give: 50_000n * ADA,
    ask: 25_000n * USD,
    taker: null,
    expiresAt: null,
    witness: WITNESS,
  };

  /** A desk with one escrow sent straight to its address, holding `value`. */
  const sent = (value: Record<string, bigint>, with_: Partial<UTxO["output"]> = {}) => {
    const w = world(config);
    const escrow = {
      offer,
      offerRef: { txHash: "ee".repeat(32), outputIndex: 0 },
      taker: TAKER,
      deposit: offer.give,
      deadline: NOW + 96 * 60 * 60 * 1000,
    };
    const placed = w.land({ outputs: [{ address: w.desk.script.address, value }] }, otcDatum.escrow(escrow));
    Object.assign(placed.output, with_);
    return { ...w, ref: refOf(placed) };
  };
  const full = { lovelace: offer.give + 5n * ADA, [usdcx.unit]: takerContribution(offer) };

  it("is a trade when it holds both sides", async () => {
    const { desk, wallet, ref } = sent(full);
    expect(await desk.escrows()).toHaveLength(1);
    await expect(desk.approve(wallet(WITNESS, { lovelace: 20n * ADA }), ref)).resolves.toBeDefined();
  });

  it("is not listed, approved, rejected or refunded when it holds less than it says", async () => {
    for (const value of [
      { lovelace: 5n * ADA },
      { lovelace: offer.give + 5n * ADA },
      { lovelace: 5n * ADA, [usdcx.unit]: takerContribution(offer) },
      { lovelace: offer.give + 5n * ADA, [usdcx.unit]: takerContribution(offer) - 1n },
    ]) {
      const { desk, wallet, ref, pass } = sent(value);
      expect(await desk.escrows()).toHaveLength(0);
      // The witness holds enough to pay everyone out of their own pocket: they are never asked to.
      const witness = wallet(WITNESS, rich);
      await expect(desk.approve(witness, ref)).rejects.toThrow("no longer under review");
      await expect(desk.reject(witness, ref)).rejects.toThrow("no longer under review");
      pass(97 * 60 * 60 * 1000);
      await expect(desk.refund(wallet(TAKER, rich), ref)).rejects.toThrow("no longer under review");
    }
  });

  // The contract refuses it too, not only this library: with the library's
  // own check out of the way, the settlement does not pass the validator.
  it("is refused by the contract when it holds less than it says", async () => {
    const { desk, wallet, ref, pass } = sent({ lovelace: 5n * ADA });
    (desk as unknown as { escrowFunded: () => boolean }).escrowFunded = () => true;
    expect(await desk.escrows()).toHaveLength(1);
    const code = (built: Promise<unknown>) =>
      built.then(
        () => null,
        (e: unknown) => (e as { code?: string }).code,
      );
    const witness = wallet(WITNESS, rich);
    expect(await code(desk.approve(witness, ref))).toBe("EVALUATION_FAILED");
    expect(await code(desk.reject(witness, ref))).toBe("EVALUATION_FAILED");
    pass(97 * 60 * 60 * 1000);
    expect(await code(desk.refund(wallet(TAKER, rich), ref))).toBe("EVALUATION_FAILED");
  });

  it("is not listed when it carries a script for its settler to pay for", async () => {
    const { desk } = sent(full, { scriptRef: "82025901" });
    expect(await desk.escrows()).toHaveLength(0);
  });
});

// The history is read from transactions as a provider serves them. The ones
// here are the ones the desk really builds, put in the provider's form.
describe.skipIf(!hasDeskValidator())("the history of a wallet's orders", () => {
  type Side_ = { txHash: string; outputIndex: number; address: string; datum?: { data: { content: string } } };
  const config = PAIRS[0]![1];

  /** A provider that has seen `txs`, in the order given, a minute apart. */
  const chainOf = (txs: unknown[], from = NOW) => {
    const all = txs as { txHash: string; inputs: Side_[]; outputs: Side_[] }[];
    const utxos = Object.fromEntries(
      all.map((t) => [
        t.txHash,
        {
          inputs: t.inputs.map((i) => ({
            address: i.address,
            tx_hash: i.txHash,
            output_index: i.outputIndex,
            inline_datum: i.datum?.data.content ?? null,
            collateral: false,
            reference: false,
          })),
          outputs: t.outputs.map((o) => ({ address: o.address, inline_datum: o.datum?.data.content ?? null, collateral: false })),
        },
      ]),
    );
    const list = all.map((t, n) => ({ tx_hash: t.txHash, block_time: (from + n * 60_000) / 1000 })).reverse();
    return {
      network: "preprod",
      provider: {
        get: async (path: string) => {
          if (path.startsWith("addresses/")) return list;
          const hash = path.match(/^txs\/([0-9a-f]+)\/utxos$/)?.[1];
          if (hash && utxos[hash]) return utxos[hash];
          throw new Error(`not served: ${path}`);
        },
      },
    } as never;
  };

  it("a filled order is filled for its maker and for its taker, and nobody else's", async () => {
    const { desk, wallet, ref, offer } = await posted(config, "sellBase", 50_000n * ADA, 25_000n * USD);
    const { built } = await desk.fill(wallet(TAKER, rich), ref);
    const chain = chainOf([built]);

    const [mine] = await orderHistory(chain, [desk], MAKER);
    expect(mine).toMatchObject({ ref, role: "maker", outcome: "filled", at: NOW, offer: { give: offer.give, ask: offer.ask } });
    expect(mine!.desk).toBe(desk);

    const [theirs] = await orderHistory(chain, [desk], TAKER);
    expect(theirs).toMatchObject({ ref, role: "taker", outcome: "filled" });

    // The fee wallet is paid by the fill, and it is no party to the order.
    expect(await orderHistory(chain, [desk], FEES)).toEqual([]);
    // A desk the order was not on does not know it.
    expect(await orderHistory(chain, [new Desk(chain, PAIRS[1]![1])], MAKER)).toEqual([]);
  });

  it("a cancelled order is cancelled", async () => {
    const { desk, wallet, ref } = await posted(config, "sellStable", 25_000n * USD, 50_000n * ADA);
    const built = await desk.cancel(wallet(MAKER, { lovelace: 10n * ADA }), ref);
    expect(await orderHistory(chainOf([built]), [desk], MAKER)).toMatchObject([{ ref, role: "maker", outcome: "cancelled" }]);
  });

  it("a witnessed trade is over when its witness decides, not when it is accepted", async () => {
    const w = await posted(config, "sellBase", 50_000n * ADA, 25_000n * USD, WITNESS);
    const accept = await w.desk.accept(w.wallet(TAKER, rich), w.ref);
    expect(await orderHistory(chainOf([accept.built]), [w.desk], MAKER)).toEqual([]);

    const escrowRef = refOf(w.land(accept.built, otcDatum.escrow(accept.escrow)));
    const approve = await w.desk.approve(w.wallet(WITNESS, { lovelace: 20n * ADA }), escrowRef);
    const approved = chainOf([accept.built, approve]);
    // The order is named by its offer, whichever UTxO held it last.
    expect(await orderHistory(approved, [w.desk], MAKER)).toMatchObject([{ ref: w.ref, role: "maker", outcome: "approved" }]);
    expect(await orderHistory(approved, [w.desk], TAKER)).toMatchObject([{ ref: w.ref, role: "taker", outcome: "approved" }]);

    const reject = await w.desk.reject(w.wallet(WITNESS, { lovelace: 20n * ADA }), escrowRef);
    expect(await orderHistory(chainOf([accept.built, reject]), [w.desk], TAKER)).toMatchObject([{ outcome: "rejected" }]);

    w.pass(97 * 60 * 60 * 1000);
    const refund = await w.desk.refund(w.wallet(FEES, { lovelace: 20n * ADA }), escrowRef);
    const late = chainOf([refund], NOW + 97 * 60 * 60 * 1000);
    expect(await orderHistory(late, [w.desk], MAKER)).toMatchObject([{ ref: w.ref, outcome: "refunded" }]);
  });

  it("is the latest first, and a wallet the chain has never seen has none", async () => {
    const a = await posted(config, "sellBase", 50_000n * ADA, 25_000n * USD);
    const first = await a.desk.cancel(a.wallet(MAKER, { lovelace: 10n * ADA }), a.ref);
    const second = (await a.desk.fill(a.wallet(TAKER, rich), a.ref)).built;
    const history = await orderHistory(chainOf([first, second]), [a.desk], MAKER);
    expect(history.map((h) => h.outcome)).toEqual(["filled", "cancelled"]);

    const unseen = { network: "preprod", provider: { get: async () => Promise.reject({ status: 404 }) } } as never;
    expect(await orderHistory(unseen, [a.desk], MAKER)).toEqual([]);
  });
});

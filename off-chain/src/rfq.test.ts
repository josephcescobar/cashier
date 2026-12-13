import { DEFAULT_PROTOCOL_PARAMETERS, pubKeyAddress, serializeAddressObj } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { demoToken, paymentKeyHash } from "./cashier.js";
import type { Offer, OfferUtxo } from "./otc.js";
import {
  BOARD_LIMIT,
  BOARD_PER_WALLET,
  closeQuoteRequest,
  decodeQuoteRequest,
  encodeQuoteRequest,
  findQuoteRequests,
  QUOTE_REQUEST_LABEL,
  quoteFor,
  type QuoteRequest,
  quotesFor,
  requestQuote,
} from "./rfq.js";

// Request for quote: a client's request is a record on chain, a market maker's
// quote is a private offer on the pair's desk. These need no chain.

const USD = 1_000_000n;
const ADA = 1_000_000n;

// Two unrelated preprod wallets: the client who asks, and a market maker.
const CLIENT =
  "addr_test1qr2ha8jjvqvtnpzg6tn26mr3430teh730jh9cwqex0a6d40ksknpvvzn2patw6hekf73pr08evsy47k6gsfhqekrcq8qq9e58g";
const MAKER =
  "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp";

const NOW = Date.now();

/** "I sell 19,000 tUSDCx and buy tADA", open for an hour. */
const request: QuoteRequest = {
  baseUnit: "lovelace",
  stableUnit: demoToken().unit,
  sells: "stable",
  amount: 19_000n * USD,
  requester: CLIENT,
  expiresAt: NOW + 3_600_000,
};

describe("a request's record", () => {
  it("reads back as it was written, in pieces a transaction's metadata can hold", () => {
    const record = encodeQuoteRequest(request);
    expect(record.by).toBe(paymentKeyHash(CLIENT));
    expect(record.data.every((piece) => piece.length <= 64)).toBe(true);
    expect(decodeQuoteRequest(record)).toEqual(request);
  });

  it("is not believed when it names another wallet than the one it says asks", () => {
    const record = encodeQuoteRequest(request);
    expect(decodeQuoteRequest({ ...record, by: paymentKeyHash(MAKER) })).toBeNull();
    expect(decodeQuoteRequest({ v: 1, kind: "close", by: record.by, request: "00".repeat(32) })).toBeNull();
    expect(decodeQuoteRequest("nonsense")).toBeNull();
  });
});

describe("a quote", () => {
  it("sells the base for exactly the stablecoin the client sells", () => {
    // 19,000 tUSDCx at 0.50 per tADA buys 38,000 tADA.
    expect(quoteFor(request, 500_000n)).toEqual({ side: "sellBase", give: 38_000n * ADA, ask: 19_000n * USD });
  });

  it("pays stablecoin for exactly the base the client sells", () => {
    // 50,000 tADA at 0.50 per tADA is 25,000 of the stablecoin.
    expect(quoteFor({ sells: "base", amount: 50_000n * ADA }, 500_000n)).toEqual({
      side: "sellStable",
      give: 25_000n * USD,
      ask: 50_000n * ADA,
    });
  });

  it("is refused at no price, and at a price that would give nothing", () => {
    expect(quoteFor(request, 0n)).toBeNull();
    expect(quoteFor({ sells: "base", amount: 1n }, 1n)).toBeNull();
  });
});

describe("the quotes a request has drawn", () => {
  const offer = (give: bigint, over: Partial<Offer> = {}): OfferUtxo => ({
    utxo: {} as never,
    ref: { txHash: give.toString(16).padStart(64, "0"), outputIndex: 0 },
    offer: {
      maker: MAKER,
      side: "sellBase",
      give,
      ask: request.amount,
      taker: paymentKeyHash(CLIENT),
      expiresAt: NOW + 600_000,
      witness: null,
      ...over,
    },
  });

  it("are the offers private to the client that ask exactly what they sell, the most generous first", () => {
    const quotes = quotesFor(request, [
      offer(38_000n * ADA),
      offer(39_000n * ADA),
      // Not quotes of this request: public, another amount, the wrong way round, another client's, witnessed.
      offer(50_000n * ADA, { taker: null }),
      offer(50_000n * ADA, { ask: request.amount + 1n }),
      offer(50_000n * ADA, { side: "sellStable" }),
      offer(50_000n * ADA, { taker: paymentKeyHash(MAKER) }),
      offer(50_000n * ADA, { witness: MAKER }),
    ]);
    expect(quotes.map((q) => q.offer.give)).toEqual([39_000n * ADA, 38_000n * ADA]);
  });
});

describe("requests on chain", () => {
  type Entry = { tx_hash: string; json_metadata: unknown };
  /** A chain whose metadata under the label is `entries`, each transaction paid for by `payers[tx]`. */
  const chainOf = (entries: Entry[], payers: Record<string, string>) =>
    ({
      network: "preprod",
      provider: {
        get: async (url: string) => {
          if (url.startsWith(`metadata/txs/labels/${QUOTE_REQUEST_LABEL}`)) return url.includes("page=1") ? entries : [];
          const tx = /^txs\/([0-9a-f]+)\/utxos$/.exec(url)?.[1];
          // Someone else's transaction can still name a UTxO of the client's as a reference input.
          if (tx !== undefined) {
            const payer = payers[tx] ?? MAKER;
            return { inputs: [{ address: payer }, ...(payer === CLIENT ? [] : [{ address: CLIENT, reference: true }])] };
          }
          throw JSON.stringify({ status: 404 });
        },
      },
    }) as never;

  const id = (n: number) => n.toString(16).padStart(64, "0");
  const close = (request: string, by: string) => ({ v: 1, kind: "close", by: paymentKeyHash(by), request });

  it("are the ones their own requester published, still open", async () => {
    const expired = { ...request, expiresAt: NOW - 1 };
    const found = await findQuoteRequests(
      chainOf(
        [
          { tx_hash: id(1), json_metadata: encodeQuoteRequest(request) },
          { tx_hash: id(2), json_metadata: encodeQuoteRequest(expired) },
          // Published in the client's name by someone else.
          { tx_hash: id(3), json_metadata: encodeQuoteRequest(request) },
        ],
        { [id(1)]: CLIENT, [id(2)]: CLIENT, [id(3)]: MAKER },
      ),
      NOW,
    );
    expect(found).toEqual([{ ...request, id: id(1) }]);
  });

  it("are closed by their requester's close record, and by nobody else's", async () => {
    const entries = [
      { tx_hash: id(10), json_metadata: encodeQuoteRequest(request) },
      { tx_hash: id(11), json_metadata: encodeQuoteRequest(request) },
      { tx_hash: id(12), json_metadata: close(id(10), CLIENT) },
      // A close of the second request, in the client's name, paid for by someone else.
      { tx_hash: id(13), json_metadata: close(id(11), CLIENT) },
    ];
    const found = await findQuoteRequests(
      chainOf(entries, { [id(10)]: CLIENT, [id(11)]: CLIENT, [id(12)]: CLIENT, [id(13)]: MAKER }),
      NOW,
    );
    expect(found.map((r) => r.id)).toEqual([id(11)]);
  });

  it("are none when nothing was ever asked", async () => {
    expect(await findQuoteRequests(chainOf([], {}), NOW)).toEqual([]);
  });

  // A record costs its publisher next to nothing, so the board is kept short.
  describe("on a crowded board", () => {
    /** A wallet that exists only here: the address of a key hash made from `n`. */
    const wallet = (n: number) => serializeAddressObj(pubKeyAddress(n.toString(16).padStart(56, "0")), 0);
    const asked = (by: string, n: number) => ({ tx_hash: id(n), json_metadata: encodeQuoteRequest({ ...request, requester: by }) });

    it("one wallet shows only its newest few", async () => {
      // The newest first, as the provider lists them.
      const entries = [1, 2, 3, 4, 5, 6].map((n) => asked(MAKER, 100 + n));
      const found = await findQuoteRequests(chainOf(entries, {}), NOW);
      expect(found.map((r) => r.id)).toEqual(entries.slice(0, BOARD_PER_WALLET).map((e) => e.tx_hash));
    });

    it("shows the newest requests, up to its limit", async () => {
      const entries = Array.from({ length: BOARD_LIMIT + 5 }, (_, n) => asked(wallet(n + 1), 500 + n));
      const payers = Object.fromEntries(entries.map((e, n) => [e.tx_hash, wallet(n + 1)]));
      const found = await findQuoteRequests(chainOf(entries, payers), NOW);
      expect(found.map((r) => r.id)).toEqual(entries.slice(0, BOARD_LIMIT).map((e) => e.tx_hash));
    });

    it("a wallet always finds all of its own, however full the board", async () => {
      const mine = [1, 2, 3, 4, 5].map((n) => asked(CLIENT, 200 + n));
      const flood = Array.from({ length: BOARD_LIMIT + 5 }, (_, n) => asked(wallet(n + 1), 300 + n));
      const payers = Object.fromEntries([
        ...mine.map((e) => [e.tx_hash, CLIENT]),
        ...flood.map((e, n) => [e.tx_hash, wallet(n + 1)]),
      ]);
      const found = await findQuoteRequests(chainOf([...flood, ...mine], payers), NOW, paymentKeyHash(CLIENT));
      expect(found.filter((r) => r.requester === CLIENT)).toHaveLength(5);
      expect(found.filter((r) => r.requester !== CLIENT)).toHaveLength(BOARD_LIMIT);
      // To anyone else, the board is full before the client's requests are reached.
      const asOther = await findQuoteRequests(chainOf([...flood, ...mine], payers), NOW);
      expect(asOther.filter((r) => r.requester === CLIENT)).toHaveLength(0);
    });

    it("records in a wallet's name that it did not publish do not use up its places", async () => {
      const forged = [1, 2, 3, 4].map((n) => asked(CLIENT, 400 + n));
      const real = asked(CLIENT, 450);
      const found = await findQuoteRequests(chainOf([...forged, real], { [real.tx_hash]: CLIENT }), NOW);
      expect(found.map((r) => r.id)).toEqual([real.tx_hash]);
    });
  });
});

describe("asking and closing", () => {
  const chain = {
    network: "preprod",
    provider: {
      fetchProtocolParameters: async () => DEFAULT_PROTOCOL_PARAMETERS,
      fetchUTxOs: async () => [],
      get: async () => ({ time: 1_700_000_000, slot: 100 }),
    },
  } as never;
  const payer = (address: string) => ({
    changeAddress: address,
    utxos: [{ input: { txHash: "f1".repeat(32), outputIndex: 0 }, output: { address, amount: [{ unit: "lovelace", quantity: "50000000" }] } }],
  });

  it("asking locks nothing up: everything goes back to the client as change", async () => {
    const built = await requestQuote(chain, payer(CLIENT) as never, request);
    const outputs = (built as unknown as { outputs: { address: string; change?: boolean }[] }).outputs;
    expect(outputs).toHaveLength(1);
    expect(outputs[0]).toMatchObject({ address: CLIENT, change: true });
  });

  it("is refused from another wallet than the one the request names, and for a request that makes no sense", async () => {
    await expect(requestQuote(chain, payer(MAKER) as never, request)).rejects.toThrow("from the wallet it names");
    await expect(requestQuote(chain, payer(CLIENT) as never, { ...request, amount: 0n })).rejects.toThrow("above zero");
    await expect(requestQuote(chain, payer(CLIENT) as never, { ...request, expiresAt: NOW - 1 })).rejects.toThrow("expired");
    await expect(
      requestQuote(chain, payer(CLIENT) as never, { ...request, expiresAt: NOW + 30 * 24 * 3_600_000 }),
    ).rejects.toThrow("at most 7 days");
  });

  it("closing builds for the requester", async () => {
    const built = await closeQuoteRequest(chain, payer(CLIENT) as never, { ...request, id: "ab".repeat(32) });
    expect(built.txHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

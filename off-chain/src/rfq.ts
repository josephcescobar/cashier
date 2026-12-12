import { type BuiltTx, metadata, type MetadataPart, type NetworkInput, TxBuilder, type TxWallet } from "@meshsdk/core";

import { type CashierProvider, paymentKeyHash } from "./cashier.js";
import type { OfferUtxo, Side } from "./otc.js";
import { isNotFound, paidBy } from "./registry.js";

// Request for quote, the way a traditional OTC desk trades: a client says what
// they want to sell and how much, and market makers answer with firm prices
// that are good for a short time. The client takes the best one.
//
// Nothing here needs a contract of its own.
//
// - A REQUEST is a record in a transaction's metadata, under one label, paid
//   for by the wallet that asks. It locks nothing up: it only says what is
//   wanted, by whom and until when.
// - A QUOTE is an ordinary offer on the pair's desk (see otc.ts), private to
//   the requester's key, asking exactly what the request sells, with an
//   expiry. Accepting a quote is filling that offer: one atomic transaction.
// - A request is CLOSED when it expires, or by a close record from the
//   requester, which the transaction that accepts a quote carries with it.

type Chain = { provider: CashierProvider; network: NetworkInput };

/** The metadata label of quote requests and their close records. */
export const QUOTE_REQUEST_LABEL = 61_212n;

/** What a client asks for. */
export type QuoteRequest = {
  /** The pair's two assets, as the desk names them: "lovelace" or a policy id and asset name, in hex. */
  baseUnit: string;
  stableUnit: string;
  /** Which side of the pair the client sells. They buy the other. */
  sells: "base" | "stable";
  /** How much they sell, in its smallest unit. */
  amount: bigint;
  /** The client's address. Quotes are private to its payment key. */
  requester: string;
  /** POSIX ms after which the client wants no more quotes. */
  expiresAt: number;
};

/** A request found on chain: its record, and the transaction that carries it, which names it. */
export type FoundRequest = QuoteRequest & { id: string };

/** How long a request may stay open: a week. */
export const MAX_REQUEST_MS = 7 * 24 * 60 * 60 * 1000;

/** Metadata strings hold at most 64 bytes. */
const CHUNK = 64;

const pieces = (text: string) => text.match(new RegExp(`.{1,${CHUNK}}`, "g")) ?? [];

// ------------------------------------------------------------------ records

type RequestRecord = { v: number; kind: "request"; by: string; data: string[] };
type CloseRecord = { v: number; kind: "close"; by: string; request: string };

/** The metadata value of a request: who asks, and the request as JSON in 64-byte pieces. */
export function encodeQuoteRequest(request: QuoteRequest): RequestRecord {
  const text = JSON.stringify({ ...request, amount: request.amount.toString() });
  return { v: 1, kind: "request", by: paymentKeyHash(request.requester), data: pieces(text) };
}

/** A request read back from its metadata value, or null when it is not one. */
export function decodeQuoteRequest(value: unknown): QuoteRequest | null {
  try {
    const entry = value as Partial<RequestRecord>;
    if (Number(entry.v) !== 1 || entry.kind !== "request" || typeof entry.by !== "string" || !Array.isArray(entry.data)) {
      return null;
    }
    const read = JSON.parse(entry.data.join("")) as Record<string, unknown>;
    const { baseUnit, stableUnit, sells, requester } = read;
    if (typeof baseUnit !== "string" || typeof stableUnit !== "string" || typeof requester !== "string") return null;
    if (sells !== "base" && sells !== "stable") return null;
    if (typeof read.amount !== "string" || !/^\d{1,30}$/.test(read.amount)) return null;
    const amount = BigInt(read.amount);
    const expiresAt = Number(read.expiresAt);
    if (amount <= 0n || !Number.isSafeInteger(expiresAt)) return null;
    // The record says who asks, and the request must be private to that same key.
    if (paymentKeyHash(requester) !== entry.by) return null;
    return { baseUnit, stableUnit, sells, amount, requester, expiresAt };
  } catch {
    return null;
  }
}

/** The part that publishes a request in the transaction it goes into. */
export function quoteRequestPart(request: QuoteRequest): MetadataPart {
  return metadata({ metadataLabel: QUOTE_REQUEST_LABEL, value: encodeQuoteRequest(request) });
}

/** The part that closes the request `id`, for the requester's own transaction. */
export function closeRequestPart(id: string, requester: string): MetadataPart {
  const record: CloseRecord = { v: 1, kind: "close", by: paymentKeyHash(requester), request: id };
  return metadata({ metadataLabel: QUOTE_REQUEST_LABEL, value: record });
}

// -------------------------------------------------------------- transactions

/**
 * Build the transaction that asks for quotes. The payer is the client: it
 * must be the wallet the request names, since a request is believed only when
 * its requester paid for it. Nothing is locked up.
 */
export async function requestQuote(chain: Chain, payer: TxWallet, request: QuoteRequest): Promise<BuiltTx> {
  if (request.amount <= 0n) throw new Error("Ask for a quote on an amount above zero");
  if (request.baseUnit === request.stableUnit) throw new Error("A request names two different assets");
  const now = Date.now();
  if (request.expiresAt <= now) throw new Error("The request would already have expired");
  if (request.expiresAt > now + MAX_REQUEST_MS) throw new Error("A request stays open for at most 7 days");
  const builder = new TxBuilder(chain);
  const { changeAddress } = await builder.readPayer(payer);
  if (paymentKeyHash(changeAddress) !== paymentKeyHash(request.requester)) {
    throw new Error("A request must be sent from the wallet it names");
  }
  return builder.build([quoteRequestPart(request)], { payer });
}

/** Build the transaction in which the requester closes their request: no more quotes are wanted. */
export async function closeQuoteRequest(chain: Chain, payer: TxWallet, request: FoundRequest): Promise<BuiltTx> {
  return new TxBuilder(chain).build([closeRequestPart(request.id, request.requester)], { payer });
}

// ------------------------------------------------------------------- reading

/** Pages of records read at most, 100 to a page, the newest first. */
const MAX_PAGES = 3;

// Whether a transaction was paid for by a key never changes: remember the answers.
const paid = new Map<string, boolean>();

async function paidFor(chain: Chain, txHash: string, key: string): Promise<boolean> {
  const id = `${txHash}:${key}`;
  let answer = paid.get(id);
  if (answer === undefined) {
    answer = await paidBy(chain, txHash, key);
    paid.set(id, answer);
  }
  return answer;
}

/**
 * Every request open at `now` (POSIX ms), the newest first: published by its
 * own requester, not expired, and not closed by them. A record counts only
 * when an input of its transaction belongs to the key it names, so nobody can
 * ask, or close, in another wallet's name.
 */
export async function findQuoteRequests(chain: Chain, now: number): Promise<FoundRequest[]> {
  const requests: FoundRequest[] = [];
  const closes: { txHash: string; by: string; request: string }[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    let entries: { tx_hash: string; json_metadata: unknown }[];
    try {
      entries = await chain.provider.get(`metadata/txs/labels/${QUOTE_REQUEST_LABEL}?count=100&page=${page}&order=desc`);
    } catch (error) {
      // No request was ever made.
      if (isNotFound(error)) break;
      throw error;
    }
    if (!Array.isArray(entries)) break;
    for (const entry of entries) {
      const value = entry.json_metadata as Partial<CloseRecord> | null;
      if (value?.kind === "close" && typeof value.by === "string" && typeof value.request === "string") {
        closes.push({ txHash: entry.tx_hash, by: value.by, request: value.request });
        continue;
      }
      const request = decodeQuoteRequest(entry.json_metadata);
      if (request !== null && request.expiresAt > now) requests.push({ ...request, id: entry.tx_hash });
    }
    if (entries.length < 100) break;
  }

  const open: FoundRequest[] = [];
  for (const request of requests) {
    const key = paymentKeyHash(request.requester);
    if (!(await paidFor(chain, request.id, key))) continue;
    let closed = false;
    for (const close of closes) {
      if (close.request !== request.id || close.by !== key) continue;
      if (await paidFor(chain, close.txHash, key)) {
        closed = true;
        break;
      }
    }
    if (!closed) open.push(request);
  }
  return open;
}

// -------------------------------------------------------------------- quotes

/**
 * The offer a market maker posts to quote a request at `price`: stablecoin
 * per one unit of the base, in millionths (both sides of every pair count to
 * 6 decimal places). The maker sells what the client buys and asks exactly
 * what the client sells. Null when the price is not above zero, or so low or
 * high that the maker would give nothing.
 */
export function quoteFor(
  request: Pick<QuoteRequest, "sells" | "amount">,
  price: bigint,
): { side: Side; give: bigint; ask: bigint } | null {
  if (price <= 0n) return null;
  // The client sells the stablecoin: the maker sells the base for it.
  // The client sells the base: the maker pays stablecoin for it.
  const give = request.sells === "stable" ? (request.amount * 1_000_000n) / price : (request.amount * price) / 1_000_000n;
  if (give <= 0n) return null;
  return { side: request.sells === "stable" ? "sellBase" : "sellStable", give, ask: request.amount };
}

/**
 * The quotes a request has drawn, from the open offers of its pair's desk:
 * those private to the requester that sell what they buy and ask exactly what
 * they sell, with no witness. The best first: the one that gives the most.
 */
export function quotesFor(request: QuoteRequest, offers: readonly OfferUtxo[]): OfferUtxo[] {
  const key = paymentKeyHash(request.requester);
  const side: Side = request.sells === "stable" ? "sellBase" : "sellStable";
  return offers
    .filter(({ offer }) => offer.taker === key && offer.side === side && offer.ask === request.amount && offer.witness === null)
    .sort((a, b) => (a.offer.give === b.offer.give ? 0 : a.offer.give > b.offer.give ? -1 : 1));
}

import type { NetworkInput } from "@meshsdk/core";

import { type CashierProvider, type OutRef, paymentKeyHash } from "./cashier.js";
import { decodeOtcDatum, decodeOutRef, type Desk, type Offer } from "./otc.js";
import { isNotFound } from "./registry.js";

type Chain = { provider: CashierProvider; network: NetworkInput };

// What became of a wallet's orders on the OTC Desk. An order that is open, or
// expired with its funds still in it, is a UTxO at its desk and is read there
// (`Desk.read`). One that was filled or cancelled is no longer anywhere: what
// is left of it is the transaction that spent it. So the history is read from
// the wallet's own transactions: posting, cancelling and filling all spend
// from the wallet, and a fill by someone else pays it.
//
// Nothing here is trusted beyond what the chain says: an order is one only if
// it sat at a desk's address with a datum that decodes, and it was filled only
// if the transaction that spent it paid its maker an output tagged with it,
// which is what the contract demands of a fill.

/** How an order ended. `approved`, `rejected` and `refunded` are the ends of a witnessed trade. */
export type Outcome = "filled" | "cancelled" | "approved" | "rejected" | "refunded";

/** An order of the wallet's that is over. */
export type PastOrder = {
  /** The offer's own UTxO, which names the order. */
  ref: OutRef;
  /** The desk it was on. */
  desk: Desk;
  offer: Offer;
  /** Whether the wallet posted the order or took it. */
  role: "maker" | "taker";
  outcome: Outcome;
  /** When it ended, POSIX ms: the time of the block that holds `txHash`. */
  at: number;
  /** The transaction that ended it. */
  txHash: string;
};

type TxInput = {
  address: string;
  tx_hash: string;
  output_index: number;
  inline_datum?: string | null;
  collateral?: boolean;
  reference?: boolean;
};
type TxOutput = { address: string; inline_datum?: string | null; collateral?: boolean };
type TxUtxos = { inputs?: TxInput[]; outputs?: TxOutput[] };

// A confirmed transaction's inputs and outputs do not change: each is read once.
const seen = new Map<string, TxUtxos>();

/** How many transactions are read at a time: a public provider limits how fast it may be asked. */
const AT_ONCE = 5;

const keyOf = (address: string): string | null => {
  try {
    return paymentKeyHash(address);
  } catch {
    return null; // a script address
  }
};

const sameRef = (a: OutRef | null, b: OutRef) => a !== null && a.txHash === b.txHash && a.outputIndex === b.outputIndex;

/** The orders one transaction ended, as far as they are `me`'s. */
function endedBy(tx: TxUtxos, txHash: string, at: number, desks: Map<string, Desk>, me: string): PastOrder[] {
  const outputs = (tx.outputs ?? []).filter((o) => !o.collateral);
  const inputs = (tx.inputs ?? []).filter((i) => !i.collateral && !i.reference);
  const ended: PastOrder[] = [];
  for (const input of inputs) {
    const desk = desks.get(input.address);
    if (desk === undefined || !input.inline_datum) continue;
    const spent: OutRef = { txHash: input.tx_hash, outputIndex: input.output_index };
    let datum: ReturnType<typeof decodeOtcDatum>;
    try {
      datum = decodeOtcDatum(input.inline_datum, desk.networkId);
    } catch {
      continue; // not an order
    }
    // Every payout of a trade is tagged with the desk UTxO it settles.
    const paid = outputs.filter((o) => o.inline_datum && sameRef(decodeOutRef(o.inline_datum), spent));

    if (datum.kind === "offer") {
      const { offer } = datum;
      // Taken with a witness: the trade is not over, it is in escrow. Its end is the escrow's.
      const escrowed = outputs.some((o) => {
        if (o.address !== input.address || !o.inline_datum) return false;
        try {
          const next = decodeOtcDatum(o.inline_datum, desk.networkId);
          return next.kind === "escrow" && sameRef(next.escrow.offerRef, spent);
        } catch {
          return false;
        }
      });
      if (escrowed) continue;
      const filled = paid.some((o) => o.address === offer.maker);
      const mine = keyOf(offer.maker) === me;
      // Whoever fills pays for the transaction: their wallet is among its inputs.
      const took = filled && !mine && inputs.some((i) => keyOf(i.address) === me);
      if (!mine && !took) continue;
      ended.push({ ref: spent, desk, offer, role: mine ? "maker" : "taker", outcome: filled ? "filled" : "cancelled", at, txHash });
    } else {
      const { escrow } = datum;
      const mine = keyOf(escrow.offer.maker) === me;
      if (!mine && keyOf(escrow.taker) !== me) continue;
      // An approval pays the maker, the taker, the desk and the witness; a
      // rejection or a refund pays back the maker and the taker alone.
      const outcome: Outcome = paid.length > 2 ? "approved" : at > escrow.deadline ? "refunded" : "rejected";
      ended.push({ ref: escrow.offerRef, desk, offer: escrow.offer, role: mine ? "maker" : "taker", outcome, at, txHash });
    }
  }
  return ended;
}

/**
 * The orders of the wallet at `address` that are over, the latest first: as
 * their maker or as their taker, on any of `desks`. Read from the wallet's
 * last `limit` transactions.
 */
export async function orderHistory(chain: Chain, desks: Desk[], address: string, limit = 50): Promise<PastOrder[]> {
  const me = paymentKeyHash(address);
  const byAddress = new Map(desks.map((d) => [d.script.address, d]));
  let txs: { tx_hash: string; block_time: number }[];
  try {
    txs = (await chain.provider.get(`addresses/${address}/transactions?order=desc&count=${limit}`)) as typeof txs;
  } catch (e) {
    // An address the chain has never seen has no transactions.
    if (isNotFound(e)) return [];
    throw e;
  }
  const past: PastOrder[] = [];
  for (let i = 0; i < txs.length; i += AT_ONCE) {
    const some = txs.slice(i, i + AT_ONCE);
    const read = await Promise.all(
      some.map(async ({ tx_hash }) => {
        const known = seen.get(tx_hash);
        if (known) return known;
        const utxos = (await chain.provider.get(`txs/${tx_hash}/utxos`)) as TxUtxos;
        seen.set(tx_hash, utxos);
        return utxos;
      }),
    );
    read.forEach((tx, n) => past.push(...endedBy(tx, some[n]!.tx_hash, some[n]!.block_time * 1000, byAddress, me)));
  }
  return past.sort((a, b) => b.at - a.at);
}

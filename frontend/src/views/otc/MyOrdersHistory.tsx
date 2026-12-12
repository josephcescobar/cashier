import {
  notionalOf,
  orderHistory,
  type Outcome,
  type PastOrder,
  paymentKeyHash,
  priceOf,
  STABLE_DECIMALS,
} from "cashier-off-chain";
import { useEffect, useState } from "react";

import { useApp } from "../../app";
import { config, isDevnet, POLL_MS } from "../../env";
import { dateTime, errorText } from "../../format";
import { Part } from "../parts";
import { WalletCard } from "../WalletCard";
import { OfferRow } from "./OfferRow";
import {
  baseText,
  type BookOf,
  type DeskOf,
  dollars,
  isExpired,
  selling,
  stableText,
  WAY_NAMES,
  wayOf,
} from "./shared";

/** A day and a time without the year or the seconds, for a narrow column. */
const shortDate = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** How an order ended, in words, and the chip it is shown in. */
const OUTCOMES: Record<Outcome, [string, string]> = {
  filled: ["Filled", "chip chip-ok"],
  cancelled: ["Cancelled", "chip"],
  approved: ["Filled, witnessed", "chip chip-ok"],
  rejected: ["Rejected by witness", "chip chip-warn"],
  refunded: ["Refunded", "chip"],
};

/**
 * The connected wallet, and under it, in the same card, its orders that are no
 * longer open: the ones that ran out and still hold its funds, then the ones
 * that were filled or cancelled, the latest first. The second kind are read
 * from the wallet's own transactions.
 */
export function MyOrdersHistory({
  desks,
  books,
  onChanged,
}: {
  desks: DeskOf[];
  /** Null until every desk has been read. */
  books: BookOf[] | null;
  onChanged: () => void;
}) {
  const { chain, wallets, now, busy } = useApp();
  const wallet = wallets.business;
  const address = wallet?.address ?? null;
  const [past, setPast] = useState<PastOrder[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // Another wallet has another history.
  useEffect(() => {
    setPast(null);
    setProblem(null);
  }, [address]);

  // Read now, again whenever an action finishes, and on a timer while the page is visible.
  useEffect(() => {
    if (chain === null || address === null || busy !== null) return;
    let stale = false;
    const load = async () => {
      try {
        const found = await orderHistory(
          chain,
          desks.map((d) => d.desk),
          address,
        );
        if (stale) return;
        setPast(found);
        setProblem(null);
      } catch (e) {
        if (!stale) setProblem(errorText(e));
      }
    };
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, POLL_MS);
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [chain, address, desks, busy]);

  const expired = (books ?? []).flatMap(({ pair, desk, offers }) =>
    offers
      .filter(({ offer }) => wallet !== undefined && paymentKeyHash(offer.maker) === wallet.keyHash && isExpired(offer, now))
      .map((entry) => ({ pair, desk, entry })),
  );
  const rows = (past ?? []).flatMap((order) => {
    const pair = desks.find((d) => d.desk === order.desk)?.pair;
    return pair ? [{ pair, order }] : [];
  });
  const reading = books === null || (past === null && problem === null);
  const count = expired.length + rows.length;

  return (
    <WalletCard role="business" decimals={STABLE_DECIMALS}>
      <Part
        title="My Orders History"
        tip="Your orders that are no longer open: expired, filled or cancelled, as their maker or as their taker. An expired order still holds what you put in it until you take it back. Past orders are read from your wallet's last 50 transactions."
        aside={wallet && !reading ? <span className="chip">{count}</span> : undefined}
      />
      {problem && <p className="warn">{problem}</p>}
      {!wallet ? (
        <p className="muted">Your orders show here once your wallet is connected.</p>
      ) : count === 0 ? (
        <p className="muted">{reading ? "Reading your orders…" : "No past orders yet."}</p>
      ) : (
        <div className="orderbook">
          <table>
            <thead>
              <tr>
                <th>Order</th>
                <th>Selling</th>
                <th>Asking</th>
                <th className="num">Price</th>
                <th className="num">Size</th>
                <th>Result</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {expired.map(({ pair, desk, entry }) => (
                <OfferRow
                  key={`${pair.id}-${entry.ref.txHash}#${entry.ref.outputIndex}`}
                  desk={desk}
                  pair={pair}
                  entry={entry}
                  feeIn="stable"
                  compact
                  onChanged={onChanged}
                />
              ))}
              {rows.map(({ pair, order }) => {
                const { offer } = order;
                const [label, chip] = OUTCOMES[order.outcome];
                return (
                  <tr key={`${order.txHash}-${order.ref.txHash}#${order.ref.outputIndex}`}>
                    <td>
                      <span className="chip">{WAY_NAMES[wayOf(offer, pair)]}</span>
                    </td>
                    <td>{selling(offer, pair)}</td>
                    <td>{offer.side === "sellBase" ? stableText(pair, offer.ask) : baseText(pair, offer.ask)}</td>
                    <td className="num">{priceOf(offer).toFixed(4)}</td>
                    <td className="num">{dollars(notionalOf(offer))}</td>
                    <td>
                      <span className={chip}>{label}</span> <span className="fine">{order.role === "maker" ? "your order" : "you took it"}</span>
                      <div className="fine" title={dateTime(order.at)}>
                        {shortDate(order.at)}
                        {!isDevnet && (
                          <>
                            {" · "}
                            <a href={`https://${config.network}.cardanoscan.io/transaction/${order.txHash}`} target="_blank" rel="noreferrer">
                              View
                            </a>
                          </>
                        )}
                      </div>
                    </td>
                    <td />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </WalletCard>
  );
}

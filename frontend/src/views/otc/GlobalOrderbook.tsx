import { useState } from "react";

import { useApp } from "../../app";
import { type Market } from "../../price";
import { Card } from "../parts";
import { MarketNote, OfferHead, OfferRow } from "./OfferRow";
import { type BookOf, bySize, canSee, isExpired, type Way, WAY_NAMES, wayOf, WAYS } from "./shared";

/** Every open offer on the OTC Desk, on every pair, the largest first. */
export function GlobalOrderbook({
  books,
  market,
  problem,
  onChanged,
}: {
  /** Null until every desk has been read. */
  books: BookOf[] | null;
  market: Market | null;
  problem: string | null;
  onChanged: () => void;
}) {
  const { wallets, now } = useApp();
  const mine = wallets.business?.keyHash ?? null;
  const [show, setShow] = useState<Way | "all">("all");

  const all = (books ?? [])
    // An order that has run out cannot be taken: it is not in the book. Its maker finds it under My Orders History.
    .flatMap(({ pair, desk, offers }) =>
      offers.filter(({ offer }) => canSee(offer, mine) && !isExpired(offer, now)).map((entry) => ({ pair, desk, entry })),
    )
    // Every pair's size is in a stablecoin, so sizes compare across pairs.
    .sort((a, b) => bySize(a.entry, b.entry));
  const count = (way: Way | "all") => (way === "all" ? all.length : all.filter((o) => wayOf(o.entry.offer, o.pair) === way).length);
  const visible = show === "all" ? all : all.filter((o) => wayOf(o.entry.offer, o.pair) === show);
  const choices: [Way | "all", string][] = [["all", "All"], ...WAYS.map(([id, label]): [Way, string] => [id, label])];

  return (
    <Card
      title="Global Orderbook"
      tip="Every open order on the OTC Desk, the largest first. An order's name says what its maker trades: a tADA to Stable order sells tADA for a stablecoin. Private orders show only to their two parties."
      aside={books !== null ? <span className="chip">{all.length}</span> : undefined}
    >
      {problem && <p className="warn">{problem}</p>}
      <div className="row">
        <span className="field-label">Show</span>
        <span className="choices" role="group" aria-label="Which orders to show">
          {choices.map(([id, label]) => (
            <button key={id} type="button" className={id === show ? "choice on" : "choice"} aria-pressed={id === show} onClick={() => setShow(id)}>
              {label}
              {books !== null && <small> {count(id)}</small>}
            </button>
          ))}
        </span>
      </div>
      {books !== null && visible.length > 0 && mine === null && (
        <p className="fine">Connect your wallet, under My Wallet below, to fill an order.</p>
      )}
      {books === null ? (
        <p className="muted">Reading the desk…</p>
      ) : visible.length === 0 ? (
        <p className="muted">
          {show === "all" ? "No open orders yet." : `No open ${WAY_NAMES[show]} orders yet.`} Post one from the tabs above.
        </p>
      ) : (
        <div className="orderbook">
          <table>
            <OfferHead compact />
            <tbody>
            {visible.map(({ pair, desk, entry }) => (
              <OfferRow
                key={`${pair.id}-${entry.ref.txHash}#${entry.ref.outputIndex}`}
                desk={desk}
                pair={pair}
                entry={entry}
                feeIn="stable"
                compact
                market={market}
                onChanged={onChanged}
              />
            ))}
            </tbody>
          </table>
        </div>
      )}
      {visible.length > 0 && <MarketNote market={market} now={now} />}
    </Card>
  );
}

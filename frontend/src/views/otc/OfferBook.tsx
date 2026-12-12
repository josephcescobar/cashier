import { type FeeIn } from "cashier-off-chain";
import { useState } from "react";

import { useApp } from "../../app";
import { type Market } from "../../price";
import { Card, Field } from "../parts";
import { MarketNote, OfferHead, OfferRow } from "./OfferRow";
import { type BookOf, bySize, canSee, PAIRS, twoCoins, type Way, WAY_NAMES, wayOf } from "./shared";

/** The open offers of one way: the ones posted from its tab, by anyone. */
export function OfferBook({
  way,
  books,
  market,
  problem,
  onChanged,
}: {
  way: Way;
  /** The desks this way trades on, with their offers. Null until they have been read. */
  books: BookOf[] | null;
  market: Market | null;
  problem: string | null;
  onChanged: () => void;
}) {
  const { wallets, now } = useApp();
  const mine = wallets.business?.keyHash ?? null;
  // Where both sides are stablecoins, the taker chooses which one pays the desk fee.
  const [feeIn, setFeeIn] = useState<FeeIn>("stable");

  const visible = (books ?? [])
    .flatMap(({ pair, desk, offers }) =>
      offers.filter(({ offer }) => canSee(offer, mine) && wayOf(offer, pair) === way).map((entry) => ({ pair, desk, entry })),
    )
    .sort((a, b) => bySize(a.entry, b.entry));
  const name = WAY_NAMES[way];
  // The one pair of two stablecoins, when this is its way.
  const swap = way === "stableToStable" ? PAIRS.find(twoCoins) : undefined;

  return (
    <Card
      title="Open offers"
      tip={`Every open ${name} offer you can take or cancel. Private offers show only to their two parties. Every way's offers are in the Global Orderbook.`}
    >
      {problem && <p className="warn">{problem}</p>}
      {swap && (
        <Field
          label="Pay the desk fee in"
          tip="The desk accepts its fee in either stablecoin. This applies to offers you fill. A witnessed trade's fees are always in the coin the trade is sized in."
        >
          <select value={feeIn} onChange={(e) => setFeeIn(e.target.value as FeeIn)}>
            <option value="stable">{swap.stable}</option>
            <option value="base">{swap.base}</option>
          </select>
        </Field>
      )}
      {books === null ? (
        <p className="muted">Reading the desk…</p>
      ) : visible.length === 0 ? (
        <p className="muted">No open {name} offers yet. Post one above.</p>
      ) : (
        <table>
          <OfferHead />
          <tbody>
            {visible.map(({ pair, desk, entry }) => (
              <OfferRow
                key={`${pair.id}-${entry.ref.txHash}#${entry.ref.outputIndex}`}
                desk={desk}
                pair={pair}
                entry={entry}
                feeIn={feeIn}
                market={market}
                onChanged={onChanged}
              />
            ))}
          </tbody>
        </table>
      )}
      {visible.length > 0 && <MarketNote market={market} now={now} />}
    </Card>
  );
}

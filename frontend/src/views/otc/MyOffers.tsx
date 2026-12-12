import { paymentKeyHash, STABLE_DECIMALS } from "cashier-off-chain";

import { useApp } from "../../app";
import { type Market } from "../../price";
import { Part } from "../parts";
import { WalletCard } from "../WalletCard";
import { MarketNote, OfferHead, OfferRow } from "./OfferRow";
import { type BookOf, bySize, type Way, WAY_NAMES, wayOf } from "./shared";

/**
 * The connected wallet, and under it, in the same card, the offers it has
 * posted one way: the open ones, to cancel, and the ones that have run out,
 * to take back. Everyone's offers, to fill, are in the Global Orderbook.
 */
export function MyOffers({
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

  const visible = (books ?? [])
    .flatMap(({ pair, desk, offers }) =>
      offers
        .filter(({ offer }) => paymentKeyHash(offer.maker) === mine && wayOf(offer, pair) === way)
        .map((entry) => ({ pair, desk, entry })),
    )
    .sort((a, b) => bySize(a.entry, b.entry));
  const name = WAY_NAMES[way];

  return (
    <WalletCard role="business" decimals={STABLE_DECIMALS}>
      <Part
        title="My offers"
        tip={`The ${name} offers you have posted: cancel an open one, or take back one that has expired. Everyone's open offers, to fill, are in the Global Orderbook.`}
        aside={mine !== null && books !== null ? <span className="chip">{visible.length}</span> : undefined}
      />
      {problem && <p className="warn">{problem}</p>}
      {mine === null ? (
        <p className="muted">Your offers show here once your wallet is connected.</p>
      ) : books === null ? (
        <p className="muted">Reading the desk…</p>
      ) : visible.length === 0 ? (
        <p className="muted">You have no {name} offers. Post one below.</p>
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
                feeIn="stable"
                market={market}
                onChanged={onChanged}
              />
            ))}
          </tbody>
        </table>
      )}
      {visible.length > 0 && <MarketNote market={market} now={now} />}
    </WalletCard>
  );
}

import { paymentKeyHash, STABLE_DECIMALS } from "cashier-off-chain";

import { useApp } from "../../app";
import { useI18n } from "../../i18n";
import { type Market } from "../../price";
import { Part } from "../parts";
import { WalletCard } from "../WalletCard";
import { MarketNote, OfferHead, OfferRow } from "./OfferRow";
import { type BookOf, bySize, type Way, WAY_KEYS, wayOf } from "./shared";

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
  const { t } = useI18n();
  const mine = wallets.business?.keyHash ?? null;

  const visible = (books ?? [])
    .flatMap(({ pair, desk, offers }) =>
      offers
        .filter(({ offer }) => paymentKeyHash(offer.maker) === mine && wayOf(offer, pair) === way)
        .map((entry) => ({ pair, desk, entry })),
    )
    .sort((a, b) => bySize(a.entry, b.entry));
  const name = t(WAY_KEYS[way][0]);

  return (
    <WalletCard role="business" decimals={STABLE_DECIMALS}>
      <Part
        title={t("myOffers")}
        tip={t("myOffersTip", { way: name })}
        aside={mine !== null && books !== null ? <span className="chip">{visible.length}</span> : undefined}
      />
      {problem && <p className="warn">{problem}</p>}
      {mine === null ? (
        <p className="muted">{t("myOffersConnect")}</p>
      ) : books === null ? (
        <p className="muted">{t("bookReading")}</p>
      ) : visible.length === 0 ? (
        <p className="muted">{t("myOffersNone", { way: name })}</p>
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

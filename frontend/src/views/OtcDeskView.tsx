import { Desk, type EscrowUtxo, hasDeskValidator, type OfferUtxo } from "cashier-off-chain";
import { useMemo, useState } from "react";

import { useApp } from "../app";
import { useI18n } from "../i18n";
import type { Key } from "../i18n/en";
import { useAdaPrice } from "../price";
import { steady } from "../steady";
import { useReading } from "../useReading";
import { GlobalOrderbook } from "./otc/GlobalOrderbook";
import { MyOffers } from "./otc/MyOffers";
import { MyOrdersHistory } from "./otc/MyOrdersHistory";
import { PostOffer } from "./otc/PostOffer";
import { QuoteDesk } from "./otc/QuoteDesk";
import { deskConfig, onWay, PAIRS, refKey, sideOf, type Way, WAYS } from "./otc/shared";
import { WitnessedTrades } from "./otc/WitnessedTrades";
import { Card } from "./parts";

// The OTC Desk: one pair traded in one atomic transaction, or, with a
// witness, through an escrow the witness approves. See spec/otc.md. The pairs
// are ADA against each stablecoin, and one stablecoin against the other. The
// page is laid out by what a trader comes to do (ADA to Stable, Stable to
// ADA, Stable to Stable); the pair is picked in the form an offer is posted
// with, and each way's tab lists the offers the connected wallet posted that way. On the test networks
// the stablecoins are tUSDCx and tUSDM, standing in for USDCx and USDM. The
// first tab, the Global Orderbook, lists every pair's open offers together.

/** Each way's tab: the names of its label and of the line under it (see ../i18n/en). */
const WAY_TABS: Record<Way, [Key, Key]> = {
  adaToStable: ["tabAdaToStable", "tabAdaToStableNote"],
  stableToAda: ["tabStableToAda", "tabStableToAdaNote"],
  stableToStable: ["tabStableToStable", "tabStableToStableNote"],
};

/** What was last read from each desk, by its pair. */
type Found = Record<string, { offers: OfferUtxo[]; escrows: EscrowUtxo[] }>;

export function OtcDeskView() {
  const { chain } = useApp();
  const { lang, dir, t } = useI18n();
  const ready = hasDeskValidator();
  // What one ADA is worth on the market, for the lists' "vs market" column.
  const market = useAdaPrice();
  // The Global Orderbook, request for quote, or one of the three ways to post a fixed-price offer.
  // The desk opens on the orderbook each time it is opened.
  const [tab, setTab] = useState<Way | "book" | "rfq">("book");
  // Each pair is a desk of its own.
  const desks = useMemo(
    () => (chain && ready ? PAIRS.map((pair) => ({ pair, desk: new Desk(chain, deskConfig(pair)) })) : null),
    [chain, ready],
  );
  // Every tab shows more than one desk, so every desk is read whichever tab is open.
  const readDesks = useMemo(
    () =>
      desks === null
        ? null
        : async (): Promise<Found> => {
            const all = await Promise.all(desks.map((d) => d.desk.read()));
            return Object.fromEntries(desks.map((d, i) => [d.pair.id, all[i]!]));
          },
    [desks],
  );
  // An offer or an escrow on screen stays through one reading that leaves it out (see ../steady).
  const { shown: found, problem, reload: read } = useReading<Found>(readDesks, (before, reading, missed) => {
    const held = new Set<string>();
    const next = Object.fromEntries(
      Object.entries(reading).map(([id, desk]) => {
        const offers = steady(before?.[id]?.offers, desk.offers, missed, refKey);
        const escrows = steady(before?.[id]?.escrows, desk.escrows, missed, refKey);
        for (const key of [...offers.held, ...escrows.held]) held.add(key);
        return [id, { offers: offers.list, escrows: escrows.list }];
      }),
    );
    return { next, held };
  });

  if (!ready || desks === null) {
    return (
      <Card title="OTC Desk">
        <p>
          The OTC Desk's contract is not in this build of the page. Run <code>just build</code> from the project root, then
          start the page again.
        </p>
      </Card>
    );
  }

  const books =
    found !== null && desks.every((d) => found[d.pair.id] !== undefined)
      ? desks.map((d) => ({ ...d, offers: found[d.pair.id]!.offers }))
      : null;

  return (
    <>
      {/* The tabs are in the page's language; what they open is still in English. */}
      <nav className="subtabs plain five" aria-label={t("whatToTrade")} lang={lang} dir={dir}>
        <button type="button" className={tab === "book" ? "subtab on" : "subtab"} onClick={() => setTab("book")}>
          <span>{t("tabBook")}</span>
          <small>{t("tabBookNote")}</small>
        </button>
        <button type="button" className={tab === "rfq" ? "subtab on" : "subtab"} onClick={() => setTab("rfq")}>
          <span>{t("tabQuote")}</span>
          <small>{t("tabQuoteNote")}</small>
        </button>
        {/* A faint line sets the two ways to find a trade apart from the three ways to post one. */}
        <span className="subtab-divider" aria-hidden="true" />
        {WAYS.map(([id]) => (
          <button key={id} type="button" className={id === tab ? "subtab on" : "subtab"} onClick={() => setTab(id)}>
            <span>{t(WAY_TABS[id][0])}</span>
            <small>{t(WAY_TABS[id][1])}</small>
          </button>
        ))}
      </nav>
      {/* Each tab shows the wallet in one card with what is the wallet's own there: its requests, its orders, its offers. */}
      {tab === "rfq" ? (
        <QuoteDesk desks={desks} books={books} problem={problem} onChanged={() => void read(true)} />
      ) : tab === "book" ? (
        <>
          <GlobalOrderbook books={books} market={market} problem={problem} onChanged={() => void read(true)} />
          <MyOrdersHistory desks={desks} books={books} onChanged={() => void read(true)} />
        </>
      ) : (
        <>
          <MyOffers
            key={`mine-${tab}`}
            way={tab}
            books={books?.filter((b) => onWay(tab, b.pair)) ?? null}
            market={market}
            problem={problem}
            onChanged={() => void read(true)}
          />
          {desks
            .filter((d) => onWay(tab, d.pair))
            .map((d) => (
              <WitnessedTrades
                key={d.pair.id}
                desk={d.desk}
                pair={d.pair}
                escrows={found?.[d.pair.id]?.escrows ?? null}
                onChanged={() => void read(true)}
              />
            ))}
          <PostOffer
            key={tab}
            desks={desks.filter((d) => onWay(tab, d.pair))}
            fixedSide={sideOf(tab)}
            market={market}
            onPosted={() => void read(true)}
          />
        </>
      )}
    </>
  );
}

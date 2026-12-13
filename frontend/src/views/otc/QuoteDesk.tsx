import {
  BOARD_LIMIT,
  BOARD_PER_WALLET,
  closeQuoteRequest,
  closeRequestPart,
  feeBps,
  fillTerms,
  findQuoteRequests,
  type FoundRequest,
  paymentKeyHash,
  priceOf,
  quoteFor,
  quotesFor,
  requestQuote,
  STABLE_DECIMALS,
} from "cashier-off-chain";
import { useMemo, useState } from "react";

import { useApp } from "../../app";
import { isDevnet } from "../../env";
import { MINUTE, percent } from "../../format";
import { useI18n } from "../../i18n";
import { steady } from "../../steady";
import { useReading } from "../../useReading";
import {
  baseText,
  type BookOf,
  type DeskOf,
  dollars,
  isExpired,
  lacks,
  type Pair,
  readNumber,
  stableText,
  twoCoins,
} from "./shared";
import { Action, Card, Field, Ident, Part } from "../parts";
import { WalletCard } from "../WalletCard";

// Request for quote: the OTC Desk as a traditional desk trades. A client says
// what they sell and how much; market makers answer with firm prices, good
// for a short time; the client accepts the best one, and the trade settles in
// that one transaction. See spec/otc.md, "Request for quote".
//
// A request is a record on chain that locks nothing up. A quote is a private
// offer on the pair's desk, so everything about it (the fee, the expiry, the
// atomic fill) is the desk's own.


/** How long a client may leave a request open. */
const REQUEST_LIFETIMES: [number, number, "hour" | "minute"][] = [
  [15 * MINUTE, 15, "minute"],
  [60 * MINUTE, 1, "hour"],
  [24 * 60 * MINUTE, 24, "hour"],
];

/** How long a market maker's quote stays good. A quote is a firm price, so these are short. */
const QUOTE_LIFETIMES: [number, number, "hour" | "minute"][] = [
  [5 * MINUTE, 5, "minute"],
  [15 * MINUTE, 15, "minute"],
  [60 * MINUTE, 1, "hour"],
];

/** What a client can ask for: one side of a pair, sold for the other. */
type Intent = { pair: Pair; sells: "base" | "stable" };

const sellsName = (i: Intent) => (i.sells === "base" ? i.pair.base : i.pair.stable);
const buysName = (i: Intent) => (i.sells === "base" ? i.pair.stable : i.pair.base);

/** An amount of what a request sells, in words. */
const sellsText = (i: Intent, units: bigint) => (i.sells === "base" ? baseText(i.pair, units) : stableText(i.pair, units));
/** An amount of what a request buys, in words. */
const buysText = (i: Intent, units: bigint) => (i.sells === "base" ? stableText(i.pair, units) : baseText(i.pair, units));

/** Every intent the desk's pairs allow, the stablecoin-for-tADA ones first. */
function intentsOf(desks: DeskOf[]): Intent[] {
  const all = desks.flatMap(({ pair }): Intent[] => [
    { pair, sells: "stable" },
    { pair, sells: "base" },
  ]);
  const rank = (i: Intent) => (twoCoins(i.pair) ? 2 : i.sells === "stable" ? 0 : 1);
  return all.sort((a, b) => rank(a) - rank(b));
}

/** The form a client asks for quotes with. */
function AskForQuotes({ desks, onAsked }: { desks: DeskOf[]; onAsked: () => void }) {
  const { chain, wallets, balances, run, send, now } = useApp();
  const { t, rich, span } = useI18n();
  const wallet = wallets.business;
  const intents = intentsOf(desks);
  const [chosen, setChosen] = useState(0);
  const [size, setSize] = useState("");
  const [lifetime, setLifetime] = useState(60 * MINUTE);
  const intent = intents[chosen]!;
  const { desk } = desks.find((d) => d.pair === intent.pair)!;

  const sells = sellsName(intent);
  const read = readNumber(size, "amount", sells === "tADA" ? "20000" : "10000", t);
  const problem = read !== null && "problem" in read ? read.problem : null;
  const amount = read !== null && "units" in read ? read.units : null;
  const short = amount === null ? null : lacks(balances.business, intent.pair, intent.sells, amount);

  const why = !wallet
    ? t("whyConnectFirst")
    : read === null
      ? t("whyEnterSize", { sells })
      : problem
        ? problem.charAt(0).toLowerCase() + problem.slice(1)
        : short
          ? t("rfqWhyHolds", short)
          : null;

  return (
    <Card
      title={t("rfqTitle")}
      tip={t("rfqTip")}
    >
      <div className="grid">
        <Field label={t("iWantTo")}>
          <select value={chosen} onChange={(e) => setChosen(Number(e.target.value))}>
            {intents.map((i, n) => (
              <option key={`${i.pair.id}-${i.sells}`} value={n}>
                {t("sellBuy", { sell: sellsName(i), buy: buysName(i) })}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("sellLabel", { sells })} hint={t("rfqSellHint", { sells })} problem={problem}>
          <input inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} placeholder={sells === "tADA" ? "20000" : "10000"} />
        </Field>
        <Field label={t("rfqTakeFor")}>
          <select value={lifetime} onChange={(e) => setLifetime(Number(e.target.value))}>
            {REQUEST_LIFETIMES.map(([ms, count, unit]) => (
              <option key={ms} value={ms}>
                {span(count, unit)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {amount !== null && (
        <p className="offer-summary">{rich("rfqSummary", { buys: buysName(intent), amount: sellsText(intent, amount) })}</p>
      )}
      <div className="row">
        <Action
          why={why}
          onClick={() =>
            void run(t("rfqBusy"), async (report) => {
              const built = await requestQuote(chain!, wallet!.wallet, {
                baseUnit: desk.baseUnit,
                stableUnit: desk.stableUnit,
                sells: intent.sells,
                amount: amount!,
                requester: wallet!.address,
                expiresAt: now + lifetime,
              });
              await send(t("rfqDone", { amount: sellsText(intent, amount!) }), built, [wallet!], report);
              setSize("");
              onAsked();
            })
          }
        >
          {t("rfqBusy")}
        </Action>
      </div>
      <p className="fine">{t("rfqNote")}</p>
    </Card>
  );
}

/** One of the connected wallet's own requests, with the quotes it has drawn. */
function MyRequest({ request, book, onChanged }: { request: FoundRequest; book: BookOf; onChanged: () => void }) {
  const { chain, wallets, balances, run, send, now } = useApp();
  const { t, rich, duration } = useI18n();
  const wallet = wallets.business!;
  const intent: Intent = { pair: book.pair, sells: request.sells };
  const quotes = quotesFor(request, book.offers).filter(({ offer }) => !isExpired(offer, now));

  return (
    <div className="proxy-group">
      <div className="row between">
        <div>
          {rich("reqSelling", { amount: sellsText(intent, request.amount), buys: buysName(intent) })}
          <span className="fine">
            {" "}
            · {request.expiresAt > now ? t("reqTakesFor", { time: duration(request.expiresAt - now) }) : t("reqTakesNoLonger")}
          </span>
        </div>
        <Action
          kind="plain"
          onClick={() =>
            void run(t("reqCloseBusy"), async (report) => {
              await send(t("reqClosed"), await closeQuoteRequest(chain!, wallet.wallet, request), [wallet], report);
              onChanged();
            })
          }
        >
          {t("reqCloseBusy")}
        </Action>
      </div>
      {quotes.length === 0 ? (
        <p className="muted">{t("reqNoQuotes")}</p>
      ) : (
        <div className="orderbook">
          <table>
            <thead>
              <tr>
                <th>{t("statReceive")}</th>
                <th>{t("colYouPay")}</th>
                <th className="num">{t("colPrice")}</th>
                <th>{t("colGoodFor")}</th>
                <th>{t("colMaker")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {quotes.map(({ ref, offer }, n) => {
                const terms = fillTerms(offer);
                // The client pays in what they sell, and takes the other side of the maker's offer.
                const short = lacks(balances.business, book.pair, request.sells, terms.pays);
                const gets = buysText(intent, terms.gets);
                const pays = sellsText(intent, terms.pays);
                return (
                  <tr key={`${ref.txHash}#${ref.outputIndex}`}>
                    <td>
                      <strong>{gets}</strong> {n === 0 && quotes.length > 1 && <span className="chip chip-ok">{t("chipBest")}</span>}
                    </td>
                    <td>{pays}</td>
                    <td className="num">{priceOf(offer).toFixed(4)}</td>
                    <td>{offer.expiresAt === null ? t("noExpiry") : offer.expiresAt > now ? duration(offer.expiresAt - now) : t("chipExpired")}</td>
                    <td>
                      <Ident value={offer.maker} keep={6} />
                    </td>
                    <td>
                      <Action
                        why={short ? t("whyNotEnough", { name: short.name }) : null}
                        onClick={() => {
                          if (!window.confirm(t("confirmQuote", { pays, gets, fee: dollars(terms.fee) }))) return;
                          void run(t("quoteAcceptBusy"), async (report) => {
                            // Accepting closes the request in the same transaction.
                            const { built } = await book.desk.fill(wallet.wallet, ref, "stable", [
                              closeRequestPart(request.id, request.requester),
                            ]);
                            await send(t("quoteAccepted", { gets, pays }), built, [wallet], report);
                            onChanged();
                          });
                        }}
                      >
                        {t("accept")}
                      </Action>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Another wallet's request, with the form a market maker quotes it with. */
function QuoteARequest({ request, book, onChanged }: { request: FoundRequest; book: BookOf; onChanged: () => void }) {
  const { wallets, balances, run, send, now } = useApp();
  const { t, rich, duration, span } = useI18n();
  const wallet = wallets.business;
  const { pair, desk } = book;
  const intent: Intent = { pair, sells: request.sells };
  const [price, setPrice] = useState("");
  const [lifetime, setLifetime] = useState(15 * MINUTE);

  // The quote this wallet already has on the request, if it has one that is still good.
  const mine = wallet
    ? quotesFor(request, book.offers).find(
        ({ offer }) => paymentKeyHash(offer.maker) === wallet.keyHash && !isExpired(offer, now),
      )
    : undefined;

  const example = twoCoins(pair) ? "1.0004" : "0.50";
  const read = readNumber(price, "price", example, t);
  const problem = read !== null && "problem" in read ? read.problem : null;
  const quote = read !== null && "units" in read ? quoteFor(request, read.units) : null;
  // The maker sells what the client buys.
  const makerSide = request.sells === "stable" ? "base" : "stable";
  const short = quote === null ? null : lacks(balances.business, pair, makerSide, quote.give);
  const why = !wallet
    ? t("whyConnect")
    : read === null
      ? t("whyYourPrice")
      : problem
        ? problem.charAt(0).toLowerCase() + problem.slice(1)
        : quote === null
          ? t("whyGiveNothing")
          : short
            ? t("whyHolds", short)
            : null;

  return (
    <div className="proxy-group">
      <div>
        {rich("reqSells", { amount: sellsText(intent, request.amount), buys: buysName(intent) })}
        <span className="fine">
          {" "}
          · {request.expiresAt > now ? t("reqTakesFor", { time: duration(request.expiresAt - now) }) : t("reqTakesNoLonger")} ·{" "}
          {rich("reqClient", { who: <Ident value={request.requester} keep={6} /> })}
        </span>
      </div>
      {mine ? (
        <div className="row between">
          <span>
            {rich("yourQuote", { amount: buysText(intent, mine.offer.give), price: priceOf(mine.offer).toFixed(4) })} ·{" "}
            {mine.offer.expiresAt === null
              ? t("goodNoSetTime")
              : mine.offer.expiresAt > now
                ? t("goodFor", { time: duration(mine.offer.expiresAt - now) })
                : t("goodNoLonger")}
          </span>
          <Action
            kind="plain"
            onClick={() =>
              void run(t("withdrawBusy"), async (report) => {
                await send(t("withdrawn"), await desk.cancel(wallet!.wallet, mine.ref), [wallet!], report);
                onChanged();
              })
            }
          >
            {t("withdrawBusy")}
          </Action>
        </div>
      ) : (
        <>
          <div className="grid">
            <Field label={t("priceLabel")} hint={t("priceHint", { base: pair.base, token: pair.stable })} problem={problem}>
              <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={example} />
            </Field>
            <Field label={t("quoteGoodFor")}>
              <select value={lifetime} onChange={(e) => setLifetime(Number(e.target.value))}>
                {QUOTE_LIFETIMES.map(([ms, count, unit]) => (
                  <option key={ms} value={ms}>
                    {span(count, unit)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {quote && (
            <p className="fine">
              {rich("quoteSummary", { give: buysText(intent, quote.give), ask: sellsText(intent, quote.ask), coin: buysName(intent) })}
            </p>
          )}
          <div className="row">
            <Action
              why={why}
              onClick={() =>
                void run(t("sendQuoteBusy"), async (report) => {
                  const { built } = await desk.post(wallet!.wallet, {
                    ...quote!,
                    // Private to the client, and never good for longer than their request.
                    taker: paymentKeyHash(request.requester),
                    expiresAt: Math.min(now + lifetime, request.expiresAt),
                    witness: null,
                  });
                  await send(t("quoteSent", { give: buysText(intent, quote!.give), ask: sellsText(intent, quote!.ask) }), built, [wallet!], report);
                  setPrice("");
                  onChanged();
                })
              }
            >
              {t("sendQuoteBusy")}
            </Action>
          </div>
        </>
      )}
    </div>
  );
}

/** The request-for-quote tab: ask, see the quotes your requests drew, and quote other people's. */
export function QuoteDesk({
  desks,
  books,
  problem,
  onChanged,
}: {
  desks: DeskOf[];
  /** Every desk's open offers, or null until they have all been read. */
  books: BookOf[] | null;
  problem: string | null;
  onChanged: () => void;
}) {
  const { chain, wallets, busy } = useApp();
  const { t } = useI18n();
  const mine = wallets.business?.keyHash ?? null;
  // The board is the newest requests; the connected wallet's own are read whatever else is on it.
  const readRequests = useMemo(
    () => (chain === null ? null : () => findQuoteRequests(chain, Date.now(), mine)),
    [chain, mine],
  );
  // A request on screen stays through one reading that leaves it out (see ../steady), unless it has run out.
  const {
    shown: requests,
    problem: readProblem,
    reload: load,
  } = useReading<FoundRequest[]>(
    readRequests,
    (before, reading, missed) => {
      const { list, held } = steady(before?.filter((r) => r.expiresAt > Date.now()), reading, missed, (r) => r.id);
      return { next: list, held };
    },
    // An action in flight is about to change what there is to read.
    busy !== null,
  );

  // A public indexer lists a new record a few seconds after its transaction confirms.
  const changed = () => {
    onChanged();
    void load(true);
    if (!isDevnet) setTimeout(() => void load(), 8_000);
  };

  // A request on a pair this page does not trade is not shown.
  const bookOf = (r: FoundRequest) => books?.find((b) => b.desk.baseUnit === r.baseUnit && b.desk.stableUnit === r.stableUnit);
  const known = (requests ?? []).filter((r) => bookOf(r) !== undefined);
  const own = known.filter((r) => paymentKeyHash(r.requester) === mine);
  const others = known.filter((r) => paymentKeyHash(r.requester) !== mine);
  const reading = requests === null || books === null;
  const notice = readProblem ?? problem;

  return (
    <>
      <WalletCard role="business" decimals={STABLE_DECIMALS}>
        <Part
          title={t("myRequests")}
          tip={t("myRequestsTip")}
          aside={mine !== null && !reading ? <span className="chip">{own.length}</span> : undefined}
        />
        {mine === null ? (
          <p className="muted">{t("myRequestsConnect")}</p>
        ) : reading ? (
          <p className="muted">{t("myRequestsReading")}</p>
        ) : own.length === 0 ? (
          <p className="muted">{t("myRequestsNone")}</p>
        ) : (
          own.map((r) => <MyRequest key={r.id} request={r} book={bookOf(r)!} onChanged={changed} />)
        )}
      </WalletCard>

      <AskForQuotes desks={desks} onAsked={changed} />

      <Card
        title={t("openRequests")}
        tip={t("openRequestsTip", { fee: percent(feeBps(0n)), limit: BOARD_LIMIT, perWallet: BOARD_PER_WALLET })}
        aside={!reading ? <span className="chip">{others.length}</span> : undefined}
      >
        {notice && <p className="warn">{notice}</p>}
        {reading ? (
          <p className="muted">{t("bookReading")}</p>
        ) : others.length === 0 ? (
          <p className="muted">{t("openRequestsNone")}</p>
        ) : (
          others.map((r) => <QuoteARequest key={r.id} request={r} book={bookOf(r)!} onChanged={changed} />)
        )}
      </Card>
    </>
  );
}

import {
  closeQuoteRequest,
  closeRequestPart,
  type Desk,
  feeBps,
  fillTerms,
  findQuoteRequests,
  type FoundRequest,
  type OfferUtxo,
  paymentKeyHash,
  priceOf,
  quoteFor,
  quotesFor,
  requestQuote,
  STABLE_DECIMALS,
} from "cashier-off-chain";
import { useCallback, useEffect, useRef, useState } from "react";

import { useApp } from "../app";
import { isDevnet } from "../env";
import { errorText, percent, untilText } from "../format";
import { steady } from "../steady";
import { baseText, dollars, lacks, type Pair, readNumber, stableText, twoCoins } from "./otcShared";
import { Action, Card, Field, Ident, Part } from "./parts";
import { WalletCard } from "./WalletCard";

// Request for quote: the OTC Desk as a traditional desk trades. A client says
// what they sell and how much; market makers answer with firm prices, good
// for a short time; the client accepts the best one, and the trade settles in
// that one transaction. See spec/otc.md, "Request for quote".
//
// A request is a record on chain that locks nothing up. A quote is a private
// offer on the pair's desk, so everything about it (the fee, the expiry, the
// atomic fill) is the desk's own.

const MINUTE = 60_000;

/** How long a client may leave a request open. */
const REQUEST_LIFETIMES: [number, string][] = [
  [15 * MINUTE, "15 minutes"],
  [60 * MINUTE, "1 hour"],
  [24 * 60 * MINUTE, "24 hours"],
];

/** How long a market maker's quote stays good. A quote is a firm price, so these are short. */
const QUOTE_LIFETIMES: [number, string][] = [
  [5 * MINUTE, "5 minutes"],
  [15 * MINUTE, "15 minutes"],
  [60 * MINUTE, "1 hour"],
];

const POLL_MS = isDevnet ? 5_000 : 30_000;
/** How soon the requests are read again when a reading left out one that is on screen. */
const RECHECK_MS = isDevnet ? 2_000 : 6_000;

/** A desk of the OTC Desk, and what was last read from it. */
export type DeskOf = { pair: Pair; desk: Desk };
export type BookOf = DeskOf & { offers: OfferUtxo[] };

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
  const wallet = wallets.business;
  const intents = intentsOf(desks);
  const [chosen, setChosen] = useState(0);
  const [size, setSize] = useState("");
  const [lifetime, setLifetime] = useState(60 * MINUTE);
  const intent = intents[chosen]!;
  const { desk } = desks.find((d) => d.pair === intent.pair)!;

  const sells = sellsName(intent);
  const read = readNumber(size, "The amount", sells === "tADA" ? "20000" : "10000");
  const problem = read !== null && "problem" in read ? read.problem : null;
  const amount = read !== null && "units" in read ? read.units : null;
  const short = amount === null ? null : lacks(balances.business, intent.pair, intent.sells, amount);

  const why = !wallet
    ? "connect your wallet first"
    : read === null
      ? `enter how much ${sells} to sell`
      : problem
        ? problem.charAt(0).toLowerCase() + problem.slice(1)
        : short
          ? `your wallet holds ${short.held} ${short.name}: ask for less, or add ${short.name} to it`
          : null;

  return (
    <Card
      title="Request a quote"
      tip="Say what you want to sell and how much. Market makers answer with firm prices, and you accept the best one. Nothing is locked up until you accept."
    >
      <div className="grid">
        <Field label="I want to">
          <select value={chosen} onChange={(e) => setChosen(Number(e.target.value))}>
            {intents.map((i, n) => (
              <option key={`${i.pair.id}-${i.sells}`} value={n}>
                Sell {sellsName(i)}, buy {buysName(i)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={`Sell ${sells}`} hint={`How much ${sells} you are selling`} problem={problem}>
          <input inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} placeholder={sells === "tADA" ? "20000" : "10000"} />
        </Field>
        <Field label="Take quotes for">
          <select value={lifetime} onChange={(e) => setLifetime(Number(e.target.value))}>
            {REQUEST_LIFETIMES.map(([ms, label]) => (
              <option key={ms} value={ms}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {amount !== null && (
        <p className="offer-summary">
          You ask market makers what they will pay in <strong>{buysName(intent)}</strong> for{" "}
          <strong>{sellsText(intent, amount)}</strong>.
        </p>
      )}
      <div className="row">
        <Action
          why={why}
          onClick={() =>
            void run("Request quotes", async (report) => {
              const built = await requestQuote(chain!, wallet!.wallet, {
                baseUnit: desk.baseUnit,
                stableUnit: desk.stableUnit,
                sells: intent.sells,
                amount: amount!,
                requester: wallet!.address,
                expiresAt: now + lifetime,
              });
              await send(`Asked for quotes on ${sellsText(intent, amount!)}`, built, [wallet!], report);
              setSize("");
              onAsked();
            })
          }
        >
          Request quotes
        </Action>
      </div>
      <p className="fine">
        Asking costs only the network fee and locks nothing up. When you accept a quote, the trade settles in that one
        transaction, and you pay the desk fee as its taker.
      </p>
    </Card>
  );
}

/** One of the connected wallet's own requests, with the quotes it has drawn. */
function MyRequest({ request, book, onChanged }: { request: FoundRequest; book: BookOf; onChanged: () => void }) {
  const { chain, wallets, balances, run, send, now } = useApp();
  const wallet = wallets.business!;
  const intent: Intent = { pair: book.pair, sells: request.sells };
  const quotes = quotesFor(request, book.offers).filter(({ offer }) => offer.expiresAt === null || offer.expiresAt > now);

  return (
    <div className="proxy-group">
      <div className="row between">
        <div>
          <strong>Selling {sellsText(intent, request.amount)}</strong> for {buysName(intent)}
          <span className="fine"> · takes quotes for {untilText(request.expiresAt, now) ?? "no longer"}</span>
        </div>
        <Action
          kind="plain"
          onClick={() =>
            void run("Close request", async (report) => {
              await send("Quote request closed", await closeQuoteRequest(chain!, wallet.wallet, request), [wallet], report);
              onChanged();
            })
          }
        >
          Close request
        </Action>
      </div>
      {quotes.length === 0 ? (
        <p className="muted">No quotes yet. Market makers see your request on this page and answer here.</p>
      ) : (
        <div className="orderbook">
          <table>
            <thead>
              <tr>
                <th>You receive</th>
                <th>You pay, fee included</th>
                <th className="num">Price</th>
                <th>Good for</th>
                <th>Market maker</th>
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
                      <strong>{gets}</strong> {n === 0 && quotes.length > 1 && <span className="chip chip-ok">Best</span>}
                    </td>
                    <td>{pays}</td>
                    <td className="num">{priceOf(offer).toFixed(4)}</td>
                    <td>{offer.expiresAt === null ? "No expiry" : (untilText(offer.expiresAt, now) ?? "Expired")}</td>
                    <td>
                      <Ident value={offer.maker} keep={6} />
                    </td>
                    <td>
                      <Action
                        why={short ? `not enough ${short.name}` : null}
                        onClick={() => {
                          const question = `Accept this quote? You pay ${pays} and receive ${gets}, the desk fee of ${dollars(terms.fee)} included, in one transaction.`;
                          if (!window.confirm(question)) return;
                          void run("Accept quote", async (report) => {
                            // Accepting closes the request in the same transaction.
                            const { built } = await book.desk.fill(wallet.wallet, ref, "stable", [
                              closeRequestPart(request.id, request.requester),
                            ]);
                            await send(`Quote accepted: ${gets} for ${pays}`, built, [wallet], report);
                            onChanged();
                          });
                        }}
                      >
                        Accept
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
  const wallet = wallets.business;
  const { pair, desk } = book;
  const intent: Intent = { pair, sells: request.sells };
  const [price, setPrice] = useState("");
  const [lifetime, setLifetime] = useState(15 * MINUTE);

  // The quote this wallet already has on the request, if it has one that is still good.
  const mine = wallet
    ? quotesFor(request, book.offers).find(
        ({ offer }) => paymentKeyHash(offer.maker) === wallet.keyHash && (offer.expiresAt === null || offer.expiresAt > now),
      )
    : undefined;

  const example = twoCoins(pair) ? "1.0004" : "0.50";
  const read = readNumber(price, "The price", example);
  const problem = read !== null && "problem" in read ? read.problem : null;
  const quote = read !== null && "units" in read ? quoteFor(request, read.units) : null;
  // The maker sells what the client buys.
  const makerSide = request.sells === "stable" ? "base" : "stable";
  const short = quote === null ? null : lacks(balances.business, pair, makerSide, quote.give);
  const why = !wallet
    ? "connect your wallet"
    : read === null
      ? "enter your price"
      : problem
        ? problem.charAt(0).toLowerCase() + problem.slice(1)
        : quote === null
          ? "at that price you would give nothing: change the price"
          : short
            ? `your wallet holds ${short.held} ${short.name}`
            : null;

  return (
    <div className="proxy-group">
      <div>
        <strong>Sells {sellsText(intent, request.amount)}</strong>, buys {buysName(intent)}
        <span className="fine">
          {" "}
          · takes quotes for {untilText(request.expiresAt, now) ?? "no longer"} · client{" "}
          <Ident value={request.requester} keep={6} />
        </span>
      </div>
      {mine ? (
        <div className="row between">
          <span>
            Your quote: <strong>{buysText(intent, mine.offer.give)}</strong> at {priceOf(mine.offer).toFixed(4)} · good for{" "}
            {mine.offer.expiresAt === null ? "no set time" : (untilText(mine.offer.expiresAt, now) ?? "no longer")}
          </span>
          <Action
            kind="plain"
            onClick={() =>
              void run("Withdraw quote", async (report) => {
                await send("Quote withdrawn", await desk.cancel(wallet!.wallet, mine.ref), [wallet!], report);
                onChanged();
              })
            }
          >
            Withdraw quote
          </Action>
        </div>
      ) : (
        <>
          <div className="grid">
            <Field label="@ this stablecoin value" hint={`Your price for 1 ${pair.base}, in ${pair.stable}`} problem={problem}>
              <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={example} />
            </Field>
            <Field label="Quote good for">
              <select value={lifetime} onChange={(e) => setLifetime(Number(e.target.value))}>
                {QUOTE_LIFETIMES.map(([ms, label]) => (
                  <option key={ms} value={ms}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {quote && (
            <p className="fine">
              You sell <strong>{buysText(intent, quote.give)}</strong> and receive <strong>{sellsText(intent, quote.ask)}</strong>.
              Your {buysName(intent)} is held in the quote until the client accepts, the quote runs out, or you withdraw it.
            </p>
          )}
          <div className="row">
            <Action
              why={why}
              onClick={() =>
                void run("Send quote", async (report) => {
                  const { built } = await desk.post(wallet!.wallet, {
                    ...quote!,
                    // Private to the client, and never good for longer than their request.
                    taker: paymentKeyHash(request.requester),
                    expiresAt: Math.min(now + lifetime, request.expiresAt),
                    witness: null,
                  });
                  await send(`Quote sent: ${buysText(intent, quote!.give)} for ${sellsText(intent, quote!.ask)}`, built, [wallet!], report);
                  setPrice("");
                  onChanged();
                })
              }
            >
              Send quote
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
  const mine = wallets.business?.keyHash ?? null;
  const [requests, setRequests] = useState<FoundRequest[] | null>(null);
  const [readProblem, setReadProblem] = useState<string | null>(null);

  const turn = useRef(0);
  // What is on screen, and what the last reading left out of it (see ../steady).
  const onScreen = useRef<FoundRequest[] | undefined>(undefined);
  const missed = useRef(new Set<string>());
  const recheck = useRef<ReturnType<typeof setTimeout> | null>(null);
  // As on the desk itself: a reading made after this page's own transaction is
  // `sure`; any other may be short, so a request it leaves out stays until a
  // second reading leaves it out too.
  const load = useCallback(
    async (sure = false) => {
      if (chain === null) return;
      const now = ++turn.current;
      try {
        const found = await findQuoteRequests(chain, Date.now());
        if (now !== turn.current) return;
        // A request that has run out is gone whatever a reading says.
        const before = sure ? undefined : onScreen.current?.filter((r) => r.expiresAt > Date.now());
        const { list, held } = steady(before, found, missed.current, (r) => r.id);
        missed.current = held;
        onScreen.current = list;
        setRequests(list);
        setReadProblem(null);
        if (recheck.current !== null) clearTimeout(recheck.current);
        recheck.current = held.size > 0 ? setTimeout(() => void load(), RECHECK_MS) : null;
      } catch (e) {
        if (now === turn.current) setReadProblem(errorText(e));
      }
    },
    [chain],
  );

  // Read now, again whenever an action finishes, and on a timer while the page is visible.
  useEffect(() => {
    if (busy !== null) return;
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, POLL_MS);
    return () => {
      clearInterval(timer);
      if (recheck.current !== null) clearTimeout(recheck.current);
      recheck.current = null;
    };
  }, [load, busy]);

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
          title="My requests"
          tip="The quotes your requests have drawn, the best first. Accepting one settles the trade and closes the request."
          aside={mine !== null && !reading ? <span className="chip">{own.length}</span> : undefined}
        />
        {mine === null ? (
          <p className="muted">Your requests, and the quotes they draw, show here once your wallet is connected.</p>
        ) : reading ? (
          <p className="muted">Reading your requests…</p>
        ) : own.length === 0 ? (
          <p className="muted">You have no open requests. Ask for quotes below.</p>
        ) : (
          own.map((r) => <MyRequest key={r.id} request={r} book={bookOf(r)!} onChanged={changed} />)
        )}
      </WalletCard>

      <AskForQuotes desks={desks} onAsked={changed} />

      <Card
        title="Open requests"
        tip={`For market makers: what clients are asking for. Answer with your price. Your quote is a firm offer only that client can accept, and the desk fee (${percent(feeBps(0n))} below $100,000) is paid by the client.`}
        aside={!reading ? <span className="chip">{others.length}</span> : undefined}
      >
        {notice && <p className="warn">{notice}</p>}
        {reading ? (
          <p className="muted">Reading the desk…</p>
        ) : others.length === 0 ? (
          <p className="muted">No open requests from other wallets right now.</p>
        ) : (
          others.map((r) => <QuoteARequest key={r.id} request={r} book={bookOf(r)!} onChanged={changed} />)
        )}
      </Card>
    </>
  );
}

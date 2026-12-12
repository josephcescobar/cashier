import {
  Desk,
  type EscrowUtxo,
  feeBps,
  type FeeIn,
  fillTerms,
  hasDeskValidator,
  makerPrepaid,
  MIN_NOTIONAL,
  notionalOf,
  type Offer,
  type OfferUtxo,
  orderHistory,
  type Outcome,
  type PastOrder,
  paymentKeyHash,
  PLATFORM_SHARE,
  platformCut,
  priceOf,
  REVIEW_WINDOW_MS,
  type Side,
  STABLE_DECIMALS,
  takerEdge,
} from "cashier-off-chain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useApp } from "../app";
import { config, isDevnet } from "../env";
import { dateTime, duration, errorText, percent, untilText } from "../format";
import { WITNESSES } from "../witnesses";
import { Action, Card, Field, Ident, Stat, Tip } from "./parts";
import {
  baseText,
  deskConfig,
  dollars,
  lacks,
  type Pair,
  PAIRS,
  readNumber,
  stableText,
  twoCoins,
} from "./otcShared";
import { adaInUnits, type Market, useAdaPrice } from "../price";
import { steady } from "../steady";
import { QuoteDesk } from "./QuoteDesk";
import { WalletCard } from "./WalletCard";

// The OTC Desk: one pair traded in one atomic transaction, or, with a
// witness, through an escrow the witness approves. See spec/otc.md. The pairs
// are ADA against each stablecoin, and one stablecoin against the other. The
// page is laid out by what a trader comes to do (ADA to Stable, Stable to
// ADA, Stable to Stable); the pair is picked in the form an offer is posted
// with, and each way's list holds the offers of all its pairs. On the test networks
// the stablecoins are tUSDCx and tUSDM, standing in for USDCx and USDM. The
// first tab, the Global Orderbook, lists every pair's open offers together.

const MINUTE = 60_000;
const EXPIRIES: [number | null, string][] = [
  [15 * MINUTE, "15 minutes"],
  [60 * MINUTE, "1 hour"],
  [24 * 60 * MINUTE, "24 hours"],
  [7 * 24 * 60 * MINUTE, "7 days"],
  [null, "No expiry"],
];

const POLL_MS = isDevnet ? 5_000 : 30_000;
/** How soon the desk is read again when a reading left out something that is on screen. */
const RECHECK_MS = isDevnet ? 2_000 : 6_000;

const refKey = (entry: { ref: { txHash: string; outputIndex: number } }) => `${entry.ref.txHash}#${entry.ref.outputIndex}`;

/** On a test network a trader may name any address as the witness, to try the flow. */
const ANY_WITNESS = config.network !== "mainnet";

/**
 * What a trader comes to do, which is how the desk is laid out: sell ADA for
 * a stablecoin, sell a stablecoin for ADA, or swap one stablecoin for the
 * other. The first two trade on the ADA pairs; which one is chosen in the
 * form an offer is posted with.
 */
type Way = "adaToStable" | "stableToAda" | "stableToStable";

const WAYS: [Way, string, string][] = [
  ["adaToStable", "tADA to Stable", "Sell tADA for a stablecoin"],
  ["stableToAda", "Stable to tADA", "Sell a stablecoin for tADA"],
  ["stableToStable", "Stable to Stable", "Swap between stablecoins"],
];

/** Whether a way trades on a pair: the ADA ways on the ADA pairs, a swap on the pair of two stablecoins. */
const onWay = (way: Way, pair: Pair) => (way === "stableToStable") === twoCoins(pair);

/** The side a trader's own offer takes on a way: fixed on the ADA ways, theirs to choose on a swap. */
const sideOf = (way: Way): Side | null =>
  way === "adaToStable" ? "sellBase" : way === "stableToAda" ? "sellStable" : null;

/** A witness's name when the platform lists them, else their address. */
function witnessName(address: string) {
  const listed = WITNESSES.find((w) => w.address === address);
  return listed ? listed.name : <Ident value={address} keep={6} />;
}

/** What an offer sells, in words. */
function selling(offer: Offer, pair: Pair): string {
  return offer.side === "sellBase" ? baseText(pair, offer.give) : stableText(pair, offer.give);
}

/** A quote typed into the form, read into amounts. Null when not yet valid. */
function readQuote(side: Side, give: bigint, price: bigint) {
  // ADA and both stablecoins have 6 decimal places.
  const ask = side === "sellBase" ? (give * price) / 1_000_000n : (give * 1_000_000n) / price;
  return ask <= 0n ? null : { give, ask };
}

function PostOffer({
  desks,
  fixedSide,
  onPosted,
}: {
  /** The pairs an offer can be posted on from here: the trader picks one. */
  desks: { pair: Pair; desk: Desk }[];
  /** The side every offer posted here takes, or null when the trader chooses it. */
  fixedSide: Side | null;
  onPosted: () => void;
}) {
  const { wallets, balances, run, send, now } = useApp();
  const wallet = wallets.business;
  const [pairId, setPairId] = useState(desks[0]!.pair.id);
  const { pair, desk } = desks.find((d) => d.pair.id === pairId) ?? desks[0]!;
  const { base, stable: token } = pair;
  const [chosenSide, setSide] = useState<Side>("sellBase");
  const side = fixedSide ?? chosenSide;
  const [size, setSize] = useState("");
  const [price, setPrice] = useState("");
  const [privateTo, setPrivateTo] = useState("");
  const [expiry, setExpiry] = useState<number | null>(60 * MINUTE);
  // "none", a listed witness's address, or "other" for one typed in.
  const [witnessChoice, setWitnessChoice] = useState("none");
  const [otherWitness, setOtherWitness] = useState("");

  // What the offer sells and what it buys, by name.
  const sells = side === "sellBase" ? base : token;
  const buys = side === "sellBase" ? token : base;
  const sizeExample = sells === "tADA" ? "20000" : "10000";
  const priceExample = twoCoins(pair) ? "1.0004" : "0.50";
  const sizeRead = readNumber(size, "The amount", sizeExample);
  const priceRead = readNumber(price, "The price", priceExample);
  const sizeProblem = sizeRead !== null && "problem" in sizeRead ? sizeRead.problem : null;
  const priceProblem = priceRead !== null && "problem" in priceRead ? priceRead.problem : null;
  const quote =
    sizeRead !== null && "units" in sizeRead && priceRead !== null && "units" in priceRead
      ? readQuote(side, sizeRead.units, priceRead.units)
      : null;
  const notional = quote ? notionalOf({ side, ...quote }) : null;

  let takerKey: string | null = null;
  let takerProblem: string | null = null;
  if (privateTo.trim() !== "") {
    try {
      takerKey = paymentKeyHash(privateTo.trim());
    } catch {
      takerProblem = "that is not a Cardano address with a payment key";
    }
  }

  const witness: string | null =
    witnessChoice === "none" ? null : witnessChoice === "other" ? otherWitness.trim() : witnessChoice;
  let witnessProblem: string | null = null;
  if (witnessChoice === "other") {
    try {
      paymentKeyHash(otherWitness.trim());
    } catch {
      witnessProblem = "enter the witness's wallet address";
    }
  }

  const terms = quote ? fillTerms({ side, ...quote, witness }) : null;
  const belowMinimum = notional !== null && notional < MIN_NOTIONAL;
  const tooSmallForWitness = witness !== null && terms !== null && notional !== null && notional <= terms.fee + terms.witnessFee;

  // What the offer locks up: what it sells, and with a witness the maker's half of the witness fee.
  const short =
    quote === null
      ? null
      : lacks(
          balances.business,
          pair,
          side === "sellBase" ? "base" : "stable",
          quote.give + makerPrepaid({ side, ...quote, witness }),
        );

  // The first thing still missing, said plainly, so the button never sits disabled without a reason.
  const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
  const why = !wallet
    ? "connect your wallet first"
    : sizeRead === null
      ? `enter how much ${sells} to sell`
      : sizeProblem
        ? lower(sizeProblem)
        : priceRead === null
          ? `enter the price: how many ${token} per ${base}`
          : priceProblem
            ? lower(priceProblem)
            : quote === null
              ? `at that price the offer buys less than the smallest unit of ${buys}: sell more, or change the price`
              : (takerProblem ??
        (short ? `your wallet holds ${short.held} ${short.name}: enter a smaller amount, or add ${short.name} to it` : null) ??
        witnessProblem ??
        (tooSmallForWitness ? "too small for a witness" : null) ??
        (belowMinimum && config.network === "mainnet" ? "below the desk minimum" : null));

  return (
    <Card title="Post an offer" tip="An offer is a firm quote. It holds what you sell until someone takes it or you cancel it.">
      <div className="subtabs plain pairs" role="group" aria-label="The pair to trade">
        {desks.map(({ pair: p }) => (
          <button
            key={p.id}
            type="button"
            className={p.id === pair.id ? "subtab on" : "subtab"}
            aria-pressed={p.id === pair.id}
            onClick={() => setPairId(p.id)}
          >
            <span>
              {p.base} / {p.stable}
            </span>
            <small>{twoCoins(p) ? "One stablecoin for the other" : `${p.base} against ${p.stable}`}</small>
          </button>
        ))}
      </div>
      <div className="grid">
        {fixedSide === null && (
          <Field label="I want to">
            <select value={side} onChange={(e) => setSide(e.target.value as Side)}>
              <option value="sellBase">Sell {base}, buy {token}</option>
              <option value="sellStable">Sell {token}, buy {base}</option>
            </select>
          </Field>
        )}
        <Field label={`Sell ${sells}`} hint={`How much ${sells} you are selling, to buy ${buys}`} problem={sizeProblem}>
          <input inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} placeholder={sizeExample} />
        </Field>
        <Field label="@ this stablecoin value" hint={`Your price for 1 ${base}, in ${token}`} problem={priceProblem}>
          <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={priceExample} />
        </Field>
        <Field label="Expires after">
          <select value={expiry ?? ""} onChange={(e) => setExpiry(e.target.value === "" ? null : Number(e.target.value))}>
            {EXPIRIES.map(([ms, label]) => (
              <option key={label} value={ms ?? ""}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field
        label="Private to (optional)"
        tip="Paste your counterparty's wallet address to make this a private deal. Only that wallet can take it. Leave it empty to show the offer to everyone."
        hint={takerProblem ?? undefined}
      >
        <input value={privateTo} onChange={(e) => setPrivateTo(e.target.value)} placeholder="addr_test1…" />
      </Field>

      <Field
        label="Witness (optional)"
        tip={`A security specialist who reviews the trade and signs it by hand before it settles. After both of you sign, the funds wait in escrow for up to ${duration(REVIEW_WINDOW_MS)}. With no decision by then, each of you can take your own funds back, with no fees.`}
        hint={witnessProblem ?? undefined}
      >
        <select value={witnessChoice} onChange={(e) => setWitnessChoice(e.target.value)}>
          <option value="none">No witness</option>
          {WITNESSES.map((w) => (
            <option key={w.address} value={w.address}>
              {w.name} · {w.about}
            </option>
          ))}
          {ANY_WITNESS && <option value="other">Another wallet (test networks only)</option>}
        </select>
      </Field>
      {witnessChoice === "other" && (
        <Field label="Witness's wallet address">
          <input value={otherWitness} onChange={(e) => setOtherWitness(e.target.value)} placeholder="addr_test1…" />
        </Field>
      )}
      {WITNESSES.length === 0 && (
        <p className="fine">
          The platform's witnesses are being signed on.
          {ANY_WITNESS ? " Until then, on this test network you can name any wallet as the witness." : ""}
        </p>
      )}

      {quote && notional !== null && terms && (
        <p className="offer-summary">
          You sell{" "}
          <strong>{side === "sellBase" ? baseText(pair, quote.give) : stableText(pair, quote.give)}</strong> and buy{" "}
          <strong>{side === "sellBase" ? stableText(pair, quote.ask) : baseText(pair, quote.ask)}</strong>, at{" "}
          {priceOf({ side, ...quote }).toFixed(4)} {token} per {base}.
        </p>
      )}
      {quote && notional !== null && terms && (
        <div className="stats">
          <Stat
            label="You receive"
            value={side === "sellBase" ? stableText(pair, terms.makerGets) : baseText(pair, terms.makerGets)}
            note={side === "sellBase" && terms.makerShare > 0n ? `after your half of the witness fee, ${dollars(terms.makerShare)}` : undefined}
          />
          <Stat label="Trade size" value={dollars(notional)} />
          <Stat
            label="Desk fee"
            value={percent(feeBps(notional))}
            note={`${dollars(terms.fee)}, paid by the taker${twoCoins(pair) && witness === null ? `, in ${base} or ${token}` : ""}`}
          />
          {witness !== null && (
            <Stat
              label="Witness fee"
              value={dollars(terms.witnessFee)}
              note={`0.10%, at least $100, half each. ${PLATFORM_SHARE}% to the platform.`}
            />
          )}
        </div>
      )}
      {side === "sellStable" && terms && terms.makerShare > 0n && (
        <p className="fine">
          Selling {token} with a witness, your half of the witness fee ({dollars(terms.makerShare)}) is held in the offer with
          what you sell, and comes back to you if the trade does not go through.
        </p>
      )}
      {belowMinimum && (
        <p className="fine">
          Below the desk minimum of {dollars(MIN_NOTIONAL)}. On mainnet the desk will only take trades from that size; on this
          test network any size is allowed so you can try it out.
        </p>
      )}

      <div className="row">
        <Action
          why={why}
          onClick={() =>
            void run("Post offer", async (report) => {
              const { built } = await desk.post(wallet!.wallet, {
                side,
                ...quote!,
                taker: takerKey,
                expiresAt: expiry === null ? null : now + expiry,
                witness,
              });
              await send("Post an OTC offer", built, [wallet!], report);
              setSize("");
              onPosted();
            })
          }
        >
          Post offer
        </Action>
      </div>
    </Card>
  );
}

/** The way an offer trades, as the tab it is posted from names it. */
const wayOf = (offer: Offer, pair: Pair): Way =>
  twoCoins(pair) ? "stableToStable" : offer.side === "sellBase" ? "adaToStable" : "stableToAda";

const WAY_NAMES: Record<Way, string> = Object.fromEntries(WAYS.map(([id, label]) => [id, label])) as Record<Way, string>;

/** Orders offers the largest first, by what the trade is worth. */
const bySize = (a: OfferUtxo, b: OfferUtxo) => {
  const [x, y] = [notionalOf(a.offer), notionalOf(b.offer)];
  return x === y ? 0 : x > y ? -1 : 1;
};

/** Whether an offer has run out. Its funds stay in it until its maker takes them back. */
const isExpired = (offer: Offer, now: number) => offer.expiresAt !== null && offer.expiresAt <= now;

/** Whether the connected wallet may see an offer: a private one shows only to its two parties. */
const canSee = (offer: Offer, mine: string | null) =>
  offer.taker === null || offer.taker === mine || paymentKeyHash(offer.maker) === mine;

/** What the "vs market" column is, said once for its heading. */
const EDGE_TIP = "What whoever fills the order gains (+) or loses (−) against the market price, with the desk's fees counted.";

/**
 * How far an order is from the market for whoever fills it, as "+1.20%" or
 * "−0.25%". An ADA pair needs the market's price of ADA; two stablecoins are
 * taken to trade one for one.
 */
function edgeText(offer: Offer, pair: Pair, market: Market | null, feeIn: FeeIn) {
  const basePrice = twoCoins(pair) ? 1_000_000n : market ? adaInUnits(market) : null;
  const edge = basePrice === null ? null : takerEdge(offer, basePrice, feeIn);
  if (edge === null) return <span className="edge">–</span>;
  const shown = (Math.abs(edge) * 100).toFixed(2);
  const flat = Number(shown) === 0;
  return (
    <span className={flat ? "edge" : edge > 0 ? "edge up" : "edge down"} title={EDGE_TIP}>
      {flat ? "" : edge > 0 ? "+" : "−"}
      {shown}%
    </span>
  );
}

/** Under a list of orders: the price its "vs market" column was worked out with. */
function MarketNote({ market, now }: { market: Market | null; now: number }) {
  return market ? (
    <p className="fine">
      vs market: what whoever fills an order gains or loses against the market, fees included. Market price: 1 ADA = $
      {market.ada.toFixed(4)}, from CoinMarketCap, {now - market.at < 90_000 ? "just now" : `${duration(now - market.at)} ago`}. tADA is
      priced as ADA, and a stablecoin as $1.
    </p>
  ) : (
    <p className="fine">
      vs market: what whoever fills an order gains or loses against the market, fees included. The market price of ADA could not be
      read just now, so orders in tADA show none.
    </p>
  );
}

/** One open offer, as a table row, with the button to take it or, for its maker, to cancel it. */
function OfferRow({
  desk,
  pair,
  entry,
  feeIn,
  compact = false,
  market,
  onChanged,
}: {
  desk: Desk;
  pair: Pair;
  entry: OfferUtxo;
  /** The coin the desk fee is paid in when the offer is filled. */
  feeIn: FeeIn;
  /** The short row of the Global Orderbook: what kind of order, what it sells and asks, and its size. */
  compact?: boolean;
  /** The market's price of ADA, or null when it is not known. Left out, the row has no "vs market" cell. */
  market?: Market | null;
  onChanged: () => void;
}) {
  const { wallets, balances, run, send, now } = useApp();
  const wallet = wallets.business;
  const { ref, offer } = entry;
  const isMine = wallet !== undefined && paymentKeyHash(offer.maker) === wallet.keyHash;
  const left = offer.expiresAt === null ? null : untilText(offer.expiresAt, now);
  const expired = offer.expiresAt !== null && left === null;
  const terms = fillTerms(offer, twoCoins(pair) ? feeIn : "stable");
  const witnessed = offer.witness !== null;
  const edge = market === undefined ? undefined : <td className="num">{edgeText(offer, pair, market, terms.feeIn)}</td>;
  // The taker pays in the side the offer asks for.
  const short = isMine ? null : lacks(balances.business, pair, offer.side === "sellBase" ? "stable" : "base", terms.pays);
  const take = () => {
    // Fees are on top of what the taker pays, or out of what they get.
    const paid = terms.pays > offer.ask ? " (fees included)" : "";
    const got = terms.gets < offer.give ? " (after fees)" : "";
    const pays = (offer.side === "sellBase" ? stableText(pair, terms.pays) : baseText(pair, terms.pays)) + paid;
    const gets = (offer.side === "sellBase" ? baseText(pair, terms.gets) : stableText(pair, terms.gets)) + got;
    const question = witnessed
      ? `Accept this witnessed trade? You put in ${pays} now. Once the witness approves, you receive ${gets}. If the witness rejects it, or does not decide within ${duration(REVIEW_WINDOW_MS)}, you get your funds back with no fees.`
      : `Fill this offer? You pay ${pays} and receive ${gets}, in one transaction.`;
    if (!window.confirm(question)) return;
    void run(witnessed ? "Accept trade" : "Fill offer", async (report) => {
      const built = witnessed
        ? (await desk.accept(wallet!.wallet, ref)).built
        : (await desk.fill(wallet!.wallet, ref, terms.feeIn)).built;
      await send(witnessed ? "Accept a witnessed OTC trade" : "Fill an OTC offer", built, [wallet!], report);
      onChanged();
    });
  };
  const marks = (
    <>
      {offer.taker !== null && <span className="chip">Private</span>} {witnessed && <span className="chip chip-ok">Witnessed</span>}{" "}
      {expired ? (
        <span className="chip chip-warn">Expired</span>
      ) : left ? (
        <span className="fine" title={dateTime(offer.expiresAt!)}>
          {left} left
        </span>
      ) : (
        !compact && <span className="fine">No expiry</span>
      )}
    </>
  );
  return (
    <tr>
      {compact ? (
        <>
          <td>
            <span className="chip">{WAY_NAMES[wayOf(offer, pair)]}</span>
            {/* In the orderbook the terms sit under the order's name, which leaves room for "vs market". */}
            {edge !== undefined && (offer.taker !== null || witnessed || expired || left) && <div className="order-marks">{marks}</div>}
          </td>
          <td>{selling(offer, pair)}</td>
          <td>{offer.side === "sellBase" ? stableText(pair, offer.ask) : baseText(pair, offer.ask)}</td>
          <td className="num">{priceOf(offer).toFixed(4)}</td>
          <td className="num">{dollars(notionalOf(offer))}</td>
          {edge ?? <td>{marks}</td>}
        </>
      ) : (
        <>
          <td>{selling(offer, pair)}</td>
          <td className="num">
            {priceOf(offer).toFixed(4)} <span className="fine">{pair.stable}</span>
          </td>
          <td className="num">{dollars(notionalOf(offer))}</td>
          {edge}
          <td className="num">
            {dollars(terms.fee + terms.witnessFee)}
            {witnessed && <div className="fine">incl. witness {dollars(terms.witnessFee)}</div>}
          </td>
          <td>
            {marks}
            <div className="fine">
              Maker <Ident value={offer.maker} keep={6} />
            </div>
            {witnessed && <div className="fine">Witness {witnessName(offer.witness!)}</div>}
          </td>
        </>
      )}
      <td>
        {isMine ? (
          <Action
            kind="plain"
            onClick={() =>
              void run(expired ? "Take back offer" : "Cancel offer", async (report) => {
                await send(expired ? "Take back an expired OTC offer" : "Cancel an OTC offer", await desk.cancel(wallet!.wallet, ref), [wallet!], report);
                onChanged();
              })
            }
          >
            {expired ? "Take back" : "Cancel"}
          </Action>
        ) : compact && !wallet ? (
          // The orderbook says once, above the list, that a wallet is needed.
          <button type="button" className="button primary" disabled title="Connect your wallet to take this order">
            {witnessed ? "Accept" : "Fill"}
          </button>
        ) : (
          <Action
            why={
              !wallet
                ? "connect your wallet"
                : expired
                  ? "expired"
                  : short
                    ? compact
                      ? `not enough ${short.name}`
                      : `your wallet holds ${short.held} ${short.name}`
                    : null
            }
            onClick={take}
          >
            {witnessed ? "Accept" : "Fill"}
          </Action>
        )}
      </td>
    </tr>
  );
}

/** The column headings of a list of offers; the Global Orderbook's is the compact one. */
function OfferHead({ compact = false }: { compact?: boolean }) {
  const edge = (
    <th className="num" title={EDGE_TIP}>
      vs market
    </th>
  );
  return (
    <thead>
      {compact ? (
        <tr>
          <th>Order</th>
          <th>Selling</th>
          <th>Asking</th>
          <th className="num">Price</th>
          <th className="num">Size</th>
          {edge}
          <th />
        </tr>
      ) : (
        <tr>
          <th>Selling</th>
          <th className="num">Price</th>
          <th className="num">Size</th>
          {edge}
          <th className="num">Fees</th>
          <th>Terms</th>
          <th />
        </tr>
      )}
    </thead>
  );
}

/** The open offers of one way: the ones posted from its tab, by anyone. */
function OfferBook({
  way,
  books,
  market,
  problem,
  onChanged,
}: {
  way: Way;
  /** The desks this way trades on, with their offers. Null until they have been read. */
  books: DeskBook[] | null;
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

/** A desk of the OTC Desk with what was last read from it. */
type DeskBook = { pair: Pair; desk: Desk; offers: OfferUtxo[] };

/** Every open offer on the OTC Desk, on every pair, the largest first. */
function GlobalOrderbook({
  books,
  market,
  problem,
  onChanged,
}: {
  /** Null until every desk has been read. */
  books: DeskBook[] | null;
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
function MyOrdersHistory({
  desks,
  books,
  onChanged,
}: {
  desks: { pair: Pair; desk: Desk }[];
  /** Null until every desk has been read. */
  books: DeskBook[] | null;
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
      <div className="card-head card-part">
        <div className="card-title">
          <h2>My Orders History</h2>
          <Tip text="Your orders that are no longer open: expired, filled or cancelled, as their maker or as their taker. An expired order still holds what you put in it until you take it back. Past orders are read from your wallet's last 50 transactions." />
        </div>
        {wallet && !reading && (
          <div className="card-aside">
            <span className="chip">{count}</span>
          </div>
        )}
      </div>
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

type Part = "witness" | "maker" | "taker";

/** Witnessed trades the connected wallet is part of: as maker, taker or witness. */
function WitnessedTrades({
  desk,
  pair,
  escrows,
  onChanged,
}: {
  desk: Desk;
  pair: Pair;
  escrows: EscrowUtxo[] | null;
  onChanged: () => void;
}) {
  const { wallets, run, send, now } = useApp();
  const wallet = wallets.business;
  const mine = wallet?.keyHash ?? null;
  if (wallet === undefined || mine === null || escrows === null) return null;

  const partOf = ({ escrow }: EscrowUtxo): Part | null =>
    escrow.offer.witness !== null && paymentKeyHash(escrow.offer.witness) === mine
      ? "witness"
      : paymentKeyHash(escrow.offer.maker) === mine
        ? "maker"
        : paymentKeyHash(escrow.taker) === mine
          ? "taker"
          : null;
  const shown = escrows.filter((e) => partOf(e) !== null);
  if (shown.length === 0) return null;

  const act = (title: string, what: string, build: () => ReturnType<Desk["approve"]>) =>
    void run(title, async (report) => {
      await send(what, await build(), [wallet], report);
      onChanged();
    });

  return (
    <Card
      title="Witnessed trades"
      tip={`Trades both parties have signed, waiting in escrow for their witness. With no decision within ${duration(REVIEW_WINDOW_MS)}, either party can take their funds back.`}
    >
      <table>
        <thead>
          <tr>
            <th>Trade</th>
            <th className="num">Size</th>
            <th>Your part</th>
            <th>Review</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((e) => {
            const { ref, escrow } = e;
            const part = partOf(e)!;
            const left = untilText(escrow.deadline, now);
            const open = left !== null;
            const { witnessFee } = fillTerms(escrow.offer);
            return (
              <tr key={`${ref.txHash}#${ref.outputIndex}`}>
                <td>
                  {selling(escrow.offer, pair)} at {priceOf(escrow.offer).toFixed(4)}
                  <div className="fine">Witness {witnessName(escrow.offer.witness!)}</div>
                </td>
                <td className="num">{dollars(notionalOf(escrow.offer))}</td>
                <td>
                  <span className="chip">{{ witness: "Witness", maker: "Maker", taker: "Taker" }[part]}</span>
                  {part === "witness" && <div className="fine">You earn {dollars(witnessFee - platformCut(witnessFee))}</div>}
                </td>
                <td>
                  {open ? (
                    <span title={dateTime(escrow.deadline)}>{left} left to review</span>
                  ) : (
                    <span className="chip chip-warn">Review window closed</span>
                  )}
                </td>
                <td>
                  <div className="row">
                    {part === "witness" && open && (
                      <Action
                        onClick={() => {
                          if (!window.confirm("Approve this trade? Both parties, the desk and you are paid in one transaction.")) return;
                          act("Approve trade", "Approve a witnessed OTC trade", () => desk.approve(wallet.wallet, ref));
                        }}
                      >
                        Approve
                      </Action>
                    )}
                    {part === "witness" && (
                      <Action
                        kind="danger"
                        onClick={() => {
                          if (!window.confirm("Reject this trade? Both parties get their funds back and no fee is charged.")) return;
                          act("Reject trade", "Reject a witnessed OTC trade", () => desk.reject(wallet.wallet, ref));
                        }}
                      >
                        Reject
                      </Action>
                    )}
                    {part !== "witness" && (
                      <Action
                        kind="plain"
                        why={open ? "waiting for the witness" : null}
                        onClick={() => act("Refund trade", "Refund a witnessed OTC trade", () => desk.refund(wallet.wallet, ref))}
                      >
                        Take funds back
                      </Action>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

export function OtcDeskView() {
  const { chain } = useApp();
  const ready = hasDeskValidator();
  // What one ADA is worth on the market, for the lists' "vs market" column.
  const market = useAdaPrice();
  // Request for quote, the Global Orderbook, or one of the three ways to post a fixed-price offer.
  const [tab, setTab] = useState<Way | "book" | "rfq">("rfq");
  // Each pair is a desk of its own.
  const desks = useMemo(
    () => (chain && ready ? PAIRS.map((pair) => ({ pair, desk: new Desk(chain, deskConfig(pair)) })) : null),
    [chain, ready],
  );
  // Every tab shows more than one desk, so every desk is read whichever tab is open.
  const shown = useMemo(() => desks ?? [], [desks]);
  const [found, setFound] = useState<Record<string, { offers: OfferUtxo[]; escrows: EscrowUtxo[] }> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // Only the latest read of what is on screen is shown.
  const turn = useRef(0);
  // What is on screen, and what the last reading left out of it (see ../steady).
  const onScreen = useRef(found);
  const missed = useRef(new Set<string>());
  const recheck = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A reading made right after one of this page's own transactions confirmed is
  // `sure`: what it leaves out was filled or cancelled, and goes at once. Any
  // other reading may come from a server that is behind, so what it leaves out
  // stays until a second reading, made a few seconds later, leaves it out too.
  const read = useCallback(
    async (sure = false) => {
      if (shown.length === 0) return;
      const mine = ++turn.current;
      try {
        const all = await Promise.all(shown.map((d) => d.desk.read()));
        if (mine !== turn.current) return;
        const before = sure ? null : onScreen.current;
        const held = new Set<string>();
        const next = Object.fromEntries(
          shown.map((d, i) => {
            const offers = steady(before?.[d.pair.id]?.offers, all[i]!.offers, missed.current, refKey);
            const escrows = steady(before?.[d.pair.id]?.escrows, all[i]!.escrows, missed.current, refKey);
            for (const key of [...offers.held, ...escrows.held]) held.add(key);
            return [d.pair.id, { offers: offers.list, escrows: escrows.list }];
          }),
        );
        missed.current = held;
        onScreen.current = next;
        setFound(next);
        setProblem(null);
        if (recheck.current !== null) clearTimeout(recheck.current);
        recheck.current = held.size > 0 ? setTimeout(() => void read(), RECHECK_MS) : null;
      } catch (e) {
        if (mine === turn.current) setProblem(errorText(e));
      }
    },
    [shown],
  );

  useEffect(() => {
    onScreen.current = null;
    missed.current = new Set();
    setFound(null);
    void read();
    const timer = setInterval(() => {
      if (!document.hidden) void read();
    }, POLL_MS);
    return () => {
      clearInterval(timer);
      if (recheck.current !== null) clearTimeout(recheck.current);
      recheck.current = null;
    };
  }, [read]);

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
      <nav className="subtabs plain five" aria-label="What to trade">
        <button type="button" className={tab === "rfq" ? "subtab on" : "subtab"} onClick={() => setTab("rfq")}>
          <span>Request a Quote</span>
          <small>Ask market makers for a price</small>
        </button>
        <button type="button" className={tab === "book" ? "subtab on" : "subtab"} onClick={() => setTab("book")}>
          <span>Global Orderbook</span>
          <small>Every open order, largest first</small>
        </button>
        {WAYS.map(([id, label, note]) => (
          <button key={id} type="button" className={id === tab ? "subtab on" : "subtab"} onClick={() => setTab(id)}>
            <span>{label}</span>
            <small>{note}</small>
          </button>
        ))}
      </nav>
      {/* On the Global Orderbook the wallet is in one card with its orders, under the book. */}
      {tab !== "book" && <WalletCard role="business" decimals={STABLE_DECIMALS} />}
      {tab === "rfq" ? (
        <QuoteDesk desks={desks} books={books} problem={problem} onChanged={() => void read(true)} />
      ) : tab === "book" ? (
        <>
          <GlobalOrderbook books={books} market={market} problem={problem} onChanged={() => void read(true)} />
          <MyOrdersHistory desks={desks} books={books} onChanged={() => void read(true)} />
        </>
      ) : (
        <>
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
            onPosted={() => void read(true)}
          />
          <OfferBook
            key={`book-${tab}`}
            way={tab}
            books={books?.filter((b) => onWay(tab, b.pair)) ?? null}
            market={market}
            problem={problem}
            onChanged={() => void read(true)}
          />
        </>
      )}
    </>
  );
}

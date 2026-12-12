import {
  type Desk,
  feeBps,
  fillTerms,
  makerPrepaid,
  MIN_NOTIONAL,
  notionalOf,
  paymentKeyHash,
  PLATFORM_SHARE,
  priceAgainstMarket,
  priceOf,
  REVIEW_WINDOW_MS,
  type Side,
  takerEdge,
} from "cashier-off-chain";
import { useState } from "react";

import { useApp } from "../../app";
import { config } from "../../env";
import { duration, MINUTE, percent } from "../../format";
import { adaInUnits, type Market } from "../../price";
import { WITNESSES } from "../../witnesses";
import { Action, Card, Field, Stat } from "../parts";
import { baseText, dollars, lacks, type Pair, readNumber, stableText, twoCoins } from "./shared";

const EXPIRIES: [number | null, string][] = [
  [15 * MINUTE, "15 minutes"],
  [60 * MINUTE, "1 hour"],
  [24 * 60 * MINUTE, "24 hours"],
  [7 * 24 * 60 * MINUTE, "7 days"],
  [null, "No expiry"],
];

/** On a test network a trader may name any address as the witness, to try the flow. */
const ANY_WITNESS = config.network !== "mainnet";

/**
 * How far from the market an offer may be before the form speaks up: 10%.
 * Past it in the taker's favour, the maker is giving funds away, and is asked
 * before the offer is posted; past it the other way, nobody will take it.
 */
const FAR_FROM_MARKET = 0.1;

/** A price or an amount in millionths, as it is typed: "0.131789", "1". */
function plain(units: bigint): string {
  const text = units.toString().padStart(7, "0");
  return `${text.slice(0, -6)}.${text.slice(-6)}`.replace(/\.?0+$/, "");
}

/** A share as a percentage with two decimal places, without its sign. */
const share = (fraction: number) => `${(Math.abs(fraction) * 100).toFixed(2)}%`;

/** A quote typed into the form, read into amounts. Null when not yet valid. */
function readQuote(side: Side, give: bigint, price: bigint) {
  // ADA and both stablecoins have 6 decimal places.
  const ask = side === "sellBase" ? (give * price) / 1_000_000n : (give * 1_000_000n) / price;
  return ask <= 0n ? null : { give, ask };
}

export function PostOffer({
  desks,
  fixedSide,
  market,
  onPosted,
}: {
  /** The pairs an offer can be posted on from here: the trader picks one. */
  desks: { pair: Pair; desk: Desk }[];
  /** The side every offer posted here takes, or null when the trader chooses it. */
  fixedSide: Side | null;
  /** The market's price of ADA, or null when it is not known. */
  market: Market | null;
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
  // The price as a distance from the market, when the trader gives it that way: "5" and "below".
  const [against, setAgainst] = useState("");
  const [direction, setDirection] = useState<"below" | "above">("below");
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

  // What one unit of the base is worth on the market, in the stablecoin: two stablecoins trade one for one.
  const basePrice = twoCoins(pair) ? 1_000_000n : market ? adaInUnits(market) : null;
  // A percentage typed in "% from market" sets the price; a price typed by hand clears it.
  const againstRead = readNumber(against, "The percentage", "5");
  const tied =
    againstRead !== null && "units" in againstRead && basePrice !== null
      ? // The percentage is read in millionths; a basis point is a hundredth of one percent.
        priceAgainstMarket(side, basePrice, (direction === "below" ? -1 : 1) * (Number(againstRead.units) / 10_000))
      : null;
  const againstProblem =
    againstRead === null
      ? null
      : "problem" in againstRead
        ? againstRead.problem
        : basePrice === null
          ? "The market price of ADA is not available right now: type the price instead"
          : tied === null
            ? "The percentage below market must be under 100"
            : null;
  // While a percentage is typed the price is the one it gives, or none when it gives none.
  const priceText = against.trim() !== "" ? (tied !== null ? plain(tied) : "") : price;

  const priceRead = readNumber(priceText, "The price", priceExample);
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
  // How far the offer is from the market for whoever takes it, and what each side of it is worth there.
  const edge = quote && basePrice !== null ? takerEdge({ side, ...quote, witness }, basePrice) : null;
  // To the cent: it is said as "about".
  const worth = (units: bigint, isBase: boolean) =>
    ((isBase && basePrice !== null ? (units * basePrice) / 1_000_000n : units) / 10_000n) * 10_000n;
  const giveaway = edge !== null && edge >= FAR_FROM_MARKET;
  const farBelow =
    quote && giveaway
      ? `You sell ${side === "sellBase" ? baseText(pair, quote.give) : stableText(pair, quote.give)}, worth about ${dollars(worth(quote.give, side === "sellBase"))} at the market, for ${side === "sellBase" ? stableText(pair, quote.ask) : baseText(pair, quote.ask)}, worth about ${dollars(worth(quote.ask, side === "sellStable"))}. Whoever takes it gains ${share(edge)}.`
      : null;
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
        : againstProblem
          ? lower(againstProblem)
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
        {desks.map(({ pair: p }) => {
          // A pair is named the way the offer trades it: what it sells first.
          const [first, second] = side === "sellBase" ? [p.base, p.stable] : [p.stable, p.base];
          return (
            <button
              key={p.id}
              type="button"
              className={p.id === pair.id ? "subtab on" : "subtab"}
              aria-pressed={p.id === pair.id}
              onClick={() => setPairId(p.id)}
            >
              <span>
                {first} / {second}
              </span>
              <small>{twoCoins(p) ? "One stablecoin for the other" : `${first} against ${second}`}</small>
            </button>
          );
        })}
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
          <input
            inputMode="decimal"
            value={priceText}
            onChange={(e) => {
              // A price typed by hand is no longer tied to the market.
              setPrice(e.target.value);
              setAgainst("");
            }}
            placeholder={priceExample}
          />
        </Field>
        <Field
          label="Or % from market"
          tip={`Type a percentage and the price is worked out for you. Below market means you sell your ${sells} for that much less than it is worth: a discount for whoever takes the offer. Above market means you ask for that much more.`}
          hint={
            basePrice === null
              ? "The market price of ADA is not available right now"
              : `Market: 1 ${base} = ${plain(basePrice)} ${token}${twoCoins(pair) ? "" : ", from CoinMarketCap"}`
          }
          problem={againstProblem}
        >
          <span className="joined">
            <input
              inputMode="decimal"
              value={against}
              onChange={(e) => {
                // The price is now the percentage's, not the one typed before.
                setAgainst(e.target.value);
                setPrice("");
              }}
              placeholder="5"
              aria-label="Percent from market"
            />
            <select value={direction} onChange={(e) => setDirection(e.target.value as "below" | "above")} aria-label="Below or above market">
              <option value="below">% below market</option>
              <option value="above">% above market</option>
            </select>
          </span>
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
          {edge !== null && (
            <>
              {" "}
              Against the market, whoever takes it {edge >= 0 ? "gains" : "loses"} <strong>{share(edge)}</strong>, fees included.
            </>
          )}
        </p>
      )}
      {farBelow && (
        <p className="warn" role="alert">
          This offer is far below the market. {farBelow} The price is what 1 {base} is worth in {token}, not a discount: to give a
          discount, use “% from market”.
        </p>
      )}
      {edge !== null && edge <= -FAR_FROM_MARKET && (
        <p className="fine">
          This offer is far above the market: whoever takes it would lose {share(edge)}, so it is unlikely to be taken.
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
          onClick={() => {
            // Far below the market, the maker is asked first: such an offer gives funds away.
            if (farBelow && !window.confirm(`This offer is far below the market. ${farBelow} Post it anyway?`)) return;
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
            });
          }}
        >
          Post offer
        </Action>
      </div>
    </Card>
  );
}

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
import { MINUTE, percent } from "../../format";
import { useI18n } from "../../i18n";
import { adaInUnits, type Market } from "../../price";
import { ANY_WITNESS, WITNESSES } from "../../witnesses";
import { Action, Card, Field, Stat } from "../parts";
import { baseText, dollars, lacks, type Pair, readNumber, stableText, twoCoins } from "./shared";

/** How long an offer may stay open: the time in milliseconds, and how it is said ("24 hours"). Null is no expiry. */
const EXPIRIES: [number, number, "day" | "hour" | "minute"][] = [
  [15 * MINUTE, 15, "minute"],
  [60 * MINUTE, 1, "hour"],
  [24 * 60 * MINUTE, 24, "hour"],
  [7 * 24 * 60 * MINUTE, 7, "day"],
];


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
  const { t, rich, ltr, duration, span } = useI18n();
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
  const sizeRead = readNumber(size, "amount", sizeExample, t);

  // What one unit of the base is worth on the market, in the stablecoin: two stablecoins trade one for one.
  const basePrice = twoCoins(pair) ? 1_000_000n : market ? adaInUnits(market) : null;
  // A percentage typed in "% from market" sets the price; a price typed by hand clears it.
  const againstRead = readNumber(against, "percentage", "5", t);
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
          ? t("againstNoMarket")
          : tied === null
            ? t("againstTooHigh")
            : null;
  // While a percentage is typed the price is the one it gives, or none when it gives none.
  const priceText = against.trim() !== "" ? (tied !== null ? plain(tied) : "") : price;

  const priceRead = readNumber(priceText, "price", priceExample, t);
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
      takerProblem = t("notAnAddress");
    }
  }

  const witness: string | null =
    witnessChoice === "none" ? null : witnessChoice === "other" ? otherWitness.trim() : witnessChoice;
  let witnessProblem: string | null = null;
  if (witnessChoice === "other") {
    try {
      paymentKeyHash(otherWitness.trim());
    } catch {
      witnessProblem = t("enterWitnessAddress");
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
      ? t("farBelowDetail", {
          give: side === "sellBase" ? baseText(pair, quote.give) : stableText(pair, quote.give),
          giveWorth: dollars(worth(quote.give, side === "sellBase")),
          ask: side === "sellBase" ? stableText(pair, quote.ask) : baseText(pair, quote.ask),
          askWorth: dollars(worth(quote.ask, side === "sellStable")),
          share: share(edge),
        })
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
    ? t("whyConnectFirst")
    : sizeRead === null
      ? t("whyEnterSize", { sells })
      : sizeProblem
        ? lower(sizeProblem)
        : againstProblem
          ? lower(againstProblem)
          : priceRead === null
            ? t("whyEnterPrice", { token, base })
            : priceProblem
              ? lower(priceProblem)
              : quote === null
                ? t("whyTooLittle", { buys })
                : (takerProblem ??
                  (short ? t("whyHoldsLess", short) : null) ??
                  witnessProblem ??
                  (tooSmallForWitness ? t("whyTooSmallWitness") : null) ??
                  (belowMinimum && config.network === "mainnet" ? t("whyBelowMin") : null));

  return (
    <Card title={t("postTitle")} tip={t("postTip")}>
      <div className="subtabs plain pairs" role="group" aria-label={t("pairGroup")}>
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
              <small>{twoCoins(p) ? t("pairTwoCoins") : t("pairAgainst", { first, second })}</small>
            </button>
          );
        })}
      </div>
      <div className="grid">
        {fixedSide === null && (
          <Field label={t("iWantTo")}>
            <select value={side} onChange={(e) => setSide(e.target.value as Side)}>
              <option value="sellBase">{t("sellBuy", { sell: base, buy: token })}</option>
              <option value="sellStable">{t("sellBuy", { sell: token, buy: base })}</option>
            </select>
          </Field>
        )}
        <Field label={t("sellLabel", { sells })} hint={t("sellHint", { sells, buys })} problem={sizeProblem}>
          <input inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} placeholder={sizeExample} />
        </Field>
        <Field label={t("priceLabel")} hint={t("priceHint", { base, token })} problem={priceProblem}>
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
          label={t("pctLabel")}
          tip={t("pctTip", { sells })}
          hint={
            basePrice === null
              ? t("pctNoMarket")
              : t(twoCoins(pair) ? "pctMarket" : "pctMarketCmc", { rate: ltr(`1 ${base} = ${plain(basePrice)} ${token}`) })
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
              aria-label={t("pctAria")}
            />
            <select value={direction} onChange={(e) => setDirection(e.target.value as "below" | "above")} aria-label={t("pctDirAria")}>
              <option value="below">{t("pctBelow")}</option>
              <option value="above">{t("pctAbove")}</option>
            </select>
          </span>
        </Field>
        <Field label={t("expiresAfter")}>
          <select value={expiry ?? ""} onChange={(e) => setExpiry(e.target.value === "" ? null : Number(e.target.value))}>
            {EXPIRIES.map(([ms, count, unit]) => (
              <option key={ms} value={ms}>
                {span(count, unit)}
              </option>
            ))}
            <option value="">{t("noExpiry")}</option>
          </select>
        </Field>
      </div>
      <Field
        label={t("privateLabel")}
        tip={t("privateTip")}
        hint={takerProblem ?? undefined}
      >
        <input value={privateTo} onChange={(e) => setPrivateTo(e.target.value)} placeholder="addr_test1…" />
      </Field>

      <Field
        label={t("witnessLabel")}
        tip={t("witnessTip", { time: duration(REVIEW_WINDOW_MS) })}
        hint={witnessProblem ?? undefined}
      >
        <select value={witnessChoice} onChange={(e) => setWitnessChoice(e.target.value)}>
          <option value="none">{t("noWitness")}</option>
          {WITNESSES.map((w) => (
            <option key={w.address} value={w.address}>
              {w.name} · {w.aboutKey ? t(w.aboutKey) : w.about}
            </option>
          ))}
          {ANY_WITNESS && <option value="other">{t("otherWallet")}</option>}
        </select>
      </Field>
      {witnessChoice === "other" && (
        <Field label={t("witnessAddress")}>
          <input value={otherWitness} onChange={(e) => setOtherWitness(e.target.value)} placeholder="addr_test1…" />
        </Field>
      )}
      {WITNESSES.length === 0 && (
        <p className="fine">
          {t("witnessesComing")}
          {ANY_WITNESS ? ` ${t("witnessesComingTest")}` : ""}
        </p>
      )}

      {quote && notional !== null && terms && (
        <p className="offer-summary">
          {rich("summary", {
            give: side === "sellBase" ? baseText(pair, quote.give) : stableText(pair, quote.give),
            ask: side === "sellBase" ? stableText(pair, quote.ask) : baseText(pair, quote.ask),
            price: priceOf({ side, ...quote }).toFixed(4),
            token,
            base,
          })}
          {edge !== null && <> {rich(edge >= 0 ? "summaryGains" : "summaryLoses", { share: share(edge) })}</>}
        </p>
      )}
      {farBelow && (
        <p className="warn" role="alert">
          {t("farBelowWarn", { detail: farBelow, base, token })}
        </p>
      )}
      {edge !== null && edge <= -FAR_FROM_MARKET && (
        <p className="fine">
          {t("farAbove", { share: share(edge) })}
        </p>
      )}
      {quote && notional !== null && terms && (
        <div className="stats">
          <Stat
            label={t("statReceive")}
            value={side === "sellBase" ? stableText(pair, terms.makerGets) : baseText(pair, terms.makerGets)}
            note={side === "sellBase" && terms.makerShare > 0n ? t("statReceiveNote", { amount: dollars(terms.makerShare) }) : undefined}
          />
          <Stat label={t("statSize")} value={dollars(notional)} />
          <Stat
            label={t("statDeskFee")}
            value={percent(feeBps(notional))}
            note={
              twoCoins(pair) && witness === null
                ? t("statDeskFeeNoteEither", { amount: dollars(terms.fee), base, token })
                : t("statDeskFeeNote", { amount: dollars(terms.fee) })
            }
          />
          {witness !== null && (
            <Stat
              label={t("statWitnessFee")}
              value={dollars(terms.witnessFee)}
              note={t("statWitnessFeeNote", { share: PLATFORM_SHARE })}
            />
          )}
        </div>
      )}
      {side === "sellStable" && terms && terms.makerShare > 0n && (
        <p className="fine">
          {t("sellStableWitness", { token, amount: dollars(terms.makerShare) })}
        </p>
      )}
      {belowMinimum && (
        <p className="fine">
          {t("belowMinNote", { amount: dollars(MIN_NOTIONAL) })}
        </p>
      )}

      <div className="row">
        <Action
          why={why}
          onClick={() => {
            // Far below the market, the maker is asked first: such an offer gives funds away.
            if (farBelow && !window.confirm(t("confirmFarBelow", { detail: farBelow }))) return;
            void run(t("busyPost"), async (report) => {
              const { built } = await desk.post(wallet!.wallet, {
                side,
                ...quote!,
                taker: takerKey,
                expiresAt: expiry === null ? null : now + expiry,
                witness,
              });
              await send(t("donePost"), built, [wallet!], report);
              setSize("");
              onPosted();
            });
          }}
        >
          {t("busyPost")}
        </Action>
      </div>
    </Card>
  );
}

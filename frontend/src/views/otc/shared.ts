import {
  type DemoCoin,
  demoToken,
  type Desk,
  type DeskConfig,
  notionalOf,
  type Offer,
  type OfferUtxo,
  paymentKeyHash,
  type Side,
  STABLE_DECIMALS,
  toUnits,
} from "cashier-off-chain";

import { serviceFee } from "../../fees";
import { ada, amount } from "../../format";
import type { Translate } from "../../i18n";
import type { Key } from "../../i18n/en";
import { type Balance, heldOf } from "../../wallets";

// What the OTC Desk's screens share: its pairs, how their amounts are
// written, and how what is typed into a form is read.

/** A pair the desk trades: its base asset against the stablecoin trades are sized in. */
/** On the test networks ADA is tADA, and that is the name the desk shows. */
export type Pair = { id: string; base: "tADA" | DemoCoin; stable: DemoCoin };

export const PAIRS: Pair[] = [
  { id: "ada-usdcx", base: "tADA", stable: "tUSDCx" },
  { id: "ada-usdm", base: "tADA", stable: "tUSDM" },
  { id: "usdm-usdcx", base: "tUSDM", stable: "tUSDCx" },
];

/** Whether both sides of the pair are stablecoins, so the fee can be paid in either. */
export const twoCoins = (pair: Pair) => pair.base !== "tADA";

/** Each pair is a desk of its own, with the service's fee address. */
export function deskConfig(pair: Pair): DeskConfig {
  const coin = (which: DemoCoin) => {
    const { policyId, name } = demoToken(which);
    return { policyId, name };
  };
  return {
    base: pair.base === "tADA" ? "ada" : coin(pair.base),
    stable: coin(pair.stable),
    feeAddress: serviceFee.address,
  };
}

export const dollars = (units: bigint) => `$${amount(units, STABLE_DECIMALS)}`;

/** An amount of the pair's base asset, in words. */
export const baseText = (pair: Pair, units: bigint) =>
  pair.base === "tADA" ? `${ada(units)} tADA` : `${amount(units, STABLE_DECIMALS)} ${pair.base}`;

/** An amount of the pair's stablecoin, in words. */
export const stableText = (pair: Pair, units: bigint) => `${amount(units, STABLE_DECIMALS)} ${pair.stable}`;

/** tADA a wallet keeps back for the network fee and the change a transaction leaves. */
const FEE_ROOM = 5_000_000n;

/**
 * What a wallet holds of one side of a pair when that is less than the
 * `units` a trade takes from it, or null when it holds enough. Paying in tADA
 * leaves room for the network fee. A balance not read yet passes: the
 * transaction itself says when the funds are missing.
 */
export function lacks(balance: Balance | undefined, pair: Pair, which: "base" | "stable", units: bigint): { name: string; held: string } | null {
  if (balance === undefined) return null;
  const name = which === "base" ? pair.base : pair.stable;
  if (name === "tADA") {
    return balance.lovelace >= units + FEE_ROOM ? null : { name, held: ada(balance.lovelace) };
  }
  const held = heldOf(balance, demoToken(name).unit);
  return held >= units ? null : { name, held: amount(held, STABLE_DECIMALS) };
}

/** What can be wrong with each kind of number a form takes, as names of lines of the page (see ../../i18n/en). */
const NUMBER_PROBLEMS: Record<"amount" | "percentage" | "price", { decimals: Key; number: Key; zero: Key }> = {
  amount: { decimals: "numAmountDecimals", number: "numAmountNumber", zero: "numAmountZero" },
  percentage: { decimals: "numPercentageDecimals", number: "numPercentageNumber", zero: "numPercentageZero" },
  price: { decimals: "numPriceDecimals", number: "numPriceNumber", zero: "numPriceZero" },
};

/**
 * A number as people type one into the form: "19,000", "$19000", ".15". Null
 * for nothing typed; otherwise its value in millionths, or what is wrong with
 * it, in the page's words, so the form can say which field to fix.
 */
export function readNumber(
  text: string,
  what: keyof typeof NUMBER_PROBLEMS,
  example: string,
  t: Translate,
): { units: bigint } | { problem: string } | null {
  const typed = text.trim().replace(/^\$/, "").replace(/[,\s]/g, "");
  if (typed === "") return null;
  const units = toUnits(typed, 6);
  const problems = NUMBER_PROBLEMS[what];
  if (units === null) {
    return { problem: /^\d*\.\d{7,}$/.test(typed) ? t(problems.decimals) : t(problems.number, { example }) };
  }
  return units > 0n ? { units } : { problem: t(problems.zero) };
}

/** A desk of the OTC Desk: a pair, and the contract it trades on. */
export type DeskOf = { pair: Pair; desk: Desk };

/** A desk with the open offers last read from it. */
export type BookOf = DeskOf & { offers: OfferUtxo[] };

/** What names a UTxO at a desk: its output reference, as text. */
export const refKey = (entry: { ref: { txHash: string; outputIndex: number } }) => `${entry.ref.txHash}#${entry.ref.outputIndex}`;

/**
 * What a trader comes to do, which is how the desk is laid out: sell ADA for
 * a stablecoin, sell a stablecoin for ADA, or swap one stablecoin for the
 * other. The first two trade on the ADA pairs; which one is chosen in the
 * form an offer is posted with.
 */
export type Way = "adaToStable" | "stableToAda" | "stableToStable";

export const WAYS: [Way, string, string][] = [
  ["adaToStable", "tADA to Stable", "Sell tADA for a stablecoin"],
  ["stableToAda", "Stable to tADA", "Sell a stablecoin for tADA"],
  ["stableToStable", "Stable to Stable", "Swap between stablecoins"],
];

/** Whether a way trades on a pair: the ADA ways on the ADA pairs, a swap on the pair of two stablecoins. */
export const onWay = (way: Way, pair: Pair) => (way === "stableToStable") === twoCoins(pair);

/** The side a trader's own offer takes on a way: fixed on the ADA ways, theirs to choose on a swap. */
export const sideOf = (way: Way): Side | null =>
  way === "adaToStable" ? "sellBase" : way === "stableToAda" ? "sellStable" : null;

/** The way an offer trades, as the tab it is posted from names it. */
export const wayOf = (offer: Offer, pair: Pair): Way =>
  twoCoins(pair) ? "stableToStable" : offer.side === "sellBase" ? "adaToStable" : "stableToAda";

/** Each way's name and the line under it on its tab, as names of lines of the page (see ../../i18n/en). */
export const WAY_KEYS: Record<Way, [Key, Key]> = {
  adaToStable: ["tabAdaToStable", "tabAdaToStableNote"],
  stableToAda: ["tabStableToAda", "tabStableToAdaNote"],
  stableToStable: ["tabStableToStable", "tabStableToStableNote"],
};

/** The ways' names in English, for the parts of the desk not translated yet. */
export const WAY_NAMES: Record<Way, string> = Object.fromEntries(WAYS.map(([id, label]) => [id, label])) as Record<Way, string>;

/** Orders offers the largest first, by what the trade is worth. */
export const bySize = (a: OfferUtxo, b: OfferUtxo) => {
  const [x, y] = [notionalOf(a.offer), notionalOf(b.offer)];
  return x === y ? 0 : x > y ? -1 : 1;
};

/** Whether an offer has run out. Its funds stay in it until its maker takes them back. */
export const isExpired = (offer: Offer, now: number) => offer.expiresAt !== null && offer.expiresAt <= now;

/** Whether the connected wallet may see an offer: a private one shows only to its two parties. */
export const canSee = (offer: Offer, mine: string | null) =>
  offer.taker === null || offer.taker === mine || paymentKeyHash(offer.maker) === mine;

/** What an offer sells, in words. */
export function selling(offer: Offer, pair: Pair): string {
  return offer.side === "sellBase" ? baseText(pair, offer.give) : stableText(pair, offer.give);
}

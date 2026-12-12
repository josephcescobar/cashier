import { type DemoCoin, demoToken, type DeskConfig, STABLE_DECIMALS, toUnits } from "cashier-off-chain";

import { serviceFee } from "../fees";
import { ada, amount } from "../format";
import { type Balance, heldOf } from "../wallets";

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
export const FEE_ROOM = 5_000_000n;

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

/**
 * A number as people type one into the form: "19,000", "$19000", ".15". Null
 * for nothing typed; otherwise its value in millionths, or what is wrong with
 * it, in words, so the form can say which field to fix.
 */
export function readNumber(text: string, what: string, example: string): { units: bigint } | { problem: string } | null {
  const typed = text.trim().replace(/^\$/, "").replace(/[,\s]/g, "");
  if (typed === "") return null;
  const units = toUnits(typed, 6);
  if (units === null) {
    return /^\d*\.\d{7,}$/.test(typed)
      ? { problem: `${what} can have at most 6 decimal places` }
      : { problem: `${what} must be a number, like ${example}` };
  }
  return units > 0n ? { units } : { problem: `${what} must be above zero` };
}

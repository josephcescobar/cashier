import { fromUnits } from "cashier-off-chain";

// Small display helpers.

const numberFormat = new Intl.NumberFormat("en-US");

/**
 * An amount with thousands separators. `decimals` says how many decimal
 * places the value's smallest unit stands for: 1500000n with 6 reads "1.5".
 */
export function amount(value: bigint | number, decimals = 0): string {
  if (typeof value === "number" || decimals === 0) return numberFormat.format(value);
  const [whole, fraction] = fromUnits(value, decimals).split(".");
  return numberFormat.format(BigInt(whole!)) + (fraction ? `.${fraction}` : "");
}

/** Lovelace as ADA, with up to two decimals. */
export const ada = (lovelace: bigint) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(Number(lovelace) / 1_000_000);

/** The middle of a long identifier, cut out. */
export const short = (text: string, keep = 8) =>
  text.length <= keep * 2 + 1 ? text : `${text.slice(0, keep)}…${text.slice(-keep)}`;

export const dateTime = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });

/** A minute, in milliseconds. */
export const MINUTE = 60_000;

/** A length of time in the largest unit that reads naturally. */
export function duration(ms: number): string {
  const units: [number, string][] = [
    [24 * 60 * 60 * 1000, "day"],
    [60 * 60 * 1000, "hour"],
    [60 * 1000, "minute"],
    [1000, "second"],
  ];
  for (const [size, name] of units) {
    if (ms >= size) {
      const count = Math.round(ms / size);
      return `${count} ${name}${count === 1 ? "" : "s"}`;
    }
  }
  return "no time";
}

/** A percentage from hundredths of a percent. */
export const percent = (bps: number) => `${bps / 100}%`;

export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** An asset name (hex) as text when it is printable, else as it is. */
export function tokenLabel(hexName: string): string {
  const bytes = hexName.match(/.{2}/g)?.map((b) => parseInt(b, 16)) ?? [];
  const printable = bytes.length > 0 && bytes.every((b) => b >= 0x20 && b < 0x7f);
  return printable ? String.fromCharCode(...bytes) : hexName || "tokens";
}

/** Time left until `at`, or null when it has passed. */
export function untilText(at: number, now: number): string | null {
  return at > now ? duration(at - now) : null;
}

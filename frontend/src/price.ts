import { useEffect, useState } from "react";

// What one ADA is worth on the market, for the OTC Desk to compare orders
// with. The page asks its own server, at /price, which asks CoinMarketCap (see
// ../api/price.js and ../vite.config.ts). The test networks' tADA has no
// market, so ADA's price stands in for it.

/** The market's price of ADA in US dollars, and when the service last set it (POSIX ms). */
export type Market = { ada: number; at: number };

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const entries = (v: unknown): unknown[] => (Array.isArray(v) ? v : isObject(v) ? Object.values(v) : []);

/**
 * Read the price of ADA out of CoinMarketCap's answer to "quotes latest", or
 * null when it is not there. The answer lists coins under `data`, each with
 * its quotes in the currencies asked for; both have been a list in one
 * version of the service and an object keyed by name in another, so either
 * is read. Only a quote in USD is taken.
 */
export function readAdaPrice(body: unknown, now = Date.now()): Market | null {
  if (!isObject(body)) return null;
  // A coin listed under its symbol can itself be a list of the coins that share it.
  const coins = entries(body.data).flatMap((c) => (Array.isArray(c) ? c : [c])).filter(isObject);
  const coin = coins.find((c) => c.slug === "cardano") ?? coins.find((c) => c.symbol === "ADA");
  if (coin === undefined) return null;
  const quote = Array.isArray(coin.quote)
    ? coin.quote.filter(isObject).find((q) => q.symbol === "USD")
    : isObject(coin.quote) && isObject(coin.quote.USD)
      ? coin.quote.USD
      : undefined;
  const price = quote?.price;
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null;
  const updated = typeof quote?.last_updated === "string" ? Date.parse(quote.last_updated) : NaN;
  return { ada: price, at: Number.isFinite(updated) ? updated : now };
}

/** The price as the desk's arithmetic takes it: stablecoin units for one ADA, a stablecoin being one dollar. */
export const adaInUnits = (market: Market): bigint => BigInt(Math.round(market.ada * 1_000_000));

/** The server answers from a cache for five minutes: asking more often gets the same price. */
const ASK_EVERY_MS = 5 * 60_000;

/** The market's price of ADA, asked for now and every five minutes. Null until it is known, and when it cannot be read. */
export function useAdaPrice(): Market | null {
  const [market, setMarket] = useState<Market | null>(null);
  useEffect(() => {
    let stale = false;
    const ask = async () => {
      try {
        const answer = await fetch("/price", { headers: { accept: "application/json" } });
        const read = answer.ok ? readAdaPrice(await answer.json()) : null;
        // A price that could not be read this time does not wipe the last one.
        if (!stale && read !== null) setMarket(read);
      } catch {
        // No price: the desk shows its orders without it.
      }
    };
    void ask();
    const timer = setInterval(() => {
      if (!document.hidden) void ask();
    }, ASK_EVERY_MS);
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, []);
  return market;
}

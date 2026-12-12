import { describe, expect, it } from "vitest";

import { adaInUnits, readAdaPrice } from "./price";

// The market price of ADA: how the page reads the price service's answer.
// Nothing here reaches a network.

const NOW = 1_800_000_000_000;

describe("reading the price of ADA", () => {
  const status = { timestamp: "2026-12-12T15:00:00.000Z", error_code: 0, error_message: null };

  it("reads the answer whose coins and quotes are lists", () => {
    const body = {
      status,
      data: [
        {
          id: 2010,
          name: "Cardano",
          symbol: "ADA",
          slug: "cardano",
          quote: [{ id: 2781, symbol: "USD", price: 0.4321, last_updated: "2026-12-12T14:59:00.000Z" }],
        },
      ],
    };
    expect(readAdaPrice(body, NOW)).toEqual({ ada: 0.4321, at: Date.parse("2026-12-12T14:59:00.000Z") });
  });

  it("reads the answer whose coins and quotes are keyed by name", () => {
    const body = { status, data: { "2010": { slug: "cardano", symbol: "ADA", quote: { USD: { price: 0.5 } } } } };
    expect(readAdaPrice(body, NOW)).toEqual({ ada: 0.5, at: NOW });
    // Keyed by symbol, a coin can be a list of the coins that share the symbol.
    const shared = { status, data: { ADA: [{ slug: "cardano", symbol: "ADA", quote: { USD: { price: 0.5 } } }] } };
    expect(readAdaPrice(shared, NOW)).toEqual({ ada: 0.5, at: NOW });
  });

  it("takes only ADA, only in dollars, and only a real price", () => {
    const quote = [{ symbol: "USD", price: 0.5 }];
    expect(readAdaPrice({ data: [{ slug: "bitcoin", symbol: "BTC", quote }] })).toBeNull();
    expect(readAdaPrice({ data: [{ slug: "cardano", quote: [{ symbol: "EUR", price: 0.5 }] }] })).toBeNull();
    expect(readAdaPrice({ data: [{ slug: "cardano", quote: [{ symbol: "USD", price: 0 }] }] })).toBeNull();
    expect(readAdaPrice({ data: [{ slug: "cardano", quote: [{ symbol: "USD", price: "0.5" }] }] })).toBeNull();
    expect(readAdaPrice({ status: { error_code: 1008, error_message: "rate limit" } })).toBeNull();
    expect(readAdaPrice(null)).toBeNull();
    expect(readAdaPrice("<html>")).toBeNull();
  });

  it("is turned into the desk's units: a stablecoin is one dollar", () => {
    expect(adaInUnits({ ada: 0.4321, at: NOW })).toBe(432_100n);
    expect(adaInUnits({ ada: 0.123456789, at: NOW })).toBe(123_457n);
  });
});

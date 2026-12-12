import { describe, expect, it } from "vitest";

import { source } from "../api/price.js";

// The hosted copy's /price function (../api/price.js): where it asks for the
// market price of ADA. Nothing here reaches a network.

describe("the hosted /price function", () => {
  it("asks CoinMarketCap for ADA in dollars, without a key when it has none", () => {
    expect(source({})).toEqual({
      url: "https://pro-api.coinmarketcap.com/public-api/v3/cryptocurrency/quotes/latest?slug=cardano&convert=USD",
      headers: {},
    });
  });

  it("uses the key the host has, on the keyed address", () => {
    expect(source({ CMC_API_KEY: " abc " })).toEqual({
      url: "https://pro-api.coinmarketcap.com/v3/cryptocurrency/quotes/latest?slug=cardano&convert=USD",
      headers: { "X-CMC_PRO_API_KEY": "abc" },
    });
  });
});

// The hosted copy's way to a market price. The OTC Desk shows how far each
// order is from the market, and for that it needs what one ADA is worth. The
// page asks this function, at /price (see ../vercel.json), and it asks
// CoinMarketCap. The local server's /price path does the same (see
// ../vite.config.ts): keep the two asking for the same thing.
//
// It forwards one fixed request and nothing the page sends, so it cannot be
// used to reach anything else. With CMC_API_KEY set in the host's environment
// it uses that key; without one it uses CoinMarketCap's keyless access, which
// is rate-limited and meant for trying things out. The key never reaches the
// page.

const QUOTE = "/v3/cryptocurrency/quotes/latest?slug=cardano&convert=USD";

// The host's cache answers for five minutes, however many visitors ask, so
// CoinMarketCap is asked a few hundred times a day at most.
const CACHE = "public, s-maxage=300, stale-while-revalidate=600";

/** Where the price is asked for, and with what headers. */
export function source(env = process.env) {
  const key = (env.CMC_API_KEY ?? "").trim();
  return key
    ? { url: `https://pro-api.coinmarketcap.com${QUOTE}`, headers: { "X-CMC_PRO_API_KEY": key } }
    : { url: `https://pro-api.coinmarketcap.com/public-api${QUOTE}`, headers: {} };
}

const refuse = (status, message) =>
  new Response(JSON.stringify({ status_code: status, message }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

async function forward() {
  const { url, headers } = source();
  let answer;
  try {
    answer = await fetch(url, { headers: { accept: "application/json", ...headers } });
  } catch {
    return refuse(502, "The price service could not be reached");
  }
  // An error is not kept: the next visitor asks again.
  if (!answer.ok) return refuse(answer.status === 429 ? 429 : 502, "The price service did not answer");
  return new Response(await answer.arrayBuffer(), {
    status: 200,
    headers: { "content-type": "application/json", "cache-control": CACHE },
  });
}

export const GET = forward;

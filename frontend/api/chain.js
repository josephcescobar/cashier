// The hosted copy's way to the chain. When the interface runs on a host
// (see ../vercel.json) rather than on your own machine, this function stands
// where the local server's /chain path does: the page asks it, and it asks the
// provider, adding the key the host keeps. The key never reaches the page.
//
// Set DEMETER_API_KEY (or BLOCKFROST_PROJECT_ID) in the host's environment.
// Test networks only: a hosted copy never forwards to mainnet.

const NETWORKS = ["preprod", "preview"];

// The only things the page sends rather than reads: a transaction to submit,
// or one to have its script costs worked out.
const POSTS = ["tx/submit", "utils/txs/evaluate", "utils/txs/evaluate/utxos"];

// What the page reads: the chain. A path that starts with anything else (the
// key's own usage figures, the provider's other services) is not forwarded.
const READS = ["accounts", "addresses", "assets", "blocks", "epochs", "genesis", "governance", "metadata", "network", "scripts", "txs"];

const MAX_BODY_BYTES = 200_000;

function provider(env) {
  const network = NETWORKS.includes(env.CARDANO_NETWORK ?? "") ? env.CARDANO_NETWORK : "preprod";
  const demeter = (env.DEMETER_API_KEY ?? "").trim();
  const blockfrost = (env.BLOCKFROST_PROJECT_ID ?? "").trim();
  if (demeter) {
    return {
      base: `https://${demeter}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`,
      headers: {},
    };
  }
  if (blockfrost) {
    return {
      base: `https://cardano-${network}.blockfrost.io/api/v0`,
      headers: { project_id: blockfrost },
    };
  }
  return null;
}

const refuse = (status, message) =>
  new Response(JSON.stringify({ status_code: status, message }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });

/** Where a request goes, or the reason it goes nowhere. */
export function route(request, env = process.env) {
  const to = provider(env);
  if (to === null) return { refusal: refuse(503, "No provider key is set on the host") };

  const url = new URL(request.url, "http://host");
  // The host hands over the part after /chain/ as `path` (see ../vercel.json).
  const path = (url.searchParams.get("path") ?? url.pathname.replace(/^\/(api\/)?chain\/?/, ""))
    .replace(/^\/+|\/+$/g, "");
  url.searchParams.delete("path");
  const segments = path.split("/");
  if (path === "" || !segments.every((s) => /^[A-Za-z0-9_.-]+$/.test(s) && !/^\.+$/.test(s))) {
    return { refusal: refuse(400, "Not a provider path") };
  }
  if (request.method === "POST" && !POSTS.includes(path)) {
    return { refusal: refuse(405, "Only transactions can be sent") };
  }
  if (request.method !== "POST" && !READS.includes(segments[0])) {
    return { refusal: refuse(403, "Not something the page reads") };
  }
  const query = url.searchParams.toString();
  return { url: `${to.base}/${path}${query ? `?${query}` : ""}`, headers: to.headers };
}

async function forward(request) {
  const { refusal, url, headers } = route(request);
  if (refusal) return refusal;

  const init = { method: request.method, headers: { accept: "application/json", ...headers } };
  if (request.method === "POST") {
    const body = await request.arrayBuffer();
    if (body.byteLength > MAX_BODY_BYTES) return refuse(413, "Too large");
    init.body = body;
    init.headers["content-type"] = request.headers.get("content-type") ?? "application/cbor";
  }

  let answer;
  try {
    answer = await fetch(url, init);
  } catch {
    // Said without the error's own words, which can name the provider's address.
    return refuse(502, "The provider could not be reached");
  }
  return new Response(await answer.arrayBuffer(), {
    status: answer.status,
    headers: {
      "content-type": answer.headers.get("content-type") ?? "application/json",
      "cache-control": "no-store",
      // What the provider says is data, whatever it calls itself: never a page to run.
      "x-content-type-options": "nosniff",
    },
  });
}

export const GET = forward;
export const POST = forward;

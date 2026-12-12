import {
  demoToken,
  Desk,
  type DeskConfig,
  feeBps,
  fillTerms,
  hasDeskValidator,
  MIN_NOTIONAL,
  notionalOf,
  type OfferUtxo,
  paymentKeyHash,
  pricePerAda,
  type Side,
  STABLE_DECIMALS,
  toUnits,
} from "cashier-off-chain";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useApp } from "../app";
import { config, isDevnet } from "../env";
import { serviceFee } from "../fees";
import { ada, amount, dateTime, errorText, percent, tokenLabel, untilText } from "../format";
import { Action, Card, Field, Ident, Stat } from "./parts";
import { WalletCard } from "./WalletCard";

// The OTC Desk: ADA traded against a stablecoin in one atomic transaction.
// See spec/otc.md. On the test networks the stablecoin is the demo token,
// standing in for USDCx.

const MINUTE = 60_000;
const EXPIRIES: [number | null, string][] = [
  [15 * MINUTE, "15 minutes"],
  [60 * MINUTE, "1 hour"],
  [24 * 60 * MINUTE, "24 hours"],
  [7 * 24 * 60 * MINUTE, "7 days"],
  [null, "No expiry"],
];

const POLL_MS = isDevnet ? 5_000 : 30_000;

/** The desk this copy of the page trades on: the demo token, and the service's fee address. */
function deskConfig(): DeskConfig {
  const { policyId, name } = demoToken();
  return { stable: { policyId, name }, feeAddress: serviceFee.address };
}

const dollars = (units: bigint) => `$${amount(units, STABLE_DECIMALS)}`;

/** How the desk compares with the largest OTC desk that quotes ADA. */
function Compare() {
  return (
    <Card title="How the desk compares" collapsible tip="Kraken is the largest OTC desk that names ADA. Its figures are from its public pages.">
      <table>
        <thead>
          <tr>
            <th />
            <th>Kraken OTC (ADA)</th>
            <th>Over the Counter</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Minimum trade</td>
            <td>$100,000 by RFQ, $50,000 by chat</td>
            <td>$25,000</td>
          </tr>
          <tr>
            <td>Cost</td>
            <td>Spread, not published</td>
            <td>0.25% below $100K · 0.15% to $1M · 0.10% above</td>
          </tr>
          <tr>
            <td>Settlement</td>
            <td>Within 24 hours, funds sent to the desk first</td>
            <td>One atomic transaction on Cardano</td>
          </tr>
          <tr>
            <td>Counterparty risk</td>
            <td>The desk holds your funds until settlement</td>
            <td>None: both sides swap, or nothing happens</td>
          </tr>
        </tbody>
      </table>
    </Card>
  );
}

/** A quote typed into the form, read into amounts. Null fields are not yet valid. */
function readQuote(side: Side, size: string, price: string) {
  const giveUnits = toUnits(size, 6);
  const priceUnits = toUnits(price, STABLE_DECIMALS);
  if (giveUnits === null || giveUnits <= 0n || priceUnits === null || priceUnits <= 0n) return null;
  // Both ADA and the stablecoin have 6 decimal places.
  const ask = side === "sellAda" ? (giveUnits * priceUnits) / 1_000_000n : (giveUnits * 1_000_000n) / priceUnits;
  if (ask <= 0n) return null;
  return { give: giveUnits, ask };
}

function PostOffer({ desk, token, onPosted }: { desk: Desk; token: string; onPosted: () => void }) {
  const { wallets, run, send, now } = useApp();
  const wallet = wallets.business;
  const [side, setSide] = useState<Side>("sellAda");
  const [size, setSize] = useState("");
  const [price, setPrice] = useState("");
  const [privateTo, setPrivateTo] = useState("");
  const [expiry, setExpiry] = useState<number | null>(60 * MINUTE);

  const quote = readQuote(side, size, price);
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
  const belowMinimum = notional !== null && notional < MIN_NOTIONAL;

  const why =
    !wallet
      ? "connect your wallet first"
      : quote === null
        ? "enter an amount and a price"
        : (takerProblem ?? (belowMinimum && config.network === "mainnet" ? "below the desk minimum" : null));

  return (
    <Card title="Post an offer" tip="An offer is a firm quote. It holds what you sell until someone fills it or you cancel it.">
      <div className="grid">
        <Field label="I want to">
          <select value={side} onChange={(e) => setSide(e.target.value as Side)}>
            <option value="sellAda">Sell ADA for {token}</option>
            <option value="sellStable">Sell {token} for ADA</option>
          </select>
        </Field>
        <Field label={side === "sellAda" ? "ADA to sell" : `${token} to sell`}>
          <input inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} placeholder={side === "sellAda" ? "50000" : "25000"} />
        </Field>
        <Field label={`Price, in ${token} per ADA`}>
          <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.50" />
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
        tip="Paste your counterparty's wallet address to make this a private deal. Only that wallet can fill it. Leave it empty to show the offer to everyone."
        hint={takerProblem ?? undefined}
      >
        <input value={privateTo} onChange={(e) => setPrivateTo(e.target.value)} placeholder="addr_test1…" />
      </Field>

      {quote && notional !== null && (
        <div className="stats">
          <Stat
            label="You receive"
            value={side === "sellAda" ? `${amount(quote.ask, STABLE_DECIMALS)} ${token}` : `${ada(quote.ask)} ADA`}
          />
          <Stat label="Trade size" value={dollars(notional)} />
          <Stat
            label="Desk fee"
            value={percent(feeBps(notional))}
            note={`${dollars(fillTerms({ side, ...quote }).fee)}, paid by the taker`}
          />
        </div>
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
          onClick={() =>
            void run("Post offer", async (report) => {
              const { built } = await desk.post(wallet!.wallet, {
                side,
                ...quote!,
                taker: takerKey,
                expiresAt: expiry === null ? null : now + expiry,
              });
              await send("Post an OTC offer", built, [wallet!], report);
              setSize("");
              onPosted();
            })
          }
        >
          Post offer
        </Action>
      </div>
    </Card>
  );
}

function OfferBook({
  desk,
  token,
  offers,
  problem,
  onChanged,
}: {
  desk: Desk;
  token: string;
  offers: OfferUtxo[] | null;
  problem: string | null;
  onChanged: () => void;
}) {
  const { wallets, run, send, now } = useApp();
  const wallet = wallets.business;
  const mine = wallet?.keyHash ?? null;

  // Private offers are shown only to the two parties.
  const visible = (offers ?? []).filter(
    ({ offer }) => offer.taker === null || offer.taker === mine || paymentKeyHash(offer.maker) === mine,
  );

  return (
    <Card title="Open offers" tip="Every offer on the desk you can fill or cancel. Private offers show only to their two parties.">
      {problem && <p className="warn">{problem}</p>}
      {offers === null ? (
        <p className="muted">Reading the desk…</p>
      ) : visible.length === 0 ? (
        <p className="muted">No open offers yet. Post one above.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Selling</th>
              <th className="num">Price</th>
              <th className="num">Size</th>
              <th className="num">Fee</th>
              <th>Terms</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {visible.map(({ ref, offer }) => {
              const makerKey = paymentKeyHash(offer.maker);
              const isMine = makerKey === mine;
              const left = offer.expiresAt === null ? null : untilText(offer.expiresAt, now);
              const expired = offer.expiresAt !== null && left === null;
              const terms = fillTerms(offer);
              const id = `${ref.txHash}#${ref.outputIndex}`;
              return (
                <tr key={id}>
                  <td>
                    {offer.side === "sellAda" ? `${ada(offer.give)} ADA` : `${amount(offer.give, STABLE_DECIMALS)} ${token}`}
                  </td>
                  <td className="num">{pricePerAda(offer).toFixed(4)}</td>
                  <td className="num">{dollars(notionalOf(offer))}</td>
                  <td className="num">{dollars(terms.fee)}</td>
                  <td>
                    {offer.taker !== null && <span className="chip">Private</span>}{" "}
                    {expired ? (
                      <span className="chip chip-warn">Expired</span>
                    ) : left ? (
                      <span className="fine" title={dateTime(offer.expiresAt!)}>
                        {left} left
                      </span>
                    ) : (
                      <span className="fine">No expiry</span>
                    )}
                    <div className="fine">
                      Maker <Ident value={offer.maker} keep={6} />
                    </div>
                  </td>
                  <td>
                    {isMine ? (
                      <Action
                        kind="plain"
                        onClick={() =>
                          void run("Cancel offer", async (report) => {
                            await send("Cancel an OTC offer", await desk.cancel(wallet!.wallet, ref), [wallet!], report);
                            onChanged();
                          })
                        }
                      >
                        Cancel
                      </Action>
                    ) : (
                      <Action
                        why={!wallet ? "connect your wallet" : expired ? "expired" : null}
                        onClick={() => {
                          const pays =
                            offer.side === "sellAda"
                              ? `${amount(terms.pays, STABLE_DECIMALS)} ${token} (fee included)`
                              : `${ada(terms.pays)} ADA`;
                          const gets =
                            offer.side === "sellAda"
                              ? `${ada(terms.gets)} ADA`
                              : `${amount(terms.gets, STABLE_DECIMALS)} ${token} (after the fee)`;
                          if (!window.confirm(`Fill this offer? You pay ${pays} and receive ${gets}, in one transaction.`)) return;
                          void run("Fill offer", async (report) => {
                            const { built } = await desk.fill(wallet!.wallet, ref);
                            await send("Fill an OTC offer", built, [wallet!], report);
                            onChanged();
                          });
                        }}
                      >
                        Fill
                      </Action>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export function OtcDeskView() {
  const { chain } = useApp();
  const ready = hasDeskValidator();
  const desk = useMemo(() => (chain && ready ? new Desk(chain, deskConfig()) : null), [chain, ready]);
  const token = tokenLabel(demoToken().name);
  const [offers, setOffers] = useState<OfferUtxo[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const read = useCallback(async () => {
    if (desk === null) return;
    try {
      setOffers(await desk.offers());
      setProblem(null);
    } catch (e) {
      setProblem(errorText(e));
    }
  }, [desk]);

  useEffect(() => {
    void read();
    const timer = setInterval(() => {
      if (!document.hidden) void read();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [read]);

  if (!ready || desk === null) {
    return (
      <Card title="OTC Desk">
        <p>
          The OTC Desk's contract is not in this build of the page. Run <code>just build</code> from the project root, then
          start the page again.
        </p>
      </Card>
    );
  }

  return (
    <>
      <WalletCard role="business" tokenName={token} decimals={STABLE_DECIMALS} standardToken />
      <PostOffer desk={desk} token={token} onPosted={() => void read()} />
      <OfferBook desk={desk} token={token} offers={offers} problem={problem} onChanged={() => void read()} />
      <Compare />
    </>
  );
}

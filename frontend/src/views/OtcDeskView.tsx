import {
  type DemoCoin,
  demoToken,
  Desk,
  type DeskConfig,
  type EscrowUtxo,
  feeBps,
  type FeeIn,
  fillTerms,
  hasDeskValidator,
  MIN_NOTIONAL,
  notionalOf,
  type Offer,
  type OfferUtxo,
  paymentKeyHash,
  PLATFORM_SHARE,
  platformCut,
  priceOf,
  REVIEW_WINDOW_MS,
  type Side,
  STABLE_DECIMALS,
  toUnits,
} from "cashier-off-chain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useApp } from "../app";
import { config, isDevnet } from "../env";
import { serviceFee } from "../fees";
import { ada, amount, dateTime, duration, errorText, percent, untilText } from "../format";
import { WITNESSES } from "../witnesses";
import { Action, Card, Field, Ident, Stat } from "./parts";
import { WalletCard } from "./WalletCard";

// The OTC Desk: one pair traded in one atomic transaction, or, with a
// witness, through an escrow the witness approves. See spec/otc.md. The pairs
// are ADA against each stablecoin, and one stablecoin against the other. The
// page is laid out by what a trader comes to do (ADA to Stable, Stable to
// ADA, Stable to Stable) and picks the pair from that. On the test networks
// the stablecoins are tUSDCx and tUSDM, standing in for USDCx and USDM.

const MINUTE = 60_000;
const EXPIRIES: [number | null, string][] = [
  [15 * MINUTE, "15 minutes"],
  [60 * MINUTE, "1 hour"],
  [24 * 60 * MINUTE, "24 hours"],
  [7 * 24 * 60 * MINUTE, "7 days"],
  [null, "No expiry"],
];

const POLL_MS = isDevnet ? 5_000 : 30_000;

/** On a test network a trader may name any address as the witness, to try the flow. */
const ANY_WITNESS = config.network !== "mainnet";

/** A pair the desk trades: its base asset against the stablecoin trades are sized in. */
type Pair = { id: string; base: "ADA" | DemoCoin; stable: DemoCoin };

const PAIRS: Pair[] = [
  { id: "ada-usdcx", base: "ADA", stable: "tUSDCx" },
  { id: "ada-usdm", base: "ADA", stable: "tUSDM" },
  { id: "usdm-usdcx", base: "tUSDM", stable: "tUSDCx" },
];

/**
 * What a trader comes to do, which is how the desk is laid out: sell ADA for
 * a stablecoin, sell a stablecoin for ADA, or swap one stablecoin for the
 * other. The first two trade on the ADA pair of the stablecoin chosen.
 */
type Way = "adaToStable" | "stableToAda" | "stableToStable";

const WAYS: [Way, string, string][] = [
  ["adaToStable", "ADA to Stable", "Sell ADA for a stablecoin"],
  ["stableToAda", "Stable to ADA", "Sell a stablecoin for ADA"],
  ["stableToStable", "Stable to Stable", "Swap one stablecoin for the other"],
];

/** The pair a way trades on, given the stablecoin chosen for the ADA ways. */
const pairOf = (way: Way, coin: DemoCoin): Pair =>
  way === "stableToStable" ? PAIRS[2]! : PAIRS.find((p) => p.base === "ADA" && p.stable === coin)!;

/** The side a trader's own offer takes on a way: fixed on the ADA ways, theirs to choose on a swap. */
const sideOf = (way: Way): Side | null =>
  way === "adaToStable" ? "sellBase" : way === "stableToAda" ? "sellStable" : null;

/** Whether both sides of the pair are stablecoins, so the fee can be paid in either. */
const twoCoins = (pair: Pair) => pair.base !== "ADA";

/** Each pair is a desk of its own, with the service's fee address. */
function deskConfig(pair: Pair): DeskConfig {
  const coin = (which: DemoCoin) => {
    const { policyId, name } = demoToken(which);
    return { policyId, name };
  };
  return {
    base: pair.base === "ADA" ? "ada" : coin(pair.base),
    stable: coin(pair.stable),
    feeAddress: serviceFee.address,
  };
}

const dollars = (units: bigint) => `$${amount(units, STABLE_DECIMALS)}`;

/** An amount of the pair's base asset, in words. */
const baseText = (pair: Pair, units: bigint) =>
  pair.base === "ADA" ? `${ada(units)} ADA` : `${amount(units, STABLE_DECIMALS)} ${pair.base}`;

/** An amount of the pair's stablecoin, in words. */
const stableText = (pair: Pair, units: bigint) => `${amount(units, STABLE_DECIMALS)} ${pair.stable}`;

/** A witness's name when the platform lists them, else their address. */
function witnessName(address: string) {
  const listed = WITNESSES.find((w) => w.address === address);
  return listed ? listed.name : <Ident value={address} keep={6} />;
}

/** What an offer sells, in words. */
function selling(offer: Offer, pair: Pair): string {
  return offer.side === "sellBase" ? baseText(pair, offer.give) : stableText(pair, offer.give);
}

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
          <tr>
            <td>Independent review</td>
            <td>Not offered</td>
            <td>Optional witness: 0.10% (at least $100), split between both parties</td>
          </tr>
        </tbody>
      </table>
    </Card>
  );
}

/** A quote typed into the form, read into amounts. Null when not yet valid. */
function readQuote(side: Side, size: string, price: string) {
  const giveUnits = toUnits(size, 6);
  const priceUnits = toUnits(price, STABLE_DECIMALS);
  if (giveUnits === null || giveUnits <= 0n || priceUnits === null || priceUnits <= 0n) return null;
  // ADA and both stablecoins have 6 decimal places.
  const ask = side === "sellBase" ? (giveUnits * priceUnits) / 1_000_000n : (giveUnits * 1_000_000n) / priceUnits;
  if (ask <= 0n) return null;
  return { give: giveUnits, ask };
}

function PostOffer({
  desk,
  pair,
  fixedSide,
  onPosted,
}: {
  desk: Desk;
  pair: Pair;
  /** The side every offer posted here takes, or null when the trader chooses it. */
  fixedSide: Side | null;
  onPosted: () => void;
}) {
  const { wallets, run, send, now } = useApp();
  const wallet = wallets.business;
  const { base, stable: token } = pair;
  const [chosenSide, setSide] = useState<Side>("sellBase");
  const side = fixedSide ?? chosenSide;
  const [size, setSize] = useState("");
  const [price, setPrice] = useState("");
  const [privateTo, setPrivateTo] = useState("");
  const [expiry, setExpiry] = useState<number | null>(60 * MINUTE);
  // "none", a listed witness's address, or "other" for one typed in.
  const [witnessChoice, setWitnessChoice] = useState("none");
  const [otherWitness, setOtherWitness] = useState("");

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

  const witness: string | null =
    witnessChoice === "none" ? null : witnessChoice === "other" ? otherWitness.trim() : witnessChoice;
  let witnessProblem: string | null = null;
  if (witnessChoice === "other") {
    try {
      paymentKeyHash(otherWitness.trim());
    } catch {
      witnessProblem = "enter the witness's wallet address";
    }
  }

  const terms = quote ? fillTerms({ side, ...quote, witness }) : null;
  const belowMinimum = notional !== null && notional < MIN_NOTIONAL;
  const tooSmallForWitness = witness !== null && terms !== null && notional !== null && notional <= terms.fee + terms.witnessFee;

  const why = !wallet
    ? "connect your wallet first"
    : quote === null
      ? "enter an amount and a price"
      : (takerProblem ??
        witnessProblem ??
        (tooSmallForWitness ? "too small for a witness" : null) ??
        (belowMinimum && config.network === "mainnet" ? "below the desk minimum" : null));

  return (
    <Card title="Post an offer" tip="An offer is a firm quote. It holds what you sell until someone takes it or you cancel it.">
      <div className="grid">
        {fixedSide === null && (
          <Field label="I want to">
            <select value={side} onChange={(e) => setSide(e.target.value as Side)}>
              <option value="sellBase">Sell {base} for {token}</option>
              <option value="sellStable">Sell {token} for {base}</option>
            </select>
          </Field>
        )}
        <Field label={side === "sellBase" ? `${base} to sell` : `${token} to sell`}>
          <input
            inputMode="decimal"
            value={size}
            onChange={(e) => setSize(e.target.value)}
            placeholder={side === "sellBase" && !twoCoins(pair) ? "50000" : "25000"}
          />
        </Field>
        <Field label={`Price, in ${token} per ${base}`}>
          <input
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder={twoCoins(pair) ? "1.0004" : "0.50"}
          />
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
        tip="Paste your counterparty's wallet address to make this a private deal. Only that wallet can take it. Leave it empty to show the offer to everyone."
        hint={takerProblem ?? undefined}
      >
        <input value={privateTo} onChange={(e) => setPrivateTo(e.target.value)} placeholder="addr_test1…" />
      </Field>

      <Field
        label="Witness (optional)"
        tip={`A security specialist who reviews the trade and signs it by hand before it settles. After both of you sign, the funds wait in escrow for up to ${duration(REVIEW_WINDOW_MS)}. With no decision by then, each of you can take your own funds back, with no fees.`}
        hint={witnessProblem ?? undefined}
      >
        <select value={witnessChoice} onChange={(e) => setWitnessChoice(e.target.value)}>
          <option value="none">No witness</option>
          {WITNESSES.map((w) => (
            <option key={w.address} value={w.address}>
              {w.name} · {w.about}
            </option>
          ))}
          {ANY_WITNESS && <option value="other">Another wallet (test networks only)</option>}
        </select>
      </Field>
      {witnessChoice === "other" && (
        <Field label="Witness's wallet address">
          <input value={otherWitness} onChange={(e) => setOtherWitness(e.target.value)} placeholder="addr_test1…" />
        </Field>
      )}
      {WITNESSES.length === 0 && (
        <p className="fine">
          The platform's witnesses are being signed on.
          {ANY_WITNESS ? " Until then, on this test network you can name any wallet as the witness." : ""}
        </p>
      )}

      {quote && notional !== null && terms && (
        <div className="stats">
          <Stat
            label="You receive"
            value={side === "sellBase" ? stableText(pair, terms.makerGets) : baseText(pair, terms.makerGets)}
            note={side === "sellBase" && terms.makerShare > 0n ? `after your half of the witness fee, ${dollars(terms.makerShare)}` : undefined}
          />
          <Stat label="Trade size" value={dollars(notional)} />
          <Stat
            label="Desk fee"
            value={percent(feeBps(notional))}
            note={`${dollars(terms.fee)}, paid by the taker${twoCoins(pair) && witness === null ? `, in ${base} or ${token}` : ""}`}
          />
          {witness !== null && (
            <Stat
              label="Witness fee"
              value={dollars(terms.witnessFee)}
              note={`0.10%, at least $100, half each. ${PLATFORM_SHARE}% to the platform.`}
            />
          )}
        </div>
      )}
      {side === "sellStable" && terms && terms.makerShare > 0n && (
        <p className="fine">
          Selling {token} with a witness, your half of the witness fee ({dollars(terms.makerShare)}) is held in the offer with
          what you sell, and comes back to you if the trade does not go through.
        </p>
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
                witness,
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
  pair,
  mySide,
  offers,
  problem,
  onChanged,
}: {
  desk: Desk;
  pair: Pair;
  /** The side the trader's own offers take here, or null where both sides are shown. */
  mySide: Side | null;
  offers: OfferUtxo[] | null;
  problem: string | null;
  onChanged: () => void;
}) {
  const { wallets, run, send, now } = useApp();
  const wallet = wallets.business;
  const mine = wallet?.keyHash ?? null;
  // Where both sides are stablecoins, the taker chooses which one pays the desk fee.
  const [feeIn, setFeeIn] = useState<FeeIn>("stable");

  // Private offers are shown only to the two parties. On an ADA way, the
  // offers shown are the ones that trade the trader's way: other people's
  // offers they can take, and their own offers, which sell what they sell.
  const visible = (offers ?? []).filter(({ offer }) => {
    const isMine = paymentKeyHash(offer.maker) === mine;
    if (offer.taker !== null && offer.taker !== mine && !isMine) return false;
    return mySide === null || (isMine ? offer.side === mySide : offer.side !== mySide);
  });
  const trade =
    mySide === null
      ? `${pair.base} and ${pair.stable}`
      : mySide === "sellBase"
        ? `${pair.base} for ${pair.stable}`
        : `${pair.stable} for ${pair.base}`;

  return (
    <Card
      title="Open offers"
      tip={
        mySide === null
          ? "Every offer on the desk you can take or cancel. Private offers show only to their two parties."
          : `The offers you can take to trade ${trade}, and your own. Private offers show only to their two parties.`
      }
    >
      {problem && <p className="warn">{problem}</p>}
      {twoCoins(pair) && (
        <Field
          label="Pay the desk fee in"
          tip="The desk accepts its fee in either stablecoin. This applies to offers you fill. A witnessed trade's fees are always in the coin the trade is sized in."
        >
          <select value={feeIn} onChange={(e) => setFeeIn(e.target.value as FeeIn)}>
            <option value="stable">{pair.stable}</option>
            <option value="base">{pair.base}</option>
          </select>
        </Field>
      )}
      {offers === null ? (
        <p className="muted">Reading the desk…</p>
      ) : visible.length === 0 ? (
        <p className="muted">No open offers to trade {trade} yet. Post one above.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Selling</th>
              <th className="num">Price</th>
              <th className="num">Size</th>
              <th className="num">Fees</th>
              <th>Terms</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {visible.map(({ ref, offer }) => {
              const isMine = paymentKeyHash(offer.maker) === mine;
              const left = offer.expiresAt === null ? null : untilText(offer.expiresAt, now);
              const expired = offer.expiresAt !== null && left === null;
              const terms = fillTerms(offer, twoCoins(pair) ? feeIn : "stable");
              const witnessed = offer.witness !== null;
              const take = () => {
                // Fees are on top of what the taker pays, or out of what they get.
                const paid = terms.pays > offer.ask ? " (fees included)" : "";
                const got = terms.gets < offer.give ? " (after fees)" : "";
                const pays = (offer.side === "sellBase" ? stableText(pair, terms.pays) : baseText(pair, terms.pays)) + paid;
                const gets = (offer.side === "sellBase" ? baseText(pair, terms.gets) : stableText(pair, terms.gets)) + got;
                const question = witnessed
                  ? `Accept this witnessed trade? You put in ${pays} now. Once the witness approves, you receive ${gets}. If the witness rejects it, or does not decide within ${duration(REVIEW_WINDOW_MS)}, you get your funds back with no fees.`
                  : `Fill this offer? You pay ${pays} and receive ${gets}, in one transaction.`;
                if (!window.confirm(question)) return;
                void run(witnessed ? "Accept trade" : "Fill offer", async (report) => {
                  const built = witnessed
                    ? (await desk.accept(wallet!.wallet, ref)).built
                    : (await desk.fill(wallet!.wallet, ref, terms.feeIn)).built;
                  await send(witnessed ? "Accept a witnessed OTC trade" : "Fill an OTC offer", built, [wallet!], report);
                  onChanged();
                });
              };
              return (
                <tr key={`${ref.txHash}#${ref.outputIndex}`}>
                  <td>{selling(offer, pair)}</td>
                  <td className="num">{priceOf(offer).toFixed(4)}</td>
                  <td className="num">{dollars(notionalOf(offer))}</td>
                  <td className="num">
                    {dollars(terms.fee + terms.witnessFee)}
                    {witnessed && <div className="fine">incl. witness {dollars(terms.witnessFee)}</div>}
                  </td>
                  <td>
                    {offer.taker !== null && <span className="chip">Private</span>}{" "}
                    {witnessed && <span className="chip chip-ok">Witnessed</span>}{" "}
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
                    {witnessed && <div className="fine">Witness {witnessName(offer.witness!)}</div>}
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
                      <Action why={!wallet ? "connect your wallet" : expired ? "expired" : null} onClick={take}>
                        {witnessed ? "Accept" : "Fill"}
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

type Part = "witness" | "maker" | "taker";

/** Witnessed trades the connected wallet is part of: as maker, taker or witness. */
function WitnessedTrades({
  desk,
  pair,
  escrows,
  onChanged,
}: {
  desk: Desk;
  pair: Pair;
  escrows: EscrowUtxo[] | null;
  onChanged: () => void;
}) {
  const { wallets, run, send, now } = useApp();
  const wallet = wallets.business;
  const mine = wallet?.keyHash ?? null;
  if (wallet === undefined || mine === null || escrows === null) return null;

  const partOf = ({ escrow }: EscrowUtxo): Part | null =>
    escrow.offer.witness !== null && paymentKeyHash(escrow.offer.witness) === mine
      ? "witness"
      : paymentKeyHash(escrow.offer.maker) === mine
        ? "maker"
        : paymentKeyHash(escrow.taker) === mine
          ? "taker"
          : null;
  const shown = escrows.filter((e) => partOf(e) !== null);
  if (shown.length === 0) return null;

  const act = (title: string, what: string, build: () => ReturnType<Desk["approve"]>) =>
    void run(title, async (report) => {
      await send(what, await build(), [wallet], report);
      onChanged();
    });

  return (
    <Card
      title="Witnessed trades"
      tip={`Trades both parties have signed, waiting in escrow for their witness. With no decision within ${duration(REVIEW_WINDOW_MS)}, either party can take their funds back.`}
    >
      <table>
        <thead>
          <tr>
            <th>Trade</th>
            <th className="num">Size</th>
            <th>Your part</th>
            <th>Review</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((e) => {
            const { ref, escrow } = e;
            const part = partOf(e)!;
            const left = untilText(escrow.deadline, now);
            const open = left !== null;
            const { witnessFee } = fillTerms(escrow.offer);
            return (
              <tr key={`${ref.txHash}#${ref.outputIndex}`}>
                <td>
                  {selling(escrow.offer, pair)} at {priceOf(escrow.offer).toFixed(4)}
                  <div className="fine">Witness {witnessName(escrow.offer.witness!)}</div>
                </td>
                <td className="num">{dollars(notionalOf(escrow.offer))}</td>
                <td>
                  <span className="chip">{{ witness: "Witness", maker: "Maker", taker: "Taker" }[part]}</span>
                  {part === "witness" && <div className="fine">You earn {dollars(witnessFee - platformCut(witnessFee))}</div>}
                </td>
                <td>
                  {open ? (
                    <span title={dateTime(escrow.deadline)}>{left} left to review</span>
                  ) : (
                    <span className="chip chip-warn">Review window closed</span>
                  )}
                </td>
                <td>
                  <div className="row">
                    {part === "witness" && open && (
                      <Action
                        onClick={() => {
                          if (!window.confirm("Approve this trade? Both parties, the desk and you are paid in one transaction.")) return;
                          act("Approve trade", "Approve a witnessed OTC trade", () => desk.approve(wallet.wallet, ref));
                        }}
                      >
                        Approve
                      </Action>
                    )}
                    {part === "witness" && (
                      <Action
                        kind="danger"
                        onClick={() => {
                          if (!window.confirm("Reject this trade? Both parties get their funds back and no fee is charged.")) return;
                          act("Reject trade", "Reject a witnessed OTC trade", () => desk.reject(wallet.wallet, ref));
                        }}
                      >
                        Reject
                      </Action>
                    )}
                    {part !== "witness" && (
                      <Action
                        kind="plain"
                        why={open ? "waiting for the witness" : null}
                        onClick={() => act("Refund trade", "Refund a witnessed OTC trade", () => desk.refund(wallet.wallet, ref))}
                      >
                        Take funds back
                      </Action>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

export function OtcDeskView() {
  const { chain } = useApp();
  const ready = hasDeskValidator();
  const [way, setWay] = useState<Way>("adaToStable");
  // The stablecoin the ADA ways trade against.
  const [coin, setCoin] = useState<DemoCoin>("tUSDCx");
  const pair = pairOf(way, coin);
  const mySide = sideOf(way);
  const desk = useMemo(() => (chain && ready ? new Desk(chain, deskConfig(pair)) : null), [chain, ready, pair]);
  const [offers, setOffers] = useState<OfferUtxo[] | null>(null);
  const [escrows, setEscrows] = useState<EscrowUtxo[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // Only the latest read of the pair on screen is shown.
  const turn = useRef(0);
  const read = useCallback(async () => {
    if (desk === null) return;
    const mine = ++turn.current;
    try {
      const found = await desk.read();
      if (mine !== turn.current) return;
      setOffers(found.offers);
      setEscrows(found.escrows);
      setProblem(null);
    } catch (e) {
      if (mine === turn.current) setProblem(errorText(e));
    }
  }, [desk]);

  useEffect(() => {
    // Another pair is another desk: what the last one held is not shown under its name.
    setOffers(null);
    setEscrows(null);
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
      <nav className="subtabs plain" aria-label="What to trade">
        {WAYS.map(([id, label, note]) => (
          <button key={id} type="button" className={id === way ? "subtab on" : "subtab"} onClick={() => setWay(id)}>
            <span>{label}</span>
            <small>{note}</small>
          </button>
        ))}
      </nav>
      {way !== "stableToStable" && (
        <div className="row">
          <span className="field-label">Stablecoin</span>
          <span className="choices" role="group" aria-label="The stablecoin to trade ADA against">
            {(["tUSDCx", "tUSDM"] as DemoCoin[]).map((c) => (
              <button key={c} type="button" className={c === coin ? "choice on" : "choice"} aria-pressed={c === coin} onClick={() => setCoin(c)}>
                {c}
              </button>
            ))}
          </span>
        </div>
      )}
      <WalletCard role="business" decimals={STABLE_DECIMALS} />
      <WitnessedTrades desk={desk} pair={pair} escrows={escrows} onChanged={() => void read()} />
      <PostOffer key={`${way}-${pair.id}`} desk={desk} pair={pair} fixedSide={mySide} onPosted={() => void read()} />
      <OfferBook
        key={`book-${way}-${pair.id}`}
        desk={desk}
        pair={pair}
        mySide={mySide}
        offers={offers}
        problem={problem}
        onChanged={() => void read()}
      />
      <Compare />
    </>
  );
}

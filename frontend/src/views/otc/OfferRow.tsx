import {
  type Desk,
  type FeeIn,
  fillTerms,
  notionalOf,
  type Offer,
  type OfferUtxo,
  paymentKeyHash,
  priceOf,
  REVIEW_WINDOW_MS,
  takerEdge,
} from "cashier-off-chain";

import { useApp } from "../../app";
import { dateTime, duration, untilText } from "../../format";
import { adaInUnits, type Market } from "../../price";
import { listedWitness, witnessRefusal } from "../../witnesses";
import { Action, Ident } from "../parts";
import { baseText, dollars, isExpired, lacks, type Pair, selling, stableText, twoCoins, WAY_NAMES, wayOf } from "./shared";

/** A witness's name when the platform lists them, else their address. */
export function witnessName(address: string) {
  const listed = listedWitness(address);
  return listed ? listed.name : <Ident value={address} keep={6} />;
}

/** What the "vs market" column is, said once for its heading. */
const EDGE_TIP = "What whoever fills the order gains (+) or loses (−) against the market price, with the desk's fees counted.";

/**
 * How far an order is from the market for whoever fills it, as "+1.20%" or
 * "−0.25%". An ADA pair needs the market's price of ADA; two stablecoins are
 * taken to trade one for one.
 */
function edgeText(offer: Offer, pair: Pair, market: Market | null, feeIn: FeeIn) {
  const basePrice = twoCoins(pair) ? 1_000_000n : market ? adaInUnits(market) : null;
  const edge = basePrice === null ? null : takerEdge(offer, basePrice, feeIn);
  if (edge === null) return <span className="edge">–</span>;
  const shown = (Math.abs(edge) * 100).toFixed(2);
  const flat = Number(shown) === 0;
  return (
    <span className={flat ? "edge" : edge > 0 ? "edge up" : "edge down"} title={EDGE_TIP}>
      {flat ? "" : edge > 0 ? "+" : "−"}
      {shown}%
    </span>
  );
}

/** Under a list of orders: the price its "vs market" column was worked out with. */
export function MarketNote({ market, now }: { market: Market | null; now: number }) {
  return market ? (
    <p className="fine">
      vs market: what whoever fills an order gains or loses against the market, fees included. Market price: 1 ADA = $
      {market.ada.toFixed(4)}, from CoinMarketCap, {now - market.at < 90_000 ? "just now" : `${duration(now - market.at)} ago`}. tADA is
      priced as ADA, and a stablecoin as $1.
    </p>
  ) : (
    <p className="fine">
      vs market: what whoever fills an order gains or loses against the market, fees included. The market price of ADA could not be
      read just now, so orders in tADA show none.
    </p>
  );
}

/** One open offer, as a table row, with the button to take it or, for its maker, to cancel it. */
export function OfferRow({
  desk,
  pair,
  entry,
  feeIn,
  compact = false,
  market,
  onChanged,
}: {
  desk: Desk;
  pair: Pair;
  entry: OfferUtxo;
  /** The coin the desk fee is paid in when the offer is filled. */
  feeIn: FeeIn;
  /** The short row of the Global Orderbook: what kind of order, what it sells and asks, and its size. */
  compact?: boolean;
  /** The market's price of ADA, or null when it is not known. Left out, the row has no "vs market" cell. */
  market?: Market | null;
  onChanged: () => void;
}) {
  const { wallets, balances, run, send, now } = useApp();
  const wallet = wallets.business;
  const { ref, offer } = entry;
  const isMine = wallet !== undefined && paymentKeyHash(offer.maker) === wallet.keyHash;
  const left = offer.expiresAt === null ? null : untilText(offer.expiresAt, now);
  const expired = isExpired(offer, now);
  const terms = fillTerms(offer, twoCoins(pair) ? feeIn : "stable");
  const witnessed = offer.witness !== null;
  // A witness the platform does not list could be anyone, the other party included.
  const unlisted = witnessed && listedWitness(offer.witness!) === undefined;
  const refused = witnessed ? witnessRefusal(offer.witness!) : null;
  const edge = market === undefined ? undefined : <td className="num">{edgeText(offer, pair, market, terms.feeIn)}</td>;
  // The taker pays in the side the offer asks for.
  const short = isMine ? null : lacks(balances.business, pair, offer.side === "sellBase" ? "stable" : "base", terms.pays);
  const take = () => {
    // Fees are on top of what the taker pays, or out of what they get.
    const paid = terms.pays > offer.ask ? " (fees included)" : "";
    const got = terms.gets < offer.give ? " (after fees)" : "";
    const pays = (offer.side === "sellBase" ? stableText(pair, terms.pays) : baseText(pair, terms.pays)) + paid;
    const gets = (offer.side === "sellBase" ? baseText(pair, terms.gets) : stableText(pair, terms.gets)) + got;
    const caution = unlisted
      ? "\n\nThis trade's witness is not on the platform's list. Whoever holds that wallet decides whether the trade settles, and could be working with the other party."
      : "";
    const question = witnessed
      ? `Accept this witnessed trade? You put in ${pays} now. Once the witness approves, you receive ${gets}. If the witness rejects it, or does not decide within ${duration(REVIEW_WINDOW_MS)}, you get your funds back with no fees.${caution}`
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
  const marks = (
    <>
      {offer.taker !== null && <span className="chip">Private</span>} {witnessed &&
        (unlisted ? (
          <span className="chip chip-warn" title="The witness of this trade is not on the platform's list">
            Unlisted witness
          </span>
        ) : (
          <span className="chip chip-ok">Witnessed</span>
        ))}{" "}
      {expired ? (
        <span className="chip chip-warn">Expired</span>
      ) : left ? (
        <span className="fine" title={dateTime(offer.expiresAt!)}>
          {left} left
        </span>
      ) : (
        !compact && <span className="fine">No expiry</span>
      )}
    </>
  );
  return (
    <tr>
      {compact ? (
        <>
          <td>
            <span className="chip">{WAY_NAMES[wayOf(offer, pair)]}</span>
            {/* In the orderbook the terms sit under the order's name, which leaves room for "vs market". */}
            {edge !== undefined && (offer.taker !== null || witnessed || expired || left) && <div className="order-marks">{marks}</div>}
          </td>
          <td>{selling(offer, pair)}</td>
          <td>{offer.side === "sellBase" ? stableText(pair, offer.ask) : baseText(pair, offer.ask)}</td>
          <td className="num">{priceOf(offer).toFixed(4)}</td>
          <td className="num">{dollars(notionalOf(offer))}</td>
          {edge ?? <td>{marks}</td>}
        </>
      ) : (
        <>
          <td>{selling(offer, pair)}</td>
          <td className="num">
            {priceOf(offer).toFixed(4)} <span className="fine">{pair.stable}</span>
          </td>
          <td className="num">{dollars(notionalOf(offer))}</td>
          {edge}
          <td className="num">
            {dollars(terms.fee + terms.witnessFee)}
            {witnessed && <div className="fine">incl. witness {dollars(terms.witnessFee)}</div>}
          </td>
          <td>
            {marks}
            <div className="fine">
              Maker <Ident value={offer.maker} keep={6} />
            </div>
            {witnessed && <div className="fine">Witness {witnessName(offer.witness!)}</div>}
          </td>
        </>
      )}
      <td>
        {isMine ? (
          <Action
            kind="plain"
            onClick={() =>
              void run(expired ? "Take back offer" : "Cancel offer", async (report) => {
                await send(expired ? "Take back an expired OTC offer" : "Cancel an OTC offer", await desk.cancel(wallet!.wallet, ref), [wallet!], report);
                onChanged();
              })
            }
          >
            {expired ? "Take back" : "Cancel"}
          </Action>
        ) : compact && !wallet ? (
          // The orderbook says once, above the list, that a wallet is needed.
          <button type="button" className="button primary" disabled title="Connect your wallet to take this order">
            {witnessed ? "Accept" : "Fill"}
          </button>
        ) : (
          <Action
            why={
              !wallet
                ? "connect your wallet"
                : expired
                  ? "expired"
                  : refused
                    ? refused
                    : short
                    ? compact
                      ? `not enough ${short.name}`
                      : `your wallet holds ${short.held} ${short.name}`
                    : null
            }
            onClick={take}
          >
            {witnessed ? "Accept" : "Fill"}
          </Action>
        )}
      </td>
    </tr>
  );
}

/** The column headings of a list of offers; the Global Orderbook's is the compact one. */
export function OfferHead({ compact = false }: { compact?: boolean }) {
  const edge = (
    <th className="num" title={EDGE_TIP}>
      vs market
    </th>
  );
  return (
    <thead>
      {compact ? (
        <tr>
          <th>Order</th>
          <th>Selling</th>
          <th>Asking</th>
          <th className="num">Price</th>
          <th className="num">Size</th>
          {edge}
          <th />
        </tr>
      ) : (
        <tr>
          <th>Selling</th>
          <th className="num">Price</th>
          <th className="num">Size</th>
          {edge}
          <th className="num">Fees</th>
          <th>Terms</th>
          <th />
        </tr>
      )}
    </thead>
  );
}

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
import { useI18n } from "../../i18n";
import { adaInUnits, type Market } from "../../price";
import { listedWitness, witnessRefusal } from "../../witnesses";
import { Action, Ident } from "../parts";
import { baseText, dollars, isExpired, lacks, type Pair, selling, stableText, twoCoins, WAY_KEYS, wayOf } from "./shared";

/** A witness's name when the platform lists them, else their address. */
export function witnessName(address: string) {
  const listed = listedWitness(address);
  return listed ? listed.name : <Ident value={address} keep={6} />;
}

/**
 * How far an order is from the market for whoever fills it, as "+1.20%" or
 * "−0.25%". An ADA pair needs the market's price of ADA; two stablecoins are
 * taken to trade one for one.
 */
function edgeText(offer: Offer, pair: Pair, market: Market | null, feeIn: FeeIn, tip: string) {
  const basePrice = twoCoins(pair) ? 1_000_000n : market ? adaInUnits(market) : null;
  const edge = basePrice === null ? null : takerEdge(offer, basePrice, feeIn);
  if (edge === null) return <span className="edge">–</span>;
  const shown = (Math.abs(edge) * 100).toFixed(2);
  const flat = Number(shown) === 0;
  return (
    <span className={flat ? "edge" : edge > 0 ? "edge up" : "edge down"} title={tip}>
      {flat ? "" : edge > 0 ? "+" : "−"}
      {shown}%
    </span>
  );
}

/** Under a list of orders: the price its "vs market" column was worked out with. */
export function MarketNote({ market, now }: { market: Market | null; now: number }) {
  const { t, rich, duration } = useI18n();
  return market ? (
    <p className="fine">
      {rich("marketNote", {
        // The rate is one figure, read from left to right in every language.
        rate: <bdi>1 ADA = ${market.ada.toFixed(4)}</bdi>,
        age: now - market.at < 90_000 ? t("justNow") : t("ago", { time: duration(now - market.at) }),
      })}
    </p>
  ) : (
    <p className="fine">{t("marketNoteNone")}</p>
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
  const { t, rich, duration, dateTime } = useI18n();
  const wallet = wallets.business;
  const { ref, offer } = entry;
  const isMine = wallet !== undefined && paymentKeyHash(offer.maker) === wallet.keyHash;
  const left = offer.expiresAt === null || offer.expiresAt <= now ? null : duration(offer.expiresAt - now);
  const expired = isExpired(offer, now);
  const terms = fillTerms(offer, twoCoins(pair) ? feeIn : "stable");
  const witnessed = offer.witness !== null;
  // A witness the platform does not list could be anyone, the other party included.
  const unlisted = witnessed && listedWitness(offer.witness!) === undefined;
  const refused = witnessed ? witnessRefusal(offer.witness!) : null;
  const edge = market === undefined ? undefined : <td className="num">{edgeText(offer, pair, market, terms.feeIn, t("edgeTip"))}</td>;
  // The taker pays in the side the offer asks for.
  const short = isMine ? null : lacks(balances.business, pair, offer.side === "sellBase" ? "stable" : "base", terms.pays);
  const take = () => {
    // Fees are on top of what the taker pays, or out of what they get.
    const paid = offer.side === "sellBase" ? stableText(pair, terms.pays) : baseText(pair, terms.pays);
    const got = offer.side === "sellBase" ? baseText(pair, terms.gets) : stableText(pair, terms.gets);
    const pays = terms.pays > offer.ask ? t("feesIncluded", { amount: paid }) : paid;
    const gets = terms.gets < offer.give ? t("afterFees", { amount: got }) : got;
    const question = witnessed
      ? t("confirmAccept", { pays, gets, time: duration(REVIEW_WINDOW_MS) }) + (unlisted ? `\n\n${t("unlistedCaution")}` : "")
      : t("confirmFill", { pays, gets });
    if (!window.confirm(question)) return;
    void run(witnessed ? t("busyAccept") : t("busyFill"), async (report) => {
      const built = witnessed
        ? (await desk.accept(wallet!.wallet, ref)).built
        : (await desk.fill(wallet!.wallet, ref, terms.feeIn)).built;
      await send(witnessed ? t("doneAccept") : t("doneFill"), built, [wallet!], report);
      onChanged();
    });
  };
  const marks = (
    <>
      {offer.taker !== null && <span className="chip">{t("chipPrivate")}</span>} {witnessed &&
        (unlisted ? (
          <span className="chip chip-warn" title={t("chipUnlistedTip")}>
            {t("chipUnlisted")}
          </span>
        ) : (
          <span className="chip chip-ok">{t("chipWitnessed")}</span>
        ))}{" "}
      {expired ? (
        <span className="chip chip-warn">{t("chipExpired")}</span>
      ) : left ? (
        <span className="fine" title={dateTime(offer.expiresAt!)}>
          {t("timeLeft", { time: left })}
        </span>
      ) : (
        !compact && <span className="fine">{t("noExpiry")}</span>
      )}
    </>
  );
  return (
    <tr>
      {compact ? (
        <>
          <td>
            <span className="chip">{t(WAY_KEYS[wayOf(offer, pair)][0])}</span>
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
            {witnessed && <div className="fine">{t("inclWitness", { amount: dollars(terms.witnessFee) })}</div>}
          </td>
          <td>
            {marks}
            <div className="fine">{rich("makerIs", { who: <Ident value={offer.maker} keep={6} /> })}</div>
            {witnessed && <div className="fine">{rich("witnessIs", { who: witnessName(offer.witness!) })}</div>}
          </td>
        </>
      )}
      <td>
        {isMine ? (
          <Action
            kind="plain"
            onClick={() =>
              void run(expired ? t("busyTakeBack") : t("busyCancel"), async (report) => {
                await send(expired ? t("doneTakeBack") : t("doneCancel"), await desk.cancel(wallet!.wallet, ref), [wallet!], report);
                onChanged();
              })
            }
          >
            {expired ? t("takeBack") : t("cancel")}
          </Action>
        ) : compact && !wallet ? (
          // The orderbook says once, above the list, that a wallet is needed.
          <button type="button" className="button primary" disabled title={t("connectToTake")}>
            {witnessed ? t("accept") : t("fill")}
          </button>
        ) : (
          <Action
            why={
              !wallet
                ? t("whyConnect")
                : expired
                  ? t("whyExpired")
                  : refused
                    ? t("whyWitness")
                    : short
                      ? compact
                        ? t("whyNotEnough", { name: short.name })
                        : t("whyHolds", short)
                      : null
            }
            onClick={take}
          >
            {witnessed ? t("accept") : t("fill")}
          </Action>
        )}
      </td>
    </tr>
  );
}

/** The column headings of a list of offers; the Global Orderbook's is the compact one. */
export function OfferHead({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const edge = (
    <th className="num" title={t("edgeTip")}>
      {t("colVsMarket")}
    </th>
  );
  return (
    <thead>
      {compact ? (
        <tr>
          <th>{t("colOrder")}</th>
          <th>{t("colSelling")}</th>
          <th>{t("colAsking")}</th>
          <th className="num">{t("colPrice")}</th>
          <th className="num">{t("colSize")}</th>
          {edge}
          <th />
        </tr>
      ) : (
        <tr>
          <th>{t("colSelling")}</th>
          <th className="num">{t("colPrice")}</th>
          <th className="num">{t("colSize")}</th>
          {edge}
          <th className="num">{t("colFees")}</th>
          <th>{t("colTerms")}</th>
          <th />
        </tr>
      )}
    </thead>
  );
}

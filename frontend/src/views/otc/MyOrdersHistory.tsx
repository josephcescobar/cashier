import {
  notionalOf,
  orderHistory,
  type Outcome,
  type PastOrder,
  paymentKeyHash,
  priceOf,
  STABLE_DECIMALS,
} from "cashier-off-chain";
import { useEffect, useState } from "react";

import { useApp } from "../../app";
import { config, isDevnet, POLL_MS } from "../../env";
import { errorText } from "../../format";
import { useI18n } from "../../i18n";
import type { Key } from "../../i18n/en";
import { Part } from "../parts";
import { WalletCard } from "../WalletCard";
import { OfferRow } from "./OfferRow";
import {
  baseText,
  type BookOf,
  type DeskOf,
  dollars,
  isExpired,
  selling,
  stableText,
  WAY_KEYS,
  wayOf,
} from "./shared";

/** How an order ended: the name of the line that says so (see ../../i18n/en), and the chip it is shown in. */
const OUTCOMES: Record<Outcome, [Key, string]> = {
  filled: ["outcomeFilled", "chip chip-ok"],
  cancelled: ["outcomeCancelled", "chip"],
  approved: ["outcomeApproved", "chip chip-ok"],
  rejected: ["outcomeRejected", "chip chip-warn"],
  refunded: ["outcomeRefunded", "chip"],
};

/**
 * The connected wallet, and under it, in the same card, its orders that are no
 * longer open: the ones that ran out and still hold its funds, then the ones
 * that were filled or cancelled, the latest first. The second kind are read
 * from the wallet's own transactions.
 */
export function MyOrdersHistory({
  desks,
  books,
  onChanged,
}: {
  desks: DeskOf[];
  /** Null until every desk has been read. */
  books: BookOf[] | null;
  onChanged: () => void;
}) {
  const { chain, wallets, now, busy } = useApp();
  const { t, dateTime, shortDate } = useI18n();
  const wallet = wallets.business;
  const address = wallet?.address ?? null;
  const [past, setPast] = useState<PastOrder[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // Another wallet has another history.
  useEffect(() => {
    setPast(null);
    setProblem(null);
  }, [address]);

  // Read now, again whenever an action finishes, and on a timer while the page is visible.
  useEffect(() => {
    if (chain === null || address === null || busy !== null) return;
    let stale = false;
    const load = async () => {
      try {
        const found = await orderHistory(
          chain,
          desks.map((d) => d.desk),
          address,
        );
        if (stale) return;
        setPast(found);
        setProblem(null);
      } catch (e) {
        if (!stale) setProblem(errorText(e));
      }
    };
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, POLL_MS);
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [chain, address, desks, busy]);

  const expired = (books ?? []).flatMap(({ pair, desk, offers }) =>
    offers
      .filter(({ offer }) => wallet !== undefined && paymentKeyHash(offer.maker) === wallet.keyHash && isExpired(offer, now))
      .map((entry) => ({ pair, desk, entry })),
  );
  const rows = (past ?? []).flatMap((order) => {
    const pair = desks.find((d) => d.desk === order.desk)?.pair;
    return pair ? [{ pair, order }] : [];
  });
  const reading = books === null || (past === null && problem === null);
  const count = expired.length + rows.length;

  return (
    <WalletCard role="business" decimals={STABLE_DECIMALS}>
      <Part
        title={t("historyTitle")}
        tip={t("historyTip")}
        aside={wallet && !reading ? <span className="chip">{count}</span> : undefined}
      />
      {problem && <p className="warn">{problem}</p>}
      {!wallet ? (
        <p className="muted">{t("historyConnect")}</p>
      ) : count === 0 ? (
        <p className="muted">{reading ? t("historyReading") : t("historyNone")}</p>
      ) : (
        <div className="orderbook">
          <table>
            <thead>
              <tr>
                <th>{t("colOrder")}</th>
                <th>{t("colSelling")}</th>
                <th>{t("colAsking")}</th>
                <th className="num">{t("colPrice")}</th>
                <th className="num">{t("colSize")}</th>
                <th>{t("colResult")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {expired.map(({ pair, desk, entry }) => (
                <OfferRow
                  key={`${pair.id}-${entry.ref.txHash}#${entry.ref.outputIndex}`}
                  desk={desk}
                  pair={pair}
                  entry={entry}
                  feeIn="stable"
                  compact
                  onChanged={onChanged}
                />
              ))}
              {rows.map(({ pair, order }) => {
                const { offer } = order;
                const [label, chip] = OUTCOMES[order.outcome];
                return (
                  <tr key={`${order.txHash}-${order.ref.txHash}#${order.ref.outputIndex}`}>
                    <td>
                      <span className="chip">{t(WAY_KEYS[wayOf(offer, pair)][0])}</span>
                    </td>
                    <td>{selling(offer, pair)}</td>
                    <td>{offer.side === "sellBase" ? stableText(pair, offer.ask) : baseText(pair, offer.ask)}</td>
                    <td className="num">{priceOf(offer).toFixed(4)}</td>
                    <td className="num">{dollars(notionalOf(offer))}</td>
                    <td>
                      <span className={chip}>{t(label)}</span> <span className="fine">{order.role === "maker" ? t("yourOrder") : t("youTookIt")}</span>
                      <div className="fine" title={dateTime(order.at)}>
                        {shortDate(order.at)}
                        {!isDevnet && (
                          <>
                            {" · "}
                            <a href={`https://${config.network}.cardanoscan.io/transaction/${order.txHash}`} target="_blank" rel="noreferrer">
                              {t("view")}
                            </a>
                          </>
                        )}
                      </div>
                    </td>
                    <td />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </WalletCard>
  );
}

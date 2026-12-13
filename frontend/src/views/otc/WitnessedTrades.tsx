import {
  type Desk,
  type EscrowUtxo,
  fillTerms,
  notionalOf,
  paymentKeyHash,
  platformCut,
  priceOf,
  REVIEW_WINDOW_MS,
} from "cashier-off-chain";

import { useApp } from "../../app";
import { useI18n } from "../../i18n";
import { Action, Card } from "../parts";
import { witnessName } from "./OfferRow";
import { dollars, type Pair, selling } from "./shared";

type Party = "witness" | "maker" | "taker";

/** Witnessed trades the connected wallet is part of: as maker, taker or witness. */
export function WitnessedTrades({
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
  const { t, rich, duration, dateTime } = useI18n();
  const wallet = wallets.business;
  const mine = wallet?.keyHash ?? null;
  if (wallet === undefined || mine === null || escrows === null) return null;

  const partOf = ({ escrow }: EscrowUtxo): Party | null =>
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
      title={t("wtTitle")}
      tip={t("wtTip", { time: duration(REVIEW_WINDOW_MS) })}
    >
      <table>
        <thead>
          <tr>
            <th>{t("colTrade")}</th>
            <th className="num">{t("colSize")}</th>
            <th>{t("colYourPart")}</th>
            <th>{t("colReview")}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((e) => {
            const { ref, escrow } = e;
            const part = partOf(e)!;
            const left = escrow.deadline > now ? duration(escrow.deadline - now) : null;
            const open = left !== null;
            const { witnessFee } = fillTerms(escrow.offer);
            return (
              <tr key={`${ref.txHash}#${ref.outputIndex}`}>
                <td>
                  {t("wtAt", { what: selling(escrow.offer, pair), price: priceOf(escrow.offer).toFixed(4) })}
                  <div className="fine">{rich("witnessIs", { who: witnessName(escrow.offer.witness!) })}</div>
                </td>
                <td className="num">{dollars(notionalOf(escrow.offer))}</td>
                <td>
                  <span className="chip">{t(({ witness: "partWitness", maker: "partMaker", taker: "partTaker" } as const)[part])}</span>
                  {part === "witness" && <div className="fine">{t("youEarn", { amount: dollars(witnessFee - platformCut(witnessFee)) })}</div>}
                </td>
                <td>
                  {open ? (
                    <span title={dateTime(escrow.deadline)}>{t("leftToReview", { time: left })}</span>
                  ) : (
                    <span className="chip chip-warn">{t("reviewClosed")}</span>
                  )}
                </td>
                <td>
                  <div className="row">
                    {part === "witness" && open && (
                      <Action
                        onClick={() => {
                          if (!window.confirm(t("confirmApprove"))) return;
                          act(t("busyApprove"), t("doneApprove"), () => desk.approve(wallet.wallet, ref));
                        }}
                      >
                        {t("approve")}
                      </Action>
                    )}
                    {part === "witness" && (
                      <Action
                        kind="danger"
                        onClick={() => {
                          if (!window.confirm(t("confirmReject"))) return;
                          act(t("busyReject"), t("doneReject"), () => desk.reject(wallet.wallet, ref));
                        }}
                      >
                        {t("reject")}
                      </Action>
                    )}
                    {part !== "witness" && (
                      <Action
                        kind="plain"
                        why={open ? t("whyWaitingWitness") : null}
                        onClick={() => act(t("busyRefund"), t("doneRefund"), () => desk.refund(wallet.wallet, ref))}
                      >
                        {t("takeFundsBack")}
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

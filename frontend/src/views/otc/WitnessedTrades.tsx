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
import { dateTime, duration, untilText } from "../../format";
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

import {
  apiKeyFor,
  canSendFees,
  newApiKey,
  openApiKey,
  paymentKeyHash,
  type Terms,
  TICKET_DEPOSIT,
  toUnits,
  unitsOf,
  vaultStatus,
  waitUntil,
} from "cashier-off-chain";
import { useState } from "react";

import { useApp } from "../app";
import { networkId } from "../env";
import { paysServiceFee } from "../fees";
import { ada, amount, percent, tokenLabel } from "../format";
import { useI18n } from "../i18n";
import { readQueue, whyNotPayNext } from "../queue";
import { apiKeyAddress, saveApiKeyAddress } from "../storage";
import { heldOf } from "../wallets";
import { parseTerms, termsHelp, TermsFields, type TermsText, toText } from "./BusinessView";
import { Action, Card, Copy, Field, Ident, IntakeStatus, intakeOf, Stat, Switch, Tip } from "./parts";

/**
 * Who fills the claims on queue. Manual: the business presses Pay for each
 * one. Auto: this page pays them by itself, signing with an API key of the
 * vault that its holder pastes here. The key is not stored anywhere.
 */
function ClaimFills({ hasApiKey, short }: { hasApiKey: boolean; /** The vault cannot pay the next claim in full yet. */ short: boolean }) {
  const { autoFill, startAutoFill, resumeAutoFill, stopAutoFill } = useApp();
  const { t, rich, problem: inWords } = useI18n();
  const [asking, setAsking] = useState(false);
  const [keyText, setKeyText] = useState("");
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const on = autoFill !== null;

  const turnOn = async () => {
    setChecking(true);
    setProblem(null);
    try {
      await startAutoFill(keyText);
      setKeyText("");
      setAsking(false);
    } catch (e) {
      setProblem(inWords(e));
    } finally {
      setChecking(false);
    }
  };
  const flip = () => {
    if (on) {
      stopAutoFill();
    } else {
      setProblem(null);
      setKeyText("");
      setAsking(!asking);
    }
  };

  return (
    <div className="control">
      <div>
        <div className="control-head">
          <strong>{t("mvClaimFills")}</strong>
          <Tip text={t("mvClaimFillsTip")} />
          <span className={`status status-${!on ? "off" : autoFill.stopped || short ? "paused" : "on"}`} role="status">
            <span className="status-dot" aria-hidden="true" />
            {!on
              ? t("mvManualFill")
              : autoFill.stopped
                ? t("mvAutoRetrying")
                : short
                  ? t("mvAutoWaiting")
                  : t("mvAutoOn")}
          </span>
        </div>
        <p className="fine">{t("mvFillsNote")}</p>
        {on && (
          <p className="fine">
            {autoFill.lovelace !== null
              ? rich("mvPayingFromHolds", { wallet: <Ident value={autoFill.address} keep={10} />, amount: ada(autoFill.lovelace) })
              : rich("mvPayingFrom", { wallet: <Ident value={autoFill.address} keep={10} /> })}
          </p>
        )}
        {on && !autoFill.stopped && short && (
          <p className="fine">{t("mvAutoShort")}</p>
        )}
        {on && autoFill.stopped && (
          <p className="warn" role="alert">
            {rich("mvAutoStopped", {
              a: (words) => (
                <button type="button" className="link" onClick={resumeAutoFill}>
                  {words}
                </button>
              ),
            })}
          </p>
        )}
        {!on && asking && (
          <form
            className="key-form"
            onSubmit={(e) => {
              e.preventDefault();
              void turnOn();
            }}
          >
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              aria-label={t("mvKeyAria")}
              placeholder={t("mvKeyPlaceholder")}
              value={keyText}
              onChange={(e) => setKeyText(e.target.value)}
            />
            <button type="submit" className="button primary" disabled={checking || keyText.trim() === ""}>
              {checking ? t("mvChecking") : t("mvTurnOn")}
            </button>
            <p className="fine">
              {hasApiKey ? t("mvKeyMemory") : t("mvNoKeyYet")}
            </p>
            {problem && (
              <p className="warn" role="alert">
                {problem}
              </p>
            )}
          </form>
        )}
      </div>
      <Switch checked={on} off={t("mvManual")} on={t("mvAuto")} label={t("mvAutoOn")} onClick={flip} />
    </div>
  );
}

/**
 * API keys just made, by vault, until their owner says they have saved them.
 * Held in memory only, so that leaving the My Vaults tab for a moment does not
 * lose a key that was never copied. A reload clears it.
 */
const freshKeys = new Map<string, { apiKey: string; address: string }>();

export function ManageVault() {
  const { chain, vault, data, wallets, balances, run, send, now, autoFill } = useApp();
  const { t, duration, dateTime } = useI18n();
  const [fundText, setFundText] = useState("10000");
  const [termsText, setTermsText] = useState<TermsText | null>(null);
  const [showKeys, setShowKeys] = useState(false);
  const [, bump] = useState(0);
  const business = wallets.business;
  if (!vault || !data) return null;

  const { deployment } = vault;
  const { pool, terms, pending, tickets, keys } = data;
  const { state } = pool;
  const token = tokenLabel(deployment.stable.name);
  const held = heldOf(balances.business, deployment.stable.policyId + deployment.stable.name);
  const units = unitsOf(deployment);
  const coin = (value: bigint) => amount(value, units.stableDecimals);
  const key = business?.keyHash ?? "";
  const noWallet = !business ? t("mvWhyWallet") : null;
  const notApprover = noWallet ?? (!keys.includes(key) ? t("mvWhyNotApprover") : null);
  const notCreator = notApprover ?? (key !== deployment.creatorKeyHash ? t("mvWhyCreatorOnly") : null);
  const notTermsOwner = noWallet ?? (key !== deployment.terms.authKeyHash ? t("mvWhyCreatorOnly") : null);
  const notKeysOwner = noWallet ?? (key !== deployment.keys.authKeyHash ? t("mvWhyCreatorOnly") : null);

  // The owner's key stays registered, because pausing, paying, closing and
  // withdrawing need an approval key's signature as well as the creator's.
  // Every other registered key is an API key; making a new one replaces them.
  const vaultId = vault.scripts.cashier.hash;
  const apiKeys = keys.filter((k) => k !== deployment.creatorKeyHash);
  const fresh = freshKeys.get(vaultId);
  const makeApiKey = () =>
    void run(apiKeys.length === 0 ? t("mvCreateKey") : t("mvRotateKey"), async (report) => {
      const apiKey = newApiKey();
      const address = await (await openApiKey({ apiKey, networkId })).getChangeAddress();
      const hash = paymentKeyHash(address);
      // A short validity window: the new key can be in force as soon as it ends.
      const proposal = await vault.proposeApprovalKeys(business!.wallet, [deployment.creatorKeyHash, hash], 60_000);
      await send(t("mvKey1"), proposal.built, [business!], report);
      report(t("mvKeyWaiting"));
      await waitUntil(chain!.provider, proposal.applyAfter);
      await send(t("mvKey2"), await vault.applyApprovalKeys(business!.wallet), [business!], report);
      saveApiKeyAddress(hash, address);
      // As the admin gets it, the key names this vault, so a server finds the vault with the key alone.
      freshKeys.set(vaultId, { apiKey: apiKeyFor(apiKey, deployment.seedUtxo), address });
    });

  // What the vault holds to pay claims with: its balance, less the fees it owes.
  const claimFunds = pool.balance - state.feesOwed;
  // Fees are sent on their own once more than this is owed.
  const feeFloor = BigInt(deployment.feeSendFloor);
  const queue = readQueue(
    tickets.map((line) => line.ticket),
    claimFunds,
    deployment.payFeeBps,
  );
  const head = queue.lines[0];
  const cancelledAhead = head?.state === "cancelled";
  const closingEnds = state.closingSince === null ? null : Number(state.closingSince) + deployment.closingPeriod;
  const status = vaultStatus(pool, deployment.closingPeriod, now);
  // Once the closing period has ended, the vault takes no new claims.
  const intake = intakeOf(state.paused, closingEnds, now);

  const fundAmount = toUnits(fundText, units.stableDecimals);
  const editing = termsText ?? toText(terms, units);
  const newTerms = parseTerms(editing, units);
  const sameTerms = newTerms !== null && (Object.keys(terms) as (keyof Terms)[]).every((k) => newTerms[k] === terms[k]);

  const one = (title: string, done: string, build: () => Promise<Parameters<typeof send>[1]>) =>
    void run(title, async (report) => {
      await send(done, await build(), [business!], report);
    });

  // An action the chain accepts only from a set time. The countdown on the
  // page runs on this computer's clock; the chain goes by the time of its
  // latest block, which is a little behind. So the action first waits, saying
  // so, until the chain has reached the time, and only then asks for a signature.
  const fromTime = (title: string, done: string, time: number, waiting: string, build: () => Promise<Parameters<typeof send>[1]>) =>
    void run(title, async (report) => {
      report(waiting);
      await waitUntil(chain!.provider, time);
      await send(done, await build(), [business!], report);
    });

  return (
    <>
      {status === "closed" && (
        <Card title={t("mvClosedTitle")} aside={<span className="chip">{t("vtClosed")}</span>}>
          <p className="muted">
            {t("mvClosedNote", { date: dateTime(closingEnds!) })}
            {tickets.length > 0 ? ` ${t("mvClosedClaims")}` : ""}
          </p>
        </Card>
      )}
      <Card collapsible title={t("mvFunding")} tip={t("mvFundingTip")}>
        <div className="form-row">
          <Field label={t("mvAmountOf", { token })}>
            <input inputMode="numeric" value={fundText} onChange={(e) => setFundText(e.target.value)} />
          </Field>
          <Action
            onClick={() => one(t("mvFundBusy"), t("mvFunded", { amount: coin(fundAmount!), token }), () => vault.fund(business!.wallet, fundAmount!))}
            why={
              noWallet ??
              (fundAmount === null || fundAmount === 0n
                ? t("mvEnterAmount")
                : fundAmount > held
                  ? t("mvWalletHolds", { amount: coin(held), token })
                  : null)
            }
          >
            {t("mvFund")}
          </Action>
        </div>
        <p className="fine">{t("mvFundNote")}</p>
      </Card>

      <Card
        collapsible
        title={t("mvQueue")}
        tip={t("mvQueueTip")}
      >
        <div className="stats">
          <Stat
            label={t("mvPending")}
            value={queue.pending}
            note={
              queue.pending === 0
                ? t("mvNobody")
                : cancelledAhead
                  ? t("mvPayableAfter", { count: queue.payable, number: String(head.ticket.number) })
                  : t("mvPayableNow", { count: queue.payable })
            }
          />
          <Stat
            label={t("mvPendingTotal")}
            value={`${coin(queue.pendingTotal)} ${token}`}
            note={queue.pendingFees > 0n ? t("mvPlusFees", { amount: coin(queue.pendingFees), token }) : undefined}
          />
          <Stat label={t("mvFundsToPay")} value={`${coin(claimFunds)} ${token}`} note={t("mvFundsToPayNote")} />
        </div>

        <div className="row">
          <Action
            onClick={() =>
              void run(t("mvPayNext"), async (report) => {
                const paid = await vault.pay(business!.wallet, key);
                await send(t("mvPaid", { number: String(paid.ticket.number), amount: coin(paid.ticket.amount), token }), paid.built, [business!], report);
              })
            }
            why={whyNotPayNext(queue, autoFill !== null, t) ?? notApprover}
          >
            {t("mvPayNext")}
          </Action>
          {cancelledAhead && (
            <Action
              kind="plain"
              onClick={() =>
                void run(t("mvRemoveBusy"), async (report) => {
                  const skipped = await vault.skip(business!.wallet, key);
                  await send(t("mvRemoved", { number: String(skipped.ticket.number) }), skipped.built, [business!], report);
                })
              }
              why={notApprover}
            >
              {t("mvRemoveButton", { number: String(head.ticket.number) })}
            </Action>
          )}
        </div>
        <p className="fine">
          {autoFill !== null ? t("mvFillsAuto") : t("mvFillsManual")}
        </p>

        {queue.lines.length === 0 ? (
          <p className="muted">{t("mvNoPending")}</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{t("vtColClaim")}</th>
                  <th>{t("vtColPaidTo")}</th>
                  <th className="num">{t("vtColPoints")}</th>
                  <th className="num">{t("vtColAmount")}</th>
                  {deployment.payFeeBps > 0 && <th className="num">{t("mvColFee")}</th>}
                  <th>{t("vtColStatus")}</th>
                </tr>
              </thead>
              <tbody>
                {queue.lines.map(({ ticket, fee, state: line }) => (
                  <tr key={String(ticket.number)} className={line === "cancelled" ? "struck" : undefined}>
                    <td>#{String(ticket.number)}</td>
                    <td>
                      <Ident value={ticket.payout} />
                    </td>
                    <td className="num">{amount(ticket.points, units.pointDecimals)}</td>
                    <td className="num">
                      {coin(ticket.amount)} {token}
                    </td>
                    {deployment.payFeeBps > 0 && <td className="num">{line === "cancelled" ? "" : coin(fee)}</td>}
                    <td>
                      {line === "next" ? (
                        <span className="chip chip-ok">{t("mvLineNext")}</span>
                      ) : line === "funded" ? (
                        <span className="chip">{t("mvLinePending")}</span>
                      ) : line === "short" ? (
                        <span className="chip chip-warn">{t("mvLineShort")}</span>
                      ) : (
                        <span className="chip">{t("mvLineCancelled")}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {queue.pending > 0 && (
          <p className="fine">{t("mvOrderNote")}</p>
        )}
      </Card>

      <Card collapsible title={t("mvTerms")} tip={t("mvTermsTip")}>
        <TermsFields text={editing} onChange={setTermsText} token={token} units={units} />
        <div className="row">
          <Action
            onClick={() =>
              void run(t("mvAnnounce"), async (report) => {
                const proposal = await vault.proposeTerms(business!.wallet, newTerms!);
                await send(t("mvAnnounced", { date: dateTime(proposal.applyAfter) }), proposal.built, [business!], report);
                setTermsText(null);
              })
            }
            why={notTermsOwner ?? (!newTerms ? termsHelp(units, t) : sameTerms ? t("mvChangeFirst") : null)}
          >
            {t("mvAnnounce")}
          </Action>
          {pending && (
            <Action
              kind="plain"
              onClick={() =>
                fromTime(t("mvApply"), t("mvApplied"), pending.applyAfter, t("mvWaitNotice"), () => vault.applyTerms(business!.wallet))
              }
              why={notTermsOwner ?? (pending.applyAfter > now ? t("mvPossibleIn", { time: duration(pending.applyAfter - now) }) : null)}
            >
              {t("mvApply")}
            </Action>
          )}
        </div>
        <p className="fine">{t("mvTermsNote", { time: duration(deployment.terms.applyDelay) })}</p>
      </Card>

      <Card collapsible title={t("mvControls")} tip={t("mvControlsTip")}>
        <div className="control">
          <div>
            <div className="control-head">
              <strong>{t("mvClaimsStatus")}</strong>
              <Tip text={t("mvClaimsStatusTip")} />
              <IntakeStatus intake={intake} />
            </div>
            <p className="fine">{t("mvPauseNote")}</p>
          </div>
          <Switch
            checked={!state.paused}
            off={t("mvPaused")}
            on={t("mvActive")}
            label={t("mvTakeNew")}
            waits
            why={notCreator}
            onClick={() => one(state.paused ? t("mvResumeBusy") : t("mvPauseBusy"), state.paused ? t("mvResumed") : t("mvPausedDone"), () => vault.setPaused(business!.wallet, key, !state.paused))}
          />
        </div>
        <ClaimFills hasApiKey={apiKeys.length > 0} short={queue.lines[0]?.state === "short"} />
        <div className="control">
          <div>
            <strong>
              {t(paysServiceFee(deployment) ? "mvFeeOwedCashier" : "mvFeeOwed", { amount: coin(state.feesOwed), token })}
            </strong>
            <p className="fine">
              {t(paysServiceFee(deployment) ? "mvFeeNoteCashier" : "mvFeeNoteOwn", { rate: percent(deployment.payFeeBps) })}{" "}
              {t(autoFill !== null ? "mvFeeSendableAuto" : "mvFeeSendable", { amount: coin(feeFloor), token })} {t("mvFeeAtClose")}
            </p>
          </div>
          <Action
            kind="plain"
            onClick={() => one(t("mvSendFees"), t("mvFeesSent", { amount: coin(state.feesOwed), token }), () => vault.collectFees(business!.wallet, key))}
            why={
              notApprover ??
              (state.feesOwed === 0n
                ? t("mvNothingOwed")
                : canSendFees(state.feesOwed, deployment)
                  ? null
                  : t("mvPossibleOnce", { amount: coin(feeFloor), token }))
            }
          >
            {t("mvSendFees")}
          </Action>
        </div>
        <div className="control">
          <div>
            <div className="control-head">
              <strong>
                {closingEnds === null
                  ? t("mvCloseVault")
                  : status === "closed"
                    ? t("mvClosedHead")
                    : closingEnds > now
                      ? t("mvClosingIn", { time: duration(closingEnds - now) })
                      : t("mvClosingNow")}
              </strong>
              <Tip text={t("mvCloseTip")} />
            </div>
            <p className="fine">
              {state.feesOwed > 0n
                ? t("mvCloseNoteOwed", { time: duration(deployment.closingPeriod), amount: coin(state.feesOwed), token })
                : t("mvCloseNote", { time: duration(deployment.closingPeriod) })}
            </p>
          </div>
          {closingEnds === null ? (
            <Action
              kind="danger"
              onClick={() =>
                void run(t("mvStartClosing"), async (report) => {
                  const closing = await vault.startClosing(business!.wallet, key);
                  await send(t("mvClosingAnnounced", { date: dateTime(closing.withdrawAfter) }), closing.built, [business!], report);
                })
              }
              why={notCreator}
            >
              {t("mvStartClosing")}
            </Action>
          ) : (
            <span className="row">
              <Action kind="plain" onClick={() => one(t("mvCancelClosing"), t("mvClosingCancelled"), () => vault.cancelClosing(business!.wallet, key))} why={notCreator}>
                {t("mvCancelClosing")}
              </Action>
              <Action
                kind="danger"
                onClick={() =>
                  fromTime(
                    t("mvWithdrawBusy"),
                    state.feesOwed > 0n ? t("mvWithdrawnFees", { amount: coin(state.feesOwed), token }) : t("mvWithdrawn"),
                    closingEnds,
                    t("mvWaitClosing"),
                    () => vault.withdrawRemaining(business!.wallet, key),
                  )
                }
                why={
                  notCreator ??
                  (closingEnds > now
                    ? t("mvPossibleIn", { time: duration(closingEnds - now) })
                    : pool.balance <= 0n
                      ? t("mvNothingLeft")
                      : null)
                }
              >
                {state.feesOwed > 0n ? t("mvPayAndWithdraw") : t("mvWithdraw")}
              </Action>
            </span>
          )}
        </div>
      </Card>

      <Card
        collapsible
        title={t("mvKeys")}
        tip={t("mvKeysTip")}
      >
        <p className="muted">{t("mvKeysNote")}</p>
        <div className="control">
          <div>
            <div className="control-head">
              <strong>{t("mvOwnerKey")}</strong>
              <Tip text={t("mvOwnerKeyTip")} />
            </div>
            <p className="fine">{t("mvOwnerKeyNote")}</p>
            {showKeys && (
              <p className="key-line">
                <span className="fine">{t("mvKeyHash")}</span> <code>{deployment.creatorKeyHash}</code>{" "}
                <Copy text={deployment.creatorKeyHash} />
                {!keys.includes(deployment.creatorKeyHash) && (
                  <span className="chip chip-warn">{t("mvNotRegistered")}</span>
                )}
              </p>
            )}
          </div>
          <button type="button" className="button plain" aria-pressed={showKeys} onClick={() => setShowKeys(!showKeys)}>
            {showKeys ? t("mvHideKeys") : t("mvShowKeys")}
          </button>
        </div>
        <div className="control">
          <div>
            <div className="control-head">
              <strong>{t("mvApiKey")}</strong>
              <Tip text={t("mvApiKeyTip")} />
              <span className={apiKeys.length > 0 ? "status status-on" : "status status-off"}>
                <span className="status-dot" aria-hidden="true" />
                {apiKeys.length === 0 ? t("mvNoApiKey") : apiKeys.length === 1 ? t("mvActive") : t("mvKeysActive", { count: apiKeys.length })}
              </span>
            </div>
            <p className="fine">{t("mvApiKeyNote")}</p>
            {showKeys &&
              apiKeys.map((hash) => (
                <div key={hash}>
                  <p className="key-line">
                    <span className="fine">{t("mvKeyHash")}</span> <code>{hash}</code> <Copy text={hash} />
                  </p>
                  {apiKeyAddress(hash) && (
                    <p className="key-line">
                      <span className="fine">{t("mvItsWallet")}</span> <code>{apiKeyAddress(hash)}</code>{" "}
                      <Copy text={apiKeyAddress(hash)!} />
                    </p>
                  )}
                </div>
              ))}
          </div>
          <Action kind="plain" onClick={makeApiKey} why={notKeysOwner}>
            {apiKeys.length === 0 ? t("mvCreateKey") : t("mvRotateKey")}
          </Action>
        </div>
        {fresh && (
          <div className="secret" role="alert">
            <strong>{t("mvNewKey")}</strong>
            <p>{t("mvNewKeyNote")}</p>
            <pre className="secret-value">CASHIER_API_KEY={fresh.apiKey}</pre>
            <div className="row">
              <Copy text={`CASHIER_API_KEY=${fresh.apiKey}`} label={t("mvCopyLine")} />
              <Copy text={fresh.apiKey} label={t("mvCopyKey")} />
            </div>
            <p>{t("mvKeyWallet", { amount: ada(TICKET_DEPOSIT) })}</p>
            <p className="key-line">
              <code>{fresh.address}</code> <Copy text={fresh.address} />
            </p>
            <div className="row">
              <button
                type="button"
                className="button"
                onClick={() => {
                  freshKeys.delete(vaultId);
                  bump((n) => n + 1);
                }}
              >
                {t("mvSaved")}
              </button>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}

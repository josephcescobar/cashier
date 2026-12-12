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
  Vault,
  vaultStatus,
  waitUntil,
} from "cashier-off-chain";
import { useState } from "react";

import { useApp } from "../app";
import { networkId } from "../env";
import { paysServiceFee } from "../fees";
import { ada, amount, dateTime, duration, errorText, percent, tokenLabel, untilText } from "../format";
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
      setProblem(errorText(e));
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
          <strong>Claim Fills</strong>
          <Tip text="Who pays the claims on queue: you, one claim at a time, or this page by itself." />
          <span className={`status status-${!on ? "off" : autoFill.stopped || short ? "paused" : "on"}`} role="status">
            <span className="status-dot" aria-hidden="true" />
            {!on
              ? "Manual claim fill"
              : autoFill.stopped
                ? "Auto fill on, retrying"
                : short
                  ? "Auto fill on, waiting for funds"
                  : "Claim Auto fill"}
          </span>
        </div>
        <p className="fine">
          Manual: you press Pay for each claim. Auto: this page pays the queue by itself with the vault's API key, for
          as long as this browser tab stays open.
        </p>
        {on && (
          <p className="fine">
            Paying from the API key's wallet <Ident value={autoFill.address} keep={10} />
            {autoFill.lovelace !== null && ` (${ada(autoFill.lovelace)} tADA)`}. It pays the network fees, so it
            needs tADA.
          </p>
        )}
        {on && !autoFill.stopped && short && (
          <p className="fine">
            The vault cannot pay the next claim in full yet. Auto fill stays on and pays it by itself once the vault is
            funded.
          </p>
        )}
        {on && autoFill.stopped && (
          <p className="warn" role="alert">
            Three tries in a row failed. Auto fill stays on and tries again by itself in a couple of minutes, or as
            soon as the vault changes. Check that the key's wallet holds tADA, or{" "}
            <button type="button" className="link" onClick={resumeAutoFill}>
              try again now
            </button>
            .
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
              aria-label="The vault's API key"
              placeholder="Paste the vault's API key"
              value={keyText}
              onChange={(e) => setKeyText(e.target.value)}
            />
            <button type="submit" className="button primary" disabled={checking || keyText.trim() === ""}>
              {checking ? "Checking…" : "Turn on Auto fill"}
            </button>
            <p className="fine">
              {hasApiKey
                ? "The key is kept in this page's memory only: it is not stored, and a reload turns Auto fill off."
                : "This vault has no API key yet. Create one under Keys below, then paste it here."}
            </p>
            {problem && (
              <p className="warn" role="alert">
                {problem}
              </p>
            )}
          </form>
        )}
      </div>
      <Switch checked={on} off="Manual" on="Auto" label="Claim Auto fill" onClick={flip} />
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
  const noWallet = !business ? "connect your Cardano crypto wallet" : null;
  const notApprover = noWallet ?? (!keys.includes(key) ? "this wallet is not an approval key of the vault" : null);
  const notCreator = notApprover ?? (key !== deployment.creatorKeyHash ? "only the wallet that created the vault can do this" : null);
  const notTermsOwner = noWallet ?? (key !== deployment.terms.authKeyHash ? "only the wallet that created the vault can do this" : null);
  const notKeysOwner = noWallet ?? (key !== deployment.keys.authKeyHash ? "only the wallet that created the vault can do this" : null);

  // The owner's key stays registered, because pausing, paying, closing and
  // withdrawing need an approval key's signature as well as the creator's.
  // Every other registered key is an API key; making a new one replaces them.
  const vaultId = vault.scripts.cashier.hash;
  const apiKeys = keys.filter((k) => k !== deployment.creatorKeyHash);
  const fresh = freshKeys.get(vaultId);
  const makeApiKey = () =>
    void run(apiKeys.length === 0 ? "Create API key" : "Rotate API key", async (report) => {
      const apiKey = newApiKey();
      const address = await (await openApiKey({ apiKey, networkId })).getChangeAddress();
      const hash = paymentKeyHash(address);
      // A short validity window: the new key can be in force as soon as it ends.
      const proposal = await vault.proposeApprovalKeys(business!.wallet, [deployment.creatorKeyHash, hash], 60_000);
      await send("1 of 2: new API key named", proposal.built, [business!], report);
      report("Waiting for the chain to pass the proposal's time");
      await waitUntil(chain!.provider, proposal.applyAfter);
      await send("2 of 2: new API key in force", await vault.applyApprovalKeys(business!.wallet), [business!], report);
      saveApiKeyAddress(hash, address);
      // As the admin gets it, the key names this vault, so a server finds the vault with the key alone.
      freshKeys.set(vaultId, { apiKey: apiKeyFor(apiKey, deployment.seedUtxo), address });
    });

  // What the vault holds to pay claims with: its balance, less the fees it owes.
  const claimFunds = pool.balance - state.feesOwed;
  // Fees are sent on their own once more than this is owed.
  const feeFloor = BigInt(deployment.feeSendFloor);
  const queue = readQueue(
    tickets.map((t) => t.ticket),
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
  const fromTime = (title: string, done: string, time: number, what: string, build: () => Promise<Parameters<typeof send>[1]>) =>
    void run(title, async (report) => {
      report(`Waiting for the network to confirm that ${what} has ended. This usually takes under a minute`);
      await waitUntil(chain!.provider, time);
      await send(done, await build(), [business!], report);
    });

  return (
    <>
      {status === "closed" && (
        <Card title="This vault is closed" aside={<span className="chip">Closed</span>}>
          <p className="muted">
            Its closing period ended on {dateTime(closingEnds!)} and its unused balance has been withdrawn. It takes no
            new claims. It moves to Vault History, below, once nothing is left in it.
            {tickets.length > 0 ? " Claims are still in its line: their members can cancel them, or you can skip cancelled ones under Claims Queue." : ""}
          </p>
        </Card>
      )}
      <Card collapsible title="Vault Funding" tip="This is where you fund the vault with funds.">
        <div className="form-row">
          <Field label={`Amount (${token})`}>
            <input inputMode="numeric" value={fundText} onChange={(e) => setFundText(e.target.value)} />
          </Field>
          <Action
            onClick={() => one("Fund the vault", `Vault funded with ${coin(fundAmount!)} ${token}`, () => vault.fund(business!.wallet, fundAmount!))}
            why={
              noWallet ??
              (fundAmount === null || fundAmount === 0n
                ? "enter an amount"
                : fundAmount > held
                  ? `the wallet holds ${coin(held)} ${token}`
                  : null)
            }
          >
            Fund
          </Action>
        </div>
        <p className="fine">
          Funds in the vault are a promise to the future claiming members: the funds can only leave as pay out claims,
          fees, or after closing the vault.
        </p>
      </Card>

      <Card
        collapsible
        title="Claims Queue"
        tip="Every claim waiting to be paid, first come, first served. Pay next claim pays the one at the front of the line."
      >
        <div className="stats">
          <Stat
            label="Pending claims"
            value={queue.pending}
            note={
              queue.pending === 0
                ? "nobody is waiting"
                : cancelledAhead
                  ? `${queue.payable} can be paid once #${head.ticket.number} is removed`
                  : `${queue.payable} can be paid now`
            }
          />
          <Stat
            label="Pending total"
            value={`${coin(queue.pendingTotal)} ${token}`}
            note={queue.pendingFees > 0n ? `plus ${coin(queue.pendingFees)} ${token} in fees` : undefined}
          />
          <Stat label="Funds to pay claims" value={`${coin(claimFunds)} ${token}`} note="vault balance, less fees owed" />
        </div>

        <div className="row">
          <Action
            onClick={() =>
              void run("Pay next claim", async (report) => {
                const paid = await vault.pay(business!.wallet, key);
                await send(`Claim #${paid.ticket.number} paid: ${coin(paid.ticket.amount)} ${token}`, paid.built, [business!], report);
              })
            }
            why={whyNotPayNext(queue, autoFill !== null) ?? notApprover}
          >
            Pay next claim
          </Action>
          {cancelledAhead && (
            <Action
              kind="plain"
              onClick={() =>
                void run("Remove cancelled claim", async (report) => {
                  const skipped = await vault.skip(business!.wallet, key);
                  await send(`Cancelled claim #${skipped.ticket.number} removed from the line`, skipped.built, [business!], report);
                })
              }
              why={notApprover}
            >
              Remove cancelled claim #{String(head.ticket.number)}
            </Action>
          )}
        </div>
        <p className="fine">
          {autoFill !== null
            ? "Claim Fills is set to Auto: claims are paid by themselves, in order, as the vault's funds allow."
            : "Claim Fills is set to Manual: each press pays the claim at the front of the line, in full."}{" "}
          Change it under Vault Controls.
        </p>

        {queue.lines.length === 0 ? (
          <p className="muted">No claims are pending payment.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Claim</th>
                  <th>Paid to</th>
                  <th className="num">Points</th>
                  <th className="num">Amount</th>
                  {deployment.payFeeBps > 0 && <th className="num">Fee</th>}
                  <th>Status</th>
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
                        <span className="chip chip-ok">Next to be paid</span>
                      ) : line === "funded" ? (
                        <span className="chip">Pending</span>
                      ) : line === "short" ? (
                        <span className="chip chip-warn">Waiting for funds</span>
                      ) : (
                        <span className="chip">Cancelled by member</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {queue.pending > 0 && (
          <p className="fine">Claims are paid strictly in this order, each in full: a claim cannot be paid ahead of one before it.</p>
        )}
      </Card>

      <Card collapsible title="Vault Terms" tip="This is where you set or update the vault's claim terms.">
        <TermsFields text={editing} onChange={setTermsText} token={token} units={units} />
        <div className="row">
          <Action
            onClick={() =>
              void run("Announce new terms", async (report) => {
                const proposal = await vault.proposeTerms(business!.wallet, newTerms!);
                await send(`New terms announced; they can take effect from ${dateTime(proposal.applyAfter)}`, proposal.built, [business!], report);
                setTermsText(null);
              })
            }
            why={notTermsOwner ?? (!newTerms ? termsHelp(units) : sameTerms ? "change a term first" : null)}
          >
            Announce new terms
          </Action>
          {pending && (
            <Action
              kind="plain"
              onClick={() =>
                fromTime("Put the announced terms into force", "Announced terms are now in force", pending.applyAfter, "the notice period", () =>
                  vault.applyTerms(business!.wallet),
                )
              }
              why={notTermsOwner ?? (untilText(pending.applyAfter, now) ? `possible in ${untilText(pending.applyAfter, now)}` : null)}
            >
              Put the announced terms into force
            </Action>
          )}
        </div>
        <p className="fine">
          New terms are announced on chain and can take effect {duration(deployment.terms.applyDelay)} after the
          announcement is final, a few minutes after it is sent. Until
          then the current terms apply.
        </p>
      </Card>

      <Card collapsible title="Vault Controls" tip="This is where you control an active vault.">
        <div className="control">
          <div>
            <div className="control-head">
              <strong>Claims Status</strong>
              <Tip text="Current claim status at claim point." />
              <IntakeStatus intake={intake} />
            </div>
            <p className="fine">Pausing takes effect at once. Claims already in line are still paid.</p>
          </div>
          <Switch
            checked={!state.paused}
            off="Paused"
            on="Active"
            label="Take new claims"
            waits
            why={notCreator}
            onClick={() => one(state.paused ? "Resume new claims" : "Pause new claims", state.paused ? "New claims resumed" : "New claims paused", () => vault.setPaused(business!.wallet, key, !state.paused))}
          />
        </div>
        <ClaimFills hasApiKey={apiKeys.length > 0} short={queue.lines[0]?.state === "short"} />
        <div className="control">
          <div>
            <strong>
              {paysServiceFee(deployment) ? "Cashier service fee owed" : "Fees owed"}: {coin(state.feesOwed)} {token}
            </strong>
            <p className="fine">
              {percent(deployment.payFeeBps)} of each paid claim, set aside in the vault until it is sent to{" "}
              {paysServiceFee(deployment) ? "Cashier's fee address" : "this vault's fee address"}. It can be sent once
              more than {coin(feeFloor)} {token} is owed
              {autoFill !== null ? ", and Auto fill then sends it by itself when no claim can be paid" : ""}. Whatever
              is owed when the vault closes is paid with the withdrawal.
            </p>
          </div>
          <Action
            kind="plain"
            onClick={() => one("Send fees", `Fees sent: ${coin(state.feesOwed)} ${token}`, () => vault.collectFees(business!.wallet, key))}
            why={
              notApprover ??
              (state.feesOwed === 0n
                ? "nothing is owed"
                : canSendFees(state.feesOwed, deployment)
                  ? null
                  : `possible once more than ${coin(feeFloor)} ${token} is owed`)
            }
          >
            Send fees
          </Action>
        </div>
        <div className="control">
          <div>
            <div className="control-head">
              <strong>
                {closingEnds === null
                  ? "Close Vault"
                  : status === "closed"
                    ? "Closed: the unused balance has been withdrawn"
                    : untilText(closingEnds, now)
                      ? `Closing: unused funds can be withdrawn in ${untilText(closingEnds, now)}`
                      : "Closing: unused funds can be withdrawn now"}
              </strong>
              <Tip text="This is where you start the process of closing the vault." />
            </div>
            <p className="fine">
              Unused vault balance after all possible payouts will be returned to the vault funding wallet. It can be
              withdrawn {duration(deployment.closingPeriod)} after closing is announced. The withdrawal also pays any
              fees still owed
              {state.feesOwed > 0n ? ` (${coin(state.feesOwed)} ${token} now)` : ""}, in the same transaction: the
              vault cannot be emptied with fees unpaid.
            </p>
          </div>
          {closingEnds === null ? (
            <Action
              kind="danger"
              onClick={() =>
                void run("Start closing", async (report) => {
                  const closing = await vault.startClosing(business!.wallet, key);
                  await send(`Closing announced; funds can be withdrawn from ${dateTime(closing.withdrawAfter)}`, closing.built, [business!], report);
                })
              }
              why={notCreator}
            >
              Start closing
            </Action>
          ) : (
            <span className="row">
              <Action kind="plain" onClick={() => one("Cancel closing", "Closing cancelled", () => vault.cancelClosing(business!.wallet, key))} why={notCreator}>
                Cancel closing
              </Action>
              <Action
                kind="danger"
                onClick={() =>
                  fromTime(
                    "Withdraw unused funds",
                    state.feesOwed > 0n
                      ? `Fees of ${coin(state.feesOwed)} ${token} paid and unused funds withdrawn`
                      : "Unused funds withdrawn",
                    closingEnds,
                    "the closing period",
                    () => vault.withdrawRemaining(business!.wallet, key),
                  )
                }
                why={
                  notCreator ??
                  (untilText(closingEnds, now)
                    ? `possible in ${untilText(closingEnds, now)}`
                    : pool.balance <= 0n
                      ? "nothing is left to withdraw"
                      : null)
                }
              >
                {state.feesOwed > 0n ? "Pay fees and withdraw" : "Withdraw"}
              </Action>
            </span>
          )}
        </div>
      </Card>

      <Card
        collapsible
        title="Keys"
        tip="This is where you see the keys that can approve claims and payments, and create or replace the API key for your platform's server."
      >
        <p className="muted">
          Two keys can approve claims and payments on this vault: your wallet's own key, and one API key for your
          platform's server. Only your wallet can pause, close or change the keys.
        </p>
        <div className="control">
          <div>
            <div className="control-head">
              <strong>Owner key</strong>
              <Tip text="Your wallet's own key. It never leaves your wallet." />
            </div>
            <p className="fine">The key of the wallet that created this vault.</p>
            {showKeys && (
              <p className="key-line">
                <span className="fine">Key hash</span> <code>{deployment.creatorKeyHash}</code>{" "}
                <Copy text={deployment.creatorKeyHash} />
                {!keys.includes(deployment.creatorKeyHash) && (
                  <span className="chip chip-warn">not registered on the vault</span>
                )}
              </p>
            )}
          </div>
          <button type="button" className="button plain" aria-pressed={showKeys} onClick={() => setShowKeys(!showKeys)}>
            {showKeys ? "Hide keys" : "Show keys"}
          </button>
        </div>
        <div className="control">
          <div>
            <div className="control-head">
              <strong>API key</strong>
              <Tip text="The key your platform's server uses to send your members' claims to the vault and to read the vault's figures." />
              <span className={apiKeys.length > 0 ? "status status-on" : "status status-off"}>
                <span className="status-dot" aria-hidden="true" />
                {apiKeys.length === 0 ? "No API key yet" : apiKeys.length === 1 ? "Active" : `${apiKeys.length} keys active`}
              </span>
            </div>
            <p className="fine">
              It goes in your platform's environment variables. With it your server can approve claims, keep the line
              moving, and read this vault's figures to show your members: Vault Balance, Available, Max USD per claim
              and Claims on Queue. It can do nothing else. If it leaks, rotate it: the old key stops working a minute
              or two later.
            </p>
            {showKeys &&
              apiKeys.map((hash) => (
                <div key={hash}>
                  <p className="key-line">
                    <span className="fine">Key hash</span> <code>{hash}</code> <Copy text={hash} />
                  </p>
                  {apiKeyAddress(hash) && (
                    <p className="key-line">
                      <span className="fine">Its wallet</span> <code>{apiKeyAddress(hash)}</code>{" "}
                      <Copy text={apiKeyAddress(hash)!} />
                    </p>
                  )}
                </div>
              ))}
          </div>
          <Action kind="plain" onClick={makeApiKey} why={notKeysOwner}>
            {apiKeys.length === 0 ? "Create API key" : "Rotate API key"}
          </Action>
        </div>
        {fresh && (
          <div className="secret" role="alert">
            <strong>Your new API key</strong>
            <p>
              Copy it now. It is shown this once and is not stored anywhere: not in this browser, and not on any
              server. If you lose it, rotate the key.
            </p>
            <pre className="secret-value">CASHIER_API_KEY={fresh.apiKey}</pre>
            <div className="row">
              <Copy text={`CASHIER_API_KEY=${fresh.apiKey}`} label="Copy the line" />
              <Copy text={fresh.apiKey} label="Copy the key only" />
            </div>
            <p>
              The key has its own wallet, which pays the transaction fee and the {ada(TICKET_DEPOSIT)} tADA deposit of
              each claim it places. Send it some tADA before your server starts:
            </p>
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
                I have saved it
              </button>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}

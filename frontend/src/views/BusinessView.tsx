import {
  demoToken,
  fromUnits,
  launchKeys,
  launchTerms,
  startVault,
  newApiKey,
  openApiKey,
  payFee,
  paymentKeyHash,
  STANDARD_UNITS,
  type Terms,
  TICKET_DEPOSIT,
  toUnits,
  type Units,
  unitsOf,
  Vault,
  vaultStatus,
  type VaultDeployment,
  vaultSeed,
  waitUntil,
} from "cashier-off-chain";
import { useState } from "react";

import { type Report, useApp } from "../app";
import { CREATION_STEPS, creationProgress, PHASE_TEXT, type Stage, stepsDone } from "../creation";
import { networkId } from "../env";
import { AUTO_SEND_FEES_FROM, paysServiceFee, serviceFee } from "../fees";
import { ada, amount, dateTime, duration, errorText, percent, tokenLabel, untilText } from "../format";
import { apiKeyAddress, clearSetup, loadSetup, saveApiKeyAddress, saveSetup, type Setup } from "../storage";
import { Action, Card, Copy, Field, Ident, IntakeStatus, intakeOf, Switch, Tip, whole } from "./parts";
import { WalletCard } from "./WalletCard";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const PERIODS: [number, string][] = [
  [MINUTE, "1 minute (for trying it out)"],
  [10 * MINUTE, "10 minutes"],
  [60 * MINUTE, "1 hour"],
  [DAY, "1 day"],
  [7 * DAY, "7 days"],
  [30 * DAY, "30 days"],
  [90 * DAY, "90 days"],
];

type TermsText = Record<keyof Terms, string>;

const DEFAULT_TERMS: TermsText = {
  rateNum: "1",
  rateDen: "10",
  lowBalanceLevel: "2500",
  maxClaimAtLow: "25",
  claimsPerCycle: "1",
  cycleDays: "7",
};

// A terms form holds what a person types: coins and points with decimals. The
// vault's terms hold the same in smallest units.

const toText = (terms: Terms, units: Units): TermsText => ({
  rateNum: fromUnits(terms.rateNum, units.stableDecimals),
  rateDen: fromUnits(terms.rateDen, units.pointDecimals),
  lowBalanceLevel: fromUnits(terms.lowBalanceLevel, units.stableDecimals),
  maxClaimAtLow: fromUnits(terms.maxClaimAtLow, units.stableDecimals),
  claimsPerCycle: String(terms.claimsPerCycle),
  cycleDays: String(terms.cycleDays),
});

/**
 * The terms a form holds, or null while any field is not a number above zero
 * that the vault's units can hold exactly.
 */
function parseTerms(text: TermsText, units: Units): Terms | null {
  const values: Record<keyof Terms, bigint | null> = {
    rateNum: toUnits(text.rateNum, units.stableDecimals),
    rateDen: toUnits(text.rateDen, units.pointDecimals),
    lowBalanceLevel: toUnits(text.lowBalanceLevel, units.stableDecimals),
    maxClaimAtLow: toUnits(text.maxClaimAtLow, units.stableDecimals),
    claimsPerCycle: whole(text.claimsPerCycle),
    cycleDays: whole(text.cycleDays),
  };
  if (Object.values(values).some((v) => v === null || v === 0n)) return null;
  return values as Terms;
}

/** What to say while a terms form cannot be read. */
const termsHelp = (units: Units) =>
  units.stableDecimals === 0
    ? "every term must be a whole number above zero"
    : `every term must be a number above zero: amounts with up to ${units.stableDecimals} decimal places, points with up to ${units.pointDecimals}`;

/** The terms a form holds, said in one go. */
export function termsSentence(terms: Terms, token: string, units: Units): string {
  const plural = (n: bigint, word: string) => `${amount(n)} ${word}${n === 1n ? "" : "s"}`;
  const coin = (n: bigint) => amount(n, units.stableDecimals);
  const points = `${amount(terms.rateDen, units.pointDecimals)} point${terms.rateDen === 10n ** BigInt(units.pointDecimals) ? "" : "s"}`;
  return (
    `${points} will grant ${coin(terms.rateNum)} ${token} worth of value, ` +
    `in claims of up to ${coin(terms.maxClaimAtLow)} ${token} per claim when the vault balance is ` +
    `${coin(terms.lowBalanceLevel)} ${token} or less. ` +
    `Members can make ${plural(terms.claimsPerCycle, "claim")} every ${plural(terms.cycleDays, "day")}. ` +
    `Note: The size of the max claim increases based on vault balance.`
  );
}

function TermsFields({
  text,
  onChange,
  token,
  units,
}: {
  text: TermsText;
  onChange: (t: TermsText) => void;
  token: string;
  units: Units;
}) {
  const input = (key: keyof Terms) => (
    <input inputMode="decimal" value={text[key]} onChange={(e) => onChange({ ...text, [key]: e.target.value })} />
  );
  const terms = parseTerms(text, units);
  return (
    <>
      <div className="grid">
        <Field label="Points" tip="Where you assign the number of points equals how much money.">
          {input("rateDen")}
        </Field>
        <Field
          label={`are worth (${token})`}
          tip="Where you assign how much money equals the previously assigned equivalent of points."
        >
          {input("rateNum")}
        </Field>
        <Field
          label={`Max claim size (${token})`}
          tip="Maximum claim at vault balance."
          hint="while the vault balance below, or less, is available"
        >
          {input("maxClaimAtLow")}
        </Field>
        <Field
          label={`Vault balance (${token})`}
          tip="The vault balance that goes with the max claim size. At this balance or less, the largest claim is the max claim size. Above it, the largest claim grows with the balance."
          hint="above it, the max claim size grows in step"
        >
          {input("lowBalanceLevel")}
        </Field>
        <Field label="Claims per member" tip="How many claims can a member make.">
          {input("claimsPerCycle")}
        </Field>
        <Field label="Claim cycle (days)" tip="How often the member can claim.">
          {input("cycleDays")}
        </Field>
      </div>
      <p className={terms ? "notice" : "fine"}>
        {terms ? termsSentence(terms, token, units) : `To read the terms in words, ${termsHelp(units)}.`}
      </p>
    </>
  );
}

/** The steps of creating a vault: which are done, which one is running and what it waits on. */
function CreationSteps({ done, stage }: { done: number; stage: Stage | null }) {
  const { states, fraction } = creationProgress(done, stage);
  const percentDone = Math.round(fraction * 100);
  return (
    <div className="creation">
      <div
        className="progress"
        role="progressbar"
        aria-label="Creating the vault"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percentDone}
      >
        <span style={{ width: `${percentDone}%` }} />
      </div>
      <ol className="steps">
        {CREATION_STEPS.map((step, i) => {
          const state = states[i];
          return (
            <li key={step.title} className={`step ${state}`} aria-current={state === "active" ? "step" : undefined}>
              <span className="step-mark" aria-hidden="true">
                {state === "done" ? "✓" : i + 1}
              </span>
              <div>
                <div className="step-title">
                  {step.title}
                  {state === "done" && <span className="step-tag">done</span>}
                  {state === "next" && <span className="step-tag">next</span>}
                </div>
                <div className="step-what">{step.what}</div>
                {state === "active" && stage && (
                  <div className="step-now" role="status">
                    <span className="spinner" aria-hidden="true" />
                    <span>
                      {stage.note ? `${stage.note}: ` : ""}
                      {PHASE_TEXT[stage.phase]}…
                    </span>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function CreateVault({ onDone }: { onDone: () => void }) {
  const { chain, wallets, balances, run, send, openVault, noteRecorded } = useApp();
  const business = wallets.business;
  const [setup, setSetup] = useState<Setup | null>(() => loadSetup());
  const [name, setName] = useState("My rewards vault");
  const [terms, setTerms] = useState(DEFAULT_TERMS);
  const [notice, setNotice] = useState(MINUTE);
  const [closing, setClosing] = useState(MINUTE);
  const [stage, setStage] = useState<Stage | null>(null);
  const token = demoToken();

  // A new vault counts in the standard units. One whose setup began before
  // units existed finishes as it started.
  const units = setup ? (setup.units ?? unitsOf({})) : STANDARD_UNITS;
  const parsed = parseTerms(terms, units);
  const lovelace = balances.business?.lovelace ?? 0n;
  const why = !business
    ? "connect your Cardano crypto wallet"
    : lovelace < 80_000_000n
      ? "the wallet needs about 80 test ADA"
      : setup
        ? null
        : !name.trim()
          ? "give the vault a name"
          : !parsed
            ? termsHelp(units)
            : null;

  const create = () =>
    void run("Create vault", async (report) => {
      const w = business!;
      let progress: Setup = setup ?? { name: name.trim(), units };
      const keep = (next: Setup) => {
        progress = next;
        saveSetup(next);
        setSetup(next);
      };
      // A step says where it is, for the steps shown on the page.
      const begin = (step: number, note?: string): Report => {
        setStage({ step, phase: "prepare", note });
        return (text, phase) => {
          if (phase) setStage({ step, phase, note });
          report(text, phase);
        };
      };
      try {
        if (!progress.keys && !progress.terms && !progress.seedUtxo) {
          // One transaction: the approval key, the terms and the UTxO the vault is created from.
          const tell = begin(0);
          const started = await startVault(chain!, w.wallet, {
            approvalKeyHashes: [w.keyHash],
            terms: parsed!,
            noticePeriod: notice,
          });
          await send("1 of 3: approval key and terms recorded", started.built, [w], tell);
          keep({ ...progress, keys: started.keys, terms: started.terms, seedUtxo: started.seedUtxo });
        }
        // A creation begun when those were separate transactions finishes them one by one.
        if (!progress.keys) {
          const tell = begin(0, "Recording your approval key");
          const keys = await launchKeys(chain!, w.wallet, [w.keyHash]);
          await send("Approval key recorded", keys.built, [w], tell);
          keep({ ...progress, keys: keys.record });
        }
        if (!progress.terms) {
          const tell = begin(0, "Recording the terms");
          const launched = await launchTerms(chain!, w.wallet, parsed!, notice);
          await send("Terms recorded", launched.built, [w], tell);
          keep({ ...progress, terms: launched.record });
        }
        if (!progress.seedUtxo) {
          const tell = begin(0, "Setting aside the ADA the vault is created from");
          const { seed, built } = await vaultSeed(chain!, w.wallet);
          if (built !== null) await send("The vault's seed set aside", built, [w], tell);
          keep({ ...progress, seedUtxo: seed });
        }
        if (!progress.deployment) {
          const tell = begin(1);
          const draft: VaultDeployment = {
            seedUtxo: progress.seedUtxo!,
            keys: progress.keys!,
            terms: progress.terms!,
            stable: { policyId: token.policyId, name: token.name },
            creatorKeyHash: w.keyHash,
            closingPeriod: closing,
            // Cashier's service fee: not the creator's to choose.
            feeAddress: serviceFee.address,
            payFeeBps: serviceFee.payFeeBps,
            placeFee: 0,
            ...(progress.units ? { units: progress.units } : {}),
          };
          const prepared = await new Vault(chain!, draft).prepare(w.wallet);
          await send("2 of 3: the vault's rules published", prepared.built, [w], tell);
          keep({ ...progress, deployment: prepared.deployment });
        }
        const tell = begin(2);
        const vault = new Vault(chain!, progress.deployment!);
        // A run that stopped right after the last step has nothing left to send.
        const exists = await vault.pool().then(
          () => true,
          () => false,
        );
        if (!exists) {
          await send("3 of 3: vault created", await vault.create(w.wallet, progress.name), [w], tell);
          noteRecorded(progress.deployment!);
        }
        openVault({ name: progress.name, deployment: progress.deployment! });
        clearSetup();
        setSetup(null);
        onDone();
      } finally {
        setStage(null);
      }
    });

  const steps = <CreationSteps done={stepsDone(setup)} stage={stage} />;

  if (setup) {
    const done = stepsDone(setup);
    return (
      <Card collapsible title={`Finish creating “${setup.name}”`}>
        <p className="muted">
          {stage
            ? "Each step is signed in your wallet. Keep this page open until the last one is done."
            : `${done} of ${CREATION_STEPS.length} steps done. The rest can be picked up where it stopped, with the same wallet.`}
        </p>
        {steps}
        <div className="row">
          <Action onClick={create} why={why}>
            Continue
          </Action>
          <button
            type="button"
            className="link"
            onClick={() => {
              clearSetup();
              setSetup(null);
            }}
          >
            Start over instead
          </button>
        </div>
      </Card>
    );
  }

  return (
    <Card collapsible title="Create a vault" tip="This is where you create and/or edit your vaults.">
      <Field label="Name" hint="Only shown in this interface.">
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <h3>Terms for members</h3>
      <TermsFields text={terms} onChange={setTerms} token={tokenLabel(token.name)} units={units} />
      <h3>Promises to members</h3>
      <div className="grid">
        <Field label="Notice before new terms apply">
          <select value={notice} onChange={(e) => setNotice(Number(e.target.value))}>
            {PERIODS.map(([ms, label]) => (
              <option key={ms} value={ms}>{label}</option>
            ))}
          </select>
        </Field>
        <Field label="Wait before unused funds can be withdrawn">
          <select value={closing} onChange={(e) => setClosing(Number(e.target.value))}>
            {PERIODS.map(([ms, label]) => (
              <option key={ms} value={ms}>{label}</option>
            ))}
          </select>
        </Field>
      </div>
      <p className="fine">These two cannot be changed once the vault exists. A real vault would use days, not minutes.</p>
      <details>
        <summary>Fees and stablecoin</summary>
        <dl className="pairs">
          <dt>Cashier service fee</dt>
          <dd>{percent(serviceFee.payFeeBps)} of each paid claim, paid by the vault on top of the claim</dd>
          <dt>Fees are paid to</dt>
          <dd><Ident value={serviceFee.address} keep={14} /></dd>
        </dl>
        <p className="fine">
          The service fee is Cashier's, and is fixed into the vault's rules when the vault is created. It cannot be
          changed afterwards.
        </p>
        <p className="fine">
          Claims are paid in the demo token {tokenLabel(token.name)}, a stand-in for a stablecoin that anyone can mint.
          It has no value.
        </p>
      </details>
      <div className="row">
        <Action onClick={create} why={why}>
          Create vault
        </Action>
      </div>
      {stage ? (
        steps
      ) : (
        <p className="fine">
          Creating a vault takes three steps, each signed in your wallet. About 60 test ADA stays locked with the
          vault's published rules.
        </p>
      )}
    </Card>
  );
}

/**
 * Who fills the claims on queue. Manual: the business presses Pay for each
 * one. Auto: this page pays them by itself, signing with an API key of the
 * vault that its holder pastes here. The key is not stored anywhere.
 */
function ClaimFills({ hasApiKey }: { hasApiKey: boolean }) {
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
          <span className={`status status-${!on ? "off" : autoFill.stopped ? "paused" : "on"}`} role="status">
            <span className="status-dot" aria-hidden="true" />
            {!on ? "Manual claim fill" : autoFill.stopped ? "Auto fill stopped" : "Claim Auto fill"}
          </span>
        </div>
        <p className="fine">
          Manual: you press Pay for each claim. Auto: this page pays the queue by itself with the vault's API key, for
          as long as this browser tab stays open.
        </p>
        {on && (
          <p className="fine">
            Paying from the API key's wallet <Ident value={autoFill.address} keep={10} />
            {autoFill.lovelace !== null && ` (${ada(autoFill.lovelace)} test ADA)`}. It pays the network fees, so it
            needs test ADA.
          </p>
        )}
        {on && autoFill.stopped && (
          <p className="warn" role="alert">
            Auto fill stopped after three tries in a row failed. Check that the key's wallet holds test ADA, then{" "}
            <button type="button" className="link" onClick={resumeAutoFill}>
              resume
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
 * Held in memory only, so that leaving the Business tab for a moment does not
 * lose a key that was never copied. A reload clears it.
 */
const freshKeys = new Map<string, { apiKey: string; address: string }>();

function ManageVault() {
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
      freshKeys.set(vaultId, { apiKey, address });
    });

  const head = tickets[0]?.ticket;
  const headCost = head ? head.amount + payFee(head.amount, deployment.payFeeBps) : 0n;
  const canAfford = head ? headCost <= pool.balance - state.feesOwed : true;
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

  return (
    <>
      {status === "closed" && (
        <Card title="This vault is closed" aside={<span className="chip">Closed</span>}>
          <p className="muted">
            Its closing period ended on {dateTime(closingEnds!)} and its unused balance has been withdrawn. It takes no
            new claims. It moves to Vault History, on the My Vaults page, once nothing is left in it.
            {state.feesOwed > 0n ? ` Fees of ${coin(state.feesOwed)} ${token} are still owed: send them under Vault Controls.` : ""}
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
                : fundAmount > (balances.business?.demo ?? 0n)
                  ? `the wallet holds ${coin(balances.business?.demo ?? 0n)} ${token}`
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
        tip="This is where you see the first come first serve queue line of claims."
      >
        {!head ? (
          <p className="muted">Nobody is waiting.</p>
        ) : head.status === "waiting" ? (
          <>
            <p>
              Next is claim <strong>#{String(head.number)}</strong>: {coin(head.amount)} {token}
              {deployment.payFeeBps > 0 && `, plus a ${coin(payFee(head.amount, deployment.payFeeBps))} ${token} fee`}.
            </p>
            <Action
              onClick={() =>
                void run("Pay claim", async (report) => {
                  const paid = await vault.pay(business!.wallet, key);
                  await send(`Claim #${paid.ticket.number} paid: ${coin(paid.ticket.amount)} ${token}`, paid.built, [business!], report);
                })
              }
              why={notApprover ?? (canAfford ? null : "the vault cannot pay this claim in full yet: fund it first")}
            >
              Pay claim #{String(head.number)}
            </Action>
          </>
        ) : (
          <>
            <p>
              Claim <strong>#{String(head.number)}</strong> was cancelled by its member. Remove it so the line can
              move on.
            </p>
            <Action
              onClick={() =>
                void run("Remove cancelled claim", async (report) => {
                  const skipped = await vault.skip(business!.wallet, key);
                  await send(`Cancelled claim #${skipped.ticket.number} removed from the line`, skipped.built, [business!], report);
                })
              }
              why={notApprover}
            >
              Remove claim #{String(head.number)}
            </Action>
          </>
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
              onClick={() => one("Put the announced terms into force", "Announced terms are now in force", () => vault.applyTerms(business!.wallet))}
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
        <ClaimFills hasApiKey={apiKeys.length > 0} />
        <div className="control">
          <div>
            <strong>
              {paysServiceFee(deployment) ? "Cashier service fee owed" : "Fees owed"}: {coin(state.feesOwed)} {token}
            </strong>
            <p className="fine">
              {percent(deployment.payFeeBps)} of each paid claim, set aside in the vault until it is sent to{" "}
              {paysServiceFee(deployment) ? "Cashier's fee address" : "this vault's fee address"}.{" "}
              {autoFill !== null
                ? `Auto fill sends it by itself once ${amount(AUTO_SEND_FEES_FROM)} ${token} or more is owed and no claim can be paid.`
                : "With Claim Fills on Auto it is sent by itself."}
            </p>
          </div>
          <Action
            kind="plain"
            onClick={() => one("Send fees", `Fees sent: ${coin(state.feesOwed)} ${token}`, () => vault.collectFees(business!.wallet, key))}
            why={notApprover ?? (state.feesOwed === 0n ? "nothing is owed" : null)}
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
              withdrawn {duration(deployment.closingPeriod)} after closing is announced.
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
                onClick={() => one("Withdraw unused funds", "Unused funds withdrawn", () => vault.withdrawRemaining(business!.wallet, key))}
                why={
                  notCreator ??
                  (untilText(closingEnds, now)
                    ? `possible in ${untilText(closingEnds, now)}`
                    : pool.balance <= state.feesOwed
                      ? "nothing is left to withdraw"
                      : null)
                }
              >
                Withdraw
              </Action>
            </span>
          )}
        </div>
      </Card>

      <Card collapsible title="Keys">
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
              <Tip text="The key your platform's server uses to send your members' claims to the vault." />
              <span className={apiKeys.length > 0 ? "status status-on" : "status status-off"}>
                <span className="status-dot" aria-hidden="true" />
                {apiKeys.length === 0 ? "No API key yet" : apiKeys.length === 1 ? "Active" : `${apiKeys.length} keys active`}
              </span>
            </div>
            <p className="fine">
              It goes in your platform's environment variables. It can approve claims and keep the line moving, and
              nothing else. If it leaks, rotate it: the old key stops working a minute or two later.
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
              The key has its own wallet, which pays the transaction fee and the {ada(TICKET_DEPOSIT)} ADA deposit of
              each claim it places. Send it some test ADA before your server starts:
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

/** The business's side: its wallet, and creating or running a vault. */
export function BusinessView() {
  const { saved, data, dataError, vault } = useApp();
  const [creating, setCreating] = useState(false);
  const token = vault ? tokenLabel(vault.deployment.stable.name) : tokenLabel(demoToken().name);
  const pendingSetup = loadSetup() !== null;
  // Managing the open vault, as opposed to creating a new one.
  const managing = saved !== null && !creating && !pendingSetup;

  return (
    <>
      <WalletCard
        role="business"
        tokenName={token}
        decimals={(managing && vault ? unitsOf(vault.deployment) : STANDARD_UNITS).stableDecimals}
        collapsible
      />
      {managing ? (
        <>
          {data && vault ? (
            // Each vault gets fresh forms: nothing typed for another one carries over.
            <ManageVault key={vault.scripts.cashier.hash} />
          ) : (
            <Card collapsible title={saved.name}>
              <p className={dataError ? "warn" : "muted"}>
                {dataError ? `This vault could not be read: ${dataError}` : "Reading the vault from the chain…"}
              </p>
            </Card>
          )}
          <p className="fine center">
            <button type="button" className="link" onClick={() => setCreating(true)}>
              Create another vault
            </button>
          </p>
        </>
      ) : (
        <>
          <CreateVault onDone={() => setCreating(false)} />
          {saved && creating && (
            <p className="fine center">
              <button type="button" className="link" onClick={() => setCreating(false)}>
                Back to “{saved.name}”
              </button>
            </p>
          )}
        </>
      )}
    </>
  );
}

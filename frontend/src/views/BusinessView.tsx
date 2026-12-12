import {
  CONTRACT_VERSION,
  DEMO_COINS,
  type DemoCoin,
  demoToken,
  feeSendFloorFor,
  fromUnits,
  launchKeys,
  launchTerms,
  MAINNET_MIN_CLOSING_MS,
  startVault,
  STANDARD_UNITS,
  type Terms,
  toUnits,
  type Units,
  unitsOf,
  Vault,
  type VaultDeployment,
  vaultSeed,
} from "cashier-off-chain";
import { useState } from "react";

import { type Report, useApp } from "../app";
import { CREATION_STEPS, creationProgress, PHASE_TEXT, type Stage, stepsDone } from "../creation";
import { config } from "../env";
import { serviceFee } from "../fees";
import { amount, MINUTE, percent, tokenLabel } from "../format";
import { clearSetup, loadSetup, saveSetup, type Setup } from "../storage";
import { Action, Card, Field, Ident, whole } from "./parts";
import { WalletCard } from "./WalletCard";

const DAY = 24 * 60 * MINUTE;
const EVERY_PERIOD: [number, string][] = [
  [MINUTE, "1 minute (for trying it out)"],
  [10 * MINUTE, "10 minutes"],
  [60 * MINUTE, "1 hour"],
  [DAY, "1 day"],
  [7 * DAY, "7 days"],
  [30 * DAY, "30 days"],
  [90 * DAY, "90 days"],
];
// With real funds, members need real notice: on mainnet the periods start at 7 days.
const PERIODS = EVERY_PERIOD.filter(([ms]) => config.network !== "mainnet" || ms >= MAINNET_MIN_CLOSING_MS);

export type TermsText = Record<keyof Terms, string>;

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

export const toText = (terms: Terms, units: Units): TermsText => ({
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
export function parseTerms(text: TermsText, units: Units): Terms | null {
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
export const termsHelp = (units: Units) =>
  units.stableDecimals === 0
    ? "every term must be a whole number above zero"
    : `every term must be a number above zero: amounts with up to ${units.stableDecimals} decimal places, points with up to ${units.pointDecimals}`;

/** The terms a form holds, said in one go. */
function termsSentence(terms: Terms, token: string, units: Units): string {
  const plural = (n: bigint, word: string) => `${amount(n)} ${word}${n === 1n ? "" : "s"}`;
  const coin = (n: bigint) => amount(n, units.stableDecimals);
  const points = `${amount(terms.rateDen, units.pointDecimals)} point${terms.rateDen === 10n ** BigInt(units.pointDecimals) ? "" : "s"}`;
  return (
    `${points} will grant ${coin(terms.rateNum)} ${token} worth of value, ` +
    `in claims of up to ${coin(terms.maxClaimAtLow)} ${token} per claim. ` +
    `Members can make ${plural(terms.claimsPerCycle, "claim")} every ${plural(terms.cycleDays, "day")}. ` +
    `Note: The size of the max claim increases based on vault balance.`
  );
}

export function TermsFields({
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
  const [notice, setNotice] = useState(PERIODS[0]![0]);
  const [closing, setClosing] = useState(PERIODS[0]![0]);
  const [stage, setStage] = useState<Stage | null>(null);
  const [coin, setCoin] = useState<DemoCoin>("tUSDCx");
  // A vault pays in one stablecoin. A setup under way keeps the one it began with.
  const token = demoToken(setup ? (setup.coin ?? "tUSDCx") : coin);

  // A new vault counts in the standard units. One whose setup began before
  // units existed finishes as it started.
  const units = setup ? (setup.units ?? unitsOf({})) : STANDARD_UNITS;
  const parsed = parseTerms(terms, units);
  const lovelace = balances.business?.lovelace ?? 0n;
  const why = !business
    ? "connect your Cardano crypto wallet"
    : lovelace < 80_000_000n
      ? "the wallet needs about 80 tADA"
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
      let progress: Setup = setup ?? { name: name.trim(), units, coin };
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
          const tell = begin(0, "Setting aside the tADA the vault is created from");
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
            // Fees are sent on their own once more than $25 is owed.
            feeSendFloor: feeSendFloorFor(unitsOf({ units: progress.units }).stableDecimals),
            contract: CONTRACT_VERSION,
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
    <Card collapsible title="Create a vault" tip="This is where you create a new vault. Manage the ones you have on the My Vaults page, under Manage Vault.">
      <Field label="Name" hint="Recorded on chain with the vault, where anyone can read it.">
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field
        label="Claims are paid in"
        hint="A vault pays in one stablecoin. It cannot be changed once the vault exists."
      >
        <select value={coin} onChange={(e) => setCoin(e.target.value as DemoCoin)}>
          {DEMO_COINS.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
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
          Creating a vault takes three steps, each signed in your wallet. About 60 tADA stays locked with the
          vault's published rules.
        </p>
      )}
    </Card>
  );
}

/** Creating a vault: the business's wallet, and the creation flow, always starting blank. */
export function BusinessView({ onCreated }: { onCreated: () => void }) {
  return (
    <>
      <WalletCard role="business" decimals={STANDARD_UNITS.stableDecimals} collapsible />
      <CreateVault onDone={onCreated} />
    </>
  );
}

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
import { type I18n, type Translate, useI18n } from "../i18n";
import { clearSetup, loadSetup, saveSetup, type Setup } from "../storage";
import { Action, Card, Field, Ident, whole } from "./parts";
import { WalletCard } from "./WalletCard";

const DAY = 24 * 60 * MINUTE;
const EVERY_PERIOD = [MINUTE, 10 * MINUTE, 60 * MINUTE, DAY, 7 * DAY, 30 * DAY, 90 * DAY];
// With real funds, members need real notice: on mainnet the periods start at 7 days.
const PERIODS = EVERY_PERIOD.filter((ms) => config.network !== "mainnet" || ms >= MAINNET_MIN_CLOSING_MS);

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
export const termsHelp = (units: Units, t: Translate) =>
  units.stableDecimals === 0 ? t("tfHelpWhole") : t("tfHelpDecimals", { stable: units.stableDecimals, points: units.pointDecimals });

/** The terms a form holds, said in one go. */
function termsSentence(terms: Terms, token: string, units: Units, { t, span }: I18n): string {
  const coin = (n: bigint) => amount(n, units.stableDecimals);
  const points =
    terms.rateDen === 10n ** BigInt(units.pointDecimals)
      ? t("unitPointOne")
      : t("unitPointMany", { count: amount(terms.rateDen, units.pointDecimals) });
  const claims = terms.claimsPerCycle === 1n ? t("unitClaimOne") : t("unitClaimMany", { count: amount(terms.claimsPerCycle) });
  return [
    t("tsGrant", { points, amount: coin(terms.rateNum), token, max: coin(terms.maxClaimAtLow) }),
    t("tsMake", { claims, days: span(Number(terms.cycleDays), "day") }),
    t("tsNote"),
  ].join(" ");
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
  const i18n = useI18n();
  const { t } = i18n;
  const input = (key: keyof Terms) => (
    <input inputMode="decimal" value={text[key]} onChange={(e) => onChange({ ...text, [key]: e.target.value })} />
  );
  const terms = parseTerms(text, units);
  return (
    <>
      <div className="grid">
        <Field label={t("vtColPoints")} tip={t("tfPointsTip")}>
          {input("rateDen")}
        </Field>
        <Field
          label={t("tfWorth", { token })}
          tip={t("tfWorthTip")}
        >
          {input("rateNum")}
        </Field>
        <Field
          label={t("tfMax", { token })}
          tip={t("tfMaxTip")}
          hint={t("tfMaxHint")}
        >
          {input("maxClaimAtLow")}
        </Field>
        <Field
          label={t("tfBalance", { token })}
          tip={t("tfBalanceTip")}
          hint={t("tfBalanceHint")}
        >
          {input("lowBalanceLevel")}
        </Field>
        <Field label={t("tfPerMember")} tip={t("tfPerMemberTip")}>
          {input("claimsPerCycle")}
        </Field>
        <Field label={t("tfCycle")} tip={t("tfCycleTip")}>
          {input("cycleDays")}
        </Field>
      </div>
      <p className={terms ? "notice" : "fine"}>
        {terms ? termsSentence(terms, token, units, i18n) : t("tfToRead", { help: termsHelp(units, t) })}
      </p>
    </>
  );
}

/** The steps of creating a vault: which are done, which one is running and what it waits on. */
export function CreationSteps({ done, stage }: { done: number; stage: Stage | null }) {
  const { t } = useI18n();
  const { states, fraction } = creationProgress(done, stage);
  const percentDone = Math.round(fraction * 100);
  return (
    <div className="creation">
      <div
        className="progress"
        role="progressbar"
        aria-label={t("cvCreating")}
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
                  {t(step.title)}
                  {state === "done" && <span className="step-tag">{t("cvDone")}</span>}
                  {state === "next" && <span className="step-tag">{t("cvNext")}</span>}
                </div>
                <div className="step-what">{t(step.what)}</div>
                {state === "active" && stage && (
                  <div className="step-now" role="status">
                    <span className="spinner" aria-hidden="true" />
                    <span>
                      {stage.note ? `${stage.note}: ` : ""}
                      {t(PHASE_TEXT[stage.phase])}…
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
  const { t, duration } = useI18n();
  const business = wallets.business;
  const [setup, setSetup] = useState<Setup | null>(() => loadSetup());
  const [name, setName] = useState(() => t("cvDefaultName"));
  const [terms, setTerms] = useState(DEFAULT_TERMS);
  const [notice, setNotice] = useState(PERIODS[0]!);
  const [closing, setClosing] = useState(PERIODS[0]!);
  // The shortest period is there to try the service out with, and says so.
  const periodLabel = (ms: number) => (ms === MINUTE ? t("cvTryingOut", { time: duration(ms) }) : duration(ms));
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
    ? t("mvWhyWallet")
    : lovelace < 80_000_000n
      ? t("cvWhyAda")
      : setup
        ? null
        : !name.trim()
          ? t("cvWhyName")
          : !parsed
            ? termsHelp(units, t)
            : null;

  const create = () =>
    void run(t("cvCreate"), async (report) => {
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
          await send(t("cvSent1"), started.built, [w], tell);
          keep({ ...progress, keys: started.keys, terms: started.terms, seedUtxo: started.seedUtxo });
        }
        // A creation begun when those were separate transactions finishes them one by one.
        if (!progress.keys) {
          const tell = begin(0, t("cvNoteKey"));
          const keys = await launchKeys(chain!, w.wallet, [w.keyHash]);
          await send(t("cvSentKey"), keys.built, [w], tell);
          keep({ ...progress, keys: keys.record });
        }
        if (!progress.terms) {
          const tell = begin(0, t("cvNoteTerms"));
          const launched = await launchTerms(chain!, w.wallet, parsed!, notice);
          await send(t("cvSentTerms"), launched.built, [w], tell);
          keep({ ...progress, terms: launched.record });
        }
        if (!progress.seedUtxo) {
          const tell = begin(0, t("cvNoteSeed"));
          const { seed, built } = await vaultSeed(chain!, w.wallet);
          if (built !== null) await send(t("cvSentSeed"), built, [w], tell);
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
          await send(t("cvSent2"), prepared.built, [w], tell);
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
          await send(t("cvSent3"), await vault.create(w.wallet, progress.name), [w], tell);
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
      <Card collapsible title={t("cvFinish", { name: setup.name })}>
        <p className="muted">
          {stage ? t("cvKeepOpen") : t("cvStepsDone", { done, total: CREATION_STEPS.length })}
        </p>
        {steps}
        <div className="row">
          <Action onClick={create} why={why}>
            {t("cvContinue")}
          </Action>
          <button
            type="button"
            className="link"
            onClick={() => {
              clearSetup();
              setSetup(null);
            }}
          >
            {t("cvStartOver")}
          </button>
        </div>
      </Card>
    );
  }

  return (
    <Card collapsible title={t("cvTitle")} tip={t("cvTip")}>
      <Field label={t("cvName")} hint={t("cvNameHint")}>
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field
        label={t("cvPaidIn")}
        hint={t("cvPaidInHint")}
      >
        <select value={coin} onChange={(e) => setCoin(e.target.value as DemoCoin)}>
          {DEMO_COINS.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </Field>
      <h3>{t("cvTermsHead")}</h3>
      <TermsFields text={terms} onChange={setTerms} token={tokenLabel(token.name)} units={units} />
      <h3>{t("cvPromises")}</h3>
      <div className="grid">
        <Field label={t("cvNotice")}>
          <select value={notice} onChange={(e) => setNotice(Number(e.target.value))}>
            {PERIODS.map((ms) => (
              <option key={ms} value={ms}>{periodLabel(ms)}</option>
            ))}
          </select>
        </Field>
        <Field label={t("cvWait")}>
          <select value={closing} onChange={(e) => setClosing(Number(e.target.value))}>
            {PERIODS.map((ms) => (
              <option key={ms} value={ms}>{periodLabel(ms)}</option>
            ))}
          </select>
        </Field>
      </div>
      <p className="fine">{t("cvFixedNote")}</p>
      <details>
        <summary>{t("cvFees")}</summary>
        <dl className="pairs">
          <dt>{t("cvServiceFee")}</dt>
          <dd>{t("cvServiceFeeIs", { rate: percent(serviceFee.payFeeBps) })}</dd>
          <dt>{t("vtFeesPaidTo")}</dt>
          <dd><Ident value={serviceFee.address} keep={14} /></dd>
        </dl>
        <p className="fine">{t("cvFeeNote")}</p>
        <p className="fine">{t("cvDemoToken", { token: tokenLabel(token.name) })}</p>
      </details>
      <div className="row">
        <Action onClick={create} why={why}>
          {t("cvCreate")}
        </Action>
      </div>
      {stage ? (
        steps
      ) : (
        <p className="fine">{t("cvThreeSteps")}</p>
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

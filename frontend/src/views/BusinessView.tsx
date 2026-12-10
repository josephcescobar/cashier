import {
  demoToken,
  launchKeys,
  launchTerms,
  payFee,
  type Terms,
  Vault,
  type VaultDeployment,
  vaultSeed,
  waitUntil,
} from "cashier-off-chain";
import { useEffect, useState } from "react";

import { useApp } from "../app";
import { config } from "../env";
import { amount, dateTime, duration, percent, tokenLabel, untilText } from "../format";
import { clearSetup, loadSetup, saveSetup, type Setup } from "../storage";
import { Action, Card, Field, Tip, whole } from "./parts";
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

const toText = (terms: Terms): TermsText => ({
  rateNum: String(terms.rateNum),
  rateDen: String(terms.rateDen),
  lowBalanceLevel: String(terms.lowBalanceLevel),
  maxClaimAtLow: String(terms.maxClaimAtLow),
  claimsPerCycle: String(terms.claimsPerCycle),
  cycleDays: String(terms.cycleDays),
});

/** The terms a form holds, or null while any field is not a positive whole number. */
function parseTerms(text: TermsText): Terms | null {
  const values = Object.fromEntries(Object.entries(text).map(([k, v]) => [k, whole(v)]));
  if (Object.values(values).some((v) => v === null || v === 0n)) return null;
  return values as unknown as Terms;
}

/** The terms a form holds, said in one go. */
export function termsSentence(terms: Terms, token: string): string {
  const plural = (n: bigint, word: string) => `${amount(n)} ${word}${n === 1n ? "" : "s"}`;
  return (
    `${plural(terms.rateDen, "point")} will grant ${amount(terms.rateNum)} ${token} worth of value, ` +
    `in claims of up to ${amount(terms.maxClaimAtLow)} ${token} per claim when the vault balance is ` +
    `${amount(terms.lowBalanceLevel)} ${token} or less. ` +
    `Members can make ${plural(terms.claimsPerCycle, "claim")} every ${plural(terms.cycleDays, "day")}. ` +
    `Note: The size of the max claim increases based on vault balance.`
  );
}

function TermsFields({ text, onChange, token }: { text: TermsText; onChange: (t: TermsText) => void; token: string }) {
  const input = (key: keyof Terms) => (
    <input inputMode="numeric" value={text[key]} onChange={(e) => onChange({ ...text, [key]: e.target.value })} />
  );
  const terms = parseTerms(text);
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
        <Field label={`Vault balance (${token})`} hint="above it, the max claim size grows in step">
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
        {terms ? termsSentence(terms, token) : "Fill in every term with a whole number above zero to read the terms in words."}
      </p>
    </>
  );
}

function CreateVault({ onDone }: { onDone: () => void }) {
  const { chain, wallets, balances, run, send, openVault } = useApp();
  const business = wallets.business;
  const protocol = wallets.protocol;
  const [setup, setSetup] = useState<Setup | null>(() => loadSetup());
  const [name, setName] = useState("My rewards vault");
  const [terms, setTerms] = useState(DEFAULT_TERMS);
  const [notice, setNotice] = useState(MINUTE);
  const [closing, setClosing] = useState(MINUTE);
  const [feePercent, setFeePercent] = useState("1");
  const [feeAddress, setFeeAddress] = useState(config.feeAddress);
  const token = demoToken();

  useEffect(() => {
    if (!feeAddress && protocol) setFeeAddress(protocol.address);
  }, [feeAddress, protocol]);

  const parsed = parseTerms(terms);
  const feeBps = Math.round(Number(feePercent) * 100);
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
            ? "every term must be a whole number above zero"
            : !(feeBps >= 0 && feeBps <= 1000)
              ? "the fee must be between 0% and 10%"
              : !feeAddress.startsWith("addr_test")
                ? "the fee address must be a test-network address"
                : null;

  const create = () =>
    void run("Create vault", async (report) => {
      const w = business!;
      let progress: Setup = setup ?? { name: name.trim() };
      const keep = (next: Setup) => {
        progress = next;
        saveSetup(next);
        setSetup(next);
      };
      if (!progress.keys) {
        const keys = await launchKeys(chain!, w.wallet, [w.keyHash]);
        await send("1 of 4: approval key recorded", keys.built, [w], report);
        keep({ ...progress, keys: keys.record });
      }
      if (!progress.terms) {
        const launched = await launchTerms(chain!, w.wallet, parsed!, notice);
        await send("2 of 4: terms recorded", launched.built, [w], report);
        keep({ ...progress, terms: launched.record });
      }
      if (!progress.seedUtxo) {
        const { seed, built } = await vaultSeed(chain!, w.wallet);
        if (built !== null) await send("The vault's seed set aside", built, [w], report);
        keep({ ...progress, seedUtxo: seed });
      }
      if (!progress.deployment) {
        const draft: VaultDeployment = {
          seedUtxo: progress.seedUtxo!,
          keys: progress.keys!,
          terms: progress.terms!,
          stable: { policyId: token.policyId, name: token.name },
          creatorKeyHash: w.keyHash,
          closingPeriod: closing,
          feeAddress,
          payFeeBps: feeBps,
          placeFee: 0,
        };
        const prepared = await new Vault(chain!, draft).prepare(w.wallet);
        await send("3 of 4: the vault's rules published", prepared.built, [w], report);
        keep({ ...progress, deployment: prepared.deployment });
      }
      const vault = new Vault(chain!, progress.deployment!);
      // A run that stopped right after the last step has nothing left to send.
      const exists = await vault.pool().then(
        () => true,
        () => false,
      );
      if (!exists) await send("4 of 4: vault created", await vault.create(w.wallet), [w], report);
      openVault({ name: progress.name, deployment: progress.deployment! });
      clearSetup();
      setSetup(null);
      onDone();
    });

  if (setup) {
    const done = [setup.keys, setup.terms, setup.deployment].filter(Boolean).length;
    return (
      <Card collapsible title={`Finish creating “${setup.name}”`}>
        <p className="muted">
          {done} of 4 steps are done. The rest can be picked up where it stopped, with the same wallet.
        </p>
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
    <Card collapsible title="Create a vault">
      <Field label="Name" hint="Only shown in this interface.">
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <h3>Terms for members</h3>
      <TermsFields text={terms} onChange={setTerms} token={tokenLabel(token.name)} />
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
        <div className="grid">
          <Field label="Protocol fee on each paid claim (%)">
            <input inputMode="decimal" value={feePercent} onChange={(e) => setFeePercent(e.target.value)} />
          </Field>
          <Field label="Fees are paid to" hint="By default, a separate test wallet made in this browser.">
            <input value={feeAddress} onChange={(e) => setFeeAddress(e.target.value.trim())} />
          </Field>
        </div>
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
      <p className="fine">
        Creating a vault takes four or five transactions, each signed by your wallet. About 60 test ADA stays locked
        with the vault's published rules.
      </p>
    </Card>
  );
}

function ManageVault() {
  const { chain, vault, data, wallets, balances, run, send, now } = useApp();
  const [fundText, setFundText] = useState("10000");
  const [termsText, setTermsText] = useState<TermsText | null>(null);
  const [keysText, setKeysText] = useState<string | null>(null);
  const business = wallets.business;
  if (!vault || !data) return null;

  const { deployment } = vault;
  const { pool, terms, pending, tickets, keys } = data;
  const { state } = pool;
  const token = tokenLabel(deployment.stable.name);
  const key = business?.keyHash ?? "";
  const noWallet = !business ? "connect your Cardano crypto wallet" : null;
  const notApprover = noWallet ?? (!keys.includes(key) ? "this wallet is not an approval key of the vault" : null);
  const notCreator = notApprover ?? (key !== deployment.creatorKeyHash ? "only the wallet that created the vault can do this" : null);
  const notTermsOwner = noWallet ?? (key !== deployment.terms.authKeyHash ? "only the wallet that created the vault can do this" : null);

  const head = tickets[0]?.ticket;
  const headCost = head ? head.amount + payFee(head.amount, deployment.payFeeBps) : 0n;
  const canAfford = head ? headCost <= pool.balance - state.feesOwed : true;
  const closingEnds = state.closingSince === null ? null : Number(state.closingSince) + deployment.closingPeriod;

  const fundAmount = whole(fundText);
  const editing = termsText ?? toText(terms);
  const newTerms = parseTerms(editing);
  const sameTerms = newTerms !== null && (Object.keys(terms) as (keyof Terms)[]).every((k) => newTerms[k] === terms[k]);
  const newKeys = (keysText ?? keys.join("\n")).split(/[\s,]+/).filter(Boolean);
  const keysValid = newKeys.length > 0 && newKeys.every((k) => /^[0-9a-f]{56}$/.test(k));

  const one = (title: string, done: string, build: () => Promise<Parameters<typeof send>[1]>) =>
    void run(title, async (report) => {
      await send(done, await build(), [business!], report);
    });

  return (
    <>
      <Card collapsible title="Vault Funding" tip="This is where you fund the vault with funds.">
        <div className="form-row">
          <Field label={`Amount (${token})`}>
            <input inputMode="numeric" value={fundText} onChange={(e) => setFundText(e.target.value)} />
          </Field>
          <Action
            onClick={() => one("Fund the vault", `Vault funded with ${amount(fundAmount!)} ${token}`, () => vault.fund(business!.wallet, fundAmount!))}
            why={
              noWallet ??
              (fundAmount === null || fundAmount === 0n
                ? "enter an amount"
                : fundAmount > (balances.business?.demo ?? 0n)
                  ? `the wallet holds ${amount(balances.business?.demo ?? 0n)} ${token}`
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
              Next is claim <strong>#{String(head.number)}</strong>: {amount(head.amount)} {token}
              {deployment.payFeeBps > 0 && `, plus a ${amount(payFee(head.amount, deployment.payFeeBps))} ${token} fee`}.
            </p>
            <Action
              onClick={() =>
                void run("Pay claim", async (report) => {
                  const paid = await vault.pay(business!.wallet, key);
                  await send(`Claim #${paid.ticket.number} paid: ${amount(paid.ticket.amount)} ${token}`, paid.built, [business!], report);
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
        <TermsFields text={editing} onChange={setTermsText} token={token} />
        <div className="row">
          <Action
            onClick={() =>
              void run("Announce new terms", async (report) => {
                const proposal = await vault.proposeTerms(business!.wallet, newTerms!);
                await send(`New terms announced; they can take effect from ${dateTime(proposal.applyAfter)}`, proposal.built, [business!], report);
                setTermsText(null);
              })
            }
            why={notTermsOwner ?? (!newTerms ? "every term must be a whole number above zero" : sameTerms ? "change a term first" : null)}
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
              <span className={state.paused ? "status status-paused" : "status status-on"} role="status">
                <span className="status-dot" aria-hidden="true" />
                {state.paused ? "Claim intake paused" : "Intaking claims"}
              </span>
            </div>
            <p className="fine">Pausing takes effect at once. Claims already in line are still paid.</p>
          </div>
          <Action
            kind="plain"
            onClick={() => one(state.paused ? "Resume new claims" : "Pause new claims", state.paused ? "New claims resumed" : "New claims paused", () => vault.setPaused(business!.wallet, key, !state.paused))}
            why={notCreator}
          >
            {state.paused ? "Resume" : "Pause"}
          </Action>
        </div>
        <div className="control">
          <div>
            <strong>Fees owed: {amount(state.feesOwed)} {token}</strong>
            <p className="fine">{percent(deployment.payFeeBps)} of each paid claim, sent to the protocol's address.</p>
          </div>
          <Action
            kind="plain"
            onClick={() => one("Send fees", `Fees sent: ${amount(state.feesOwed)} ${token}`, () => vault.collectFees(business!.wallet, key))}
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
                why={notCreator ?? (untilText(closingEnds, now) ? `possible in ${untilText(closingEnds, now)}` : null)}
              >
                Withdraw
              </Action>
            </span>
          )}
        </div>
      </Card>

      <Card collapsible title="Approval keys">
        <p className="muted">
          One of these keys must sign every claim and every payment. If a key leaks, replace it here: the change needs no
          notice period and is in force a minute or two later.
        </p>
        <Field label="Key hashes, one per line" hint="If this wallet's own key is left out, it can no longer approve anything.">
          <textarea rows={Math.max(2, newKeys.length)} value={keysText ?? keys.join("\n")} onChange={(e) => setKeysText(e.target.value)} />
        </Field>
        <Action
          kind="plain"
          onClick={() =>
            void run("Replace approval keys", async (report) => {
              // A short validity window: the new keys can be in force as soon as it ends.
              const proposal = await vault.proposeApprovalKeys(business!.wallet, newKeys, 60_000);
              await send("1 of 2: new approval keys named", proposal.built, [business!], report);
              report("Waiting for the chain to pass the proposal's time");
              await waitUntil(chain!.provider, proposal.applyAfter);
              await send("2 of 2: new approval keys in force", await vault.applyApprovalKeys(business!.wallet), [business!], report);
              setKeysText(null);
            })
          }
          why={
            noWallet ??
            (key !== deployment.keys.authKeyHash
              ? "only the wallet that created the vault can do this"
              : !keysValid
                ? "each key hash is 56 hex characters"
                : newKeys.join() === keys.join()
                  ? "change the list first"
                  : null)
          }
        >
          Replace approval keys
        </Action>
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

  return (
    <>
      <WalletCard role="business" tokenName={token} collapsible />
      {saved && !creating && !pendingSetup ? (
        <>
          {data ? (
            <ManageVault />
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

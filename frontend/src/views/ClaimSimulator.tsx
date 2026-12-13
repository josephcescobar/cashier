import {
  claimAmount,
  claimLimit,
  openApiKey,
  payFee,
  paymentKeyHash,
  type Pool,
  type Terms,
  type TicketUtxo,
  toUnits,
  unitsOf,
  type Vault,
  vaultOfApiKey,
} from "cashier-off-chain";
import { type FormEvent, useCallback, useEffect, useState } from "react";

import { useApp } from "../app";
import { networkId, POLL_MS } from "../env";
import { ada, amount, short, tokenLabel } from "../format";
import { useI18n } from "../i18n";
import type { Connected } from "../wallets";
import { Action, Card, Copy, Field, Ident, IntakeStatus, intakeOf, Stat } from "./parts";

// Claim simulator: the member's side of a cash out, working. It places real
// claims on the test network against a real vault, signed with the vault's API
// key exactly as a business's server would (platform integration guide, steps
// 7 and 8). The member and their points are made up; the vault, the claims and
// the payouts are not.
//
// The API key is held in this page's memory only, as with Auto fill: it is
// not written to the browser's storage, and a reload forgets it.

/** What the simulator keeps while the page stays loaded, so switching tabs does not lose it. */
type Kept = {
  session: { signer: Connected; vault: Vault; name: string } | null;
  /** The made-up member's points, in the vault's smallest unit of a point. Null until a vault is connected. */
  points: bigint | null;
  /** Claims this member placed that are no longer in the queue. */
  settled: { number: bigint; amount: bigint; outcome: "paid" | "cancelled" }[];
  /** The member's claims in the queue at the last reading, to tell when one leaves it. */
  seen: Map<bigint, { amount: bigint; cancelled: boolean }>;
  payout: string;
};

const kept: Kept = { session: null, points: null, settled: [], seen: new Map(), payout: "" };

/** The made-up member's reference on chain: "simulator-member" as hex. A real platform uses a hash. */
const MEMBER_REF = Array.from("simulator-member", (ch) => ch.charCodeAt(0).toString(16).padStart(2, "0")).join("");

/** The member starts with this many whole points, and each top-up adds this many. */
const STARTING_POINTS = 5_000n;
const TOP_UP_POINTS = 1_000n;

/** The key's wallet needs about this much ADA to place a claim: the ticket's deposit and the network fee. */
const LOW_LOVELACE = 5_000_000n;

type Reading = { pool: Pool; terms: Terms; tickets: TicketUtxo[]; lovelace: bigint };

export function ClaimSimulator({ onOpenIntegration }: { onOpenIntegration: () => void }) {
  const { chain, wallets, run, send, now, busy } = useApp();
  const { t, rich, problem: inWords } = useI18n();
  const [session, setSessionState] = useState(kept.session);
  const [points, setPointsState] = useState(kept.points);
  const [settled, setSettledState] = useState(kept.settled);
  const [payout, setPayoutState] = useState(kept.payout || wallets.business?.address || "");
  const [keyText, setKeyText] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [keyProblem, setKeyProblem] = useState<string | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const [readProblem, setReadProblem] = useState<string | null>(null);
  const [pointsText, setPointsText] = useState("");

  const setSession = (next: Kept["session"]) => setSessionState((kept.session = next));
  const setPoints = (next: bigint | null) => setPointsState((kept.points = next));
  const setSettled = (next: Kept["settled"]) => {
    kept.seen = new Map();
    setSettledState((kept.settled = next));
  };
  const setPayout = (next: string) => setPayoutState((kept.payout = next));

  const vault = session?.vault ?? null;
  const signer = session?.signer ?? null;

  const read = useCallback(async () => {
    if (chain === null || vault === null || signer === null) return;
    try {
      const [pool, terms, tickets, utxos] = await Promise.all([
        vault.pool(),
        vault.terms(),
        vault.tickets(),
        chain.provider.fetchAddressUTxOs(signer.address).catch(() => []),
      ]);
      const lovelace = utxos
        .flatMap((u) => u.output.amount)
        .filter((a) => a.unit === "lovelace")
        .reduce((total, a) => total + BigInt(a.quantity), 0n);
      // A claim of the member's that was in the queue and has now been served
      // was paid, or was cancelled and cleared, wherever that was done from:
      // here, Manage Vault or Auto fill.
      const inQueue = new Map(
        tickets
          .filter((claim) => claim.ticket.memberRef === MEMBER_REF)
          .map((claim) => [claim.ticket.number, { amount: claim.ticket.amount, cancelled: claim.ticket.status === "cancelled" }] as const),
      );
      const left = [...kept.seen].filter(([number]) => !inQueue.has(number) && number < pool.state.nextToServe);
      if (left.length > 0) {
        const fresh = left
          .filter(([number]) => !kept.settled.some((s) => s.number === number))
          .map(([number, was]) => ({ number, amount: was.amount, outcome: was.cancelled ? ("cancelled" as const) : ("paid" as const) }));
        setSettledState((kept.settled = [...fresh.reverse(), ...kept.settled].slice(0, 20)));
      }
      // One the indexer has not caught up on stays remembered until it is served.
      kept.seen = new Map([...[...kept.seen].filter(([n]) => !inQueue.has(n) && n >= pool.state.nextToServe), ...inQueue]);
      setReading({ pool, terms: terms.terms, tickets, lovelace });
      setReadProblem(null);
    } catch (e) {
      setReadProblem(inWords(e));
    }
  }, [chain, vault, signer]);

  // Read now, again whenever an action finishes, and on a timer while the page is visible.
  useEffect(() => {
    if (busy !== null) return;
    void read();
    const timer = setInterval(() => {
      if (!document.hidden) void read();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [read, busy]);

  const connect = async (e: FormEvent) => {
    e.preventDefault();
    if (chain === null) return;
    setConnecting(true);
    setKeyProblem(null);
    try {
      const apiKey = keyText.trim();
      // A key that cannot be read says so without repeating what was pasted.
      const wallet = await openApiKey({ apiKey, networkId, provider: chain.provider }).catch(() => {
        throw new Error(t("csNotKey"));
      });
      const found = await vaultOfApiKey(chain, apiKey);
      const address = await wallet.getChangeAddress();
      setSession({
        signer: { role: "business", label: t("mvApiKey"), wallet, address, keyHash: paymentKeyHash(address) },
        vault: found.vault,
        name: found.name,
      });
      setPoints(STARTING_POINTS * 10n ** BigInt(unitsOf(found.vault.deployment).pointDecimals));
      setSettled([]);
      setKeyText("");
    } catch (err) {
      setKeyProblem(inWords(err));
    } finally {
      setConnecting(false);
    }
  };

  const disconnect = () => {
    setSession(null);
    setPoints(null);
    setSettled([]);
    setReading(null);
  };

  if (session === null || vault === null || signer === null) {
    return (
      <Card title={t("lvSimulator")}>
        <p>{t("csIntro")}</p>
        <p className="muted">{t("csMadeUp")}</p>
        <h3>{t("sgBefore")}</h3>
        <ul className="plain">
          <li>{t("csNeed1")}</li>
          <li>{t("csNeed2")}</li>
        </ul>
        <form className="key-form" onSubmit={(e) => void connect(e)}>
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-label={t("mvKeyAria")}
            placeholder={t("mvKeyPlaceholder")}
            value={keyText}
            onChange={(e) => setKeyText(e.target.value)}
          />
          <button type="submit" className="button primary" disabled={chain === null || connecting || keyText.trim() === ""}>
            {connecting ? t("csFinding") : t("csStart")}
          </button>
        </form>
        {keyProblem && <p className="warn">{keyProblem}</p>}
        <p className="fine">{t("csKeyNote")}</p>
      </Card>
    );
  }

  const { deployment } = vault;
  const units = unitsOf(deployment);
  const token = tokenLabel(deployment.stable.name);
  const coin = (value: bigint) => amount(value, units.stableDecimals);
  const pts = (value: bigint) => amount(value, units.pointDecimals);
  const memberPoints = points ?? 0n;

  // The member's claims still in the queue, read live from the vault.
  const mine = (reading?.tickets ?? []).filter((claim) => claim.ticket.memberRef === MEMBER_REF);

  const state = reading?.pool.state ?? null;
  const closingEnds = state?.closingSince == null ? null : Number(state.closingSince) + deployment.closingPeriod;
  const intake = state === null ? null : intakeOf(state.paused, closingEnds, now);
  const limit = reading === null || intake === "closed" ? 0n : claimLimit(reading.pool.available, reading.terms);
  const worth = reading === null ? 0n : claimAmount(memberPoints, reading.terms);

  // The cash-out form.
  const asked = toUnits(pointsText, units.pointDecimals);
  const pays = reading !== null && asked !== null ? claimAmount(asked, reading.terms) : null;
  let payoutProblem: string | null = null;
  try {
    paymentKeyHash(payout.trim());
  } catch {
    payoutProblem = t("csWhyAddress");
  }
  const whyNot =
    reading === null
      ? t("csWhyReading")
      : intake !== "open"
        ? intake === "paused"
          ? t("csWhyPaused")
          : t("csWhyClosed")
        : asked === null || asked <= 0n
          ? t("csWhyPoints")
          : asked > memberPoints
            ? t("csWhyHas", { points: pts(memberPoints) })
            : pays === null || pays <= 0n
              ? t("csWhyTooFew")
              : pays > limit
                ? t("csWhyOver", { max: coin(limit), token })
                : (payoutProblem ?? (reading.lovelace < LOW_LOVELACE ? t("csWhyKeyAda") : null));

  const waitingMine = mine.filter((claim) => claim.ticket.status === "waiting").length;
  const overFrequency = reading !== null && BigInt(waitingMine) >= reading.terms.claimsPerCycle;

  const cashOut = () =>
    void run(t("drCashOut"), async (report) => {
      const placed = await vault.place(signer.wallet, {
        points: asked!,
        payout: payout.trim(),
        memberRef: MEMBER_REF,
        approvalKeyHash: signer.keyHash,
      });
      await send(
        t("csPlaced", { number: String(placed.ticket.number), amount: coin(placed.ticket.amount), token }),
        placed.built,
        [signer],
        report,
      );
      // As a platform does: the points are deducted once the claim is confirmed.
      setPoints((kept.points ?? 0n) - asked!);
      setPointsText("");
    });

  const head = reading?.tickets.find((claim) => claim.ticket.number === state?.nextToServe) ?? null;
  const serveNext = () =>
    void run(t("csServeBusy"), async (report) => {
      if (head === null) return;
      if (head.ticket.status === "waiting") {
        const paid = await vault.pay(signer.wallet, signer.keyHash);
        await send(t("csPaid", { number: String(paid.ticket.number), amount: coin(paid.ticket.amount), token }), paid.built, [signer], report);
      } else {
        const skipped = await vault.skip(signer.wallet, signer.keyHash);
        await send(t("csCleared", { number: String(skipped.ticket.number) }), skipped.built, [signer], report);
      }
    });

  // A member cancels with the key of their payout address: possible here when that is the connected wallet.
  const member = wallets.business;
  const cancel = (claim: TicketUtxo) =>
    void run(t("csCancelBusy"), async (report) => {
      await send(t("csCancelled", { number: String(claim.ticket.number) }), await vault.cancel(member!.wallet, claim.ticket.number), [member!], report);
      // As a platform would: the points come back to the member.
      setPoints((kept.points ?? 0n) + claim.ticket.points);
    });

  return (
    <>
      <Card
        title={t("lvSimulator")}
        aside={
          <button type="button" className="link" onClick={disconnect}>
            {t("csStop")}
          </button>
        }
      >
        <p>{rich("csConnected", { name: session.name })}</p>
        <div className="wallet-line">
          <span className="chip">{t("csKeyWallet")}</span>
          <Ident value={signer.address} keep={12} />
          <span>
            <strong>{reading ? ada(reading.lovelace) : "…"}</strong> tADA
          </span>
        </div>
        {reading !== null && reading.lovelace < LOW_LOVELACE && (
          <p className="warn">
            {rich("csNeedsAda", {
              a: (words) => (
                <a href="https://docs.cardano.org/cardano-testnets/tools/faucet" target="_blank" rel="noreferrer">
                  {words}
                </a>
              ),
              copy: <Copy text={signer.address} label={t("csCopyAddress")} />,
            })}
          </p>
        )}
        {readProblem && <p className="warn">{t("csReadProblem", { problem: readProblem })}</p>}
      </Card>

      <section className="demo-site" aria-label={t("csAria")}>
        <header className="demo-top">
          <div className="demo-brand">
            <span className="demo-mark" aria-hidden="true" />
            Demo Rewards
          </div>
          <div className="demo-member">
            <span className="demo-avatar" aria-hidden="true">DM</span>
            {t("drMember")}
          </div>
        </header>

        <div className="demo-body">
          <div className="demo-hero">
            <div>
              <p className="demo-eyebrow">{t("drYourPoints")}</p>
              <p className="demo-points">{pts(memberPoints)}</p>
              <p className="muted">{reading ? t("drWorth", { amount: coin(worth), token }) : t("csReadingVault")}</p>
            </div>
            <button
              type="button"
              className="button plain"
              onClick={() => setPoints(memberPoints + TOP_UP_POINTS * 10n ** BigInt(units.pointDecimals))}
            >
              {t("csEarn", { count: amount(TOP_UP_POINTS) })}
            </button>
          </div>

          <Card title={t("drFunds")} aside={intake && <IntakeStatus intake={intake} />}>
            <p className="muted">{t("csFundsText")}</p>
            <div className="stats">
              <Stat label={t("vtBalance")} value={reading ? coin(reading.pool.balance) : "…"} note={token} />
              <Stat label={t("vtAvailable")} value={reading ? coin(reading.pool.available) : "…"} note={t("drNotPromised")} />
              <Stat label={t("vtMaxPerClaim")} value={reading ? coin(limit) : "…"} note={token} />
              <Stat
                label={t("vtQueue")}
                value={reading ? reading.tickets.filter((claim) => claim.ticket.status === "waiting").length : "…"}
                note={reading ? t("vtQueueNote", { amount: coin(reading.pool.state.waitingTotal), token }) : undefined}
              />
            </div>
          </Card>

          <Card title={t("drCashOut")}>
            <div className="grid">
              <Field label={t("drPointsToCash")} hint={pays !== null && pays > 0n ? t("drYouReceive", { amount: coin(pays), token }) : undefined}>
                <input inputMode="decimal" value={pointsText} onChange={(e) => setPointsText(e.target.value)} placeholder="500" />
              </Field>
              <Field
                label={t("drPayTo")}
                hint={payout.trim() === "" ? t("csMemberAddress") : (payoutProblem ?? undefined)}
              >
                <input value={payout} onChange={(e) => setPayout(e.target.value)} placeholder="addr_test1…" spellCheck={false} />
              </Field>
            </div>
            <div className="row">
              <Action why={whyNot} onClick={cashOut}>
                {t("drCashOut")}
              </Action>
              {member && payout.trim() !== member.address && (
                <button type="button" className="link" onClick={() => setPayout(member.address)}>
                  {t("csUseMine")}
                </button>
              )}
            </div>
            {reading && (
              <p className="fine">
                {t("csTerms", {
                  max: coin(limit),
                  token,
                  claims: amount(Number(reading.terms.claimsPerCycle)),
                  days: amount(Number(reading.terms.cycleDays)),
                })}
                {overFrequency && ` ${t("csOverFrequency")}`}
              </p>
            )}
          </Card>

          <Card title={t("drYourClaims")} aside={<span className="chip">{mine.length + settled.length}</span>}>
            {mine.length + settled.length === 0 ? (
              <p className="muted">{t("csNoClaims")}</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>{t("vtColClaim")}</th>
                    <th className="num">{t("vtColAmount")}</th>
                    <th>{t("drPaysTo")}</th>
                    <th>{t("vtColStatus")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {mine.map((claim) => {
                    const ahead = (reading?.tickets ?? []).filter((o) => o.ticket.number < claim.ticket.number).length;
                    const canCancel = member !== undefined && paymentKeyHash(claim.ticket.payout) === member.keyHash;
                    return (
                      <tr key={String(claim.ticket.number)}>
                        <td>#{String(claim.ticket.number)}</td>
                        <td className="num">
                          {coin(claim.ticket.amount)} {token}
                        </td>
                        <td>
                          <code title={claim.ticket.payout}>{short(claim.ticket.payout, 8)}</code>
                        </td>
                        <td>
                          {claim.ticket.status === "cancelled"
                            ? t("csCancelledWaiting")
                            : ahead === 0
                              ? t("mvLineNext")
                              : t("drInLine", { count: ahead })}
                        </td>
                        <td>
                          {claim.ticket.status === "waiting" && (
                            <Action kind="plain" why={canCancel ? null : t("csWhyOtherWallet")} onClick={() => cancel(claim)}>
                              {t("csCancel")}
                            </Action>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {settled.map((s) => (
                    <tr key={`settled-${s.number}`}>
                      <td>#{String(s.number)}</td>
                      <td className="num">
                        {coin(s.amount)} {token}
                      </td>
                      <td />
                      <td>
                        <span className={s.outcome === "paid" ? "chip chip-ok" : "chip"}>
                          {s.outcome === "paid" ? t("csPaidChip") : t("vtCancelled")}
                        </span>
                      </td>
                      <td />
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="fine">{t("csCancelNote")}</p>
          </Card>
        </div>
      </section>

      <Card title={t("csServer")} tip={t("csServerTip")}>
        <p className="muted">{t("csServerText")}</p>
        <div className="row">
          <Action
            onClick={serveNext}
            why={
              reading === null
                ? t("csWhyReading")
                : head === null
                  ? t("csWhyEmpty")
                  : head.ticket.status === "waiting" &&
                      reading.pool.balance - reading.pool.state.feesOwed <
                        head.ticket.amount + payFee(head.ticket.amount, deployment.payFeeBps)
                    ? t("csWhyFund")
                    : null
            }
          >
            {head === null
              ? t("csPayNext")
              : head.ticket.status === "waiting"
                ? t("csPayClaim", { number: String(head.ticket.number), amount: coin(head.ticket.amount), token })
                : t("csClear", { number: String(head.ticket.number) })}
          </Action>
          <button type="button" className="link" onClick={onOpenIntegration}>
            {t("csOpenGuide")}
          </button>
        </div>
        <p className="fine">
          {reading
            ? t("csQueueNote", { count: reading.tickets.length, amount: coin(reading.pool.state.waitingTotal), token })
            : t("csReadingQueue")}
        </p>
      </Card>
    </>
  );
}

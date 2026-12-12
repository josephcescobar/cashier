import {
  claimAmount,
  claimLimit,
  fromUnits,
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
import { isDevnet, networkId } from "../env";
import { ada, amount, errorText, short, tokenLabel } from "../format";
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

const POLL_MS = isDevnet ? 5_000 : 30_000;

type Reading = { pool: Pool; terms: Terms; tickets: TicketUtxo[]; lovelace: bigint };

export function ClaimSimulator({ onOpenIntegration }: { onOpenIntegration: () => void }) {
  const { chain, wallets, run, send, now, busy } = useApp();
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
          .filter((t) => t.ticket.memberRef === MEMBER_REF)
          .map((t) => [t.ticket.number, { amount: t.ticket.amount, cancelled: t.ticket.status === "cancelled" }] as const),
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
      setReadProblem(errorText(e));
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
        throw new Error("That is not a Cashier API key. Check that all of it was pasted.");
      });
      const found = await vaultOfApiKey(chain, apiKey);
      const address = await wallet.getChangeAddress();
      setSession({
        signer: { role: "business", label: "API key", wallet, address, keyHash: paymentKeyHash(address) },
        vault: found.vault,
        name: found.name,
      });
      setPoints(STARTING_POINTS * 10n ** BigInt(unitsOf(found.vault.deployment).pointDecimals));
      setSettled([]);
      setKeyText("");
    } catch (err) {
      setKeyProblem(errorText(err));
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
      <Card title="Claim simulator">
        <p>
          Test the claim process end to end. The simulator plays a member of your rewards programme and places real
          claims on the test network against your vault, signed with the vault's API key exactly as your server would.
        </p>
        <p className="muted">
          The member and their points are made up. The vault, the claims in its queue and the payouts are real, on the
          test network.
        </p>
        <h3>Before you begin</h3>
        <ul className="plain">
          <li>A vault with funds in it, and its API key (My Vaults → Manage Vault → Keys).</li>
          <li>
            A few test ADA in the API key's wallet: each claim holds a 2 ADA deposit, returned with the payout, and pays
            a network fee.
          </li>
        </ul>
        <form className="key-form" onSubmit={(e) => void connect(e)}>
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-label="The vault's API key"
            placeholder="Paste the vault's API key"
            value={keyText}
            onChange={(e) => setKeyText(e.target.value)}
          />
          <button type="submit" className="button primary" disabled={chain === null || connecting || keyText.trim() === ""}>
            {connecting ? "Finding the vault…" : "Start the simulator"}
          </button>
        </form>
        {keyProblem && <p className="warn">{keyProblem}</p>}
        <p className="fine">
          The key stays in this page's memory to sign claims, and is forgotten when you stop the simulator or reload the
          page. It is not saved in your browser and is not sent to us.
        </p>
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
  const mine = (reading?.tickets ?? []).filter((t) => t.ticket.memberRef === MEMBER_REF);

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
    payoutProblem = "enter a Cardano test-network address";
  }
  const whyNot =
    reading === null
      ? "reading the vault"
      : intake !== "open"
        ? intake === "paused"
          ? "the vault has paused new claims"
          : "the vault is closed to new claims"
        : asked === null || asked <= 0n
          ? "enter the points to cash out"
          : asked > memberPoints
            ? `the member has ${pts(memberPoints)} points`
            : pays === null || pays <= 0n
              ? "too few points to pay anything"
              : pays > limit
                ? `over the limit of ${coin(limit)} ${token} per claim right now`
                : (payoutProblem ?? (reading.lovelace < LOW_LOVELACE ? "the API key's wallet needs test ADA" : null));

  const waitingMine = mine.filter((t) => t.ticket.status === "waiting").length;
  const overFrequency = reading !== null && BigInt(waitingMine) >= reading.terms.claimsPerCycle;

  const cashOut = () =>
    void run("Cash out", async (report) => {
      const placed = await vault.place(signer.wallet, {
        points: asked!,
        payout: payout.trim(),
        memberRef: MEMBER_REF,
        approvalKeyHash: signer.keyHash,
      });
      await send(
        `Simulator: claim #${placed.ticket.number} placed for ${coin(placed.ticket.amount)} ${token}`,
        placed.built,
        [signer],
        report,
      );
      // As a platform does: the points are deducted once the claim is confirmed.
      setPoints((kept.points ?? 0n) - asked!);
      setPointsText("");
    });

  const head = reading?.tickets.find((t) => t.ticket.number === state?.nextToServe) ?? null;
  const serveNext = () =>
    void run("Serve the queue", async (report) => {
      if (head === null) return;
      if (head.ticket.status === "waiting") {
        const paid = await vault.pay(signer.wallet, signer.keyHash);
        await send(`Simulator: claim #${paid.ticket.number} paid, ${coin(paid.ticket.amount)} ${token}`, paid.built, [signer], report);
      } else {
        const skipped = await vault.skip(signer.wallet, signer.keyHash);
        await send(`Simulator: cancelled claim #${skipped.ticket.number} cleared from the queue`, skipped.built, [signer], report);
      }
    });

  // A member cancels with the key of their payout address: possible here when that is the connected wallet.
  const member = wallets.business;
  const cancel = (t: TicketUtxo) =>
    void run("Cancel claim", async (report) => {
      await send(`Simulator: member cancelled claim #${t.ticket.number}`, await vault.cancel(member!.wallet, t.ticket.number), [member!], report);
      // As a platform would: the points come back to the member.
      setPoints((kept.points ?? 0n) + t.ticket.points);
    });

  return (
    <>
      <Card
        title="Claim simulator"
        aside={
          <button type="button" className="link" onClick={disconnect}>
            Stop the simulator
          </button>
        }
      >
        <p>
          Connected to <strong>{session.name}</strong>. Claims placed below are real, on the test network, and signed
          with the vault's API key as your server would sign them.
        </p>
        <div className="wallet-line">
          <span className="chip">API key's wallet</span>
          <Ident value={signer.address} keep={12} />
          <span>
            <strong>{reading ? ada(reading.lovelace) : "…"}</strong> test ADA
          </span>
        </div>
        {reading !== null && reading.lovelace < LOW_LOVELACE && (
          <p className="warn">
            The API key's wallet needs test ADA to place and pay claims. Send it at least 10 from your own wallet or the{" "}
            <a href="https://docs.cardano.org/cardano-testnets/tools/faucet" target="_blank" rel="noreferrer">
              Cardano testnet faucet
            </a>
            . <Copy text={signer.address} label="Copy its address" />
          </p>
        )}
        {readProblem && <p className="warn">The vault could not be read: {readProblem}</p>}
      </Card>

      <section className="demo-site" aria-label="Demo Rewards, a simulated rewards site">
        <header className="demo-top">
          <div className="demo-brand">
            <span className="demo-mark" aria-hidden="true" />
            Demo Rewards
          </div>
          <div className="demo-member">
            <span className="demo-avatar" aria-hidden="true">DM</span>
            Demo Member
          </div>
        </header>

        <div className="demo-body">
          <div className="demo-hero">
            <div>
              <p className="demo-eyebrow">Your points</p>
              <p className="demo-points">{pts(memberPoints)}</p>
              <p className="muted">
                {reading ? `Worth ${coin(worth)} ${token} at today's vault claim value` : "Reading the vault…"}
              </p>
            </div>
            <button
              type="button"
              className="button plain"
              onClick={() => setPoints(memberPoints + TOP_UP_POINTS * 10n ** BigInt(units.pointDecimals))}
            >
              Earn {amount(TOP_UP_POINTS)} points
            </button>
          </div>

          <Card title="Funds behind your points" aside={intake && <IntakeStatus intake={intake} />}>
            <p className="muted">Read live from the vault, as your platform would show them (integration guide, step 6).</p>
            <div className="stats">
              <Stat label="Vault Balance" value={reading ? coin(reading.pool.balance) : "…"} note={token} />
              <Stat label="Available" value={reading ? coin(reading.pool.available) : "…"} note="not yet promised to a claim" />
              <Stat label="Max USD per claim" value={reading ? coin(limit) : "…"} note={token} />
              <Stat
                label="Claims on Queue"
                value={reading ? reading.tickets.filter((t) => t.ticket.status === "waiting").length : "…"}
                note={reading ? `${coin(reading.pool.state.waitingTotal)} ${token} in total` : undefined}
              />
            </div>
          </Card>

          <Card title="Cash out">
            <div className="grid">
              <Field label="Points to cash out" hint={pays !== null && pays > 0n ? `You receive ${coin(pays)} ${token}` : undefined}>
                <input inputMode="decimal" value={pointsText} onChange={(e) => setPointsText(e.target.value)} placeholder="500" />
              </Field>
              <Field
                label="Pay to (Cardano address)"
                hint={payout.trim() === "" ? "The member's wallet address" : (payoutProblem ?? undefined)}
              >
                <input value={payout} onChange={(e) => setPayout(e.target.value)} placeholder="addr_test1…" spellCheck={false} />
              </Field>
            </div>
            <div className="row">
              <Action why={whyNot} onClick={cashOut}>
                Cash out
              </Action>
              {member && payout.trim() !== member.address && (
                <button type="button" className="link" onClick={() => setPayout(member.address)}>
                  Use my connected wallet's address
                </button>
              )}
            </div>
            {reading && (
              <p className="fine">
                The terms allow up to {coin(limit)} {token} per claim right now, {amount(Number(reading.terms.claimsPerCycle))}{" "}
                claim(s) every {amount(Number(reading.terms.cycleDays))} day(s).
                {overFrequency &&
                  " This member is already at that limit. A real platform would refuse the next claim; the simulator lets it through so you can fill the queue."}
              </p>
            )}
          </Card>

          <Card title="Your claims" aside={<span className="chip">{mine.length + settled.length}</span>}>
            {mine.length + settled.length === 0 ? (
              <p className="muted">No claims yet. Cash out some points above.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Claim</th>
                    <th className="num">Amount</th>
                    <th>Pays to</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {mine.map((t) => {
                    const ahead = (reading?.tickets ?? []).filter((o) => o.ticket.number < t.ticket.number).length;
                    const canCancel = member !== undefined && paymentKeyHash(t.ticket.payout) === member.keyHash;
                    return (
                      <tr key={String(t.ticket.number)}>
                        <td>#{String(t.ticket.number)}</td>
                        <td className="num">
                          {coin(t.ticket.amount)} {token}
                        </td>
                        <td>
                          <code title={t.ticket.payout}>{short(t.ticket.payout, 8)}</code>
                        </td>
                        <td>
                          {t.ticket.status === "cancelled"
                            ? "Cancelled, waiting to be cleared"
                            : ahead === 0
                              ? "Next to be paid"
                              : `In line, ${ahead} ahead of you`}
                        </td>
                        <td>
                          {t.ticket.status === "waiting" && (
                            <Action kind="plain" why={canCancel ? null : "pays to another wallet"} onClick={() => cancel(t)}>
                              Cancel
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
                          {s.outcome === "paid" ? "Paid" : "Cancelled"}
                        </span>
                      </td>
                      <td />
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="fine">
              A member cancels with their own wallet. Here that works when the claim pays to the wallet connected on this
              page.
            </p>
          </Card>
        </div>
      </section>

      <Card title="Your server" tip="What your platform does behind the member's page: it pays the queue, in order.">
        <p className="muted">
          Pay the claim at the head of the queue with the API key, as your server would (integration guide, step 8). You
          can also pay from My Vaults → Manage Vault → Claims Queue, or let Auto fill do it.
        </p>
        <div className="row">
          <Action
            onClick={serveNext}
            why={
              reading === null
                ? "reading the vault"
                : head === null
                  ? "the queue is empty"
                  : head.ticket.status === "waiting" &&
                      reading.pool.balance - reading.pool.state.feesOwed <
                        head.ticket.amount + payFee(head.ticket.amount, deployment.payFeeBps)
                    ? "the vault cannot pay the next claim yet: fund it"
                    : null
            }
          >
            {head === null
              ? "Pay the next claim"
              : head.ticket.status === "waiting"
                ? `Pay claim #${head.ticket.number}: ${coin(head.ticket.amount)} ${token}`
                : `Clear cancelled claim #${head.ticket.number}`}
          </Action>
          <button type="button" className="link" onClick={onOpenIntegration}>
            Open the integration guide
          </button>
        </div>
        <p className="fine">
          {reading
            ? `${reading.tickets.length} claim(s) in the queue, ${coin(reading.pool.state.waitingTotal)} ${token} waiting in total. A paid claim's ${token} arrives at its payout address with the claim's 2 ADA deposit.`
            : "Reading the queue…"}
        </p>
      </Card>
    </>
  );
}

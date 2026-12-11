import { claimAmount, demoToken, paymentKeyHash, summarizeVault, TICKET_DEPOSIT, toUnits, unitsOf } from "cashier-off-chain";
import { useEffect, useState } from "react";

import { useApp } from "../app";
import { config, isDevnet } from "../env";
import { ada, amount, dateTime, short, tokenLabel } from "../format";
import {
  addDemoEarning,
  approvalsOf,
  clearApprovals,
  type DemoClaim,
  demoClaims,
  demoEarnings,
  pointsOf,
  recordApproval,
  saveDemoClaims,
  setPoints,
} from "../storage";
import { Action, Card, Field, Stat, TxLink } from "./parts";
import { WalletCard, WalletPicker } from "./WalletCard";

// Demo Rewards: what a member of a business's rewards programme sees. It
// stands in for the business's own site, and does on the page what the
// platform integration guide has a business's server do:
//
//   the member's points      kept in this browser (a real business keeps them)
//   submitting a claim       signed by the connected business wallet, in the
//                            place of the server and its API key
//   the claim itself         real, on the open vault
//
// A member needs only an address to be paid at. One who connects a wallet can
// also cancel a claim, which only the key of the payout address can do.

const DAY_MS = 24 * 60 * 60 * 1000;
const EARN = 1_000;

/**
 * The reference the demo puts on its member's claims: a hash, so that it says
 * nothing about the member by itself. A real business would hash its own
 * member id together with a secret.
 */
async function memberReference(vaultId: string, member: string): Promise<string> {
  const text = new TextEncoder().encode(`cashier-demo:${vaultId}:${member}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", text));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Why an address cannot be paid at, or null when it can. */
function payoutProblem(text: string): string | null {
  const address = text.trim();
  if (address === "") return "enter the Cardano address to pay";
  if (!address.startsWith("addr_test")) return "that is not a Cardano test network address";
  try {
    paymentKeyHash(address);
    return null;
  } catch {
    return "that is not a valid Cardano address";
  }
}

type Activity = { at: number; text: string; points?: number; txHash?: string };

/** `onOpenSetup` opens the vault setup guide, for someone with no vault to run the demo on. */
export function DemoRewards({ onOpenSetup }: { onOpenSetup: () => void }) {
  const { saved, vault, data, wallets, balances, run, send, now, disconnectRole } = useApp();
  const [pointsText, setPointsText] = useState("500");
  // What was typed as the address to pay; null follows the connected member wallet.
  const [payoutText, setPayoutText] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [, bump] = useState(0);
  const member = wallets.member;
  const business = wallets.business;
  const vaultId = vault?.scripts.cashier.hash ?? null;

  // What became of the claims the demo submitted is read off the vault: one
  // that has left the line was paid, or was cancelled and then removed. A
  // cancelled claim's points go back to the member.
  useEffect(() => {
    if (!vault || !data || vaultId === null) return;
    const stored = demoClaims(vaultId);
    let changed = false;
    let refund = 0;
    const next = stored.map((c): DemoClaim => {
      if (c.state === "paid" || c.state === "removed") return c;
      const inLine = data.tickets.find((t) => Number(t.ticket.number) === c.number);
      if (inLine) {
        if (inLine.ticket.status !== "cancelled" || c.state === "cancelled") return c;
        changed = true;
        refund += c.points;
        return { ...c, state: "cancelled", cancelledAt: Date.now() };
      }
      // Not in the line: it has been served once the line has moved past it.
      if (BigInt(c.number) >= data.pool.state.nextToServe) return c;
      changed = true;
      if (c.state === "waiting") return { ...c, state: "paid", settledAt: Date.now() };
      return { ...c, state: "removed", settledAt: Date.now() };
    });
    if (!changed) return;
    saveDemoClaims(vaultId, next);
    if (refund > 0) setPoints(`member@${vaultId}`, pointsOf(`member@${vaultId}`) + refund);
    bump((n) => n + 1);
  }, [vault, data, vaultId]);

  const about = (
    <Card title="About this demo">
      <p>
        Demo Rewards shows what your members see. It stands in for your own rewards site, so you can try a cash out
        from start to finish before you build anything.
      </p>
      <ul className="plain">
        <li>
          <strong>The claims are real.</strong> A cash out here places a claim on your vault, on the test network.
        </li>
        <li>
          <strong>The points are pretend.</strong> They are kept in this browser. On your platform, you keep your
          members' points.
        </li>
        <li>
          <strong>Your wallet plays your server.</strong> Your connected wallet approves and submits each claim. On
          your platform, your server does that with the vault's API key, as the platform integration guide shows.
        </li>
      </ul>
      {saved && business && (
        <p className="fine">
          Running on your vault “{saved.name}”. To pay a claim after a cash out, open <strong>Manage Vault</strong> on
          the My Vaults tab and use <strong>Claims Queue</strong>, or switch <strong>Claim Fills</strong> to Auto.
        </p>
      )}
    </Card>
  );

  if (!business) {
    return (
      <>
        {about}
        <WalletCard role="business" tokenName={tokenLabel(demoToken().name)} />
        <p className="fine center">Connect the wallet that owns your vault to run the demo.</p>
      </>
    );
  }
  if (!saved || !vault || vaultId === null) {
    return (
      <>
        {about}
        <Card title="You need a vault first">
          <p className="muted">The demo runs on a vault that your connected wallet created, and this wallet has none yet.</p>
          <div className="row">
            <button type="button" className="button primary" onClick={onOpenSetup}>
              Open the vault setup guide
            </button>
          </div>
        </Card>
      </>
    );
  }
  if (!data) {
    return (
      <>
        {about}
        <Card>
          <p className="muted">Reading your vault from the chain…</p>
        </Card>
      </>
    );
  }

  const { pool, terms, tickets, keys } = data;
  const { deployment } = vault;
  const token = tokenLabel(deployment.stable.name);
  const units = unitsOf(deployment);
  const coin = (value: bigint) => amount(value, units.stableDecimals);
  const info = summarizeVault(deployment, { pool, terms, tickets }, now);
  const limit = toUnits(info.maxUsdPerClaim, units.stableDecimals) ?? 0n;

  // The member's account, as the demo keeps it. The vault counts points in
  // its own smallest unit, so a claim is converted on the way in.
  const memberId = `member@${vaultId}`;
  const pointUnit = 10 ** units.pointDecimals;
  const round = (value: number) => Math.round(value * pointUnit) / pointUnit;
  const pts = (value: number) => amount(BigInt(Math.round(Math.abs(value) * pointUnit)), units.pointDecimals);
  const points = pointsOf(memberId);
  const asked = toUnits(pointsText, units.pointDecimals);
  const worth = asked === null ? 0n : claimAmount(asked, terms);
  const balanceWorth = claimAmount(BigInt(Math.round(points * pointUnit)), terms);
  const rate = `${amount(terms.rateDen, units.pointDecimals)} points = ${coin(terms.rateNum)} ${token}`;

  const payout = (payoutText ?? member?.address ?? "").trim();
  const badAddress = payoutProblem(payout);

  // The demo's own record of the claims it approved for its member: this is
  // where a business applies the claim frequency its terms state.
  const cycleMs = Number(terms.cycleDays) * DAY_MS;
  const recent = approvalsOf(vaultId, memberId).filter((at) => at > now - cycleMs);
  const nextAllowed = recent.length >= Number(terms.claimsPerCycle) ? Math.min(...recent) + cycleMs : null;

  const why = !keys.includes(business.keyHash)
    ? "the connected wallet cannot approve claims on this vault"
    : info.status === "closed" || (!info.acceptingClaims && !pool.state.paused)
      ? "cash outs are closed"
      : pool.state.paused
        ? "cash outs are paused right now"
        : asked === null || asked === 0n
          ? "enter a number of points"
          : asked > BigInt(Math.round(points * pointUnit))
            ? "you do not have that many points"
            : worth === 0n
              ? "too few points to cash out"
              : worth > limit
                ? `the most you can cash out right now is ${coin(limit)} ${token}`
                : nextAllowed !== null
                  ? `you can cash out again on ${dateTime(nextAllowed)}`
                  : badAddress;

  const cashOut = () =>
    void run("Cash out", async (report) => {
      const placed = await vault.place(business.wallet, {
        points: asked!,
        payout,
        memberRef: await memberReference(vaultId, memberId),
        approvalKeyHash: business.keyHash,
      });
      await send(`Claim #${placed.ticket.number} placed for ${coin(placed.ticket.amount)} ${token}`, placed.built, [business], report);
      const spent = Number(asked) / pointUnit;
      setPoints(memberId, round(pointsOf(memberId) - spent));
      recordApproval(vaultId, memberId, Date.now());
      saveDemoClaims(vaultId, [
        ...demoClaims(vaultId),
        {
          number: Number(placed.ticket.number),
          points: spent,
          amount: placed.ticket.amount.toString(),
          payout,
          at: Date.now(),
          txHash: placed.built.txHash,
          state: "waiting",
        },
      ]);
      bump((n) => n + 1);
    });

  // Only the key of a claim's payout address can cancel it: the member's own wallet.
  const cancel = (claim: DemoClaim) =>
    void run("Cancel claim", async (report) => {
      await send(`Claim #${claim.number} cancelled`, await vault.cancel(member!.wallet, BigInt(claim.number)), [member!], report);
    });

  const claims = demoClaims(vaultId);
  const open = claims.filter((c) => c.state === "waiting" || c.state === "cancelled");
  const placeInLine = (c: DemoClaim) => tickets.findIndex((t) => Number(t.ticket.number) === c.number);

  const claimCoin = (c: DemoClaim) => `${coin(BigInt(c.amount))} ${token}`;
  const activity: Activity[] = [
    ...demoEarnings(vaultId).map((e): Activity => ({ at: e.at, text: "Points earned", points: e.points })),
    ...claims.flatMap((c): Activity[] => [
      { at: c.at, text: `Cashed out ${claimCoin(c)} (claim #${c.number})`, points: -c.points, txHash: c.txHash },
      ...(c.cancelledAt ? [{ at: c.cancelledAt, text: `Claim #${c.number} cancelled, points returned`, points: c.points }] : []),
      ...(c.state === "paid" && c.settledAt
        ? [{ at: c.settledAt, text: `Claim #${c.number} paid: ${claimCoin(c)} sent to ${short(c.payout, 8)}` }]
        : []),
      ...(c.state === "removed" && c.settledAt ? [{ at: c.settledAt, text: `Claim #${c.number} left the queue` }] : []),
    ]),
  ].sort((a, b) => b.at - a.at);

  const status =
    info.status === "closed" || (!info.acceptingClaims && !pool.state.paused)
      ? { text: "Cash outs closed", tone: "off" }
      : pool.state.paused
        ? { text: "Cash outs paused", tone: "paused" }
        : { text: "Accepting cash outs", tone: "on" };

  return (
    <>
      {about}
      <section className="demo-site" aria-label="Demo Rewards, a sample rewards site">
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
              <p className="demo-points">{pts(points)}</p>
              <p className="muted">
                Worth {coin(balanceWorth)} {token} · {rate}
              </p>
            </div>
            <button
              type="button"
              className="button plain"
              onClick={() => {
                setPoints(memberId, round(points + EARN));
                addDemoEarning(vaultId, EARN, Date.now());
                bump((n) => n + 1);
              }}
            >
              Earn {pts(EARN)} points
            </button>
          </div>

          <Card
            title="Funds behind your points"
            aside={
              <span className={`status status-${status.tone}`} role="status">
                <span className="status-dot" aria-hidden="true" />
                {status.text}
              </span>
            }
          >
            <p className="muted">
              Your points are backed by funds held in a vault on the Cardano blockchain. These figures are read live
              from the vault, and anyone can verify them.
            </p>
            <div className="stats">
              <Stat label="Vault Balance" value={coin(pool.balance)} note={token} />
              <Stat label="Available" value={coin(pool.available)} note="not yet promised to a claim" />
              <Stat label="Max USD per claim" value={coin(limit)} note={token} />
              <Stat label="Claims on Queue" value={amount(BigInt(info.claimsOnQueue))} note={`${coin(pool.state.waitingTotal)} ${token} in total`} />
            </div>
            {!isDevnet && (
              <p className="fine">
                <a href={`https://${config.network}.cardanoscan.io/address/${vault.scripts.wallet.address}`} target="_blank" rel="noreferrer">
                  View the vault on a blockchain explorer
                </a>
              </p>
            )}
          </Card>

          <Card title="Cash out">
            <div className="grid">
              <Field label="Points to cash out" hint={asked !== null && worth > 0n ? `You receive ${coin(worth)} ${token}` : rate}>
                <input inputMode="decimal" value={pointsText} onChange={(e) => setPointsText(e.target.value)} />
              </Field>
              <Field
                label="Pay to (Cardano address)"
                hint={
                  member && payout === member.address
                    ? `Your connected wallet, ${member.label}`
                    : "Paste an address, or use your wallet's"
                }
              >
                <input
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="addr_test1…"
                  value={payoutText ?? member?.address ?? ""}
                  onChange={(e) => setPayoutText(e.target.value)}
                />
              </Field>
            </div>
            <div className="row">
              <Action onClick={cashOut} why={why}>
                Cash out
              </Action>
              {member ? (
                <span className="fine">
                  {member.label} connected
                  {balances.member ? ` · ${amount(balances.member.demo, units.stableDecimals)} ${token}` : ""} ·{" "}
                  {payout !== member.address && (
                    <>
                      <button type="button" className="link" onClick={() => setPayoutText(null)}>
                        Use its address
                      </button>{" "}
                      ·{" "}
                    </>
                  )}
                  <button type="button" className="link" onClick={() => disconnectRole("member")}>
                    Disconnect
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    setPayoutText(null);
                    setPicking(true);
                  }}
                >
                  Use my wallet's address
                </button>
              )}
            </div>
            <p className="fine">
              You can cash out up to {coin(limit)} {token} at a time, {String(terms.claimsPerCycle)} time
              {terms.claimsPerCycle === 1n ? "" : "s"} every {String(terms.cycleDays)} day{terms.cycleDays === 1n ? "" : "s"}.
              Cash outs are paid in the order they are received, each one in full.
              {recent.length > 0 && (
                <>
                  {" "}
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      clearApprovals(vaultId, memberId);
                      bump((n) => n + 1);
                    }}
                  >
                    Reset the demo's cash-out limit
                  </button>
                </>
              )}
            </p>
            {picking && <WalletPicker role="member" onClose={() => setPicking(false)} />}
          </Card>

          <Card title="Your claims" aside={open.length > 0 ? <span className="chip">{open.length}</span> : undefined}>
            {open.length === 0 ? (
              <p className="muted">You have no claim waiting. When you cash out, your claim and its place in line appear here.</p>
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
                  {open.map((c) => {
                    const ahead = placeInLine(c);
                    const mine = member !== undefined && member.address === c.payout;
                    return (
                      <tr key={c.number}>
                        <td>#{c.number}</td>
                        <td className="num">{claimCoin(c)}</td>
                        <td>
                          <code title={c.payout}>{short(c.payout, 8)}</code>
                        </td>
                        <td>
                          {c.state === "cancelled"
                            ? "Cancelled"
                            : ahead < 0
                              ? "Confirming…"
                              : ahead === 0
                                ? "Next to be paid"
                                : `In line, ${ahead} ahead of you`}
                        </td>
                        <td className="num">
                          {c.state === "waiting" && mine && (
                            <Action kind="plain" onClick={() => cancel(c)}>
                              Cancel
                            </Action>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {open.some((c) => c.state === "waiting" && member?.address !== c.payout) && (
              <p className="fine">To cancel a claim, connect the wallet it pays to. Your points are returned when you cancel.</p>
            )}
          </Card>

          <Card title="Activity">
            {activity.length === 0 ? (
              <p className="muted">Nothing yet. Points you earn and cash outs you make are listed here.</p>
            ) : (
              <ul className="demo-activity">
                {activity.map((a, i) => (
                  <li key={`${a.at}-${i}`}>
                    <time>{dateTime(a.at)}</time>
                    <span>
                      {a.text} {a.txHash && <TxLink hash={a.txHash} />}
                    </span>
                    <span className={a.points === undefined ? "" : a.points > 0 ? "demo-plus" : "demo-minus"}>
                      {a.points === undefined ? "" : `${a.points > 0 ? "+" : "−"}${pts(a.points)} pts`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="How cashing out works">
            <ol className="howto">
              <li>
                <strong>Your points are backed.</strong> Demo Rewards holds funds for its members in a vault. The vault's
                balance is public, so you can see the money is there before you cash out.
              </li>
              <li>
                <strong>You cash out.</strong> Choose how many points to redeem and where to be paid. This places a
                claim for you in the vault's queue.
              </li>
              <li>
                <strong>Claims are paid in order.</strong> Every claim is paid in full, in the order it was received.
                Nobody can skip the line, including Demo Rewards.
              </li>
              <li>
                <strong>You are paid.</strong> The {token} arrives at your Cardano address, together with{" "}
                {ada(TICKET_DEPOSIT)} test ADA that travels with each claim.
              </li>
            </ol>
            <p className="fine">
              To be paid you need a Cardano wallet address. You can change your mind while your claim is waiting:
              connect the wallet it pays to and cancel it, and your points are returned.
            </p>
          </Card>
        </div>
      </section>
    </>
  );
}

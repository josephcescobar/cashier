import { claimAmount, claimLimit, TICKET_DEPOSIT, toUnits, unitsOf } from "cashier-off-chain";
import { useState } from "react";

import { useApp } from "../app";
import { ada, amount, dateTime, tokenLabel } from "../format";
import { approvalsOf, clearApprovals, pointsOf, recordApproval, setPoints } from "../storage";
import { Action, Card, Field, Stat } from "./parts";
import { WalletCard } from "./WalletCard";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The reference the demo business puts on a member's claims: a hash, so that
 * it says nothing about the member by itself. A real business would hash its
 * own member id together with a secret.
 */
async function memberReference(vaultId: string, memberKeyHash: string): Promise<string> {
  const text = new TextEncoder().encode(`cashier-demo:${vaultId}:${memberKeyHash}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", text));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * A stand-in for a business's own site, where its members hold points. It
 * keeps the points in this browser and approves claims with the business
 * wallet connected on the Create Vaults tab; a real business does both on its own
 * systems.
 */
export function MemberView() {
  const { saved, vault, data, wallets, run, send, now } = useApp();
  const [pointsText, setPointsText] = useState("1000");
  const [, bump] = useState(0);
  const member = wallets.member;
  const business = wallets.business;
  const token = vault ? tokenLabel(vault.deployment.stable.name) : "tokens";

  const intro = (
    <Card title="Demo Rewards">
      <p className="muted">
        This page plays the part of a business's own site: the place where its members see their points and redeem
        them. The points here are kept in this browser. Redeeming them places a real claim on the vault.
      </p>
    </Card>
  );

  if (!saved || !vault || !data) {
    return (
      <>
        {intro}
        <Card>
          <p className="muted">Open or create a vault first.</p>
        </Card>
      </>
    );
  }

  const vaultId = vault.scripts.cashier.hash;
  const { pool, terms, tickets, keys } = data;
  // The demo keeps a member's points as a plain number. The vault counts
  // points in its own smallest unit, so a claim is converted on the way in.
  const units = unitsOf(vault.deployment);
  const coin = (value: bigint) => amount(value, units.stableDecimals);
  const pointUnit = 10 ** units.pointDecimals;
  const round = (value: number) => Math.round(value * pointUnit) / pointUnit;
  const points = member ? pointsOf(member.keyHash) : 0;
  const asked = toUnits(pointsText, units.pointDecimals);
  const worth = asked === null ? 0n : claimAmount(asked, terms);
  const closingEnds =
    pool.state.closingSince === null ? null : Number(pool.state.closingSince) + vault.deployment.closingPeriod;
  // Once the closing period has ended, no new claim can be placed.
  const limit = closingEnds !== null && now >= closingEnds ? 0n : claimLimit(pool.available, terms);
  const mine = member ? tickets.filter((t) => t.ticket.payout === member.address) : [];

  // The business's own record of the claims it approved for this member.
  const cycleMs = Number(terms.cycleDays) * DAY_MS;
  const recent = member ? approvalsOf(vaultId, member.keyHash).filter((at) => at > now - cycleMs) : [];
  const nextAllowed = recent.length >= Number(terms.claimsPerCycle) ? Math.min(...recent) + cycleMs : null;

  const why = !member
    ? "connect a member wallet"
    : !business
      ? "the business wallet (Create Vaults tab) must be connected to approve"
      : !keys.includes(business.keyHash)
        ? "the connected business wallet is not an approval key of this vault"
        : closingEnds !== null && now >= closingEnds
          ? "this vault is closed to new claims"
          : pool.state.paused
            ? "new claims are paused"
            : asked === null || asked === 0n
              ? "enter a number of points"
              : asked > BigInt(Math.round(points * pointUnit))
                ? "more points than the member has"
                : worth === 0n
                  ? "too few points to be worth anything"
                  : worth > limit
                    ? `over the largest claim right now (${coin(limit)} ${token})`
                    : nextAllowed !== null
                      ? `this member can claim again on ${dateTime(nextAllowed)}`
                      : null;

  const redeem = () =>
    void run("Redeem points", async (report) => {
      const placed = await vault.place(member!.wallet, {
        points: asked!,
        payout: member!.address,
        memberRef: await memberReference(vaultId, member!.keyHash),
        approvalKeyHash: business!.keyHash,
      });
      // The member signs first, then the business approves.
      await send(`Claim #${placed.ticket.number} placed for ${coin(placed.ticket.amount)} ${token}`, placed.built, [member!, business!], report);
      setPoints(member!.keyHash, round(points - Number(asked) / pointUnit));
      recordApproval(vaultId, member!.keyHash, Date.now());
    });

  const cancel = (number: bigint, ticketPoints: bigint) =>
    void run("Cancel claim", async (report) => {
      await send(`Claim #${number} cancelled`, await vault.cancel(member!.wallet, number), [member!], report);
      setPoints(member!.keyHash, round(pointsOf(member!.keyHash) + Number(ticketPoints) / pointUnit));
    });

  return (
    <>
      {intro}
      <WalletCard role="member" tokenName={token} />
      {member && (
        <>
          <Card
            title="Your points"
            aside={
              <button
                type="button"
                className="link"
                onClick={() => {
                  setPoints(member.keyHash, points + 1000);
                  bump((n) => n + 1);
                }}
              >
                Earn 1,000 more
              </button>
            }
          >
            <div className="stats">
              <Stat label="Points" value={amount(points)} note="kept by Demo Rewards" />
              <Stat label="Rate" value={`${amount(terms.rateDen, units.pointDecimals)} → ${coin(terms.rateNum)}`} note={`points to ${token}`} />
              <Stat label="Current Max USD per claim" value={coin(limit)} note={token} />
            </div>
            <div className="form-row">
              <Field label="Points to redeem" hint={asked !== null && worth > 0n ? `worth ${coin(worth)} ${token}` : undefined}>
                <input inputMode="numeric" value={pointsText} onChange={(e) => setPointsText(e.target.value)} />
              </Field>
              <Action onClick={redeem} why={why}>
                Redeem
              </Action>
            </div>
            <p className="fine">
              Placing a claim sets aside {ada(TICKET_DEPOSIT)} test ADA with the ticket. It comes back with
              the payout, or when a cancelled claim leaves the line. Your wallet signs; the business then approves.
              {recent.length > 0 && (
                <>
                  {" "}
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      clearApprovals(vaultId, member.keyHash);
                      bump((n) => n + 1);
                    }}
                  >
                    Reset the demo's record of this member's claims
                  </button>
                </>
              )}
            </p>
          </Card>

          <Card title="Your claims">
            {mine.length === 0 ? (
              <p className="muted">You have no claim in line. Paid claims arrive in your wallet.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Claim</th>
                    <th className="num">Amount</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {mine.map(({ ticket }) => {
                    const ahead = tickets.findIndex((t) => t.ticket.number === ticket.number);
                    return (
                      <tr key={String(ticket.number)}>
                        <td>#{String(ticket.number)}</td>
                        <td className="num">
                          {coin(ticket.amount)} {token}
                        </td>
                        <td>
                          {ticket.status === "cancelled"
                            ? "Cancelled"
                            : ahead === 0
                              ? "Next to be paid"
                              : `Waiting, ${ahead} ahead`}
                        </td>
                        <td className="num">
                          {ticket.status === "waiting" && (
                            <Action kind="plain" onClick={() => cancel(ticket.number, ticket.points)}>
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
          </Card>
        </>
      )}
    </>
  );
}

import { claimLimit, type Terms, type Units, unitsOf, type VaultDeployment } from "cashier-off-chain";

import { useApp } from "../app";
import demoVault from "../demo-vault.preprod.json";
import { config, isDevnet } from "../env";
import { ada, amount, dateTime, duration, percent, tokenLabel, untilText } from "../format";
import { vaultCode } from "../storage";
import { Card, Copy, Ident, Stat } from "./parts";

export function termsLines(terms: Terms, token: string, units: Units): string[] {
  const coin = (value: bigint) => amount(value, units.stableDecimals);
  return [
    `${amount(terms.rateDen, units.pointDecimals)} points are worth ${coin(terms.rateNum)} ${token}.`,
    `The largest claim is ${coin(terms.maxClaimAtLow)} ${token} while ${coin(terms.lowBalanceLevel)} ${token} or less is available, and the same share of what is available above that.`,
    `Each member may claim ${amount(terms.claimsPerCycle)} time${terms.claimsPerCycle === 1n ? "" : "s"} every ${amount(terms.cycleDays)} day${terms.cycleDays === 1n ? "" : "s"}. The business checks this when it approves a claim.`,
  ];
}

/** What anyone can see about a vault: its money, its terms and its line. */
export function VaultView() {
  const { saved, vault, data, dataError, now, openVault } = useApp();
  if (!saved || !vault) {
    return (
      <Card title="No vault open">
        <p className="muted">
          Create a vault on the <strong>Business</strong> tab, or open one with a vault code using the box at the top.
        </p>
        {config.network === "preprod" && !isDevnet && (
          <div className="row">
            <button
              type="button"
              className="button plain"
              onClick={() => openVault({ name: "Demo vault (preprod)", deployment: demoVault as VaultDeployment })}
            >
              Open the demo vault on preprod
            </button>
            <span className="why">a vault already running on preprod, to look at</span>
          </div>
        )}
      </Card>
    );
  }
  const { deployment, scripts } = vault;
  const token = tokenLabel(deployment.stable.name);

  if (!data) {
    return (
      <Card title={saved.name}>
        {dataError ? (
          <p className="warn">
            This vault could not be read: {dataError}. If the local devnet was restarted, the vault is gone: forget it
            with the box at the top.
          </p>
        ) : (
          <p className="muted">Reading the vault from the chain…</p>
        )}
      </Card>
    );
  }

  const { pool, terms, pending, tickets, keys } = data;
  const { state } = pool;
  const limit = claimLimit(pool.available, terms);
  const units = unitsOf(deployment);
  const coin = (value: bigint) => amount(value, units.stableDecimals);
  const closingEnds = state.closingSince === null ? null : Number(state.closingSince) + deployment.closingPeriod;
  const waiting = tickets.filter((t) => t.ticket.status === "waiting").length;

  return (
    <>
      <Card
        title={saved.name}
        aside={
          <span className={`chip ${state.paused || closingEnds !== null ? "chip-warn" : "chip-ok"}`}>
            {closingEnds !== null ? "Closing" : state.paused ? "Paused" : "Open"}
          </span>
        }
      >
        <div className="stats">
          <Stat label="In the vault" value={coin(pool.balance)} note={token} />
          <Stat label="Available" value={coin(pool.available)} note="not owed to a waiting claim or as fees" />
          <Stat label="Largest claim now" value={coin(limit)} note={token} />
          <Stat label="Waiting in line" value={amount(waiting)} note={`${coin(state.waitingTotal)} ${token} in total`} />
        </div>
        {state.paused && <p className="warn">New claims are paused. Claims already in line are still paid.</p>}
        {closingEnds !== null && (
          <p className="warn">
            The business has started closing this vault. Claims are still paid in order. From {dateTime(closingEnds)}
            {untilText(closingEnds, now) ? ` (in ${untilText(closingEnds, now)})` : ""} it can withdraw what no waiting
            claim can use.
          </p>
        )}
      </Card>

      <Card title="The line" aside={<span className="muted">paid strictly in this order, each in full</span>}>
        {tickets.length === 0 ? (
          <p className="muted">Nobody is waiting.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Claim</th>
                <th className="num">Amount</th>
                <th className="num">Points</th>
                <th>Status</th>
                <th>Paid to</th>
              </tr>
            </thead>
            <tbody>
              {tickets.map(({ ticket }, i) => (
                <tr key={String(ticket.number)}>
                  <td>
                    #{String(ticket.number)} {i === 0 && <span className="chip">next</span>}
                  </td>
                  <td className="num">
                    {coin(ticket.amount)} {token}
                  </td>
                  <td className="num">{amount(ticket.points, units.pointDecimals)}</td>
                  <td>{ticket.status === "waiting" ? "Waiting" : "Cancelled"}</td>
                  <td>
                    <Ident value={ticket.payout} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="Terms">
        <ul className="plain">
          {termsLines(terms, token, units).map((line) => (
            <li key={line}>{line}</li>
          ))}
          <li>
            A change to these terms is announced here {duration(deployment.terms.applyDelay)} before it can take
            effect.
          </li>
          <li>
            To take back unused funds the business must first announce it is closing, then wait{" "}
            {duration(deployment.closingPeriod)}.
          </li>
          <li>
            Protocol fee: {percent(deployment.payFeeBps)} of each paid claim, paid by the vault on top of the claim
            {deployment.placeFee > 0 ? `, and ${ada(BigInt(deployment.placeFee))} ADA to place a claim` : ""}.
          </li>
        </ul>
        {pending && (
          <div className="notice">
            <strong>Announced change</strong>
            {untilText(pending.applyAfter, now)
              ? `, which can take effect from ${dateTime(pending.applyAfter)} (in ${untilText(pending.applyAfter, now)}):`
              : `, which can take effect now (since ${dateTime(pending.applyAfter)}):`}
            <ul className="plain">
              {termsLines(pending.terms, token, units)
                .filter((line) => !termsLines(terms, token, units).includes(line))
                .map((line) => (
                  <li key={line}>{line}</li>
                ))}
            </ul>
          </div>
        )}
      </Card>

      <Card title="On chain">
        <dl className="pairs">
          <dt>Pool address</dt>
          <dd><Ident value={scripts.wallet.address} keep={14} /></dd>
          <dt>Pool policy id</dt>
          <dd><Ident value={scripts.wallet.hash} keep={14} /></dd>
          <dt>Ticket address</dt>
          <dd><Ident value={scripts.cashier.address} keep={14} /></dd>
          <dt>Ticket policy id (the vault's rules)</dt>
          <dd><Ident value={scripts.cashier.hash} keep={14} /></dd>
          <dt>Terms address</dt>
          <dd><Ident value={scripts.terms.address} keep={14} /></dd>
          <dt>Terms policy id</dt>
          <dd><Ident value={scripts.terms.policyId} keep={14} /></dd>
          <dt>Approval keys address</dt>
          <dd><Ident value={scripts.keys.address} keep={14} /></dd>
          <dt>Approval keys policy id</dt>
          <dd><Ident value={scripts.keys.policyId} keep={14} /></dd>
          <dt>Approval key{keys.length === 1 ? "" : "s"}</dt>
          <dd>{keys.map((k) => <Ident key={k} value={k} keep={14} />)}</dd>
          <dt>Stablecoin</dt>
          <dd><Ident value={scripts.stableUnit} keep={14} /></dd>
          <dt>Fees are paid to</dt>
          <dd><Ident value={deployment.feeAddress} keep={14} /></dd>
          <dt>Fees owed</dt>
          <dd>{coin(state.feesOwed)} {token}</dd>
        </dl>
        <p className="fine">
          Share this vault with its code: it holds only public chain data.{" "}
          <Copy text={vaultCode(saved)} label="Copy vault code" />
        </p>
      </Card>
    </>
  );
}

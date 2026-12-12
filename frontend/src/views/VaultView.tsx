import { claimLimit, recordVault, STANDARD_UNITS, type Terms, type Units, unitsOf, vaultStatus } from "cashier-off-chain";
import { type ReactNode, useState } from "react";

import { useApp } from "../app";
import { ada, amount, dateTime, duration, percent, tokenLabel, untilText } from "../format";
import { serviceFee } from "../fees";
import { closedVaults, createdBy, forgetVault, savedVaults } from "../storage";
import { ManageVault } from "./ManageVault";
import { Card, Ident, IntakeStatus, intakeOf, Part, Stat } from "./parts";
import { WalletCard } from "./WalletCard";

export function termsLines(terms: Terms, token: string, units: Units): string[] {
  const coin = (value: bigint) => amount(value, units.stableDecimals);
  return [
    `${amount(terms.rateDen, units.pointDecimals)} points are worth ${coin(terms.rateNum)} ${token}.`,
    `Max USD per claim is ${coin(terms.maxClaimAtLow)} ${token} while ${coin(terms.lowBalanceLevel)} ${token} or less is available in the vault, and it increases proportionally to vault balance.`,
    `Each member may submit ${amount(terms.claimsPerCycle)} claim${terms.claimsPerCycle === 1n ? "" : "s"} every ${amount(terms.cycleDays)} day${terms.cycleDays === 1n ? "" : "s"}.`,
  ];
}

/** The business's wallet, with the section that is about it under it in the same card: the vault in use. */
function VaultWallet({ children }: { children: ReactNode }) {
  const { vault } = useApp();
  return (
    <WalletCard
      role="business"
      stable={vault?.deployment.stable}
      decimals={(vault ? unitsOf(vault.deployment) : STANDARD_UNITS).stableDecimals}
    >
      {children}
    </WalletCard>
  );
}

/**
 * The business's wallet and the vault in use, with everything to run it, and
 * below them the vaults that have closed.
 */
export function VaultView() {
  const { lookupError, findMyVaults, earlierVaults } = useApp();
  return (
    <>
      {lookupError && (
        <div className="banner error" role="alert">
          <span>Your vaults could not be looked up on chain: {lookupError}</span>
          <button type="button" className="link" onClick={() => void findMyVaults()}>Try again</button>
        </div>
      )}
      {earlierVaults > 0 && (
        <p className="warn">
          {earlierVaults === 1 ? "One of this wallet's vaults was" : `${earlierVaults} of this wallet's vaults were`}{" "}
          created with an earlier version of the vault contract and cannot be opened here. Nothing in{" "}
          {earlierVaults === 1 ? "it" : "them"} has moved. To manage or close {earlierVaults === 1 ? "it" : "one"}, use
          the version of this site it was created with.
        </p>
      )}
      <VaultDetails />
      <OtherVaults />
      <VaultHistory />
    </>
  );
}

/** The connected wallet's other vaults in use: choosing one shows it above, in the open one's place. */
function OtherVaults() {
  const { saved, wallets, openVault } = useApp();
  const idOf = (v: { deployment: { seedUtxo: { txHash: string; outputIndex: number } } }) =>
    `${v.deployment.seedUtxo.txHash}#${v.deployment.seedUtxo.outputIndex}`;
  const others = savedVaults(wallets.business?.keyHash ?? null).filter((v) => !saved || idOf(v) !== idOf(saved));
  if (others.length === 0) return null;
  return (
    <Card title="My other vaults" aside={<span className="chip">{others.length}</span>}>
      <ul className="vault-list">
        {others.map((v) => (
          <li key={idOf(v)}>
            <span>{v.name}</span>
            <button
              type="button"
              className="button plain"
              onClick={() => {
                openVault(v);
                window.scrollTo(0, 0);
              }}
            >
              View
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * The vaults this browser knew that have closed. A vault moves here once it
 * has closed and nothing is left in it: no balance, no fee owed, no claim.
 */
function VaultHistory() {
  // The list is read from the browser on every render; the app's clock keeps this current.
  const { wallets } = useApp();
  const [, bump] = useState(0);
  const creator = wallets.business?.keyHash ?? null;
  const closed = closedVaults(creator);
  return (
    <Card
      collapsible
      title="Vault History"
      tip="This is where you see your vaults that have closed and have nothing left in them."
      aside={closed.length > 0 ? <span className="chip">{closed.length}</span> : undefined}
    >
      {creator === null ? (
        <p className="muted">Connect the wallet that created your vaults, under <strong>My Wallet</strong> above, to see their history.</p>
      ) : closed.length === 0 ? (
        <p className="muted">No closed vaults yet. A vault moves here once it has closed and nothing is left in it.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Vault</th>
              <th>Closing period ended</th>
              <th className="num">Claims placed</th>
              <th>Pool address</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {closed.map((v) => (
              <tr key={`${v.deployment.seedUtxo.txHash}#${v.deployment.seedUtxo.outputIndex}`}>
                <td>
                  {v.name} <span className="chip">Closed</span>
                </td>
                <td>{dateTime(v.closed!.at)}</td>
                <td className="num">{amount(v.closed!.claims)}</td>
                <td>
                  <Ident value={v.closed!.poolAddress} />
                </td>
                <td>
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      if (!window.confirm(`Remove “${v.name}” from this browser's history? The vault's record stays on chain.`)) return;
                      forgetVault(v.deployment);
                      bump((n) => n + 1);
                    }}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

/**
 * For a vault of the connected wallet's created before vaults were recorded on
 * chain: one signature records it, so it is listed wherever the wallet connects.
 */
function RecordOnChain() {
  const { saved, chain, wallets, recorded, run, send, noteRecorded } = useApp();
  const business = wallets.business;
  if (!saved || !chain || !business || recorded === null || !createdBy(saved, business.keyHash)) return null;
  const { txHash, outputIndex } = saved.deployment.seedUtxo;
  if (recorded.has(`${txHash}#${outputIndex}`)) return null;
  return (
    <p className="fine">
      This vault is not recorded on chain yet, so it is listed only in this browser.{" "}
      <button
        type="button"
        className="link"
        onClick={() =>
          void run("Record the vault on chain", async (report) => {
            await send(`“${saved.name}” recorded on chain`, await recordVault(chain, business.wallet, saved), [business], report);
            noteRecorded(saved.deployment);
          })
        }
      >
        Record on chain
      </button>{" "}
      so it is listed wherever your wallet connects.
    </p>
  );
}

/** What anyone can see about a vault: its money, its terms and its line. */
function VaultDetails() {
  const { saved, vault, data, dataError, now, wallets, closeVault } = useApp();
  // The queue, the terms and the on-chain data are one section, out of the way until asked for.
  const [more, setMore] = useState(false);
  if (!saved || !vault) {
    if (!wallets.business) {
      return (
        <VaultWallet>
          <Part title="My Vaults" />
          <p className="muted">
            Your vaults are the ones your wallet created. They show here, to see and manage, once it is connected.
          </p>
        </VaultWallet>
      );
    }
    return (
      <VaultWallet>
        <Part title="My Vaults" />
        <p className="muted">
          This wallet has no vault yet. Create one on the <strong>Create Vaults</strong> tab.
        </p>
      </VaultWallet>
    );
  }
  const { deployment, scripts } = vault;
  const token = tokenLabel(deployment.stable.name);

  if (!data) {
    return (
      <VaultWallet>
        <Part title={saved.name} />
        {dataError ? (
          <p className="warn">
            This vault could not be read: {dataError}. If the local devnet was restarted, the vault is gone:{" "}
            <button type="button" className="link" onClick={() => closeVault(true)}>
              take it off this list
            </button>
            .
          </p>
        ) : (
          <p className="muted">Reading the vault from the chain…</p>
        )}
      </VaultWallet>
    );
  }

  const { pool, terms, pending, tickets, keys } = data;
  const { state } = pool;
  const status = vaultStatus(pool, deployment.closingPeriod, now);
  const units = unitsOf(deployment);
  const coin = (value: bigint) => amount(value, units.stableDecimals);
  const closingEnds = state.closingSince === null ? null : Number(state.closingSince) + deployment.closingPeriod;
  // Once the closing period has ended, no new claim can be placed.
  const limit = closingEnds !== null && now >= closingEnds ? 0n : claimLimit(pool.available, terms);
  const waiting = tickets.filter((t) => t.ticket.status === "waiting").length;
  // Whoever runs the vault, its creator or a holder of an approval key, gets its settings.
  const me = wallets.business?.keyHash;
  const admin = me !== undefined && (me === deployment.creatorKeyHash || keys.includes(me));

  return (
    <>
      <VaultWallet>
        <Part title={saved.name} aside={<IntakeStatus intake={intakeOf(state.paused, closingEnds, now)} />} />
        <div className="stats">
          <Stat label="Vault Balance" value={coin(pool.balance)} note={token} />
          <Stat label="Available" value={coin(pool.available)} note="not owed to waiting claims or service fees" />
          <Stat label="Max USD per claim" value={coin(limit)} note={token} />
          <Stat label="Claims on Queue" value={amount(waiting)} note={`${coin(state.waitingTotal)} ${token} in total`} />
        </div>
        {status === "closed" && (
          <p className="muted">
            This vault is closed. Its closing period ended on {dateTime(closingEnds!)} and its unused balance has been
            withdrawn by the business. It takes no new claims.
            {state.feesOwed > 0n ? ` Fees of ${coin(state.feesOwed)} ${token} are still owed and stay in the vault until they are sent.` : ""}
            {tickets.length > 0 ? " Claims still in its line can be cancelled by their members, to take back what they set aside." : ""}
          </p>
        )}
        {state.paused && status !== "closed" && <p className="warn">New claims are paused. Claims already in line are still paid.</p>}
        {status === "closing" && closingEnds !== null && (
          <p className="warn">
            The business has started closing this vault. Claims are still paid in order. From {dateTime(closingEnds)}
            {untilText(closingEnds, now) ? ` (in ${untilText(closingEnds, now)})` : ""} it can withdraw what no waiting
            claim can use.
          </p>
        )}
        <div className="card-foot">
          <button type="button" className="link" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? "Hide" : "Manage Vault"}
          </button>
        </div>
        <RecordOnChain />
      </VaultWallet>

      {more && (
      <>
      {/* Each vault gets fresh forms: nothing typed for another one carries over. */}
      {admin && <ManageVault key={scripts.cashier.hash} />}
      <Card
        title="Vault Details"
        tip="This is where you see what anyone can check about the vault: its claims queue, its terms and any announced change, and its addresses and policy ids."
        collapsible={admin}
      >
        <h3>Claims on Queue</h3>
        <p className="fine">Paid strictly in this order, each in full.</p>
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

        <h3 className="part">Terms</h3>
        <ul className="plain">
          {termsLines(terms, token, units).map((line) => (
            <li key={line}>{line}</li>
          ))}
          <li>
            A change to these terms is announced here {duration(deployment.terms.applyDelay)} before the change takes
            effect.
          </li>
          <li>
            To close and take back unused funds the Vault admin must first announce it to its members, then wait{" "}
            {duration(deployment.closingPeriod)}.
          </li>
          <li>
            Protocol fee: {percent(deployment.payFeeBps)} of each paid claim, paid by the vault on top of the claim
            {deployment.placeFee > 0 ? `, and ${ada(BigInt(deployment.placeFee))} tADA to place a claim` : ""}.
            {deployment.payFeeBps !== serviceFee.payFeeBps &&
              ` Cashier's standard rate is ${percent(serviceFee.payFeeBps)}.`}
            {deployment.feeAddress !== serviceFee.address && " This vault's fees do not go to Cashier's fee address."}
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

        <h3 className="part">On chain</h3>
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
      </Card>
      </>
      )}
    </>
  );
}

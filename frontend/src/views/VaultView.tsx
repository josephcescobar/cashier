import { claimLimit, recordVault, STANDARD_UNITS, type Terms, type Units, unitsOf, vaultStatus } from "cashier-off-chain";
import { type ReactNode, useState } from "react";

import { useApp } from "../app";
import { ada, amount, percent, tokenLabel } from "../format";
import { English, type I18n, useI18n } from "../i18n";
import { serviceFee } from "../fees";
import { closedVaults, createdBy, forgetVault, savedVaults } from "../storage";
import { ManageVault } from "./ManageVault";
import { Card, Ident, IntakeStatus, intakeOf, Part, Stat } from "./parts";
import { WalletCard } from "./WalletCard";

/** A vault's terms, in the page's words: a line each. */
function termsLines(terms: Terms, token: string, units: Units, { t, span }: I18n): string[] {
  const coin = (value: bigint) => amount(value, units.stableDecimals);
  const days = span(Number(terms.cycleDays), "day");
  return [
    t("vtRate", { points: amount(terms.rateDen, units.pointDecimals), amount: coin(terms.rateNum), token }),
    t("vtMax", { max: coin(terms.maxClaimAtLow), level: coin(terms.lowBalanceLevel), token }),
    terms.claimsPerCycle === 1n ? t("vtClaimsOne", { days }) : t("vtClaimsMany", { count: amount(terms.claimsPerCycle), days }),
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
  const { lookupError, findMyVaults } = useApp();
  const { t } = useI18n();
  return (
    <>
      {lookupError && (
        <div className="banner error" role="alert">
          <span>{t("vtLookupFailed", { problem: lookupError })}</span>
          <button type="button" className="link" onClick={() => void findMyVaults()}>{t("dgTryAgain")}</button>
        </div>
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
  const { t } = useI18n();
  const idOf = (v: { deployment: { seedUtxo: { txHash: string; outputIndex: number } } }) =>
    `${v.deployment.seedUtxo.txHash}#${v.deployment.seedUtxo.outputIndex}`;
  const others = savedVaults(wallets.business?.keyHash ?? null).filter((v) => !saved || idOf(v) !== idOf(saved));
  if (others.length === 0) return null;
  return (
    <Card title={t("vtOther")} aside={<span className="chip">{others.length}</span>}>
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
              {t("view")}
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
  const { t, rich, dateTime } = useI18n();
  const [, bump] = useState(0);
  const creator = wallets.business?.keyHash ?? null;
  const closed = closedVaults(creator);
  return (
    <Card
      collapsible
      title={t("vtHistory")}
      tip={t("vtHistoryTip")}
      aside={closed.length > 0 ? <span className="chip">{closed.length}</span> : undefined}
    >
      {creator === null ? (
        <p className="muted">{rich("vtHistoryConnect")}</p>
      ) : closed.length === 0 ? (
        <p className="muted">{t("vtHistoryNone")}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>{t("vtColVault")}</th>
              <th>{t("vtColEnded")}</th>
              <th className="num">{t("vtColClaims")}</th>
              <th>{t("vtPoolAddress")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {closed.map((v) => (
              <tr key={`${v.deployment.seedUtxo.txHash}#${v.deployment.seedUtxo.outputIndex}`}>
                <td>
                  {v.name} <span className="chip">{t("vtClosed")}</span>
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
                      if (!window.confirm(t("vtConfirmRemove", { name: v.name }))) return;
                      forgetVault(v.deployment);
                      bump((n) => n + 1);
                    }}
                  >
                    {t("vtRemove")}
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
  const { t, rich } = useI18n();
  const business = wallets.business;
  if (!saved || !chain || !business || recorded === null || !createdBy(saved, business.keyHash)) return null;
  const { txHash, outputIndex } = saved.deployment.seedUtxo;
  if (recorded.has(`${txHash}#${outputIndex}`)) return null;
  return (
    <p className="fine">
      {rich("vtNotRecorded", {
        a: (words) => (
          <button
            type="button"
            className="link"
            onClick={() =>
              void run(t("vtRecordBusy"), async (report) => {
                await send(t("vtRecorded", { name: saved.name }), await recordVault(chain, business.wallet, saved), [business], report);
                noteRecorded(saved.deployment);
              })
            }
          >
            {words}
          </button>
        ),
      })}
    </p>
  );
}

/** What anyone can see about a vault: its money, its terms and its line. */
function VaultDetails() {
  const { saved, vault, data, dataError, now, wallets, closeVault } = useApp();
  const i18n = useI18n();
  const { t, rich, duration, dateTime } = i18n;
  // The queue, the terms and the on-chain data are one section, out of the way until asked for.
  const [more, setMore] = useState(false);
  if (!saved || !vault) {
    if (!wallets.business) {
      return (
        <VaultWallet>
          <Part title={t("tabVaults")} />
          <p className="muted">{t("vtMineConnect")}</p>
        </VaultWallet>
      );
    }
    return (
      <VaultWallet>
        <Part title={t("tabVaults")} />
        <p className="muted">{rich("vtNoVault")}</p>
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
            {rich("vtCantRead", {
              problem: dataError,
              a: (words) => (
                <button type="button" className="link" onClick={() => closeVault(true)}>
                  {words}
                </button>
              ),
            })}
          </p>
        ) : (
          <p className="muted">{t("vtReading")}</p>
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
          <Stat label={t("vtBalance")} value={coin(pool.balance)} note={token} />
          <Stat label={t("vtAvailable")} value={coin(pool.available)} note={t("vtAvailableNote")} />
          <Stat label={t("vtMaxPerClaim")} value={coin(limit)} note={token} />
          <Stat label={t("vtQueue")} value={amount(waiting)} note={t("vtQueueNote", { amount: coin(state.waitingTotal), token })} />
        </div>
        {status === "closed" && (
          <p className="muted">
            {t("vtClosedNote", { date: dateTime(closingEnds!) })}
            {state.feesOwed > 0n ? ` ${t("vtClosedFees", { amount: coin(state.feesOwed), token })}` : ""}
            {tickets.length > 0 ? ` ${t("vtClosedClaims")}` : ""}
          </p>
        )}
        {state.paused && status !== "closed" && <p className="warn">{t("vtPaused")}</p>}
        {status === "closing" && closingEnds !== null && (
          <p className="warn">
            {closingEnds > now
              ? t("vtClosingIn", { date: dateTime(closingEnds), time: duration(closingEnds - now) })
              : t("vtClosing", { date: dateTime(closingEnds) })}
          </p>
        )}
        <div className="card-foot">
          <button type="button" className="link" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? t("vtHide") : t("vtManage")}
          </button>
        </div>
        <RecordOnChain />
      </VaultWallet>

      {more && (
      <>
      {/* Each vault gets fresh forms: nothing typed for another one carries over. */}
      {/* The forms that run the vault are still in English. */}
      {admin && (
        <English>
          <ManageVault key={scripts.cashier.hash} />
        </English>
      )}
      <Card
        title={t("vtDetails")}
        tip={t("vtDetailsTip")}
        collapsible={admin}
      >
        <h3>{t("vtQueue")}</h3>
        <p className="fine">{t("vtQueueOrder")}</p>
        {tickets.length === 0 ? (
          <p className="muted">{t("vtNobody")}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>{t("vtColClaim")}</th>
                <th className="num">{t("vtColAmount")}</th>
                <th className="num">{t("vtColPoints")}</th>
                <th>{t("vtColStatus")}</th>
                <th>{t("vtColPaidTo")}</th>
              </tr>
            </thead>
            <tbody>
              {tickets.map(({ ticket }, i) => (
                <tr key={String(ticket.number)}>
                  <td>
                    #{String(ticket.number)} {i === 0 && <span className="chip">{t("vtNext")}</span>}
                  </td>
                  <td className="num">
                    {coin(ticket.amount)} {token}
                  </td>
                  <td className="num">{amount(ticket.points, units.pointDecimals)}</td>
                  <td>{ticket.status === "waiting" ? t("vtWaiting") : t("vtCancelled")}</td>
                  <td>
                    <Ident value={ticket.payout} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <h3 className="part">{t("vtTerms")}</h3>
        <ul className="plain">
          {termsLines(terms, token, units, i18n).map((line) => (
            <li key={line}>{line}</li>
          ))}
          <li>{t("vtNotice", { time: duration(deployment.terms.applyDelay) })}</li>
          <li>{t("vtCloseRule", { time: duration(deployment.closingPeriod) })}</li>
          <li>
            {deployment.placeFee > 0
              ? t("vtFeePlace", { rate: percent(deployment.payFeeBps), amount: ada(BigInt(deployment.placeFee)) })
              : t("vtFee", { rate: percent(deployment.payFeeBps) })}
            {deployment.payFeeBps !== serviceFee.payFeeBps && ` ${t("vtFeeStandard", { rate: percent(serviceFee.payFeeBps) })}`}
            {deployment.feeAddress !== serviceFee.address && ` ${t("vtFeeElsewhere")}`}
          </li>
        </ul>
        {pending && (
          <div className="notice">
            {pending.applyAfter > now
              ? rich("vtPendingLater", { date: dateTime(pending.applyAfter), time: duration(pending.applyAfter - now) })
              : rich("vtPendingNow", { date: dateTime(pending.applyAfter) })}
            <ul className="plain">
              {termsLines(pending.terms, token, units, i18n)
                .filter((line) => !termsLines(terms, token, units, i18n).includes(line))
                .map((line) => (
                  <li key={line}>{line}</li>
                ))}
            </ul>
          </div>
        )}

        <h3 className="part">{t("vtOnChain")}</h3>
        <dl className="pairs">
          <dt>{t("vtPoolAddress")}</dt>
          <dd><Ident value={scripts.wallet.address} keep={14} /></dd>
          <dt>{t("vtPoolPolicy")}</dt>
          <dd><Ident value={scripts.wallet.hash} keep={14} /></dd>
          <dt>{t("vtTicketAddress")}</dt>
          <dd><Ident value={scripts.cashier.address} keep={14} /></dd>
          <dt>{t("vtTicketPolicy")}</dt>
          <dd><Ident value={scripts.cashier.hash} keep={14} /></dd>
          <dt>{t("vtTermsAddress")}</dt>
          <dd><Ident value={scripts.terms.address} keep={14} /></dd>
          <dt>{t("vtTermsPolicy")}</dt>
          <dd><Ident value={scripts.terms.policyId} keep={14} /></dd>
          <dt>{t("vtKeysAddress")}</dt>
          <dd><Ident value={scripts.keys.address} keep={14} /></dd>
          <dt>{t("vtKeysPolicy")}</dt>
          <dd><Ident value={scripts.keys.policyId} keep={14} /></dd>
          <dt>{keys.length === 1 ? t("vtKeyOne") : t("vtKeyMany")}</dt>
          <dd>{keys.map((k) => <Ident key={k} value={k} keep={14} />)}</dd>
          <dt>{t("vtStablecoin")}</dt>
          <dd><Ident value={scripts.stableUnit} keep={14} /></dd>
          <dt>{t("vtFeesPaidTo")}</dt>
          <dd><Ident value={deployment.feeAddress} keep={14} /></dd>
          <dt>{t("vtFeesOwed")}</dt>
          <dd>{coin(state.feesOwed)} {token}</dd>
        </dl>
      </Card>
      </>
      )}
    </>
  );
}

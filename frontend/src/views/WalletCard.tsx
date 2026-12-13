import { DEMO_COINS, demoToken, mintDemoToken, mintTestNfts, STANDARD_UNITS, unitsOf } from "cashier-off-chain";
import { type ReactNode, useState } from "react";

import { useApp } from "../app";
import { isDevnet, networkName } from "../env";
import { ada, amount, tokenLabel } from "../format";
import { useI18n } from "../i18n";
import type { Key } from "../i18n/en";
import { heldOf, installedWallets, type Role, WALLET_PARTNERS } from "../wallets";
import { Action, Card, Ident, Modal } from "./parts";

/** Each role's heading and the explanation beside it, as names of lines of the page (see ../i18n/en). */
const TITLES: Record<Role, Key> = {
  business: "walletMine",
  member: "walletMember",
};

const TIPS: Partial<Record<Role, Key>> = {
  business: "walletTip",
};

/** Choose one of the Cardano wallets installed in this browser, and connect it. */
function WalletPicker({ role, onClose }: { role: Role; onClose: () => void }) {
  const { connectWallet } = useApp();
  const { t, rich, problem: inWords } = useI18n();
  const [connecting, setConnecting] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const found = installedWallets();

  const choose = async (id: string) => {
    setConnecting(id);
    setProblem(null);
    try {
      await connectWallet(role, id);
      onClose();
    } catch (e) {
      setProblem(inWords(e));
      setConnecting(null);
    }
  };

  return (
    <Modal title={t("walletConnect")} onClose={onClose}>
      {found.length === 0 ? (
        <>
          <p>{t("walletNone")}</p>
          <h3 className="modal-part">{t("walletPartners")}</h3>
          <p className="muted">{t("walletNew")}</p>
          <ul className="wallet-list">
            {WALLET_PARTNERS.map((w) => (
              <li key={w.name}>
                <a className="wallet-option" href={w.url} target="_blank" rel="noreferrer">
                  {w.logo ? <img className="partner-logo" src={w.logo} alt="" /> : <span className="wallet-initial" aria-hidden="true">{w.name[0]}</span>}
                  <span className="wallet-about">
                    <span>{w.name}</span>
                    <small>{t(w.about)}</small>
                  </span>
                  <span className="why">{t("walletGet", { name: w.name })}</span>
                </a>
              </li>
            ))}
          </ul>
          <p className="fine">{rich("walletAfterInstall", { network: networkName })}</p>
        </>
      ) : (
        <>
          <p className="muted">{rich("walletChoose", { network: networkName })}</p>
          <ul className="wallet-list">
            {found.map((w) => (
              <li key={w.id}>
                <button type="button" className="wallet-option" disabled={connecting !== null} onClick={() => void choose(w.id)}>
                  {w.icon ? <img src={w.icon} alt="" /> : <span className="wallet-blank" aria-hidden="true" />}
                  <span>{w.name}</span>
                  {connecting === w.id && <span className="why">{t("walletWaiting")}</span>}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {problem && (
        <p className="warn" role="alert">
          {problem}
        </p>
      )}
    </Modal>
  );
}

/**
 * Connect, fund and inspect the wallet that plays one role. It shows the
 * wallet's test ADA (tADA) and both demo stablecoins, each with a button to mint it.
 * Whatever is given as `children` follows the wallet in the same card: a
 * section that is about this wallet, such as its orders.
 */
/** How many test NFTs one press of the button mints. */
const TEST_NFTS = 3;

export function WalletCard({
  role,
  stable,
  decimals,
  collapsible = false,
  onMinted,
  children,
}: {
  role: Role;
  /** A vault's stablecoin, shown too when it is neither of the demo ones. */
  stable?: { policyId: string; name: string };
  /** The stablecoins' decimal places. By default those of the open vault, else a new vault's. */
  decimals?: number;
  collapsible?: boolean;
  /** Called once test NFTs have been minted to this wallet, for a desk that lists what the wallet holds. */
  onMinted?: () => void;
  children?: ReactNode;
}) {
  const { chain, vault, wallets, balances, disconnectRole, run, send } = useApp();
  const { t, rich } = useI18n();
  const [picking, setPicking] = useState(false);
  const title = t(TITLES[role]);
  const tip = TIPS[role] && t(TIPS[role]);
  const places = decimals ?? (vault ? unitsOf(vault.deployment) : STANDARD_UNITS).stableDecimals;
  const wallet = wallets[role];
  const balance = balances[role];

  if (!wallet) {
    return (
      <Card title={title} tip={tip} collapsible={collapsible}>
        <p className="muted">{rich("walletConnectLine", { network: networkName })}</p>
        <div className="row">
          <Action onClick={() => setPicking(true)} disabled={!chain}>
            {t("walletConnect")}
          </Action>
        </div>
        {isDevnet && (
          <p className="fine">{t("walletDevnet")}</p>
        )}
        {picking && <WalletPicker role={role} onClose={() => setPicking(false)} />}
        {children}
      </Card>
    );
  }

  const lovelace = balance?.lovelace ?? 0n;
  const coins = DEMO_COINS.map((coin) => ({ coin, ...demoToken(coin) }));
  const other =
    stable && !coins.some((c) => c.unit === stable.policyId + stable.name)
      ? { unit: stable.policyId + stable.name, label: tokenLabel(stable.name) }
      : null;
  return (
    <Card
      title={title}
      tip={tip}
      collapsible={collapsible}
      aside={
        <button type="button" className="link" onClick={() => disconnectRole(role)}>
          {t("walletDisconnect")}
        </button>
      }
    >
      <div className="wallet-line">
        <span className="chip">{wallet.label}</span>
        <Ident value={wallet.address} keep={12} />
      </div>
      <div className="wallet-balances">
        <span>
          <strong>{balance ? ada(lovelace) : "…"}</strong> tADA
        </span>
        {coins.map(({ coin, unit }) => (
          <span key={coin}>
            <strong>{balance ? amount(heldOf(balance, unit), places) : "…"}</strong> {coin}
          </span>
        ))}
        {other && (
          <span>
            <strong>{balance ? amount(heldOf(balance, other.unit), places) : "…"}</strong> {other.label}
          </span>
        )}
      </div>
      <div className="row">
        {lovelace < 5_000_000n && (
          <span className="muted">
            {rich("walletNeedsAda", {
              a: (words) => (
                <a href="https://docs.cardano.org/cardano-testnets/tools/faucet" target="_blank" rel="noreferrer">
                  {words}
                </a>
              ),
            })}
          </span>
        )}
        {role === "business" &&
          coins.map(({ coin }) => (
            <Action
              key={coin}
              kind="plain"
              why={lovelace < 2_000_000n ? t("walletNeedsAdaFirst") : null}
              onClick={() =>
                void run(t("walletMintBusy", { coin }), async (report) => {
                  await send(
                    t("walletMint", { coin }),
                    await mintDemoToken(chain!, wallet.wallet, 10_000n * 10n ** BigInt(places), coin),
                    [wallet],
                    report,
                  );
                })
              }
            >
              {t("walletMint", { coin })}
            </Action>
          ))}
        {/* Test NFTs, to delegate on the Delegation Desk: offered wherever the wallet is, beside the stablecoins. */}
        {role === "business" && (
          <Action
            kind="plain"
            why={lovelace < 5_000_000n ? t("walletNeedsAdaFirst") : null}
            onClick={() =>
              void run(t("walletMintNftsBusy"), async (report) => {
                const { built } = await mintTestNfts(chain!, wallet.wallet, TEST_NFTS);
                await send(t("walletNftsMinted", { count: TEST_NFTS }), built, [wallet], report);
                onMinted?.();
              })
            }
          >
            {t("walletMintNfts", { count: TEST_NFTS })}
          </Action>
        )}
      </div>
      {children}
    </Card>
  );
}

import { DEMO_TOKEN_NAME, isDemoToken, mintDemoToken, STANDARD_UNITS, unitsOf } from "cashier-off-chain";
import { useState } from "react";

import { useApp } from "../app";
import { isDevnet, networkName } from "../env";
import { ada, amount, errorText } from "../format";
import { demoBalance, installedWallets, type Role, WALLET_PARTNERS } from "../wallets";
import { Action, Card, Ident, Modal } from "./parts";

const TITLES: Record<Role, string> = {
  business: "My Wallet",
  member: "Member wallet",
};

const TIPS: Partial<Record<Role, string>> = {
  business: "This is the wallet used to create, fund and generally interact with the vault.",
};

/** Choose one of the Cardano wallets installed in this browser, and connect it. */
function WalletPicker({ role, onClose }: { role: Role; onClose: () => void }) {
  const { connectWallet } = useApp();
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
      setProblem(errorText(e));
      setConnecting(null);
    }
  };

  return (
    <Modal title="Connect my wallet" onClose={onClose}>
      {found.length === 0 ? (
        <>
          <p>No Cardano wallet was found in this browser.</p>
          <h3 className="modal-part">Wallet Partners</h3>
          <p className="muted">
            New to Cardano? Install a wallet from one of our wallet partners to get started.
          </p>
          <ul className="wallet-list">
            {WALLET_PARTNERS.map((w) => (
              <li key={w.name}>
                <a className="wallet-option" href={w.url} target="_blank" rel="noreferrer">
                  {w.logo ? <img className="partner-logo" src={w.logo} alt="" /> : <span className="wallet-initial" aria-hidden="true">{w.name[0]}</span>}
                  <span className="wallet-about">
                    <span>{w.name}</span>
                    <small>{w.about}</small>
                  </span>
                  <span className="why">Get {w.name} ↗</span>
                </a>
              </li>
            ))}
          </ul>
          <p className="fine">
            After you install it, create a wallet, set it to <strong>{networkName}</strong>, then reload this page.
          </p>
        </>
      ) : (
        <>
          <p className="muted">
            Choose a wallet. It must be set to <strong>{networkName}</strong>, and it will ask you to allow this page.
          </p>
          <ul className="wallet-list">
            {found.map((w) => (
              <li key={w.id}>
                <button type="button" className="wallet-option" disabled={connecting !== null} onClick={() => void choose(w.id)}>
                  {w.icon ? <img src={w.icon} alt="" /> : <span className="wallet-blank" aria-hidden="true" />}
                  <span>{w.name}</span>
                  {connecting === w.id && <span className="why">waiting for the wallet…</span>}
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

/** Connect, fund and inspect the wallet that plays one role. */
export function WalletCard({
  role,
  tokenName,
  decimals,
  collapsible = false,
  standardToken = false,
}: {
  role: Role;
  tokenName: string;
  /** Show and mint tUSDCx whatever vault is open: for creating a new vault, and on the OTC Desk. */
  standardToken?: boolean;
  /** The demo token's decimal places. By default those of the open vault, else a new vault's. */
  decimals?: number;
  collapsible?: boolean;
}) {
  const { chain, vault, wallets, balances, disconnectRole, run, send } = useApp();
  const [picking, setPicking] = useState(false);
  const places = decimals ?? (vault ? unitsOf(vault.deployment) : STANDARD_UNITS).stableDecimals;
  // The demo token shown and minted: the open vault's when it pays in one
  // (tUSD for a vault created before the rename), else tUSDCx.
  const stable = vault?.deployment.stable;
  const tokenHex = !standardToken && stable && isDemoToken(stable) ? stable.name : DEMO_TOKEN_NAME;
  const wallet = wallets[role];
  const balance = balances[role];

  if (!wallet) {
    return (
      <Card title={TITLES[role]} tip={TIPS[role]} collapsible={collapsible}>
        <p className="muted">
          Connect your Cardano crypto wallet, set to <strong>{networkName}</strong>.
        </p>
        <div className="row">
          <Action onClick={() => setPicking(true)} disabled={!chain}>
            Connect my wallet
          </Action>
        </div>
        {isDevnet && (
          <p className="fine">
            A browser wallet reads its funds from a public network, so it cannot sign on a local devnet. Use the
            command-line tool there, or run this page on a public test network.
          </p>
        )}
        {picking && <WalletPicker role={role} onClose={() => setPicking(false)} />}
      </Card>
    );
  }

  const lovelace = balance?.lovelace ?? 0n;
  return (
    <Card
      title={TITLES[role]}
      tip={TIPS[role]}
      collapsible={collapsible}
      aside={
        <button type="button" className="link" onClick={() => disconnectRole(role)}>
          Disconnect
        </button>
      }
    >
      <div className="wallet-line">
        <span className="chip">{wallet.label}</span>
        <Ident value={wallet.address} keep={12} />
      </div>
      <div className="wallet-balances">
        <span>
          <strong>{balance ? ada(lovelace) : "…"}</strong> test ADA
        </span>
        <span>
          <strong>{balance ? amount(demoBalance(balance, tokenHex), places) : "…"}</strong> {tokenName}
        </span>
      </div>
      <div className="row">
        {lovelace < 5_000_000n && (
          <span className="muted">
            This wallet needs test ADA. Copy its address into the{" "}
            <a href="https://docs.cardano.org/cardano-testnets/tools/faucet" target="_blank" rel="noreferrer">
              Cardano testnet faucet
            </a>
            .
          </span>
        )}
        {role === "business" && (
          <Action
            kind="plain"
            why={lovelace < 2_000_000n ? "needs test ADA first" : null}
            onClick={() =>
              void run("Mint demo tokens", async (report) => {
                await send("Mint 10,000 demo tokens", await mintDemoToken(chain!, wallet.wallet, 10_000n * 10n ** BigInt(places), tokenHex), [wallet], report);
              })
            }
          >
            Mint 10,000 {tokenName}
          </Action>
        )}
      </div>
    </Card>
  );
}

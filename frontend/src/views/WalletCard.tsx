import { mintDemoToken, STANDARD_UNITS, unitsOf } from "cashier-off-chain";

import { useApp } from "../app";
import { isDevnet, networkName } from "../env";
import { ada, amount } from "../format";
import { faucet, installedExtensions, type Role } from "../wallets";
import { Action, Card, Ident } from "./parts";

const TITLES: Record<Role, string> = {
  business: "My Wallet",
  member: "Member wallet",
  protocol: "Protocol wallet",
};

const TIPS: Partial<Record<Role, string>> = {
  business: "This is the wallet used to create, fund and generally interact with the vault.",
};

/** Connect, fund and inspect the wallet that plays one role. */
export function WalletCard({
  role,
  tokenName,
  decimals,
  collapsible = false,
}: {
  role: Role;
  tokenName: string;
  /** The demo token's decimal places. By default those of the open vault, else a new vault's. */
  decimals?: number;
  collapsible?: boolean;
}) {
  const { chain, vault, wallets, balances, connectTest, connectExtension, disconnectRole, run, send } = useApp();
  const places = decimals ?? (vault ? unitsOf(vault.deployment) : STANDARD_UNITS).stableDecimals;
  const wallet = wallets[role];
  const balance = balances[role];

  if (!wallet) {
    const extensions = installedExtensions();
    return (
      <Card title={TITLES[role]} tip={TIPS[role]} collapsible={collapsible}>
        <p className="muted">
          Connect a wallet set to <strong>{networkName}</strong>, or make a test wallet in this browser.
        </p>
        <div className="row">
          <Action onClick={() => void connectTest(role)} disabled={!chain}>
            Use a test wallet
          </Action>
          {extensions.map((e) => (
            <Action key={e.id} kind="plain" onClick={() => void connectExtension(role, e.id)} disabled={!chain}>
              Connect {e.name}
            </Action>
          ))}
        </div>
        <p className="fine">
          A test wallet's key is kept in this browser's storage. It is for test networks only.
        </p>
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
          <strong>{balance ? amount(balance.demo, places) : "…"}</strong> {tokenName}
        </span>
      </div>
      <div className="row">
        {isDevnet ? (
          <Action
            kind="plain"
            onClick={() =>
              void run("Get test ADA", async (report) => {
                report("Asking the devnet's faucet");
                await faucet(chain!, wallet.address, [1000, 10]);
              })
            }
          >
            Get test ADA
          </Action>
        ) : (
          lovelace < 5_000_000n && (
            <span className="muted">
              This wallet needs test ADA. Copy its address into the{" "}
              <a href="https://docs.cardano.org/cardano-testnets/tools/faucet" target="_blank" rel="noreferrer">
                Cardano testnet faucet
              </a>
              .
            </span>
          )
        )}
        {role === "business" && (
          <Action
            kind="plain"
            why={lovelace < 2_000_000n ? "needs test ADA first" : null}
            onClick={() =>
              void run("Mint demo tokens", async (report) => {
                await send("Mint 10,000 demo tokens", await mintDemoToken(chain!, wallet.wallet, 10_000n * 10n ** BigInt(places)), [wallet], report);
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

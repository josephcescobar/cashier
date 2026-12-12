import { c, Reference } from "./guide";
import { Card } from "./parts";

// The vault setup guide on the Learn tab: from no wallet to a funded vault. It
// comes before the platform integration guide, which needs a funded vault.
//
// It names the interface's own labels, defaults, amounts and messages. When
// any of those change (the terms form in BusinessView, the wallet card, the
// creation steps in creation.ts, Vault Funding in ManageVault), change them
// here too.

const FAUCET = "https://docs.cardano.org/cardano-testnets/tools/faucet";

/** `onOpenIntegration` opens the platform integration guide, the step after this one. */
export function SetupGuide({ onOpenIntegration }: { onOpenIntegration: () => void }) {
  return (
    <>
      <Card title="Vault setup guide">
        <p>
          This guide shows you how to create a Cash Out Desk vault and fund it. After you complete it, you have a live
          vault that your members' claims can be paid from, and you are ready to connect your platform to it.
        </p>
        <h3>How a vault works</h3>
        <p className="muted">
          A vault holds the stablecoin that backs your points. You fund it, your members redeem points for USD via
          claims, and claims are paid in the order they were submitted, each one in full. The vault's rules are
          enforced by the Cardano blockchain, not by Over the Counter. Once funds are in the vault, they can leave only
          as claim payouts, as service fees, or after you close the vault.
        </p>
        <h3>Before you begin</h3>
        <ul className="plain">
          <li>
            <strong>A desktop browser that supports wallet extensions</strong>, such as Chrome, Brave or Edge.
          </li>
          <li>
            <strong>About 15 minutes.</strong> Most of that time is spent waiting for the network to confirm
            transactions.
          </li>
          <li>
            <strong>No funds of your own.</strong> The Cash Out Desk runs on a test network. The tADA and the stablecoin
            you use in this guide are free and have no value.
          </li>
        </ul>
        <h3>What it costs</h3>
        <Reference
          head={["Cost", "Amount", "Details"]}
          rows={[
            [
              "Creating a vault",
              "About 80 tADA",
              "Your wallet must hold this much to start. About 60 tADA stays locked permanently with the vault's published rules, and a few more are held by the vault or spent on network fees. The remainder stays in your wallet.",
            ],
            ["Network fee", "Typically under 1 tADA", "Charged by the Cardano network on every transaction you approve."],
            [
              "Service fee",
              "1% of each paid claim",
              "Paid by the vault on top of the claim when a claim is paid, and set aside in the vault. The fees owed are sent on once they come to more than 25 of the vault's stablecoin, and any still owed when the vault closes are paid with the withdrawal. Nothing is charged for creating or funding a vault.",
            ],
          ]}
        />
        <p className="fine">
          Availability: the Cash Out Desk currently runs on the Cardano preprod test network only. It is a prototype
          and has not been audited. Do not use it with funds that have real value.
        </p>
      </Card>

      <Card collapsible title="Step 1: Set up a Cardano wallet">
        <p>
          You create and manage your vault with a Cardano wallet. The wallet holds your keys and asks for your approval
          before every transaction. This page never sees your keys or your recovery phrase.
        </p>
        <ol className="howto">
          <li>
            Install a Cardano wallet extension in your browser and create a new wallet in it. We suggest{" "}
            <a href="https://eternl.io" target="_blank" rel="noreferrer">Eternl</a>, one of our wallet partners. If you
            have no wallet installed, <strong>Connect my wallet</strong> in step 3 also links to it.
          </li>
          <li>Write down the recovery phrase the wallet gives you and store it somewhere safe.</li>
          <li>
            In the wallet's settings, switch the network to <strong>Preprod</strong>. Preprod is a Cardano test
            network.
          </li>
          <li>Reload this page so that it can find your wallet.</li>
        </ol>
        <p className="warn">
          The wallet that creates a vault is its owner, and a vault's owner cannot be changed. Only that wallet can
          change the vault's terms, pause it, close it, withdraw from it and manage its API key. Use a wallet you
          intend to keep.
        </p>
      </Card>

      <Card collapsible title="Step 2: Get tADA">
        <p>
          ADA is the currency of the Cardano network. It pays the network fee on every transaction. On a test network
          it is called tADA (test ADA): it is free and has no value.
        </p>
        <ol className="howto">
          <li>
            In your wallet, copy your receiving address. On a test network it begins with {c("addr_test")}.
          </li>
          <li>
            Open the{" "}
            <a href={FAUCET} target="_blank" rel="noreferrer">
              Cardano testnet faucet
            </a>{" "}
            and select the <strong>Preprod</strong> network.
          </li>
          <li>Paste your address and request tADA.</li>
          <li>Wait for the funds to appear in your wallet. This can take a minute or two.</li>
        </ol>
        <p className="muted">
          You need about 80 tADA to create a vault. Request enough to leave some over for the transactions that
          follow.
        </p>
      </Card>

      <Card collapsible title="Step 3: Connect your wallet">
        <ol className="howto">
          <li>
            Open the <strong>My Vaults</strong> tab or the <strong>Create Vaults</strong> tab.
          </li>
          <li>
            Open <strong>My Wallet</strong> and select <strong>Connect my wallet</strong>.
          </li>
          <li>Choose your wallet from the list.</li>
          <li>Approve the connection when your wallet asks you to.</li>
        </ol>
        <p className="muted">
          Once connected, My Wallet shows your wallet's name, its address, and its balances of tADA, tUSDCx and tUSDM. To
          disconnect, select <strong>Disconnect</strong>. This browser reconnects the same wallet on your next visit.
        </p>
      </Card>

      <Card collapsible title="Step 4: Get the stablecoin">
        <p>
          Vaults pay claims in a stablecoin. On the test network there are two, <strong>tUSDCx</strong> and{" "}
          <strong>tUSDM</strong>: demo tokens that stand in for USDCx and USDM. They have no value, and anyone can mint
          them. A vault pays in one of the two, which you choose when you create it, so mint the one you plan to use.
          This guide uses tUSDCx.
        </p>
        <ol className="howto">
          <li>
            In <strong>My Wallet</strong>, select <strong>Mint 10,000 tUSDCx</strong> (or{" "}
            <strong>Mint 10,000 tUSDM</strong>).
          </li>
          <li>Approve the transaction in your wallet.</li>
          <li>Wait for the balance to update. Repeat if you want to fund your vault with more.</li>
        </ol>
        <p className="fine">Minting requires at least 2 tADA in your wallet.</p>
      </Card>

      <Card collapsible title="Step 5: Choose your vault's terms">
        <p>
          The terms tell your members what their points are worth and how much they can claim. They are published on
          chain, where anyone can read them. Open the <strong>Create Vaults</strong> tab, then open{" "}
          <strong>Create a vault</strong> and complete the form.
        </p>
        <Reference
          head={["Field", "What it sets", "Default"]}
          rows={[
            [
              "Name",
              "The name of your vault. It is recorded publicly on chain, so do not include private information.",
              "My rewards vault",
            ],
            [
              "Claims are paid in",
              "The stablecoin the vault holds and pays claims in: tUSDCx or tUSDM. A vault uses one of the two, never both, and it cannot be changed once the vault exists.",
              "tUSDCx",
            ],
            ["Points", "The number of points in your exchange rate.", "10"],
            ["are worth (tUSDCx)", "What that number of points is worth.", "1"],
            [
              "Max claim size (tUSDCx)",
              "The largest single claim a member can submit while the vault's available balance is at the level below, or under it.",
              "25",
            ],
            [
              "Vault balance (tUSDCx)",
              "The available balance that the max claim size applies to. Above this balance, the largest claim grows in proportion.",
              "2500",
            ],
            ["Claims per member", "How many claims one member may submit in each claim cycle.", "1"],
            ["Claim cycle (days)", "The length of the claim cycle.", "7"],
          ]}
        />
        <p className="muted">
          As you type, the form restates your terms in a sentence below the fields. Check that it says what you intend.
        </p>
        <h3>How the claim limit scales</h3>
        <p className="muted">
          The claim limit protects your members from one person emptying the vault. It is a share of the available
          balance, with a floor. With the default terms, that share is 1%:
        </p>
        <Reference
          head={["Available in the vault", "Largest claim"]}
          rows={[
            ["2,500 tUSDCx or less", "25 tUSDCx"],
            ["10,000 tUSDCx", "100 tUSDCx"],
            ["50,000 tUSDCx", "500 tUSDCx"],
          ]}
        />
        <h3>Good to know</h3>
        <ul className="plain">
          <li>You can change these terms later, with notice to your members. See step 6.</li>
          <li>Amounts in tUSDCx can have up to 6 decimal places, and points up to 2.</li>
          <li>
            The claim frequency is published with your terms and applied by your platform when it approves a claim. The
            platform integration guide explains how.
          </li>
        </ul>
      </Card>

      <Card collapsible title="Step 6: Set your promises to members">
        <p>
          Two settings protect your members from sudden changes. You choose them under{" "}
          <strong>Promises to members</strong> in the same form.
        </p>
        <Reference
          head={["Setting", "What it promises"]}
          rows={[
            [
              "Notice before new terms apply",
              "How long a change to your terms is announced on chain before it takes effect. Until then, the current terms apply.",
            ],
            [
              "Wait before unused funds can be withdrawn",
              "How long you must wait, after you announce that you are closing the vault, before you can withdraw the funds that no claim can use.",
            ],
          ]}
        />
        <p className="muted">
          Each can be set to 1 minute, 10 minutes, 1 hour, 1 day, 7 days, 30 days or 90 days. Choose 1 minute while you
          are trying the service out. A vault that members rely on would use days.
        </p>
        <p className="warn">
          These two settings are permanent. They cannot be changed after the vault is created, and neither can the 1%
          service fee.
        </p>
      </Card>

      <Card collapsible title="Step 7: Create the vault">
        <ol className="howto">
          <li>
            Select <strong>Create vault</strong>.
          </li>
          <li>Approve three transactions in your wallet, one after another. The page shows which step you are on.</li>
          <li>Keep this page open until the third step is confirmed.</li>
        </ol>
        <Reference
          head={["Step", "What it does"]}
          rows={[
            [
              "1. Record your approval key and the terms",
              "Names your wallet as the one that approves claims and payments, publishes your terms on chain, and sets aside a little tADA that the vault is created from.",
            ],
            ["2. Publish the vault's rules", "Puts the rules that the vault must follow on chain."],
            ["3. Create the vault", "Opens the vault under those rules and records it under your wallet."],
          ]}
        />
        <p className="muted">
          When the third step is confirmed, the <strong>My Vaults</strong> tab opens with your new vault. The vault is
          recorded on chain under your wallet, so it appears on My Vaults in any browser where you connect the same
          wallet.
        </p>
        <h3>If the process is interrupted</h3>
        <p className="muted">
          Nothing is lost. Return to the <strong>Create Vaults</strong> tab in the same browser, with the same wallet
          connected. Select <strong>Continue</strong> under <strong>Finish creating</strong> to pick up where it
          stopped, or <strong>Start over instead</strong> to begin a new vault.
        </p>
      </Card>

      <Card collapsible title="Step 8: Fund the vault">
        <ol className="howto">
          <li>
            On the <strong>My Vaults</strong> tab, select <strong>Manage Vault</strong> on your vault.
          </li>
          <li>
            Open <strong>Vault Funding</strong>.
          </li>
          <li>
            Enter the amount of tUSDCx to add and select <strong>Fund</strong>.
          </li>
          <li>Approve the transaction in your wallet.</li>
        </ol>
        <p className="warn">
          Funds in the vault are a commitment to your members. They can leave the vault only as claim payouts, as
          service fees, or after you close the vault and its waiting period ends. You cannot take them back on demand.
        </p>
        <p className="muted">You can add funds in the same way at any time.</p>
      </Card>

      <Card collapsible title="Step 9: Confirm your vault is ready">
        <p>Your vault's card on the My Vaults tab shows its current state. Anyone can verify the same figures on chain.</p>
        <Reference
          head={["Figure", "What it shows"]}
          rows={[
            ["Vault Balance", "The total amount held in the vault."],
            ["Available", "The amount not owed to waiting claims or service fees."],
            ["Max USD per claim", "The largest claim a member can submit right now."],
            ["Claims on Queue", "The number of claims waiting to be paid, and their combined amount."],
          ]}
        />
        <p className="muted">Your vault is ready when:</p>
        <ul className="plain">
          <li>
            its status reads <strong>Intaking claims</strong>,
          </li>
          <li>
            <strong>Vault Balance</strong> shows the amount you funded, and
          </li>
          <li>
            <strong>Max USD per claim</strong> is above zero.
          </li>
        </ul>
      </Card>

      <Card collapsible title="Manage your vault">
        <p>
          Everything you need to run your vault is under <strong>Manage Vault</strong> on the My Vaults tab.
        </p>
        <Reference
          head={["Section", "What you do there"]}
          rows={[
            ["Vault Funding", "Add funds to the vault."],
            ["Claims Queue", "See the claims waiting to be paid, and pay them in order."],
            [
              "Vault Terms",
              "Announce new terms. They take effect after your notice period, when you select Put the announced terms into force.",
            ],
            [
              "Vault Controls",
              "Pause and resume new claims, switch claim payments between Manual and Auto, send the service fees owed, and close the vault.",
            ],
            ["Keys", "Create or rotate the API key that connects your platform to the vault."],
          ]}
        />
        <h3>What you can change later</h3>
        <Reference
          head={["Setting", "Can it change?", "How"]}
          rows={[
            ["Exchange rate, claim limit and claim frequency", "Yes, with notice", "Vault Terms"],
            ["Funds in the vault", "Add at any time", "Vault Funding. Withdrawals are possible only after closing."],
            ["API key", "Yes", "Keys"],
            ["Notice period", "No", ""],
            ["Wait before withdrawal", "No", ""],
            ["Service fee", "No", ""],
            ["Owner wallet", "No", ""],
            ["Name", "No", ""],
          ]}
        />
        <h3>Closing a vault</h3>
        <p className="muted">
          To close a vault, select <strong>Start closing</strong> under Vault Controls. Claims continue to be paid in
          order during the waiting period you chose in step 6. When it ends, and every claim that can be paid has been
          paid, select <strong>Withdraw</strong> to recover the funds that no claim can use. If service fees are still
          owed, the button reads <strong>Pay fees and withdraw</strong>: the same transaction pays them, and the
          vault's contract does not allow the withdrawal without it. The vault moves to{" "}
          <strong>Vault History</strong> once it is closed and nothing is left in it. While closing is in progress,
          you can select <strong>Cancel closing</strong> to keep the vault open.
        </p>
      </Card>

      <Card collapsible title="Troubleshooting">
        <Reference
          head={["Problem", "Cause", "Solution"]}
          rows={[
            [
              "No Cardano wallet was found in this browser",
              "No wallet extension is installed, or the page loaded before it was.",
              "Install a wallet extension, switch it to Preprod, and reload this page.",
            ],
            [
              "That wallet is on mainnet",
              "Your wallet is set to the main Cardano network.",
              "Switch the wallet to Preprod in its settings, then connect again.",
            ],
            [
              "Create vault is unavailable: the wallet needs about 80 tADA",
              "Your wallet does not hold enough tADA.",
              "Request more from the faucet (step 2).",
            ],
            [
              "Create vault is unavailable: every term must be a number above zero",
              "A terms field is empty, zero, or has too many decimal places.",
              "Correct the field. Amounts allow up to 6 decimal places, and points up to 2.",
            ],
            [
              "Mint is unavailable: needs tADA first",
              "Minting requires at least 2 tADA.",
              "Request tADA from the faucet.",
            ],
            [
              "Fund is unavailable: the wallet holds less tUSDCx than the amount",
              "You entered more than your wallet holds.",
              "Mint more tUSDCx (step 4) or enter a smaller amount.",
            ],
            [
              "A transaction was not approved or did not confirm",
              "The request was declined in the wallet, or the network did not accept it.",
              "Dismiss the message and try the step again. A vault being created continues from where it stopped.",
            ],
            [
              "Your vault is not listed on My Vaults",
              "A different wallet is connected, or the vault was created before vaults were recorded on chain.",
              "Connect the wallet that created the vault. For an older vault, open it in the browser where it was created and select Record on chain.",
            ],
            [
              "Your vaults could not be looked up on chain",
              "The connection to the network failed.",
              "Select Try again.",
            ],
          ]}
        />
      </Card>

      <Card title="Next step">
        <p>
          Your vault is funded and ready. Next, connect your platform to it so that your members can see the funds
          behind their points and redeem them.
        </p>
        <div className="row">
          <button type="button" className="button primary" onClick={onOpenIntegration}>
            Continue to the platform integration guide
          </button>
        </div>
      </Card>
    </>
  );
}

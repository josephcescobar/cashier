import type { ReactNode } from "react";

import { REPO } from "../links";
import { Card, Copy } from "./parts";

// The platform integration guide on the Learn tab: how a business connects its
// own platform to its vault with the vault's API key.
//
// Every code sample here was compiled against the off-chain library, from a
// project that installed it as the guide says. When the library's functions,
// the fields of `vaultInfo` or an error's wording change, change them here too.
// The Aiken version in the install commands is the compiler in on-chain/aiken.toml.

const ENV = `CASHIER_API_KEY=xprv1...     # your vault's API key
DEMETER_API_KEY=dmtr_...     # the API key of your Demeter port for preprod`;

const INSTALL_BUILD = `git clone ${REPO}.git
cd cashier/on-chain
npx --yes @aiken-lang/aiken@1.1.24 build
mkdir -p ../blueprint && cp plutus.json ../blueprint/plutus.json
cd ../off-chain
npm ci
npm run build`;

const INSTALL_ADD = `npm install /path/to/cashier/off-chain`;

const INIT = `// cashier.ts
import { demeterProvider, openApiKey, paymentKeyHash, vaultOfApiKey } from "cashier-off-chain";

const apiKey = process.env.CASHIER_API_KEY!;

// The connection to Cardano, through Demeter. It retries requests that are rate-limited.
export const provider = demeterProvider(process.env.DEMETER_API_KEY!, "preprod");
const chain = { provider, network: "preprod" as const };

// The API key identifies its own vault. No other configuration is required.
export const { vault } = await vaultOfApiKey(chain, apiKey);

// The API key's wallet. It signs and pays for the transactions your server sends.
export const wallet = await openApiKey({ apiKey, networkId: 0, provider });
export const address = await wallet.getChangeAddress();
export const keyHash = paymentKeyHash(address);`;

const INFO = `import { vaultInfo } from "cashier-off-chain";
import { vault } from "./cashier.js";

// Example: an endpoint your front end calls.
app.get("/api/vault", async (_req, res) => {
  res.json(await vaultInfo(vault));
});`;

const INFO_RESPONSE = `{
  "token": "tUSD",
  "vaultBalance": "10000",
  "available": "9848.5",
  "maxUsdPerClaim": "98.485",
  "claimsOnQueue": 2,
  "claimsOnQueueTotal": "150.5",
  "status": "open",
  "acceptingClaims": true,
  "decimals": 6,
  "readAt": "2026-12-11T15:00:00.000Z"
}`;

const PLACE = `import { createHash } from "node:crypto";
import { toUnits, unitsOf, waitForTx } from "cashier-off-chain";
import { address, keyHash, provider, vault, wallet } from "./cashier.js";

export async function placeClaim(memberId: string, points: string, payoutAddress: string) {
  // Convert the points a person typed ("1000", "15.5") to the vault's units.
  const amount = toUnits(points, unitsOf(vault.deployment).pointDecimals);
  if (amount === null) throw new Error("Invalid points amount");

  // A reference to the member that reveals nothing about them. It is public.
  const memberRef = createHash("sha256").update(memberId).digest("hex");

  const { built, ticket } = await vault.place(wallet, {
    points: amount,
    payout: payoutAddress,
    memberRef,
    approvalKeyHash: keyHash,
  });
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, address);

  return {
    claimNumber: Number(ticket.number),
    amount: ticket.amount.toString(),
    txHash: built.txHash,
  };
}`;

const PAY = `import { waitForTx } from "cashier-off-chain";
import { address, keyHash, provider, vault, wallet } from "./cashier.js";

export async function payNextClaim() {
  const { built, ticket } = await vault.pay(wallet, keyHash);
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, address);
  return { claimNumber: Number(ticket.number), txHash: built.txHash };
}`;

const CLI = `cd cashier/off-chain
# Put CASHIER_API_KEY and DEMETER_API_KEY in a file named .env.local, then:
npx tsx src/cli.ts info`;

/** A block of code or configuration, with a way to copy it. */
function Code({ children, label }: { children: string; label?: string }) {
  return (
    <div className="code">
      <div className="code-head">
        <span>{label}</span>
        <Copy text={children} />
      </div>
      <pre>
        <code>{children}</code>
      </pre>
    </div>
  );
}

/** A reference table: a name in code, its type where it has one, and what it means. */
function Reference({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="doc-table">
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const c = (text: string) => <code>{text}</code>;

export function IntegrationGuide() {
  return (
    <>
      <Card title="Platform integration guide">
        <p>
          This guide shows you how to connect your platform to your Cash Out Desk vault. After you complete it, your
          server can display your vault's funds to your members, submit their claims when they redeem points, and pay
          claims from the queue.
        </p>
        <h3>How it works</h3>
        <p className="muted">
          Your vault lives on the Cardano blockchain. Your server talks to it through the Cashier SDK, an open-source
          TypeScript library, and authenticates with your vault's API key. Over the Counter does not sit between your
          server and your vault: there is no hosted API to call, and your API key is never sent to us.
        </p>
        <h3>Before you begin</h3>
        <ul className="plain">
          <li>
            <strong>A funded vault.</strong> Create one on the Create Vaults tab and fund it under Manage Vault on the
            My Vaults tab.
          </li>
          <li>
            <strong>A server that runs Node.js 22 or later.</strong> The SDK runs on your back end. Do not use it, or
            your API key, in code that runs in your members' browsers.
          </li>
          <li>
            <strong>A Demeter account.</strong> Demeter is the service your server uses to read from and write to
            Cardano. Sign in at <a href="https://demeter.run" target="_blank" rel="noreferrer">demeter.run</a>, create
            a project, add a <strong>Blockfrost</strong> port on the <strong>Cardano preprod</strong> network, and
            copy the port's API key.
          </li>
          <li>
            <strong>Test ADA.</strong> Request it from the{" "}
            <a href="https://docs.cardano.org/cardano-testnets/tools/faucet" target="_blank" rel="noreferrer">
              Cardano testnet faucet
            </a>
            .
          </li>
        </ul>
        <p className="fine">
          Availability: the Cash Out Desk currently runs on the Cardano preprod test network only. It is a prototype
          and has not been audited. Do not use it with funds that have real value.
        </p>
      </Card>

      <Card collapsible title="Step 1: Create an API key">
        <p>The API key lets your server act for your vault. To create one:</p>
        <ol className="howto">
          <li>Open the <strong>My Vaults</strong> tab and connect the wallet that created the vault.</li>
          <li>Select <strong>Manage Vault</strong>, then open <strong>Keys</strong>.</li>
          <li>
            Select <strong>Create API key</strong> and approve the two transactions in your wallet. The key takes
            effect a minute or two later.
          </li>
          <li>Copy the key and store it somewhere safe.</li>
        </ol>
        <p className="warn">
          The API key is displayed only once. It is not stored in your browser or on any server. If you lose it, rotate
          the key to get a new one.
        </p>
        <h3>What the API key can do</h3>
        <Reference
          head={["Allowed", "Not allowed"]}
          rows={[
            [
              "Read the vault's information",
              "Pause or resume claims",
            ],
            ["Submit claims for your members", "Change the vault's terms"],
            ["Pay claims from the queue", "Close the vault or withdraw funds"],
            ["Remove cancelled claims from the queue", "Create or rotate API keys"],
            ["Send the service fees owed", ""],
          ]}
        />
        <p className="muted">Actions in the right-hand column always require the wallet that created the vault.</p>
      </Card>

      <Card collapsible title="Step 2: Fund the API key's wallet">
        <p>
          Every API key has its own wallet. It pays for the transactions your server sends, so it needs test ADA before
          your server starts.
        </p>
        <ol className="howto">
          <li>
            Under <strong>Keys</strong>, select <strong>Show keys</strong> and copy the address labelled{" "}
            <strong>Its wallet</strong>. The address is also shown, with the key, when the key is created.
          </li>
          <li>Send test ADA to that address from the faucet or from your own wallet.</li>
        </ol>
        <h3>What it pays for</h3>
        <Reference
          head={["Cost", "Amount", "When"]}
          rows={[
            ["Network fee", "Typically under 1 ADA", "Every transaction your server sends"],
            [
              "Claim deposit",
              "2 ADA",
              "Every claim your server submits. The deposit is held with the claim and delivered to the member with their payout.",
            ],
          ]}
        />
      </Card>

      <Card collapsible title="Step 3: Set your environment variables">
        <p>Add the following to your server's environment. Never commit them to source control.</p>
        <Code label=".env">{ENV}</Code>
        <Reference
          head={["Variable", "Required", "Description"]}
          rows={[
            [c("CASHIER_API_KEY"), "Yes", "The API key from step 1. Treat it like a password."],
            [c("DEMETER_API_KEY"), "Yes", "The API key of your Demeter Blockfrost port on the Cardano preprod network."],
          ]}
        />
      </Card>

      <Card collapsible title="Step 4: Install the SDK">
        <p>
          The Cashier SDK is the package {c("cashier-off-chain")} in the{" "}
          <a href={REPO} target="_blank" rel="noreferrer">Cashier repository</a>. It is not yet published to npm, so
          you build it from source once and then add it to your project.
        </p>
        <p className="muted">1. Build the SDK. This requires Git and Node.js 22 or later.</p>
        <Code label="Terminal">{INSTALL_BUILD}</Code>
        <p className="muted">2. From your own project's folder, add the SDK you built.</p>
        <Code label="Terminal">{INSTALL_ADD}</Code>
        <p className="fine">
          Your project must use ES modules: set {c('"type": "module"')} in its {c("package.json")}.
        </p>
      </Card>

      <Card collapsible title="Step 5: Initialize the SDK">
        <p>
          Create one module that connects to Cardano, finds your vault and opens the API key's wallet. Import it
          wherever your server works with the vault.
        </p>
        <Code label="cashier.ts">{INIT}</Code>
        <p className="muted">
          {c("vaultOfApiKey")} locates your vault on chain from the API key alone and confirms that the key is still
          active on it. It throws an error if the key has been rotated.
        </p>
      </Card>

      <Card collapsible title="Step 6: Display your vault to your members">
        <p>
          Show your members the funds that back their points. {c("vaultInfo")} returns the same figures you see on the
          My Vaults tab.
        </p>
        <Code label="Request">{INFO}</Code>
        <Code label="Response">{INFO_RESPONSE}</Code>
        <h3>Response fields</h3>
        <Reference
          head={["Field", "Type", "Description"]}
          rows={[
            [c("token"), "string", "The stablecoin that claims are paid in."],
            [c("vaultBalance"), "string", "Vault Balance: the total amount held in the vault."],
            [c("available"), "string", "Available: the amount not owed to waiting claims or service fees."],
            [c("maxUsdPerClaim"), "string", "Max USD per claim: the largest claim that can be submitted right now."],
            [c("claimsOnQueue"), "number", "Claims on Queue: the number of claims waiting to be paid."],
            [c("claimsOnQueueTotal"), "string", "The combined amount of the claims waiting to be paid."],
            [
              c("status"),
              "string",
              <>
                The vault's state: {c("open")}, {c("paused")}, {c("closing")} or {c("closed")}.
              </>,
            ],
            [c("acceptingClaims"), "boolean", "Whether a new claim can be submitted right now."],
            [c("decimals"), "number", "The maximum number of decimal places an amount can have."],
            [c("readAt"), "string", "When the figures were read, in ISO 8601 format."],
          ]}
        />
        <p className="muted">
          Amounts are returned as strings so that no precision is lost. Each call reads from the blockchain, so cache
          the response for 30 to 60 seconds rather than calling it on every page view.
        </p>
        <h3>From the command line</h3>
        <p className="muted">
          If your platform is not built on Node.js, the SDK's command-line tool prints the same JSON. Run it from the
          repository you cloned in step 4.
        </p>
        <Code label="Terminal">{CLI}</Code>
      </Card>

      <Card collapsible title="Step 7: Submit a claim">
        <p>
          When a member redeems points, your server submits a claim to the vault. The claim joins the queue and is paid
          in order, in full, to the member's address.
        </p>
        <Code label="claims.ts">{PLACE}</Code>
        <h3>Parameters of vault.place</h3>
        <Reference
          head={["Parameter", "Type", "Description"]}
          rows={[
            [c("points"), "bigint", <>The points to redeem, in the vault's smallest unit. Use {c("toUnits")} to convert.</>],
            [c("payout"), "string", "The member's Cardano address. The payout is sent here."],
            [
              c("memberRef"),
              "string",
              "A reference to the member, as hexadecimal, up to 32 bytes. It is recorded publicly on chain, so use a hash, never a name or an email address.",
            ],
            [c("approvalKeyHash"), "string", "The key hash of your API key's wallet. It shows your approval of the claim."],
          ]}
        />
        <h3>Your responsibilities</h3>
        <p className="muted">The vault enforces its own rules. The following remain with your platform:</p>
        <ul className="plain">
          <li>
            <strong>Verify the member's points</strong> before you submit the claim, and deduct them once the
            transaction is confirmed.
          </li>
          <li>
            <strong>Enforce the claim frequency.</strong> Your vault's terms state how often a member may claim. The
            blockchain cannot identify your members, so your server applies this limit before it approves a claim.
          </li>
          <li>
            <strong>Collect the member's Cardano address.</strong> Members need a Cardano wallet to be paid.
          </li>
          <li>
            <strong>Submit one transaction at a time.</strong> A vault accepts one transaction per block. Wait for each
            to confirm before you send the next, and retry a transaction that fails because another one was confirmed
            first.
          </li>
        </ul>
      </Card>

      <Card collapsible title="Step 8: Pay claims">
        <p>Claims are paid strictly in the order they were submitted. You can pay them in either of two ways.</p>
        <h3>Option A: From your server</h3>
        <p className="muted">Call this on a schedule, or after each claim is submitted.</p>
        <Code label="payouts.ts">{PAY}</Code>
        <ul className="plain">
          <li>
            If the claim at the front of the queue was cancelled by its member, remove it with{" "}
            {c("vault.skip(wallet, keyHash)")}. Sign, submit and wait for it in the same way.
          </li>
          <li>
            Each paid claim adds a 1% service fee, paid by the vault on top of the claim. Send the fees owed with{" "}
            {c("vault.collectFees(wallet, keyHash)")}, which returns the transaction to sign and submit.
          </li>
        </ul>
        <h3>Option B: Auto fill</h3>
        <p className="muted">
          Under <strong>Manage Vault</strong>, open <strong>Vault Controls</strong> and switch{" "}
          <strong>Claim Fills</strong> to Auto. The page pays the queue for you with your API key for as long as the
          browser tab stays open.
        </p>
      </Card>

      <Card collapsible title="Error reference">
        <p>The SDK throws a standard {c("Error")}. Use its {c("message")} to decide what to do next.</p>
        <Reference
          head={["Message", "Cause", "What to do"]}
          rows={[
            [
              "That is not a Cashier API key",
              "The API key is incomplete or malformed.",
              "Check that the whole key was copied into your environment.",
            ],
            [
              "This API key does not name its vault",
              "The key was created before API keys identified their vault.",
              "Rotate the key and use the new one.",
            ],
            [
              "This API key's vault is not recorded on chain yet",
              "The vault was created before vaults were recorded on chain.",
              "Open the vault on the My Vaults tab and select Record on chain.",
            ],
            [
              "This API key is not one of its vault's approval keys",
              "The key has been rotated, or is not yet in effect.",
              "Use the current key. A new key takes effect a minute or two after it is created.",
            ],
            ["The vault is paused", "New claims are paused.", "Resume claims under Vault Controls."],
            [
              "The claim is over the limit",
              "The claim is larger than the vault's maximum per claim right now.",
              <>Check {c("maxUsdPerClaim")} before you submit, and ask the member for a smaller amount.</>,
            ],
            [
              "The claim is too small to pay anything",
              "The points are worth less than the smallest unit of the stablecoin.",
              "Require a minimum number of points.",
            ],
            ["There is no claim waiting", "The queue is empty.", "Nothing to pay. Try again later."],
            [
              "The claim at the head of the line was cancelled: skip it instead",
              "The next claim was cancelled by its member.",
              <>Call {c("vault.skip")}, then pay again.</>,
            ],
            [
              "The pool cannot pay the claim at the head of the line yet",
              "The vault does not hold enough to pay the next claim in full.",
              "Fund the vault.",
            ],
          ]}
        />
      </Card>

      <Card collapsible title="Security best practices">
        <ul className="plain">
          <li>
            <strong>Keep the API key on your server.</strong> Never include it in front-end code, a mobile app or a
            public repository.
          </li>
          <li>
            <strong>Store it as a secret.</strong> Use your hosting provider's environment variables or a secrets
            manager, and limit who can read it.
          </li>
          <li>
            <strong>Rotate the key if it may have been exposed.</strong> The old key stops working a minute or two
            after the new one is created.
          </li>
          <li>
            <strong>Fund the key's wallet only as needed.</strong> Keep enough test ADA in it for fees and deposits,
            and no more.
          </li>
          <li>
            <strong>Do not put personal data on chain.</strong> The member reference is public and permanent.
          </li>
        </ul>
        <p className="muted">
          An exposed API key cannot withdraw your vault's funds, change its terms or close it. It can only approve
          claims and pay the queue.
        </p>
      </Card>

      <Card collapsible title="Rotate an API key">
        <ol className="howto">
          <li>Under <strong>Manage Vault</strong>, open <strong>Keys</strong> and select <strong>Rotate API key</strong>.</li>
          <li>Approve the two transactions in your wallet and copy the new key.</li>
          <li>Send test ADA to the new key's wallet. Each key has a wallet of its own.</li>
          <li>Replace {c("CASHIER_API_KEY")} in your server's environment and restart your server.</li>
        </ol>
        <p className="muted">
          A vault has one API key at a time. Creating a new key replaces the previous one, which stops working as soon
          as the new key takes effect.
        </p>
      </Card>

      <Card collapsible title="Resources">
        <ul className="plain">
          <li>
            <a href={`${REPO}/blob/master/spec/cashier.md`} target="_blank" rel="noreferrer">Protocol specification</a>:
            every rule the vault enforces.
          </li>
          <li>
            <a href={`${REPO}#readme`} target="_blank" rel="noreferrer">README</a>: the SDK's command-line tool and
            how to run the project yourself.
          </li>
          <li>
            <a href={REPO} target="_blank" rel="noreferrer">Source code</a> on GitHub.
          </li>
        </ul>
      </Card>
    </>
  );
}

import type { ReactNode } from "react";

import { useI18n } from "../i18n";
import type { Key } from "../i18n/en";
import { REPO } from "../links";
import { c, Code, Reference } from "./guide";
import { Card } from "./parts";

// The platform integration guide on the Learn tab: how a business connects its
// own platform to its vault with the vault's API key.
//
// Its words are in `i18n/*/integration.ts`; a tab or a button is named there
// with `{=name}`, the line the page itself has for it. The code samples and
// the SDK's error messages are here, the same in every language.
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
  "token": "tUSDCx",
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

const FAUCET = "https://docs.cardano.org/cardano-testnets/tools/faucet";

/** The messages the SDK throws, as it words them, with the lines that say why and what to do. */
const ERRORS: [string, Key, Key][] = [
  ["That is not a Cashier API key", "igE1Cause", "igE1Fix"],
  ["This API key does not name its vault", "igE2Cause", "igE2Fix"],
  ["This API key's vault is not recorded on chain yet", "igE3Cause", "igE3Fix"],
  ["This API key is not one of its vault's approval keys", "igE4Cause", "igE4Fix"],
  ["The vault is paused", "igE5Cause", "igE5Fix"],
  ["The claim is over the limit", "igE6Cause", "igE6Fix"],
  ["The claim is too small to pay anything", "igE7Cause", "igE7Fix"],
  ["There is no claim waiting", "igE8Cause", "igE8Fix"],
  ["The claim at the head of the line was cancelled: skip it instead", "igE9Cause", "igE9Fix"],
  ["The pool cannot pay the claim at the head of the line yet", "igE10Cause", "igE10Fix"],
];

const link = (href: string) => (words: ReactNode) => (
  <a href={href} target="_blank" rel="noreferrer">
    {words}
  </a>
);

/** `onOpenSetup` opens the guide to setting up and funding a vault, which this one builds on. */
export function IntegrationGuide({ onOpenSetup }: { onOpenSetup: () => void }) {
  const { t, rich } = useI18n();
  const steps = (...keys: Key[]) => (
    <ol className="howto">
      {keys.map((key) => (
        <li key={key}>{rich(key)}</li>
      ))}
    </ol>
  );
  const points = (...keys: Key[]) => (
    <ul className="plain">
      {keys.map((key) => (
        <li key={key}>{rich(key)}</li>
      ))}
    </ul>
  );
  return (
    <>
      <Card title={t("igTitle")}>
        <p>{t("igIntro")}</p>
        <h3>{t("igHow")}</h3>
        <p className="muted">{t("igHowText")}</p>
        <h3>{t("sgBefore")}</h3>
        <ul className="plain">
          <li>
            {rich("igBefore1", {
              a: (words) => (
                <button type="button" className="link inline" onClick={onOpenSetup}>
                  {words}
                </button>
              ),
            })}
          </li>
          <li>{rich("igBefore2")}</li>
          <li>{rich("igBefore3", { a: link("https://demeter.run") })}</li>
          <li>{rich("igBefore4", { a: link(FAUCET) })}</li>
        </ul>
        <p className="fine">{t("sgAvailability")}</p>
      </Card>

      <Card collapsible title={t("ig1Title")}>
        <p>{t("ig1Intro")}</p>
        {steps("ig1a", "ig1b", "ig1c", "ig1d")}
        <p className="warn">{t("ig1Warn")}</p>
        <h3>{t("ig1Can")}</h3>
        <Reference
          head={[t("igColAllowed"), t("igColNotAllowed")]}
          rows={[
            [t("ig1Yes1"), t("ig1No1")],
            [t("ig1Yes2"), t("ig1No2")],
            [t("ig1Yes3"), t("ig1No3")],
            [t("ig1Yes4"), t("ig1No4")],
            [t("ig1Yes5"), ""],
          ]}
        />
        <p className="muted">{t("ig1Note")}</p>
      </Card>

      <Card collapsible title={t("ig2Title")}>
        <p>{t("ig2Intro")}</p>
        {steps("ig2a", "ig2b")}
        <h3>{t("ig2Pays")}</h3>
        <Reference
          head={[t("sgColCost"), t("vtColAmount"), t("igColWhen")]}
          rows={[
            [t("sgCost2"), t("sgCost2Amount"), t("ig2FeeWhen")],
            [t("ig2Deposit"), "2 tADA", t("ig2DepositWhen")],
          ]}
        />
      </Card>

      <Card collapsible title={t("ig3Title")}>
        <p>{t("ig3Intro")}</p>
        <Code label=".env">{ENV}</Code>
        <Reference
          head={[t("igColVariable"), t("igColRequired"), t("igColDescription")]}
          rows={[
            [c("CASHIER_API_KEY"), t("sgYes"), t("ig3Key")],
            [c("DEMETER_API_KEY"), t("sgYes"), t("ig3Demeter")],
          ]}
        />
      </Card>

      <Card collapsible title={t("ig4Title")}>
        <p>{rich("ig4Intro", { a: link(REPO) })}</p>
        <p className="muted">{t("ig4Build")}</p>
        <Code label={t("igTerminal")}>{INSTALL_BUILD}</Code>
        <p className="muted">{t("ig4Add")}</p>
        <Code label={t("igTerminal")}>{INSTALL_ADD}</Code>
        <p className="fine">{rich("ig4Modules")}</p>
      </Card>

      <Card collapsible title={t("ig5Title")}>
        <p>{t("ig5Intro")}</p>
        <Code label="cashier.ts">{INIT}</Code>
        <p className="muted">{rich("ig5Note")}</p>
      </Card>

      <Card collapsible title={t("ig6Title")}>
        <p>{rich("ig6Intro")}</p>
        <Code label={t("igRequest")}>{INFO}</Code>
        <Code label={t("igResponse")}>{INFO_RESPONSE}</Code>
        <h3>{t("ig6Fields")}</h3>
        <Reference
          head={[t("sgColField"), t("igColType"), t("igColDescription")]}
          rows={[
            [c("token"), "string", t("ig6Token")],
            [c("vaultBalance"), "string", t("ig6Balance")],
            [c("available"), "string", t("ig6Available")],
            [c("maxUsdPerClaim"), "string", t("ig6Max")],
            [c("claimsOnQueue"), "number", t("ig6Queue")],
            [c("claimsOnQueueTotal"), "string", t("ig6QueueTotal")],
            [c("status"), "string", rich("ig6Status")],
            [c("acceptingClaims"), "boolean", t("ig6Accepting")],
            [c("decimals"), "number", t("ig6Decimals")],
            [c("readAt"), "string", t("ig6ReadAt")],
          ]}
        />
        <p className="muted">{t("ig6Note")}</p>
        <h3>{t("ig6Cli")}</h3>
        <p className="muted">{t("ig6CliText")}</p>
        <Code label={t("igTerminal")}>{CLI}</Code>
      </Card>

      <Card collapsible title={t("ig7Title")}>
        <p>{t("ig7Intro")}</p>
        <Code label="claims.ts">{PLACE}</Code>
        <h3>{t("ig7Params")}</h3>
        <Reference
          head={[t("igColParameter"), t("igColType"), t("igColDescription")]}
          rows={[
            [c("points"), "bigint", rich("ig7Points")],
            [c("payout"), "string", t("ig7Payout")],
            [c("memberRef"), "string", t("ig7MemberRef")],
            [c("approvalKeyHash"), "string", t("ig7KeyHash")],
          ]}
        />
        <h3>{t("ig7Yours")}</h3>
        <p className="muted">{t("ig7YoursText")}</p>
        {points("ig7Do1", "ig7Do2", "ig7Do3", "ig7Do4")}
      </Card>

      <Card collapsible title={t("ig8Title")}>
        <p>{t("ig8Intro")}</p>
        <h3>{t("ig8A")}</h3>
        <p className="muted">{t("ig8AText")}</p>
        <Code label="payouts.ts">{PAY}</Code>
        {points("ig8Skip", "ig8Fees")}
        <h3>{t("ig8B")}</h3>
        <p className="muted">{rich("ig8BText")}</p>
      </Card>

      <Card collapsible title={t("igErrorsTitle")}>
        <p>{rich("igErrorsIntro")}</p>
        <Reference
          head={[t("igColMessage"), t("sgColCause"), t("igColWhatToDo")]}
          rows={ERRORS.map(([message, cause, fix]) => [
            // The SDK words its errors in English, whatever language the page is in.
            <span key={message} lang="en" dir="ltr">
              {message}
            </span>,
            t(cause),
            rich(fix),
          ])}
        />
      </Card>

      <Card collapsible title={t("igSecTitle")}>
        {points("igSec1", "igSec2", "igSec3", "igSec4", "igSec5")}
        <p className="muted">{t("igSecNote")}</p>
      </Card>

      <Card collapsible title={t("igRotateTitle")}>
        {steps("igRot1", "igRot2", "igRot3", "igRot4")}
        <p className="muted">{t("igRotNote")}</p>
      </Card>

      <Card collapsible title={t("igResTitle")}>
        <ul className="plain">
          <li>{rich("igRes1", { a: link(`${REPO}/blob/master/spec/cashier.md`) })}</li>
          <li>{rich("igRes2", { a: link(`${REPO}#readme`) })}</li>
          <li>{rich("igRes3", { a: link(REPO) })}</li>
        </ul>
      </Card>
    </>
  );
}

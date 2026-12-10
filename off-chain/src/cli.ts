import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";

import { type BuiltTx, MeshWallet } from "@meshsdk/core";

import { hasBundledBlueprint } from "./blueprint.js";
import {
  claimLimit,
  demoToken,
  launchKeys,
  launchTerms,
  mintDemoToken,
  paymentKeyHash,
  type Terms,
  Vault,
  type VaultDeployment,
  vaultScripts,
  vaultSeed,
} from "./cashier.js";
import {
  type ChainProvider,
  createWalletFromEnv,
  DEPLOYMENT_FILE,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  topupOnDevnet,
  waitForTx,
  waitUntil,
} from "./node.js";

// Command-line entry point for a Cashier vault, driven by one wallet (MNEMONIC)
// that acts as the business: creator and approval key. The same wallet can act
// as a member, to try the whole flow from a terminal. Run from off-chain/:
//
//   npx tsx src/cli.ts                    status: blueprint, environment, vault
//   npx tsx src/cli.ts wallet             the wallet's address and balances
//   npx tsx src/cli.ts mint-demo <amount> mint the demo token (test networks)
//   npx tsx src/cli.ts create-vault       create a vault; safe to re-run if it stops
//   npx tsx src/cli.ts addresses          the vault's script addresses and policy ids
//   npx tsx src/cli.ts fund <amount>
//   npx tsx src/cli.ts place <points> [memberRefHex] [payoutAddress]
//   npx tsx src/cli.ts pay | skip | collect-fees | pause | unpause
//   npx tsx src/cli.ts cancel <ticketNumber>
//   npx tsx src/cli.ts propose-terms key=value ... | apply-terms
//   npx tsx src/cli.ts start-closing | cancel-closing | withdraw
//
// On a business's server the wallet is the vault's API key (CASHIER_API_KEY)
// instead: it can `place` a claim that pays out to a member's address, and
// `pay` the line. The vault itself is read from vault.json.
//
// `create-vault` and `propose-terms` take terms as key=value pairs, e.g.
// `rate=1/10 low=2500 max=25 claims=1 days=7`; anything left out keeps its
// default or current value.

const SETUP_FILE = "vault.setup.json";
const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_TERMS: Terms = {
  rateNum: 1n,
  rateDen: 10n,
  lowBalanceLevel: 2_500n,
  maxClaimAtLow: 25n,
  claimsPerCycle: 1n,
  cycleDays: 7n,
};

function parseOptions(args: string[]): Record<string, string> {
  const options: Record<string, string> = {};
  for (const arg of args) {
    const at = arg.indexOf("=");
    if (at <= 0) throw new Error(`Expected key=value, got "${arg}"`);
    options[arg.slice(0, at)] = arg.slice(at + 1);
  }
  return options;
}

function termsFrom(options: Record<string, string>, base: Terms): Terms {
  const terms = { ...base };
  if (options.rate !== undefined) {
    const [num, den] = options.rate.split("/");
    terms.rateNum = BigInt(num ?? "");
    terms.rateDen = BigInt(den ?? "1");
  }
  if (options.low !== undefined) terms.lowBalanceLevel = BigInt(options.low);
  if (options.max !== undefined) terms.maxClaimAtLow = BigInt(options.max);
  if (options.claims !== undefined) terms.claimsPerCycle = BigInt(options.claims);
  if (options.days !== undefined) terms.cycleDays = BigInt(options.days);
  return terms;
}

const showTerms = (terms: Terms) =>
  `${terms.rateDen} points = ${terms.rateNum}; claim limit ${terms.maxClaimAtLow} at a balance of ` +
  `${terms.lowBalanceLevel} or less, the same share above it; ` +
  `${terms.claimsPerCycle} claim(s) per ${terms.cycleDays} day(s)`;

type Session = {
  wallet: MeshWallet;
  provider: ChainProvider;
  chain: { provider: ChainProvider; network: Awaited<ReturnType<typeof resolveNetwork>> };
  address: string;
  keyHash: string;
  networkId: 0 | 1;
  networkName: string;
};

async function openSession(): Promise<Session | null> {
  const env = loadEnv();
  if (!env.ok) {
    console.log("To submit transactions, set the following (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
    return null;
  }
  const { wallet, provider } = await createWalletFromEnv(env.env);
  const network = await resolveNetwork(env.env, provider);
  const address = await wallet.getChangeAddress();
  return {
    wallet,
    provider,
    chain: { provider, network },
    address,
    keyHash: paymentKeyHash(address),
    networkId: env.env.networkId,
    networkName: env.env.provider.kind === "yaci" ? "local devnet" : env.env.network,
  };
}

/** Sign with the wallet, submit, and wait until the chain and the wallet show it. */
async function send(session: Session, what: string, built: BuiltTx): Promise<void> {
  await built.sign();
  await built.submit();
  process.stdout.write(`${what}: ${built.txHash} ... `);
  await waitForTx(session.provider, built.txHash, session.address);
  console.log("confirmed");
}

function requireVault(session: Session): Vault {
  const deployment = loadDeployment();
  if (deployment === null) {
    throw new Error(`No vault yet (${DEPLOYMENT_FILE} not found). Create one with: create-vault`);
  }
  return new Vault(session.chain, deployment);
}

async function balances(session: Session): Promise<{ lovelace: bigint; demo: bigint }> {
  const utxos = await session.provider.fetchAddressUTxOs(session.address);
  const sum = (unit: string) =>
    utxos
      .flatMap((u) => u.output.amount)
      .filter((a) => a.unit === unit)
      .reduce((total, a) => total + BigInt(a.quantity), 0n);
  return { lovelace: sum("lovelace"), demo: sum(demoToken().unit) };
}

function printAddresses(deployment: VaultDeployment, networkId: 0 | 1): void {
  const scripts = vaultScripts(deployment, networkId);
  console.log(`Pool (Smart Wallet) address:   ${scripts.wallet.address}`);
  console.log(`Pool NFT policy id:            ${scripts.wallet.hash}`);
  console.log(`Ticket address (cashier):      ${scripts.cashier.address}`);
  console.log(`Ticket policy id (cashier):    ${scripts.cashier.hash}`);
  console.log(`Published scripts (vault_admin): ${scripts.admin.address}`);
  console.log(`vault_admin script hash:       ${scripts.admin.hash}`);
  console.log(`Approval keys (Settings):      ${scripts.keys.address}`);
  console.log(`Approval keys NFT policy id:   ${scripts.keys.policyId}`);
  console.log(`Terms (Settings):              ${scripts.terms.address}`);
  console.log(`Terms NFT policy id:           ${scripts.terms.policyId}`);
  console.log(`Stablecoin:                    ${scripts.stableUnit}`);
}

async function printStatus(): Promise<void> {
  if (!hasBundledBlueprint()) {
    console.log("No blueprint bundled. Build the project first:  just build");
    return;
  }
  console.log("On-chain blueprint: bundled.");
  const session = await openSession();
  if (session === null) return;
  console.log(`Network: ${session.networkName}`);
  console.log(`Wallet:  ${session.address}`);

  const deployment = loadDeployment();
  if (deployment === null) {
    console.log("No vault yet. Create one with:  npx tsx src/cli.ts create-vault");
    return;
  }
  const vault = new Vault(session.chain, deployment);
  const [pool, { terms, pending }, tickets, keys] = await Promise.all([
    vault.pool(),
    vault.terms(),
    vault.tickets(),
    vault.approvalKeys(),
  ]);
  console.log("");
  console.log(`Pool balance:   ${pool.balance}  (available ${pool.available}, fees owed ${pool.state.feesOwed})`);
  console.log(`Claim limit:    ${claimLimit(pool.available, terms)} right now`);
  console.log(`Terms:          ${showTerms(terms)}`);
  if (pending) {
    console.log(`Announced:      ${showTerms(pending.terms)}`);
    console.log(`                can take effect from ${new Date(pending.applyAfter).toISOString()}`);
  }
  console.log(`Approval keys:  ${keys.join(", ")}`);
  console.log(
    `State:          ${pool.state.paused ? "paused" : "open"}` +
      (pool.state.closingSince !== null
        ? `, closing since ${new Date(Number(pool.state.closingSince)).toISOString()}`
        : ""),
  );
  console.log(`Line:           ${tickets.length} claim(s), ${pool.state.waitingTotal} waiting in total`);
  for (const { ticket } of tickets) {
    console.log(`  #${ticket.number}  ${ticket.amount}  ${ticket.status}  -> ${ticket.payout}`);
  }
}

type Setup = Partial<Pick<VaultDeployment, "keys" | "terms" | "seedUtxo">> & {
  stable?: VaultDeployment["stable"];
};

async function createVault(session: Session, options: Record<string, string>): Promise<void> {
  const saved = loadDeployment();
  if (saved !== null) {
    // The scripts were published, so only the last step can be left to do.
    const vault = new Vault(session.chain, saved);
    const exists = await vault.pool().then(
      () => true,
      () => false,
    );
    if (exists) {
      throw new Error(`${DEPLOYMENT_FILE} already describes a vault. Move it away to create another.`);
    }
    await send(session, "Create vault", await vault.create(session.wallet));
    console.log("");
    console.log(`Vault created. Its deployment is saved to ${DEPLOYMENT_FILE}.`);
    printAddresses(saved, session.networkId);
    return;
  }
  if (await topupOnDevnet(session.provider, session.address, "10000")) {
    // A small UTxO too, usable as collateral.
    await topupOnDevnet(session.provider, session.address, "10");
  }
  // Each step is saved as it lands, so a run that stops can be started again.
  const setup: Setup = existsSync(SETUP_FILE)
    ? (JSON.parse(readFileSync(SETUP_FILE, "utf-8")) as Setup)
    : {};
  const save = () => writeFileSync(SETUP_FILE, `${JSON.stringify(setup, null, 2)}\n`);

  const terms = termsFrom(options, DEFAULT_TERMS);
  const noticePeriod = Number(options.notice ?? 7 * DAY_MS);
  const token = demoToken();

  if (!setup.keys) {
    const keys = await launchKeys(session.chain, session.wallet, [session.keyHash]);
    await send(session, "Approval keys", keys.built);
    setup.keys = keys.record;
    save();
  }
  if (!setup.terms) {
    const launched = await launchTerms(session.chain, session.wallet, terms, noticePeriod);
    await send(session, "Terms", launched.built);
    setup.terms = launched.record;
    save();
  }
  if (!setup.seedUtxo) {
    const { seed, built } = await vaultSeed(session.chain, session.wallet);
    if (built !== null) await send(session, "Set aside the vault's seed", built);
    setup.seedUtxo = seed;
    save();
  }
  let deployment: VaultDeployment = {
    seedUtxo: setup.seedUtxo,
    keys: setup.keys,
    terms: setup.terms,
    stable: {
      policyId: options.stablePolicy ?? token.policyId,
      name: options.stableName ?? token.name,
    },
    creatorKeyHash: session.keyHash,
    closingPeriod: Number(options.closing ?? 90 * DAY_MS),
    // An empty FEE_ADDRESS line in the env file means "not set".
    feeAddress: options.feeAddress || (process.env.FEE_ADDRESS ?? "").trim() || session.address,
    payFeeBps: Number(options.payFeeBps ?? 100),
    placeFee: Number(options.placeFee ?? 0),
  };
  if (deployment.feeAddress === session.address) {
    console.log("Note: no fee address given (FEE_ADDRESS), so fees go to this wallet.");
  }

  const prepared = await new Vault(session.chain, deployment).prepare(session.wallet);
  await send(session, "Publish scripts", prepared.built);
  deployment = prepared.deployment;
  // From here the deployment is complete: save it before creating the vault, so
  // the published scripts are never lost track of.
  saveDeployment(deployment);
  if (existsSync(SETUP_FILE)) unlinkSync(SETUP_FILE);

  await send(session, "Create vault", await new Vault(session.chain, deployment).create(session.wallet));
  console.log("");
  console.log(`Vault created. Its deployment is saved to ${DEPLOYMENT_FILE}.`);
  printAddresses(deployment, session.networkId);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === undefined || command === "status") return printStatus();

  const session = await openSession();
  if (session === null) {
    process.exitCode = 1;
    return;
  }
  const key = session.keyHash;

  switch (command) {
    case "wallet": {
      const held = await balances(session);
      console.log(`Network:    ${session.networkName}`);
      console.log(`Address:    ${session.address}`);
      console.log(`ADA:        ${Number(held.lovelace) / 1_000_000}`);
      console.log(`Demo token: ${held.demo}`);
      return;
    }
    case "mint-demo": {
      if (session.networkId === 1) throw new Error("The demo token is for test networks only");
      await topupOnDevnet(session.provider, session.address, "100");
      const amount = BigInt(args[0] ?? "10000");
      return send(session, `Mint ${amount} demo tokens`, await mintDemoToken(session.chain, session.wallet, amount));
    }
    case "create-vault":
      return createVault(session, parseOptions(args));
    case "addresses":
      return printAddresses(requireVault(session).deployment, session.networkId);
    case "fund": {
      const amount = BigInt(args[0] ?? "");
      return send(session, `Fund ${amount}`, await requireVault(session).fund(session.wallet, amount));
    }
    case "place": {
      // The payout goes to the member's address when one is given. This wallet
      // approves the claim and pays for the transaction either way.
      const payout = args[2] ?? session.address;
      paymentKeyHash(payout);
      const placed = await requireVault(session).place(session.wallet, {
        points: BigInt(args[0] ?? ""),
        payout,
        memberRef: args[1] ?? "",
        approvalKeyHash: key,
      });
      return send(session, `Place claim #${placed.ticket.number} for ${placed.ticket.amount}`, placed.built);
    }
    case "pay": {
      const paid = await requireVault(session).pay(session.wallet, key);
      return send(session, `Pay claim #${paid.ticket.number}: ${paid.ticket.amount}`, paid.built);
    }
    case "skip": {
      const skipped = await requireVault(session).skip(session.wallet, key);
      return send(session, `Skip cancelled claim #${skipped.ticket.number}`, skipped.built);
    }
    case "cancel": {
      const number = BigInt(args[0] ?? "");
      return send(session, `Cancel claim #${number}`, await requireVault(session).cancel(session.wallet, number));
    }
    case "collect-fees":
      return send(session, "Collect fees", await requireVault(session).collectFees(session.wallet, key));
    case "pause":
    case "unpause":
      return send(
        session,
        command === "pause" ? "Pause" : "Resume",
        await requireVault(session).setPaused(session.wallet, key, command === "pause"),
      );
    case "propose-terms": {
      const vault = requireVault(session);
      const terms = termsFrom(parseOptions(args), (await vault.terms()).terms);
      const proposal = await vault.proposeTerms(session.wallet, terms);
      await send(session, "Announce new terms", proposal.built);
      console.log(`New terms: ${showTerms(terms)}`);
      console.log(`They can take effect from ${new Date(proposal.applyAfter).toISOString()} (apply-terms).`);
      return;
    }
    case "apply-terms":
      return send(session, "Apply the announced terms", await requireVault(session).applyTerms(session.wallet));
    case "start-closing": {
      const closing = await requireVault(session).startClosing(session.wallet, key);
      await send(session, "Start closing", closing.built);
      console.log(`What is left can be withdrawn from ${new Date(closing.withdrawAfter).toISOString()}.`);
      return;
    }
    case "cancel-closing":
      return send(session, "Cancel closing", await requireVault(session).cancelClosing(session.wallet, key));
    case "withdraw": {
      const vault = requireVault(session);
      const since = (await vault.pool()).state.closingSince;
      if (since !== null) {
        // On a devnet with a short closing period, wait out its last seconds.
        const from = Number(since) + vault.deployment.closingPeriod;
        if (from - Date.now() < 60_000) await waitUntil(session.provider, from);
      }
      return send(session, "Withdraw what is left", await vault.withdrawRemaining(session.wallet, key));
    }
    default:
      throw new Error(`Unknown command "${command}". See the top of src/cli.ts for the list.`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

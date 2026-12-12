import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { type BuiltTx, MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  CONTRACT_VERSION,
  demoToken,
  mintDemoToken,
  paymentKeyHash,
  startVault,
  type Terms,
  Vault,
  type VaultDeployment,
} from "./cashier.js";
import { hasBundledBlueprint } from "./blueprint.js";
import { newApiKey, openApiKey } from "./chain.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";

// End-to-end test of a Cashier vault against a real local devnet (Yaci DevKit).
// A business creates and funds a vault; a member places a claim that the
// business co-signs, and is paid in full. Then the rest of a vault's life:
// cancelling and skipping a claim, collecting fees, giving the business's
// server an API key and rotating it, pausing, changing the terms with notice,
// and closing the vault and withdrawing what is left.
//
// It is gated: it runs only when a devnet
// is available (INDEXER_URL) and the on-chain blueprint has been built, and
// skips otherwise so `just test` stays green without a devnet.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

// When set (by the end-to-end CI smoke test), a skip is a failure, but only
// once a devnet is actually live (INDEXER_URL set).
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && indexerUrl !== "" && !hasBundledBlueprint()) {
  describe("Cashier vault on a Yaci devnet", () => {
    it("must run under CARDANO_INIT_REQUIRE_DEVNET (devnet is live)", () => {
      throw new Error(
        "Devnet is live but no bundled blueprint — build the on-chain component first.",
      );
    });
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function poll<T>(fn: () => Promise<T>, ok: (v: T) => boolean, tries = 60, ms = 1000): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}

async function freshWallet(provider: YaciProvider, topups: string[]) {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  await topUp(provider, address, topups);
  return { wallet, address, words };
}

/** Fund an address from the devnet's faucet, one UTxO per amount (in ADA). */
async function topUp(provider: YaciProvider, address: string, topups: string[]) {
  for (const ada of topups) {
    // The faucet can refuse a top-up while it is busy with another: try again.
    for (let attempt = 1; ; attempt++) {
      try {
        await provider.addressTopup(address, ada);
        break;
      } catch (error) {
        if (attempt >= 5) throw error;
        await wait(3000);
      }
    }
  }
  await poll(
    () => provider.fetchAddressUTxOs(address),
    (utxos) => utxos.length >= topups.length,
  );
}

const stableOf = async (provider: YaciProvider, address: string, unit: string) =>
  (await provider.fetchAddressUTxOs(address))
    .flatMap((u) => u.output.amount)
    .filter((a) => a.unit === unit)
    .reduce((sum, a) => sum + BigInt(a.quantity), 0n);

(canRun ? describe : describe.skip)("Cashier vault on a Yaci devnet", () => {
  it("runs a vault from creation to closing", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);

    // The business: creates the vault, holds the approval key, pays out.
    const business = await freshWallet(provider, ["10", "10", "10000", "10000"]);
    // The member: places a claim with their own wallet.
    const member = await freshWallet(provider, ["10", "100"]);
    // Where protocol fees go.
    const fees = await freshWallet(provider, []);

    const network = await resolveNetwork(
      { network: "preprod", provider: { kind: "yaci", url: indexerUrl, adminUrl } },
      provider,
    );
    const chain = { provider, network };
    const businessKey = paymentKeyHash(business.address);

    /** Sign with every given wallet, submit, and wait for the transaction. */
    const send = async (built: BuiltTx, ...signers: MeshWallet[]) => {
      await built.sign(signers.length > 0 ? { signers } : undefined);
      await built.submit();
      await waitForTx(provider, built.txHash);
      return built.txHash;
    };

    // A stand-in stablecoin, minted to the business.
    const token = demoToken();
    await send(await mintDemoToken(chain, business.wallet, 10_000n));
    await poll(
      () => stableOf(provider, business.address, token.unit),
      (held) => held === 10_000n,
    );

    // 10 points buy 1 unit. With 2,500 or less in the pool the largest claim is
    // 25; above that it is the same share (1%) of the available balance.
    const terms: Terms = {
      rateNum: 1n,
      rateDen: 10n,
      lowBalanceLevel: 2_500n,
      maxClaimAtLow: 25n,
      claimsPerCycle: 1n,
      cycleDays: 7n,
    };

    // One transaction starts the vault: the two Settings instances (who
    // approves payments, and the terms) and the UTxO the vault is created
    // from. A change to the terms needs 5 seconds' notice here; 7 days in real use.
    const started = await startVault(chain, business.wallet, {
      approvalKeyHashes: [businessKey],
      terms,
      noticePeriod: 5_000,
    });
    await send(started.built);

    let deployment: VaultDeployment = {
      seedUtxo: started.seedUtxo,
      keys: started.keys,
      terms: started.terms,
      stable: { policyId: token.policyId, name: token.name },
      creatorKeyHash: businessKey,
      // 20 seconds here; 90 days in real use.
      closingPeriod: 20_000,
      feeAddress: fees.address,
      payFeeBps: 100,
      placeFee: 0,
      // No floor here, so the small fees of this run can be sent on their own.
      feeSendFloor: 0,
      contract: CONTRACT_VERSION,
    };

    // Publish the vault's scripts and register its admin, then create it.
    const prepared = await new Vault(chain, deployment).prepare(business.wallet);
    await send(prepared.built);
    deployment = prepared.deployment;
    const vault = new Vault(chain, deployment);
    await send(await vault.create(business.wallet));

    let pool = await vault.pool();
    expect(pool.balance).toBe(0n);
    expect(pool.state).toEqual({
      nextTicket: 0n,
      nextToServe: 0n,
      waitingTotal: 0n,
      feesOwed: 0n,
      paused: false,
      closingSince: null,
    });
    expect((await vault.terms()).terms).toEqual(terms);

    // Fund the pool.
    await send(await vault.fund(business.wallet, 10_000n));
    pool = await vault.pool();
    expect(pool.balance).toBe(10_000n);
    expect(pool.available).toBe(10_000n);

    // Over the limit (1% of 10,000 is 100): refused before a transaction is built.
    const claim = { payout: member.address, memberRef: "c0ffee", approvalKeyHash: businessKey };
    await expect(vault.place(member.wallet, { ...claim, points: 1_010n })).rejects.toThrow(
      /over the limit/,
    );

    // The member places a claim of 1,000 points, worth 100. The business co-signs.
    const placed = await vault.place(member.wallet, { ...claim, points: 1_000n });
    expect(placed.ticket.amount).toBe(100n);
    await send(placed.built, member.wallet, business.wallet);

    pool = await vault.pool();
    expect(pool.state.nextTicket).toBe(1n);
    expect(pool.state.waitingTotal).toBe(100n);
    expect(pool.balance).toBe(10_000n);
    expect(pool.available).toBe(9_900n);
    const line = await vault.tickets();
    expect(line.map((t) => t.ticket)).toEqual([placed.ticket]);

    // Without the business's signature the pool does not move.
    const unsigned = await vault.place(member.wallet, { ...claim, points: 500n });
    await unsigned.built.sign({ signers: [member.wallet] });
    await expect(unsigned.built.submit()).rejects.toThrow();

    // The business pays the head of the line: 100 to the member, in full.
    const paid = await vault.pay(business.wallet, businessKey);
    expect(paid.ticket).toEqual(placed.ticket);
    await send(paid.built);

    expect(await stableOf(provider, member.address, token.unit)).toBe(100n);
    pool = await vault.pool();
    expect(pool.balance).toBe(9_900n);
    expect(pool.state).toEqual({
      nextTicket: 1n,
      nextToServe: 1n,
      waitingTotal: 0n,
      // 1% of the claim, held in the pool for the protocol.
      feesOwed: 1n,
      paused: false,
      closingSince: null,
    });
    expect(await vault.tickets()).toEqual([]);

    // Nothing is left to pay.
    await expect(vault.pay(business.wallet, businessKey)).rejects.toThrow(/no claim waiting/);

    // ---- Cancel and skip. Two more claims join the line: tickets 1 and 2.
    const first = await vault.place(member.wallet, { ...claim, points: 500n });
    await send(first.built, member.wallet, business.wallet);
    const second = await vault.place(member.wallet, { ...claim, points: 300n });
    await send(second.built, member.wallet, business.wallet);
    expect((await vault.tickets()).map((t) => t.ticket.number)).toEqual([1n, 2n]);

    // Only the member can cancel their ticket.
    const notTheirs = await vault.cancel(business.wallet, 1n);
    await notTheirs.sign();
    await expect(notTheirs.submit()).rejects.toThrow();
    await send(await vault.cancel(member.wallet, 1n));
    expect((await vault.tickets()).map((t) => t.ticket.status)).toEqual(["cancelled", "waiting"]);

    // A cancelled claim is not paid. It is skipped, and the line moves up.
    await expect(vault.pay(business.wallet, businessKey)).rejects.toThrow(/cancelled/);
    await send((await vault.skip(business.wallet, businessKey)).built);
    await send((await vault.pay(business.wallet, businessKey)).built);
    expect(await stableOf(provider, member.address, token.unit)).toBe(130n);
    pool = await vault.pool();
    expect(pool.balance).toBe(9_870n);
    expect(pool.state.nextToServe).toBe(3n);
    expect(pool.state.waitingTotal).toBe(0n);

    // ---- Fees go to the fee address and nowhere else.
    await send(await vault.collectFees(business.wallet, businessKey));
    expect(await stableOf(provider, fees.address, token.unit)).toBe(1n);
    pool = await vault.pool();
    expect(pool.balance).toBe(9_869n);
    expect(pool.state.feesOwed).toBe(0n);

    // ---- The business's server. The vault gets an API key: a key made off
    // chain and named as a second approval key, next to the creator's own.
    const apiKey = newApiKey();
    const server = await openApiKey({ apiKey, networkId: 0, provider });
    const serverAddress = await server.getChangeAddress();
    const serverKey = paymentKeyHash(serverAddress);
    await topUp(provider, serverAddress, ["10", "100"]);
    /** Name the approval keys: the creator's own, and one API key. */
    const nameApiKey = async (keyHash: string) => {
      const proposal = await vault.proposeApprovalKeys(business.wallet, [businessKey, keyHash], 15_000);
      await send(proposal.built);
      await waitUntil(provider, proposal.applyAfter);
      await send(await vault.applyApprovalKeys(business.wallet));
      expect(await vault.approvalKeys()).toEqual([businessKey, keyHash]);
    };
    await nameApiKey(serverKey);

    // With the API key alone, the server places a claim for a guest who has no
    // funds and signs nothing, then pays the line.
    const guest = await freshWallet(provider, []);
    const guestClaim = { points: 200n, payout: guest.address, memberRef: "c0ffee02", approvalKeyHash: serverKey };
    const forGuest = await vault.place(server, guestClaim);
    expect(forGuest.ticket).toMatchObject({ number: 3n, amount: 20n, payout: guest.address });
    await send(forGuest.built);
    expect((await vault.tickets()).map((t) => t.ticket.payout)).toEqual([guest.address]);
    await send((await vault.pay(server, serverKey)).built);
    // The guest is paid in full, and gets the ticket's deposit with it.
    expect(await stableOf(provider, guest.address, token.unit)).toBe(20n);
    expect(await stableOf(provider, guest.address, "lovelace")).toBe(2_000_000n);
    pool = await vault.pool();
    expect(pool.balance).toBe(9_849n);
    // 1% of 20 rounds down to nothing.
    expect(pool.state.feesOwed).toBe(0n);

    // The API key cannot pause the vault: that needs the creator as well.
    await expect(send(await vault.setPaused(server, serverKey, true))).rejects.toThrow();
    expect((await vault.pool()).state.paused).toBe(false);

    // ---- Rotating the API key. A new key is named in its place, and the
    // chain stops accepting the old one. The creator's key still works: it
    // signs everything that follows.
    const nextServer = await openApiKey({ apiKey: newApiKey(), networkId: 0, provider });
    await nameApiKey(paymentKeyHash(await nextServer.getChangeAddress()));
    await expect(vault.place(server, { ...guestClaim, points: 100n })).rejects.toThrow();
    expect((await vault.pool()).state.nextTicket).toBe(4n);

    // ---- While paused, no claim can be placed.
    await send(await vault.setPaused(business.wallet, businessKey, true));
    await expect(vault.place(member.wallet, { ...claim, points: 100n })).rejects.toThrow(/paused/);
    await send(await vault.setPaused(business.wallet, businessKey, false));

    // ---- New terms are announced first and take effect after the notice period.
    const better: Terms = { ...terms, rateNum: 2n };
    const proposal = await vault.proposeTerms(business.wallet, better, 15_000);
    await send(proposal.built);
    let current = await vault.terms();
    expect(current.terms).toEqual(terms);
    expect(current.pending).toEqual({ terms: better, applyAfter: proposal.applyAfter });
    await expect(vault.applyTerms(business.wallet)).rejects.toThrow();
    await waitUntil(provider, proposal.applyAfter);
    await send(await vault.applyTerms(business.wallet));
    current = await vault.terms();
    expect(current.terms).toEqual(better);
    expect(current.pending).toBeNull();

    // ---- Closing: the business gets what is left only after the closing period.
    const closing = await vault.startClosing(business.wallet, businessKey, 15_000);
    await send(closing.built);
    expect((await vault.pool()).state.closingSince).not.toBeNull();
    await expect(vault.withdrawRemaining(business.wallet, businessKey)).rejects.toThrow(
      /closing period/,
    );
    await waitUntil(provider, closing.withdrawAfter);
    await send(await vault.withdrawRemaining(business.wallet, businessKey));
    expect((await vault.pool()).balance).toBe(0n);
    expect(await stableOf(provider, business.address, token.unit)).toBe(9_849n);
  }, 600_000);
});

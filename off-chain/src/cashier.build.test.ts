import {
  type BuiltTx,
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  toMeshUtxo,
  type UTxO,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./blueprint.js";
import {
  CONTRACT_VERSION,
  demoToken,
  mintDemoToken,
  paymentKeyHash,
  startVault,
  type Terms,
  Vault,
  type VaultDeployment,
  vaultStatus,
} from "./cashier.js";

// A vault's fees, from its first paid claim to its closing, on a chain that
// exists only in this file: a set of UTxOs that each built transaction is
// applied to. Building a transaction runs the vault's real validators over it
// (the builder evaluates scripts locally), so what builds here is what the
// contract accepts, and the two refusals below are the contract's own.
//
// It covers the rules about fees: they are sent on their own only once more
// than the vault's floor is owed, and withdrawing after closing pays whatever
// is owed in the same transaction.

const ADA = 1_000_000n;

// Three unrelated preprod wallets.
const BUSINESS =
  "addr_test1qr2ha8jjvqvtnpzg6tn26mr3430teh730jh9cwqex0a6d40ksknpvvzn2patw6hekf73pr08evsy47k6gsfhqekrcq8qq9e58g";
const MEMBER =
  "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp";
const FEES =
  "addr_test1qpcrq9lzumkzvur6e5f80r0e799lhwrwkdh5c0ujxfmve7gaunwmvk88vl86dtfdqctutus2k37sjtrjkfh2k69fgwsq5tq74u";

/** A chain made of nothing but its unspent outputs and a clock. */
class Ledger {
  private readonly utxos = new Map<string, UTxO>();
  private made = 0;
  now = 1_700_000_000_000;

  readonly chain = {
    network: "preprod",
    provider: {
      fetchProtocolParameters: async () => DEFAULT_PROTOCOL_PARAMETERS,
      fetchCostModels: async () => [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST],
      fetchAddressUTxOs: async (address: string, asset?: string) =>
        this.at(address).filter((u) => asset === undefined || u.output.amount.some((a) => a.unit === asset)),
      fetchUTxOs: async (hash: string, index?: number) =>
        [...this.utxos.values()].filter(
          (u) => u.input.txHash === hash && (index === undefined || u.input.outputIndex === index),
        ),
      get: async (path: string) => {
        if (path === "blocks/latest") return { time: Math.floor(this.now / 1000), slot: 1 };
        throw new Error(`this chain has no ${path}`);
      },
    },
  } as never;

  at(address: string): UTxO[] {
    return [...this.utxos.values()].filter((u) => u.output.address === address);
  }

  /** Give `address` one UTxO of `lovelace`. */
  give(address: string, lovelace: bigint) {
    const txHash = (++this.made).toString(16).padStart(64, "f");
    this.utxos.set(`${txHash}#0`, {
      input: { txHash, outputIndex: 0 },
      output: { address, amount: [{ unit: "lovelace", quantity: lovelace.toString() }] },
    });
  }

  /** The wallet at `address` as the builders take one: what it holds right now. */
  wallet(address: string) {
    return { changeAddress: address, utxos: this.at(address) } as never;
  }

  /** Put a built transaction on the chain: its inputs are spent, its outputs exist. */
  apply(built: BuiltTx): BuiltTx {
    for (const spent of built.inputs) this.utxos.delete(`${spent.txHash}#${spent.outputIndex}`);
    for (const made of built.outputs) {
      const utxo = toMeshUtxo(made);
      this.utxos.set(`${utxo.input.txHash}#${utxo.input.outputIndex}`, utxo);
    }
    return built;
  }

  held(address: string, unit: string): bigint {
    return this.at(address)
      .flatMap((u) => u.output.amount)
      .filter((a) => a.unit === unit)
      .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
  }
}

// 10 points buy 1 unit. With 2,500 or less available the largest claim is
// 1,000, so each paid claim of 1,000 earns the protocol a fee of 10.
const terms: Terms = {
  rateNum: 1n,
  rateDen: 10n,
  lowBalanceLevel: 2_500n,
  maxClaimAtLow: 1_000n,
  claimsPerCycle: 1n,
  cycleDays: 7n,
};

describe.skipIf(!hasBundledBlueprint())("a vault's fees, from the first paid claim to closing", () => {
  it("are sent only past the floor, and are paid in full when the vault is emptied", async () => {
    const ledger = new Ledger();
    const { chain } = ledger;
    const key = paymentKeyHash(BUSINESS);
    const token = demoToken();
    const business = () => ledger.wallet(BUSINESS);
    for (const ada of [10n, 10n, 10_000n, 10_000n]) ledger.give(BUSINESS, ada * ADA);
    for (const ada of [10n, 500n]) ledger.give(MEMBER, ada * ADA);

    ledger.apply(await mintDemoToken(chain, business(), 20_000n));
    expect(ledger.held(BUSINESS, token.unit)).toBe(20_000n);

    // ---- Create the vault, with a floor of 25: fees are sent once more than 25 is owed.
    const started = await startVault(chain, business(), { approvalKeyHashes: [key], terms, noticePeriod: 5_000 });
    ledger.apply(started.built);
    let deployment: VaultDeployment = {
      seedUtxo: started.seedUtxo,
      keys: started.keys,
      terms: started.terms,
      stable: { policyId: token.policyId, name: token.name },
      creatorKeyHash: key,
      closingPeriod: 20_000,
      feeAddress: FEES,
      payFeeBps: 100,
      placeFee: 0,
      feeSendFloor: 25,
      contract: CONTRACT_VERSION,
    };
    const prepared = await new Vault(chain, deployment).prepare(business());
    ledger.apply(prepared.built);
    deployment = prepared.deployment;
    const vault = new Vault(chain, deployment);
    ledger.apply(await vault.create(business()));
    ledger.apply(await vault.fund(business(), 10_000n));
    expect((await vault.pool()).balance).toBe(10_000n);

    /** A member's claim of 1,000 is placed and paid: 10 more is owed in fees. */
    const claim = async () => {
      const placed = await vault.place(ledger.wallet(MEMBER), {
        points: 10_000n,
        payout: MEMBER,
        memberRef: "c0ffee",
        approvalKeyHash: key,
      });
      ledger.apply(placed.built);
      ledger.apply((await vault.pay(business(), key)).built);
    };

    // ---- Two paid claims: 20 owed, under the floor.
    await claim();
    await claim();
    expect((await vault.pool()).state.feesOwed).toBe(20n);
    expect(ledger.held(MEMBER, token.unit)).toBe(2_000n);
    await expect(vault.collectFees(business(), key)).rejects.toThrow(/once more than 25 is owed/);

    // The contract refuses it too, not only this library: with the library's
    // own check out of the way, the transaction does not pass the validator.
    const unchecked = new Vault(chain, deployment);
    (unchecked as unknown as { deployment: VaultDeployment }).deployment = { ...deployment, feeSendFloor: 0 };
    const refused = await unchecked.collectFees(business(), key).then(
      () => null,
      (e: unknown) => e as { code?: string },
    );
    expect(refused?.code).toBe("EVALUATION_FAILED");

    // ---- A third: 30 owed, past the floor. All of it goes to the fee address.
    await claim();
    expect((await vault.pool()).state.feesOwed).toBe(30n);
    const sent = ledger.apply(await vault.collectFees(business(), key));
    expect(ledger.held(FEES, token.unit)).toBe(30n);
    // The payment names the pool it came from.
    expect(sent.outputs.find((o) => o.address === FEES)?.datum).toBeDefined();
    let pool = await vault.pool();
    expect(pool.state.feesOwed).toBe(0n);
    expect(pool.balance).toBe(10_000n - 3_000n - 30n);

    // ---- A fourth: 10 owed again, under the floor, when the business closes.
    await claim();
    pool = await vault.pool();
    expect(pool.state.feesOwed).toBe(10n);
    const closing = await vault.startClosing(business(), key, 15_000);
    ledger.apply(closing.built);
    await expect(vault.withdrawRemaining(business(), key)).rejects.toThrow(/closing period/);
    ledger.now = closing.withdrawAfter + 1_000;

    // Withdrawing while sending the fees to oneself is refused by the contract.
    const cheat = new Vault(chain, deployment);
    (cheat as unknown as { deployment: VaultDeployment }).deployment = { ...deployment, feeAddress: BUSINESS };
    const caught = await cheat.withdrawRemaining(business(), key).then(
      () => null,
      (e: unknown) => e as { code?: string },
    );
    expect(caught?.code).toBe("EVALUATION_FAILED");

    // ---- The real withdrawal pays the 10 owed, under the floor as it is, and
    // gives the business the rest. Nothing is left in the pool.
    const before = ledger.held(BUSINESS, token.unit);
    const left = pool.balance - 10n;
    ledger.apply(await vault.withdrawRemaining(business(), key));
    expect(ledger.held(FEES, token.unit)).toBe(40n);
    expect(ledger.held(BUSINESS, token.unit)).toBe(before + left);
    pool = await vault.pool();
    expect(pool.balance).toBe(0n);
    expect(pool.state.feesOwed).toBe(0n);
    expect(vaultStatus(pool, deployment.closingPeriod, ledger.now)).toBe("closed");
    await expect(vault.withdrawRemaining(business(), key)).rejects.toThrow(/nothing to withdraw/);
  }, 300_000);

  // Every payment a vault makes names what it is for: a payout and a refund
  // carry their ticket's reference, a placing fee its pool's. One output can
  // then never be counted for two claims, or for two vaults.
  it("tags a payout and a refund with their ticket, and a placing fee with its pool", async () => {
    const ledger = new Ledger();
    const { chain } = ledger;
    const key = paymentKeyHash(BUSINESS);
    const token = demoToken();
    const business = () => ledger.wallet(BUSINESS);
    for (const ada of [10n, 10n, 10_000n, 10_000n]) ledger.give(BUSINESS, ada * ADA);
    for (const ada of [10n, 500n]) ledger.give(MEMBER, ada * ADA);
    ledger.apply(await mintDemoToken(chain, business(), 20_000n));

    const started = await startVault(chain, business(), { approvalKeyHashes: [key], terms, noticePeriod: 5_000 });
    ledger.apply(started.built);
    const prepared = await new Vault(chain, {
      seedUtxo: started.seedUtxo,
      keys: started.keys,
      terms: started.terms,
      stable: { policyId: token.policyId, name: token.name },
      creatorKeyHash: key,
      closingPeriod: 20_000,
      feeAddress: FEES,
      payFeeBps: 100,
      placeFee: 2_000_000,
      feeSendFloor: 25,
      contract: CONTRACT_VERSION,
    }).prepare(business());
    ledger.apply(prepared.built);
    const vault = new Vault(chain, prepared.deployment);
    ledger.apply(await vault.create(business()));
    ledger.apply(await vault.fund(business(), 10_000n));

    const place = async () => {
      const placed = await vault.place(ledger.wallet(MEMBER), {
        points: 10_000n,
        payout: MEMBER,
        memberRef: "c0ffee",
        approvalKeyHash: key,
      });
      return ledger.apply(placed.built);
    };
    const tagged = (built: BuiltTx, address: string) => built.outputs.filter((o) => o.address === address && o.datum);

    // Two claims join the line; each placing pays its fee, tagged.
    const first = await place();
    expect(tagged(first, FEES)).toHaveLength(1);
    await place();
    expect(ledger.held(FEES, "lovelace")).toBe(4_000_000n);

    // The first is paid: its payout is tagged, and the member has the coin.
    const paid = ledger.apply((await vault.pay(business(), key)).built);
    expect(tagged(paid, MEMBER)).toHaveLength(1);
    expect(ledger.held(MEMBER, token.unit)).toBe(1_000n);

    // The second is cancelled by its member and skipped: its refund is tagged.
    ledger.apply(await vault.cancel(ledger.wallet(MEMBER), 1n));
    const skipped = ledger.apply((await vault.skip(business(), key)).built);
    expect(tagged(skipped, MEMBER)).toHaveLength(1);
    const { state } = await vault.pool();
    expect(state.nextToServe).toBe(2n);
    expect(state.waitingTotal).toBe(0n);
  }, 300_000);
});

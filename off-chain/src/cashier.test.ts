import { describe, expect, it } from "vitest";

import {
  CONTRACT_VERSION,
  availableBalance,
  canSendFees,
  claimAmount,
  claimLimit,
  demoToken,
  EARLIER_CONTRACT,
  feeSendFloorFor,
  fromUnits,
  isCurrentDeployment,
  payFee,
  STANDARD_UNITS,
  type Terms,
  ticketName,
  toUnits,
  unitsOf,
  vaultStatus,
  type VaultDeployment,
  type VaultState,
  vaultScripts,
} from "./cashier.js";
import { hasBundledBlueprint } from "./blueprint.js";

// Unit tests of the off-chain arithmetic and script derivation. They need no
// chain. The arithmetic mirrors on-chain/lib/cashier/rules.ak, and the cases
// here are the same as in its tests, so the two cannot drift apart unnoticed.

const terms: Terms = {
  rateNum: 1n,
  rateDen: 10n,
  lowBalanceLevel: 2_500n,
  maxClaimAtLow: 25n,
  claimsPerCycle: 1n,
  cycleDays: 7n,
};

const fresh: VaultState = {
  nextTicket: 0n,
  nextToServe: 0n,
  waitingTotal: 0n,
  feesOwed: 0n,
  paused: false,
  closingSince: null,
};

describe("claim arithmetic", () => {
  it("rounds a claim's amount down", () => {
    expect(claimAmount(259n, terms)).toBe(25n);
    expect(claimAmount(9n, terms)).toBe(0n);
  });

  it("scales the claim limit with the available balance", () => {
    expect(claimLimit(10_000n, terms)).toBe(100n);
    expect(claimLimit(5_000n, terms)).toBe(50n);
    expect(claimLimit(2_500n, terms)).toBe(25n);
  });

  it("holds the claim limit at the set figure when the balance is low", () => {
    expect(claimLimit(1_000n, terms)).toBe(25n);
    expect(claimLimit(0n, terms)).toBe(25n);
  });

  it("keeps waiting claims and owed fees out of the available balance", () => {
    expect(availableBalance(1_000n, { ...fresh, waitingTotal: 300n, feesOwed: 50n })).toBe(650n);
    expect(availableBalance(100n, { ...fresh, waitingTotal: 300n })).toBe(0n);
  });

  it("charges the pay fee in hundredths of a percent, rounded down", () => {
    expect(payFee(25n, 100)).toBe(0n);
    expect(payFee(250n, 100)).toBe(2n);
    expect(payFee(10_000n, 100)).toBe(100n);
  });
});

describe("vault status", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const closing = { ...fresh, closingSince: 1_000n };

  it("is open or paused until closing starts", () => {
    expect(vaultStatus({ balance: 500n, state: fresh }, DAY, 0)).toBe("open");
    expect(vaultStatus({ balance: 500n, state: { ...fresh, paused: true } }, DAY, 0)).toBe("paused");
  });

  it("is closing while the period runs, and while funds are left after it", () => {
    expect(vaultStatus({ balance: 0n, state: closing }, DAY, 1_000 + DAY - 1)).toBe("closing");
    expect(vaultStatus({ balance: 500n, state: closing }, DAY, 1_000 + DAY)).toBe("closing");
    expect(vaultStatus({ balance: 500n, state: { ...closing, paused: true } }, DAY, 2_000)).toBe("closing");
  });

  it("is closed once the period has ended and nothing is left, owed fees included", () => {
    expect(vaultStatus({ balance: 0n, state: closing }, DAY, 1_000 + DAY)).toBe("closed");
    // Fees still owed keep it closing: they are paid with the last withdrawal.
    expect(vaultStatus({ balance: 7n, state: { ...closing, feesOwed: 7n } }, DAY, 1_000 + DAY)).toBe("closing");
    expect(vaultStatus({ balance: 8n, state: { ...closing, feesOwed: 7n } }, DAY, 1_000 + DAY)).toBe("closing");
  });
});

describe("units", () => {
  it("read a typed number in smallest units, and write it back", () => {
    expect(toUnits("1.5", 6)).toBe(1_500_000n);
    expect(toUnits("10", 2)).toBe(1_000n);
    expect(toUnits(" 0.000001 ", 6)).toBe(1n);
    expect(toUnits("25.", 6)).toBe(25_000_000n);
    expect(toUnits(".15", 6)).toBe(150_000n);
    expect(toUnits("7", 0)).toBe(7n);
    expect(fromUnits(1_500_000n, 6)).toBe("1.5");
    expect(fromUnits(1n, 6)).toBe("0.000001");
    expect(fromUnits(2_500_000_000n, 6)).toBe("2500");
    expect(fromUnits(1_050n, 2)).toBe("10.5");
    expect(fromUnits(7n, 0)).toBe("7");
  });

  it("refuse what would have to be rounded, and what is not a number", () => {
    expect(toUnits("0.0000001", 6)).toBeNull();
    expect(toUnits("1.5", 0)).toBeNull();
    expect(toUnits("1,000", 6)).toBeNull();
    expect(toUnits("-1", 6)).toBeNull();
    expect(toUnits("", 6)).toBeNull();
    expect(toUnits(".", 6)).toBeNull();
  });

  it("make rounding a claim down cost less than a millionth of a coin", () => {
    const { stableDecimals, pointDecimals } = STANDARD_UNITS;
    // 10 points are worth 1 coin.
    const rate = { rateNum: toUnits("1", stableDecimals)!, rateDen: toUnits("10", pointDecimals)! };
    const worth = (points: string) =>
      fromUnits(claimAmount(toUnits(points, pointDecimals)!, { ...terms, ...rate }), stableDecimals);
    expect(worth("15")).toBe("1.5");
    expect(worth("9")).toBe("0.9");
    expect(worth("0.01")).toBe("0.001");
    // 3 points are worth 1 coin: a third of a coin is rounded down at the sixth place.
    const thirds = { ...terms, rateNum: toUnits("1", stableDecimals)!, rateDen: toUnits("3", pointDecimals)! };
    expect(fromUnits(claimAmount(toUnits("1", pointDecimals)!, thirds), stableDecimals)).toBe("0.333333");
  });

  it("count whole coins and whole points for a vault recorded without units", () => {
    expect(unitsOf({})).toEqual({ stableDecimals: 0, pointDecimals: 0 });
    expect(unitsOf({ units: STANDARD_UNITS })).toEqual({ stableDecimals: 6, pointDecimals: 2 });
  });
});

describe("ticket names", () => {
  it("are 8 bytes, big-endian, so they sort in ticket order", () => {
    expect(ticketName(0n)).toBe("0000000000000000");
    expect(ticketName(1n)).toBe("0000000000000001");
    expect(ticketName(256n)).toBe("0000000000000100");
  });
});

const deployment: VaultDeployment = {
  seedUtxo: { txHash: "aa".repeat(32), outputIndex: 0 },
  keys: {
    seedUtxo: { txHash: "bb".repeat(32), outputIndex: 0 },
    authKeyHash: "11".repeat(28),
    applyDelay: 0,
  },
  terms: {
    seedUtxo: { txHash: "cc".repeat(32), outputIndex: 1 },
    authKeyHash: "11".repeat(28),
    applyDelay: 7 * 24 * 60 * 60 * 1000,
  },
  stable: { policyId: demoToken().policyId, name: demoToken().name },
  creatorKeyHash: "11".repeat(28),
  closingPeriod: 90 * 24 * 60 * 60 * 1000,
  feeAddress: "addr_test1vqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqd9tg5t",
  payFeeBps: 100,
  placeFee: 0,
  feeSendFloor: 25_000_000,
  contract: CONTRACT_VERSION,
};

(hasBundledBlueprint() ? describe : describe.skip)("vault scripts", () => {
  it("are the same every time for the same deployment", () => {
    expect(vaultScripts(deployment, 0)).toEqual(vaultScripts(deployment, 0));
  });

  it("differ between vaults, so vaults cannot touch each other", () => {
    const a = vaultScripts(deployment, 0);
    const b = vaultScripts({ ...deployment, seedUtxo: { ...deployment.seedUtxo, outputIndex: 1 } }, 0);
    expect(b.admin.hash).not.toBe(a.admin.hash);
    expect(b.wallet.hash).not.toBe(a.wallet.hash);
    expect(b.cashier.hash).not.toBe(a.cashier.hash);
  });

  it("change with any fixed term, so a vault cannot be passed off with other terms", () => {
    const a = vaultScripts(deployment, 0);
    for (const changed of [
      { ...deployment, payFeeBps: 200 },
      { ...deployment, placeFee: 1_000_000 },
      { ...deployment, feeSendFloor: 0 },
      { ...deployment, closingPeriod: 1 },
      { ...deployment, creatorKeyHash: "22".repeat(28) },
    ]) {
      expect(vaultScripts(changed, 0).cashier.hash).not.toBe(a.cashier.hash);
    }
  });

  it("are not derived for a vault made before the fee floor existed", () => {
    const { feeSendFloor: _, ...earlier } = deployment;
    expect(isCurrentDeployment(earlier)).toBe(false);
    expect(() => vaultScripts(earlier as VaultDeployment, 0)).toThrow(EARLIER_CONTRACT);
  });

  it("are not derived for a vault made for an earlier version of the contract", () => {
    // A vault made before versions were recorded, and one made for version 1.
    const { contract: _, ...unversioned } = deployment;
    for (const earlier of [unversioned, { ...deployment, contract: CONTRACT_VERSION - 1 }]) {
      expect(isCurrentDeployment(earlier)).toBe(false);
      expect(() => vaultScripts(earlier as VaultDeployment, 0)).toThrow(EARLIER_CONTRACT);
    }
    expect(isCurrentDeployment(deployment)).toBe(true);
  });

  it("use the script's hash as the ticket policy and the pool's NFT policy", () => {
    const scripts = vaultScripts(deployment, 0);
    expect(scripts.wallet.unit.startsWith(scripts.wallet.hash)).toBe(true);
    expect(scripts.cashier.hash).toMatch(/^[0-9a-f]{56}$/);
    expect(scripts.stableUnit).toBe(demoToken().unit);
  });
});

describe("sending the fees owed", () => {
  const floor = { feeSendFloor: feeSendFloorFor(6) };

  it("has a floor of 25 whole stablecoins", () => {
    expect(feeSendFloorFor(6)).toBe(25_000_000);
    expect(feeSendFloorFor(0)).toBe(25);
  });

  it("is possible only once more than the floor is owed", () => {
    expect(canSendFees(0n, floor)).toBe(false);
    expect(canSendFees(24_999_999n, floor)).toBe(false);
    expect(canSendFees(25_000_000n, floor)).toBe(false);
    expect(canSendFees(25_000_001n, floor)).toBe(true);
  });

  it("with no floor, needs only that something is owed", () => {
    expect(canSendFees(0n, { feeSendFloor: 0 })).toBe(false);
    expect(canSendFees(1n, { feeSendFloor: 0 })).toBe(true);
  });
});

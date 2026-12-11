// What Auto fill does next, worked out from one reading of the vault.
//
// The queue comes first: a cancelled claim at its head is removed, a waiting
// one is paid when the vault can cover it. Only when no claim can be dealt
// with are the fees owed sent on, and only once they have built up to a floor:
// every sending costs the key's wallet a network fee and the ADA that must
// travel with the stablecoin.

export type AutoJob = "pay" | "skip" | "fees" | null;

export type AutoReading = {
  /** The claim at the head of the queue: its number, whether it still waits, and what paying it takes. */
  head: { number: bigint; waiting: boolean; cost: bigint } | null;
  /** The last claim number Auto fill dealt with. A reading that still shows it is out of date. */
  handled: bigint;
  /** Stablecoin in the vault, and the part of it owed as fees. */
  balance: bigint;
  feesOwed: bigint;
  /** Fees are sent once this much is owed. */
  feesFloor: bigint;
  /** Whether the fees were already sent from this very state of the vault. */
  feesSent: boolean;
};

export function nextAutoJob(r: AutoReading): AutoJob {
  if (r.head !== null) {
    if (r.head.number <= r.handled) return null;
    if (!r.head.waiting) return "skip";
    if (r.head.cost <= r.balance - r.feesOwed) return "pay";
  }
  if (r.feesSent || r.feesOwed <= 0n || r.feesOwed < r.feesFloor) return null;
  return "fees";
}

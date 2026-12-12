import { payFee, type Ticket } from "cashier-off-chain";

// A vault's claims queue as the business reads it: every claim in line, in
// the order it is paid, with what it costs and whether the vault can pay it
// now.

export type QueueLine = {
  ticket: Ticket;
  /** The service fee the vault pays on top of the claim. */
  fee: bigint;
  /**
   * - `next`: at the front of the line, and the vault can pay it now.
   * - `funded`: the vault holds enough for it once the claims ahead are paid.
   * - `short`: the vault cannot pay it, or a claim ahead of it, in full yet.
   * - `cancelled`: cancelled by its member; it is removed, not paid.
   */
  state: "next" | "funded" | "short" | "cancelled";
};

export type Queue = {
  lines: QueueLine[];
  /** The claims still to be paid: their number, and what they come to, fees aside. */
  pending: number;
  pendingTotal: bigint;
  /** The fees the vault pays on those claims. */
  pendingFees: bigint;
  /** How many of them the vault can pay now, one after another. */
  payable: number;
};

/**
 * Read the queue. `tickets` are in the order they are paid, and `funds` is
 * what the vault holds to pay claims with: its balance, less the fees it owes.
 *
 * Claims are paid strictly in order and each in full, so once one cannot be
 * paid, none behind it can either, however small.
 */
export function readQueue(tickets: readonly Ticket[], funds: bigint, payFeeBps: number): Queue {
  let left = funds;
  let blocked = false;
  const queue: Queue = { lines: [], pending: 0, pendingTotal: 0n, pendingFees: 0n, payable: 0 };
  tickets.forEach((ticket, i) => {
    const fee = payFee(ticket.amount, payFeeBps);
    if (ticket.status !== "waiting") {
      queue.lines.push({ ticket, fee: 0n, state: "cancelled" });
      return;
    }
    queue.pending += 1;
    queue.pendingTotal += ticket.amount;
    queue.pendingFees += fee;
    const cost = ticket.amount + fee;
    if (blocked || cost > left) {
      blocked = true;
      queue.lines.push({ ticket, fee, state: "short" });
      return;
    }
    left -= cost;
    queue.payable += 1;
    queue.lines.push({ ticket, fee, state: i === 0 ? "next" : "funded" });
  });
  return queue;
}

/**
 * Why the next claim cannot be paid by hand right now, or null when it can.
 * It can when claims are filled by hand, a claim is at the front of the
 * line, and the vault holds enough to pay it in full.
 */
export function whyNotPayNext(queue: Queue, auto: boolean): string | null {
  const head = queue.lines[0];
  if (head === undefined) return "no claims are pending";
  if (auto) return "Claim Fills is set to Auto: switch it to Manual to pay by hand";
  if (head.state === "cancelled") return `claim #${head.ticket.number} was cancelled: remove it first`;
  if (head.state === "short") return "the vault cannot pay the next claim in full yet: fund it first";
  return null;
}

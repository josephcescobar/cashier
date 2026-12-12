import type { Ticket } from "cashier-off-chain";
import { describe, expect, it } from "vitest";

import { readQueue, whyNotPayNext } from "./queue";

const USD = 1_000_000n;

const claim = (number: number, dollars: number, status: Ticket["status"] = "waiting"): Ticket => ({
  number: BigInt(number),
  payout: "addr_test1…",
  amount: BigInt(dollars) * USD,
  points: BigInt(dollars) * 1000n,
  memberRef: "",
  status,
});

describe("the claims queue", () => {
  it("lists every claim in order, with its fee", () => {
    const queue = readQueue([claim(4, 100), claim(5, 50)], 1_000n * USD, 100);
    expect(queue.lines.map((l) => l.ticket.number)).toEqual([4n, 5n]);
    expect(queue.lines.map((l) => l.fee)).toEqual([1n * USD, USD / 2n]);
    expect(queue.pending).toBe(2);
    expect(queue.pendingTotal).toBe(150n * USD);
    expect(queue.pendingFees).toBe(1_500_000n);
  });

  it("marks the front claim next, and the ones the vault can pay after it funded", () => {
    const queue = readQueue([claim(1, 100), claim(2, 100), claim(3, 100)], 250n * USD, 0);
    expect(queue.lines.map((l) => l.state)).toEqual(["next", "funded", "short"]);
    expect(queue.payable).toBe(2);
  });

  it("counts the fee toward what a claim costs the vault", () => {
    // 100 and its 1% fee is 101: 100.5 does not cover it.
    expect(readQueue([claim(1, 100)], 100_500_000n, 100).lines[0]!.state).toBe("short");
    expect(readQueue([claim(1, 100)], 101n * USD, 100).lines[0]!.state).toBe("next");
  });

  it("holds back every claim behind one the vault cannot pay, however small", () => {
    const queue = readQueue([claim(1, 500), claim(2, 1)], 100n * USD, 0);
    expect(queue.lines.map((l) => l.state)).toEqual(["short", "short"]);
    expect(queue.payable).toBe(0);
  });

  it("leaves cancelled claims out of what is pending, and never marks one next", () => {
    const queue = readQueue([claim(1, 100, "cancelled"), claim(2, 100)], 1_000n * USD, 100);
    expect(queue.lines.map((l) => l.state)).toEqual(["cancelled", "funded"]);
    expect(queue.pending).toBe(1);
    expect(queue.pendingTotal).toBe(100n * USD);
    expect(queue.lines[0]!.fee).toBe(0n);
  });
});

describe("paying the next claim by hand", () => {
  const funded = readQueue([claim(1, 100)], 1_000n * USD, 0);

  it("is possible when fills are manual and the vault can pay the front claim", () => {
    expect(whyNotPayNext(funded, false)).toBeNull();
  });

  it("is not while Auto fill is on", () => {
    expect(whyNotPayNext(funded, true)).toContain("Auto");
  });

  it("is not with nobody in line", () => {
    expect(whyNotPayNext(readQueue([], 1_000n * USD, 0), false)).toBe("no claims are pending");
  });

  it("is not while the vault is short of the front claim", () => {
    expect(whyNotPayNext(readQueue([claim(1, 100)], 99n * USD, 0), false)).toContain("fund it first");
  });

  it("is not while a cancelled claim is at the front", () => {
    const queue = readQueue([claim(7, 100, "cancelled"), claim(8, 100)], 1_000n * USD, 0);
    expect(whyNotPayNext(queue, false)).toBe("claim #7 was cancelled: remove it first");
  });
});

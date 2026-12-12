import { describe, expect, it } from "vitest";
import { nextAutoJob, type AutoReading } from "./autofill";

const reading = (over: Partial<AutoReading>): AutoReading => ({
  head: null,
  handled: -1n,
  balance: 1_000n,
  feesOwed: 0n,
  feesFloor: 10n,
  feesSent: false,
  ...over,
});
const claim = (number: bigint, cost = 101n, waiting = true) => ({ number, waiting, cost });

describe("nextAutoJob", () => {
  it("does nothing with an empty queue and no fees owed", () => {
    expect(nextAutoJob(reading({}))).toBe(null);
  });

  it("pays a waiting claim the vault can cover", () => {
    expect(nextAutoJob(reading({ head: claim(0n) }))).toBe("pay");
  });

  it("removes a cancelled claim at the head", () => {
    expect(nextAutoJob(reading({ head: claim(0n, 101n, false), balance: 0n }))).toBe("skip");
  });

  it("puts the queue before the fees", () => {
    expect(nextAutoJob(reading({ head: claim(0n), feesOwed: 50n }))).toBe("pay");
  });

  it("counts fees owed as not there to pay claims with", () => {
    expect(nextAutoJob(reading({ head: claim(0n, 101n), balance: 110n, feesOwed: 5n }))).toBe("pay");
    expect(nextAutoJob(reading({ head: claim(0n, 101n), balance: 110n, feesOwed: 9n }))).toBe("pay");
    expect(nextAutoJob(reading({ head: claim(0n, 101n), balance: 105n, feesOwed: 5n }))).toBe(null);
  });

  it("sends the fees once the queue is clear and more than the floor is owed", () => {
    expect(nextAutoJob(reading({ feesOwed: 9n }))).toBe(null);
    expect(nextAutoJob(reading({ feesOwed: 10n }))).toBe(null);
    expect(nextAutoJob(reading({ feesOwed: 11n }))).toBe("fees");
  });

  it("sends the fees while a claim waits for the vault to be funded", () => {
    expect(nextAutoJob(reading({ head: claim(0n, 101n), balance: 60n, feesOwed: 20n }))).toBe("fees");
  });

  it("does not send the same fees twice", () => {
    expect(nextAutoJob(reading({ feesOwed: 11n, feesSent: true }))).toBe(null);
  });

  it("waits out a reading that still shows a claim already dealt with", () => {
    expect(nextAutoJob(reading({ head: claim(3n), handled: 3n, feesOwed: 50n }))).toBe(null);
  });
});

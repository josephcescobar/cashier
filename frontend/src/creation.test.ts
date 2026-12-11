import { describe, expect, it } from "vitest";

import { CREATION_STEPS, creationProgress, stepsDone } from "./creation";

describe("vault creation progress", () => {
  it("counts finished steps from what a creation has saved", () => {
    expect(stepsDone(null)).toBe(0);
    expect(stepsDone({})).toBe(0);
    expect(stepsDone({ keys: {}, terms: {}, seedUtxo: {} })).toBe(1);
    expect(stepsDone({ keys: {}, terms: {}, seedUtxo: {}, deployment: {} })).toBe(2);
  });

  it("keeps the first step open while a creation begun earlier holds only part of it", () => {
    expect(stepsDone({ keys: {} })).toBe(0);
    expect(stepsDone({ keys: {}, terms: {} })).toBe(0);
  });

  it("marks the first unfinished step as next when nothing is running", () => {
    expect(creationProgress(0, null)).toEqual({ states: ["next", "later", "later"], fraction: 0 });
    expect(creationProgress(1, null).states).toEqual(["done", "next", "later"]);
  });

  it("marks the running step as active and moves the bar within it", () => {
    const signing = creationProgress(1, { step: 1, phase: "sign" });
    expect(signing.states).toEqual(["done", "active", "later"]);
    const confirming = creationProgress(1, { step: 1, phase: "confirm" });
    expect(confirming.fraction).toBeGreaterThan(signing.fraction);
    expect(confirming.fraction).toBeLessThan(2 / CREATION_STEPS.length);
  });

  it("never runs past the end", () => {
    const last = CREATION_STEPS.length - 1;
    expect(creationProgress(last, { step: last, phase: "confirm" }).fraction).toBeLessThan(1);
    expect(creationProgress(CREATION_STEPS.length, null).fraction).toBe(1);
  });
});

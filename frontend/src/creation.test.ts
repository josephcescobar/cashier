import { describe, expect, it } from "vitest";

import { CREATION_STEPS, creationProgress, stepsDone } from "./creation";

describe("vault creation progress", () => {
  it("counts finished steps from what a creation has saved", () => {
    expect(stepsDone(null)).toBe(0);
    expect(stepsDone({})).toBe(0);
    expect(stepsDone({ keys: {} })).toBe(1);
    expect(stepsDone({ keys: {}, terms: {} })).toBe(2);
    expect(stepsDone({ keys: {}, terms: {}, deployment: {} })).toBe(3);
  });

  it("marks the first unfinished step as next when nothing is running", () => {
    expect(creationProgress(0, null)).toEqual({ states: ["next", "later", "later", "later"], fraction: 0 });
    expect(creationProgress(2, null)).toEqual({ states: ["done", "done", "next", "later"], fraction: 0.5 });
  });

  it("marks the running step as active and moves the bar within it", () => {
    const signing = creationProgress(1, { step: 1, phase: "sign" });
    expect(signing.states).toEqual(["done", "active", "later", "later"]);
    const confirming = creationProgress(1, { step: 1, phase: "confirm" });
    expect(confirming.fraction).toBeGreaterThan(signing.fraction);
    expect(confirming.fraction).toBeLessThan(2 / CREATION_STEPS.length);
  });

  it("never runs past the end", () => {
    expect(creationProgress(3, { step: 3, phase: "confirm" }).fraction).toBeLessThan(1);
    expect(creationProgress(4, null).fraction).toBe(1);
  });
});

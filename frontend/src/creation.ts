// Creating a vault takes three transactions, each signed in the creator's
// wallet. This is what each one does, and how far along a creation is.

import type { Key } from "./i18n/en";

/** What a transaction is waiting on. */
export type Phase = "prepare" | "sign" | "submit" | "confirm";

/** The step in hand, and what it is waiting on. */
export type Stage = { step: number; phase: Phase; note?: string };

/** Each step's name and what it does, as the names of the page's lines for them. */
export const CREATION_STEPS: readonly { title: Key; what: Key }[] = [
  { title: "cvStep1", what: "cvStep1What" },
  { title: "cvStep2", what: "cvStep2What" },
  { title: "cvStep3", what: "cvStep3What" },
];

export const PHASE_TEXT: Record<Phase, Key> = {
  prepare: "cvPhasePrepare",
  sign: "cvPhaseSign",
  submit: "cvPhaseSubmit",
  confirm: "cvPhaseConfirm",
};

/** How much of a step is behind it at each phase, for the bar. */
const PHASE_PART: Record<Phase, number> = { prepare: 0.1, sign: 0.3, submit: 0.6, confirm: 0.8 };

/**
 * How many steps a creation has finished, from what it has saved. The first
 * step is done once the approval key, the terms and the seed are all in place:
 * a creation begun when those were separate transactions may hold only some.
 */
export function stepsDone(
  setup: { keys?: unknown; terms?: unknown; seedUtxo?: unknown; deployment?: unknown } | null,
): number {
  if (!setup?.keys || !setup.terms || !setup.seedUtxo) return 0;
  return setup.deployment ? 2 : 1;
}

export type StepState = "done" | "active" | "next" | "later";

/**
 * Each step's state and the share of the whole that is done. A step is
 * `active` while it runs; with nothing running, the first unfinished step is
 * `next`.
 */
export function creationProgress(done: number, stage: Stage | null): { states: StepState[]; fraction: number } {
  const at = stage === null ? done : Math.max(done, stage.step);
  const states = CREATION_STEPS.map((_, i): StepState =>
    i < at ? "done" : i > at ? "later" : stage === null ? "next" : "active",
  );
  const part = stage === null ? 0 : PHASE_PART[stage.phase];
  return { states, fraction: Math.min(1, (at + part) / CREATION_STEPS.length) };
}

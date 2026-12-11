// Creating a vault takes several transactions, each signed in the creator's
// wallet. This is what each one does, and how far along a creation is.

/** What a transaction is waiting on. */
export type Phase = "prepare" | "sign" | "submit" | "confirm";

/** The step in hand, and what it is waiting on. */
export type Stage = { step: number; phase: Phase; note?: string };

export const CREATION_STEPS = [
  {
    title: "Record your approval key",
    what: "Names your wallet as the one that approves every claim and payment.",
  },
  {
    title: "Record the terms",
    what: "Puts the vault's terms on chain, where members can read them.",
  },
  {
    title: "Publish the vault's rules",
    what: "Puts the rules the vault must follow on chain. Your wallet may ask twice here: once to set aside a little ADA the vault is created from.",
  },
  {
    title: "Create the vault",
    what: "Opens the vault under those rules. After this it can be funded.",
  },
] as const;

export const PHASE_TEXT: Record<Phase, string> = {
  prepare: "preparing the transaction",
  sign: "waiting for your signature, in your wallet",
  submit: "sending",
  confirm: "waiting for the chain to confirm",
};

/** How much of a step is behind it at each phase, for the bar. */
const PHASE_PART: Record<Phase, number> = { prepare: 0.1, sign: 0.3, submit: 0.6, confirm: 0.8 };

/** How many steps a creation has finished, from what it has saved. */
export function stepsDone(setup: { keys?: unknown; terms?: unknown; deployment?: unknown } | null): number {
  if (!setup?.keys) return 0;
  if (!setup.terms) return 1;
  return setup.deployment ? 3 : 2;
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

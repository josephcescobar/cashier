// Creating a vault takes three transactions, each signed in the creator's
// wallet. This is what each one does, and how far along a creation is.

/** What a transaction is waiting on. */
export type Phase = "prepare" | "sign" | "submit" | "confirm";

/** The step in hand, and what it is waiting on. */
export type Stage = { step: number; phase: Phase; note?: string };

export const CREATION_STEPS = [
  {
    title: "Record your approval key and the terms",
    what: "Names your wallet as the one that approves every claim and payment, puts the vault's terms on chain where members can read them, and sets aside a little tADA the vault is created from.",
  },
  {
    title: "Publish the vault's rules",
    what: "Puts the rules the vault must follow on chain.",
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

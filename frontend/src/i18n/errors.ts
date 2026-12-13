import { en, type Key } from "./en";

// A wallet, the page itself and the off-chain library say what went wrong in
// English. The messages a visitor is likely to meet have a line in every
// language: `KNOWN` names them, and a message is recognised by its English
// line, word for word, with whatever stands where the line has a `{word}`.
// A message that is not known is shown as it came.

/** The messages the page has words for, by the name of their line. */
const KNOWN: Key[] = [
  // The page's own.
  "erNoChain",
  "erOpenVault",
  "csNotKey",
  "erKeyOtherVault",
  "erKeyNotApproval",
  "erWalletMissing",
  "erWalletMainnet",
  "erWalletAccount",
  // The Delegation Desk's.
  "erHotEnter",
  "erNotAddress",
  "erMainNetwork",
  "erTestNetwork",
  "erInvalidAddress",
  "erScriptStake",
  "erNoStake",
  "erNotWallet",
  "erOwnStake",
  "erChooseOne",
  "erChooseMost",
  "erAdaNotDelegated",
  "erNothingBack",
  "erMintCount",
  "erNoUtxos",
  "erNotConfirmed",
  // The Cash Out Desk's.
  "erVaultPaused",
  "erOverLimit",
  "erTooSmall",
  "erNoneWaiting",
  "erHeadCancelled",
  "erHeadWaiting",
  "erCannotPay",
  "erAlreadyClosing",
  "erNotClosing",
  "erNothingWithdraw",
  "erNoFees",
  "erNoChange",
  "erChangeNotYet",
  "erClosingNotEnded",
  "erFeesFloor",
  "erNotCashierKey",
  "erKeyNoVault",
  "erKeyNotRecorded",
  "erKeyRotated",
  // The OTC Desk's.
  "erOfferMin",
  "erBothSides",
  "erOfferClosed",
  "erOfferExpired",
  "erOfferPrivate",
  "erOfferNoWitness",
  "erOfferNeedsWitness",
  "erWitnessFees",
  "erExpiryPast",
  "erNotUnderReview",
  "erReviewClosed",
  "erReviewOpen",
  "erQuoteAmount",
  "erRequestWeek",
  "erRequestExpired",
  "erRequestWallet",
  "erAmountPositive",
];

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Each known message as a pattern, with the names of the words it carries. */
const PATTERNS = KNOWN.map((key) => {
  const names: string[] = [];
  // A line that names another line (`{=name}`) is matched with that line in it.
  const line = en[key].replace(/\{=(\w+)\}/g, (whole, name: string) => (name in en ? en[name as Key] : whole));
  const source = line
    .split(/\{(\w+)\}/)
    .map((part, i) => (i % 2 === 1 ? (names.push(part), "(.+?)") : literal(part)))
    .join("");
  return { key, names, pattern: new RegExp(`^${source}$`) };
});

function known(message: string): { key: Key; words: Record<string, string> } | null {
  for (const { key, names, pattern } of PATTERNS) {
    const found = pattern.exec(message);
    if (found) return { key, words: Object.fromEntries(names.map((name, i) => [name, found[i + 1]!])) };
  }
  return null;
}

/**
 * A message in the page's language, where the page has words for it. A
 * message that begins by saying where it came from ("reading the payer
 * wallet failed: ...") keeps that beginning as it is.
 */
export function inPageWords(message: string, t: (key: Key, words?: Record<string, string>) => string): string {
  let start = 0;
  for (;;) {
    const found = known(message.slice(start));
    if (found) return message.slice(0, start) + t(found.key, found.words);
    const next = message.indexOf(": ", start);
    if (next === -1) return message;
    start = next + 2;
  }
}

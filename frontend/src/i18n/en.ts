// The page's words in English, by name. This is the list every other language
// is translated from, and what a name falls back to. A `{word}` in braces is
// filled in when the line is shown, and stays as it is in every translation.
//
// Only what has been translated is here: the header, the front page, each
// desk's tabs and the footer. The inside of a desk is still written in its
// own files, in English.

export const en = {
  language: "Language",
  home: "Back to all desks",
  hero: "Trade, Cash Out or Delegate",

  deskOtc: "OTC Desk",
  deskCashOut: "Cash Out Desk",
  deskDelegation: "Delegation Desk",
  learn: "Learn About",
  taglineOtc: "block trades of tADA and stablecoins, settled on chain",
  taglineCashOut: "your dollar backed points cash out solution",
  taglineDelegation: "cold storage assets, hot wallet utility",
  taglineLearn: "how the platform and each of its desks work",

  allDesks: "All desks",
  englishOnly: "This page is in English for now. More languages are on the way.",
  connecting: "Connecting to {network}…",
  dismiss: "Dismiss",
  doneSession: "Done in this session",

  prototype: "A prototype for test networks. It has not been audited: do not use it with anything of value.",
  terms: "Terms",
  privacy: "Privacy",

  liveOn: "Live on {network}",
  otcBlurb: "Trade tADA for stables, Stables for tADA, or stable for Stable with minimum fees and maximum security.",
  cashOutBlurb:
    "Collateralize your platform's XP points with stable coins. A business funds a vault, and members cash out their points from it. Secured by Cardano.",
  delegationBlurb:
    "Keep your assets in cold storage while a hot wallet counts as their holder for token-gated access, snapshots and airdrops. The assets never leave your cold wallet's control.",
  openOtc: "Open OTC Desk",
  openCashOut: "Open Cash Out Desk",
  openDelegation: "Open Delegation Desk",
  workingWith: "Working with:",

  sections: "Sections",
  tabVaults: "My Vaults",
  tabVaultsNote: "Active and vault history",
  tabCreate: "Create Vaults",
  tabCreateNote: "Create a new vault",
  tabLearnNote: "all information about our services",

  whatToTrade: "What to trade",
  tabQuote: "Request a Quote",
  tabQuoteNote: "Ask market makers for a price",
  tabBook: "Global Orderbook",
  tabBookNote: "Every open order, largest first",
  tabAdaToStable: "tADA to Stable",
  tabAdaToStableNote: "Sell tADA for a stablecoin",
  tabStableToAda: "Stable to tADA",
  tabStableToAdaNote: "Sell a stablecoin for tADA",
  tabStableToStable: "Stable to Stable",
  tabStableToStableNote: "Swap between stablecoins",

  tabDelegated: "My Delegated Assets",
  tabDelegatedNote: "See and manage the assets you have delegated.",
  tabDelegationLearnNote: "Learn how it works and the benefits of delegating assets from cold to hot wallets.",
} as const;

export type Key = keyof typeof en;

/** A language's words: every name the English list has, and no other. */
export type Messages = Record<Key, string>;

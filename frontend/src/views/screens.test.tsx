import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { LanguageProvider, loadMessages } from "../i18n";
import { LANGUAGES } from "../i18n/languages";
import { BusinessView, CreationSteps } from "./BusinessView";
import { ClaimSimulator } from "./ClaimSimulator";
import { DemoRewards } from "./DemoRewards";
import { IntegrationGuide } from "./IntegrationGuide";
import { SetupGuide } from "./SetupGuide";
import { VaultView } from "./VaultView";

// The Cash Out Desk's screens, in every language. The page's own test browser
// has no vault to open, so this is where an open vault's details and controls
// and the creation of a vault are rendered: with an app that is made up here,
// and nothing read from a chain.

const KEY = "a1".repeat(28);
const API_KEY = "b2".repeat(28);
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 12, 12);

const fake = vi.hoisted(() => ({ app: {} as Record<string, unknown>, open: false, setup: null as unknown, nulls: [] as unknown[] }));
vi.mock("../app", () => ({ useApp: () => fake.app }));
vi.mock("../storage", async (original) => ({ ...(await original<typeof import("../storage")>()), loadSetup: () => fake.setup }));
// Most of the screen is behind a heading that opens it. With `fake.open`,
// everything that starts closed starts open, so its words are rendered too.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  // `fake.nulls` stands in, in order, for what a screen starts without: the
  // claim simulator keeps its vault in its own state, and starts with none.
  const useState = (initial: unknown) =>
    initial === null && fake.nulls.length > 0
      ? react.useState(fake.nulls.shift())
      : react.useState(initial === false && fake.open ? true : initial);
  return { ...react, default: { ...react, useState }, useState };
});

const deployment = {
  seedUtxo: { txHash: "c3".repeat(32), outputIndex: 0 },
  keys: { authKeyHash: KEY, applyDelay: 60_000 },
  terms: { authKeyHash: KEY, applyDelay: 24 * HOUR },
  stable: { policyId: "d4".repeat(28), name: "7455534443" },
  creatorKeyHash: KEY,
  closingPeriod: 48 * HOUR,
  feeAddress: "addr_test1qpcrq9lzumkzvur6e5f80r0e799lhwrwkdh5c0ujxfmve7gaunwmvk88vl86dtfdqctutus2k37sjtrjkfh2k69fgwsq5tq74u",
  payFeeBps: 100,
  placeFee: 0,
  feeSendFloor: 25,
  contract: 2,
};

const terms = { rateNum: 1n, rateDen: 10n, lowBalanceLevel: 2_500n, maxClaimAtLow: 25n, claimsPerCycle: 2n, cycleDays: 7n };

/** The claim simulator's made-up member, as its claims name them: "simulator-member" in hex. */
const SIMULATED = Array.from("simulator-member", (ch) => ch.charCodeAt(0).toString(16).padStart(2, "0")).join("");

const ticket = (number: number, amount: bigint, status: "waiting" | "cancelled", memberRef = "c0ffee") => ({
  ticket: { number: BigInt(number), amount, points: amount * 10n, payout: deployment.feeAddress, status, memberRef },
});

const script = (seed: string) => ({ hash: seed.repeat(28), address: deployment.feeAddress, policyId: seed.repeat(28), unit: seed.repeat(28) });

function app(over: { closingSince?: bigint | null; balance?: bigint; pending?: boolean; autoFill?: boolean; paused?: boolean; tickets?: unknown[] }) {
  const balance = over.balance ?? 1_000n;
  const noop = () => undefined;
  return {
    chain: { provider: {}, networkId: 0 },
    chainError: null,
    wallets: { business: { keyHash: KEY, address: deployment.feeAddress, wallet: {}, name: "Lace", id: "lace" } },
    balances: { business: { lovelace: 50_000_000n, coins: { [deployment.stable.policyId + deployment.stable.name]: 12_000n } } },
    saved: { name: "Rewards vault", deployment },
    vault: {
      deployment,
      scripts: { cashier: script("e5"), wallet: script("f6"), keys: script("07"), terms: script("18"), stableUnit: deployment.stable.policyId + deployment.stable.name },
    },
    data: {
      pool: {
        balance,
        available: balance > 600n ? balance - 600n : 0n,
        state: { nextTicket: 9n, nextToServe: 5n, waitingTotal: 1_300n, feesOwed: 30n, paused: over.paused ?? false, closingSince: over.closingSince ?? null },
      },
      terms,
      pending: over.pending ? { terms: { ...terms, cycleDays: 30n, claimsPerCycle: 1n }, applyAfter: NOW + 5 * HOUR } : null,
      tickets: over.tickets ?? [ticket(5, 100n, "waiting"), ticket(6, 200n, "waiting"), ticket(7, 50n, "cancelled"), ticket(8, 5_000n, "waiting")],
      keys: [KEY, API_KEY],
    },
    dataError: null,
    busy: null,
    error: null,
    activity: [],
    recorded: new Set([`${deployment.seedUtxo.txHash}#0`]),
    lookupError: null,
    autoFill: over.autoFill ? { address: deployment.feeAddress, lovelace: 12_000_000n, stopped: false } : null,
    now: NOW,
    connectWallet: noop,
    disconnectRole: noop,
    openVault: noop,
    closeVault: noop,
    refresh: noop,
    clearError: noop,
    run: noop,
    send: noop,
    findMyVaults: noop,
    noteRecorded: noop,
    startAutoFill: noop,
    resumeAutoFill: noop,
    stopAutoFill: noop,
  };
}

/** The vault in each of the states its screen has words for. */
const STATES = {
  active: app({ pending: true }),
  auto: app({ autoFill: true, paused: true }),
  short: app({ balance: 40n, tickets: [ticket(5, 100n, "waiting")] }),
  cancelledFirst: app({ tickets: [ticket(5, 100n, "cancelled"), ticket(6, 20n, "waiting")] }),
  closing: app({ closingSince: BigInt(NOW - HOUR) }),
  closed: app({ closingSince: BigInt(NOW - 72 * HOUR), balance: 0n }),
};

/** What a screen says: its text, and the words it keeps in a field, a label or a tip. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, (tag) => `\n${[...tag.matchAll(/ (?:placeholder|aria-label|title|alt|value)="([^"]*)"/g)].map((m) => m[1]).join("\n")}\n`)
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

// A browser with no wallet extension in it, for the list of wallets to connect.
vi.stubGlobal("window", { cardano: {} });
// A dialog is drawn where it is asked for, since there is no page to put it on top of.
vi.stubGlobal("document", { body: {} });
vi.mock("react-dom", async (original) => ({ ...(await original<typeof import("react-dom")>()), createPortal: (node: ReactNode) => node }));

/** A creation that stopped after its first step. */
const SETUP = { name: "Rewards vault", coin: "tUSDCx", keys: {}, terms: {}, seedUtxo: deployment.seedUtxo };

/** The claim simulator with a vault connected: what its state holds, in the order it asks for it. */
const SIMULATING = (lovelace: bigint) => [
  { signer: { role: "business", label: "API key", wallet: {}, address: deployment.feeAddress, keyHash: KEY }, vault: STATES.active.vault, name: "Rewards vault" },
  5_000n,
  null,
  {
    pool: STATES.active.data.pool,
    terms,
    tickets: [ticket(5, 100n, "waiting", SIMULATED), ticket(6, 200n, "waiting"), ticket(7, 50n, "cancelled", SIMULATED), ticket(8, 20n, "waiting", SIMULATED)],
    lovelace,
  },
  null,
];

/** Every screen, by name: the app behind it and what is drawn. */
const SCREENS: Record<string, { app: Record<string, unknown>; setup?: unknown; nulls?: unknown[]; draw: () => ReactNode }> = {
  ...Object.fromEntries(Object.entries(STATES).map(([name, state]) => [name, { app: state, draw: () => <VaultView /> }])),
  create: { app: STATES.active, draw: () => <BusinessView onCreated={() => undefined} /> },
  createNoWallet: { app: { ...STATES.active, wallets: {}, balances: {} }, draw: () => <BusinessView onCreated={() => undefined} /> },
  finish: { app: STATES.active, setup: SETUP, draw: () => <BusinessView onCreated={() => undefined} /> },
  setupGuide: { app: STATES.active, draw: () => <SetupGuide onOpenIntegration={() => undefined} /> },
  integrationGuide: { app: STATES.active, draw: () => <IntegrationGuide onOpenSetup={() => undefined} /> },
  demoRewards: { app: STATES.active, draw: () => <DemoRewards onOpenIntegration={() => undefined} /> },
  simulator: { app: STATES.active, draw: () => <ClaimSimulator onOpenIntegration={() => undefined} /> },
  simulating: { app: STATES.active, nulls: SIMULATING(3_000_000n), draw: () => <ClaimSimulator onOpenIntegration={() => undefined} /> },
  simulatingShort: {
    app: { ...STATES.short, wallets: {} },
    nulls: SIMULATING(50_000_000n),
    draw: () => <ClaimSimulator onOpenIntegration={() => undefined} />,
  },
  ...Object.fromEntries(
    (["prepare", "sign", "submit", "confirm"] as const).map((phase, i) => [
      `steps-${phase}`,
      { app: STATES.active, draw: () => <CreationSteps done={i % 3} stage={{ step: i % 3, phase }} /> },
    ]),
  ),
};
/** A screen that is short by nature. */
const SHORT = /^steps-|^simulator$/;

async function screen(lang: (typeof LANGUAGES)[number]["code"], name: string) {
  await loadMessages(lang);
  const { app, setup, nulls, draw } = SCREENS[name]!;
  fake.app = app;
  fake.setup = setup ?? null;
  // Once as it opens, and once with every section, tip and form open.
  return [false, true]
    .map((open) => {
      fake.open = open;
      fake.nulls = [...(nulls ?? [])];
      return renderToStaticMarkup(<LanguageProvider opening={lang}>{draw()}</LanguageProvider>);
    })
    .join("\n");
}

/** Code, and the SDK's own error messages, which are marked as English: the same in every language. */
const SAME_EVERYWHERE = /<pre>[\s\S]*?<\/pre>|<code[^>]*>[^<]*<\/code>|<span lang="en" dir="ltr">[^<]*<\/span>/g;

/** Names that are the same in every language. */
const NAMES = /\b(Over the Counter|USDCx|USDM|addr_test\S*|Demo Rewards|Demeter|Blockfrost|[Pp]reprod|TypeScript|GitHub|SDK|JSON|README|tADA|tUSDCx?|tUSD|ADA|USD|API|Cashier|Lace|Rewards vault|CASHIER_API_KEY|Cardano|Auto|stake|XP)\b/g;

describe("the Cash Out Desk's screens", () => {
  for (const { code } of LANGUAGES) {
    it(`renders in ${code}, with every word filled in`, async () => {
      for (const state of Object.keys(SCREENS)) {
        const html = await screen(code, state);
        expect(html, `${code} ${state}`).not.toMatch(/\{=?[a-zA-Z]+\}/);
        expect(html, `${code} ${state}`).not.toContain("undefined");
        expect(html, `${code} ${state}`).not.toContain("NaN");
        expect(html.length, `${code} ${state}`).toBeGreaterThan(SHORT.test(state) ? 500 : 5_000);
      }
    });
  }

  // A language that is not written in Latin letters shows what was left in English.
  for (const code of ["ar", "zh", "hi", "ru", "ur", "bn"] as const) {
    it(`leaves nothing in English in ${code}`, async () => {
      for (const state of Object.keys(SCREENS)) {
        const html = await screen(code, state);
        const left = text(html.replace(SAME_EVERYWHERE, ""))
          .map((line) => line.replace(NAMES, ""))
          .filter((line) => /[A-Za-z]{3,}\s+[A-Za-z]{3,}/.test(line) && !/^(addr_test|[0-9a-f]{20,})/.test(line));
        expect(left, `${code} ${state}`).toEqual([]);
      }
    });
  }
});

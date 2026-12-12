import { type Signer, TxBuilder, type TxWallet } from "@meshsdk/core";
import { demoToken, LEGACY_DEMO_TOKEN_NAME, paymentKeyHash } from "cashier-off-chain";

import type { Chain } from "./env";
import { loadExtension, saveExtension } from "./storage";

// The interface acts for two parties, each with its own wallet:
//
//   business  creates and runs a vault, and co-signs every claim and payment
//   member    places claims and receives payouts
//
// A wallet is a Cardano wallet installed in the browser as an extension
// (CIP-30). The page never holds a wallet's key: the wallet signs, and asks its owner
// each time.

export type Role = "business" | "member";

/** A wallet that can pay for a transaction and sign one. */
export type SigningWallet = TxWallet & Signer;

export type Connected = {
  role: Role;
  /** The wallet's own name, as its extension gives it. */
  label: string;
  wallet: SigningWallet;
  address: string;
  keyHash: string;
};

type Cip30Entry = { name?: string; icon?: string; enable: () => Promise<unknown> };

const injected = (): Record<string, Cip30Entry> =>
  (window as unknown as { cardano?: Record<string, Cip30Entry> }).cardano ?? {};

/**
 * Wallets suggested to someone who has none installed. Each links to the
 * wallet's own site, never to a store listing, which is easier to imitate.
 */
export const WALLET_PARTNERS: { name: string; url: string; about: string; logo?: string }[] = [
  // `logo` is the partner's own logo file, served from public/partners/. Without one, its initial is shown.
  { name: "Eternl", url: "https://eternl.io", about: "A Cardano wallet for your browser", logo: "/partners/eternl.png" },
];

export type InstalledWallet = { id: string; name: string; icon: string | null };

/** The Cardano wallets (CIP-30) installed in this browser, by name. */
export function installedWallets(): InstalledWallet[] {
  const found: InstalledWallet[] = [];
  for (const [id, entry] of Object.entries(injected())) {
    if (typeof entry?.enable !== "function" || typeof entry.name !== "string") continue;
    // Some wallets register themselves under more than one id.
    if (found.some((w) => w.name === entry.name)) continue;
    found.push({ id, name: entry.name, icon: typeof entry.icon === "string" ? entry.icon : null });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

/** Connect an installed wallet for a role. The wallet asks its owner first. */
export async function connectWallet(chain: Chain, role: Role, id: string): Promise<Connected> {
  const entry = injected()[id];
  if (!entry) throw new Error(`The ${id} wallet is not installed in this browser`);
  const wallet = (await entry.enable()) as SigningWallet & { getNetworkId?: () => Promise<number> };
  if ((await wallet.getNetworkId?.()) === 1) {
    throw new Error("That wallet is on mainnet. Switch it to a test network first.");
  }
  const { changeAddress } = await new TxBuilder(chain).readPayer(wallet);
  saveExtension(role, id);
  return { role, label: entry.name ?? id, wallet, address: changeAddress, keyHash: paymentKeyHash(changeAddress) };
}

/** Reconnect the wallet a role used last, if it is still installed and allowed. */
export async function restore(chain: Chain, role: Role): Promise<Connected | null> {
  const id = loadExtension(role);
  if (id === null) return null;
  try {
    return await connectWallet(chain, role, id);
  } catch {
    return null;
  }
}

export function disconnect(role: Role): void {
  saveExtension(role, null);
}

/** `demo` is tUSDCx; `legacyDemo` is tUSD, the token vaults created before the rename pay in. */
export type Balance = { lovelace: bigint; demo: bigint; legacyDemo: bigint };

/** How much of the demo token with this name (hex) a balance holds. */
export const demoBalance = (balance: Balance, name: string): bigint =>
  name === LEGACY_DEMO_TOKEN_NAME ? balance.legacyDemo : balance.demo;

export async function balanceOf(chain: Chain, address: string): Promise<Balance> {
  const utxos = await chain.provider.fetchAddressUTxOs(address);
  const sum = (unit: string) =>
    utxos
      .flatMap((u) => u.output.amount)
      .filter((a) => a.unit === unit)
      .reduce((total, a) => total + BigInt(a.quantity), 0n);
  return {
    lovelace: sum("lovelace"),
    demo: sum(demoToken().unit),
    legacyDemo: sum(demoToken(LEGACY_DEMO_TOKEN_NAME).unit),
  };
}

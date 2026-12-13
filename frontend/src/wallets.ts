import { type Signer, TxBuilder, type TxWallet } from "@meshsdk/core";
import { paymentKeyHash } from "cashier-off-chain";

import type { Chain } from "./env";
import { short } from "./format";
import type { Key } from "./i18n/en";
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
export const WALLET_PARTNERS: { name: string; url: string; about: Key; logo?: string }[] = [
  // `logo` is the partner's own logo file, served from public/partners/. Without one, its initial is shown.
  { name: "Eternl", url: "https://eternl.io", about: "walletPartnerAbout", logo: "/partners/eternl.png" },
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

/** CIP-30's code for "the account has changed": the connection was made for another account of the wallet. */
const ACCOUNT_CHANGED = -4;

function isAccountChange(error: unknown): boolean {
  if (typeof error === "string") return /account changed/i.test(error);
  const e = error as { code?: unknown; info?: unknown; message?: unknown } | null;
  return e?.code === ACCOUNT_CHANGED || /account changed/i.test(`${e?.info ?? ""} ${e?.message ?? ""}`);
}

/**
 * A wallet's connection that survives its owner switching accounts and back.
 *
 * A wallet extension with several accounts hands a page a connection to the
 * one that is selected. Once its owner selects another, every call on that
 * connection fails with "account changed", and goes on failing after they
 * switch back. This stands in for the connection: when a call fails that way
 * it asks `renew` for a new one and makes the call again. `renew` refuses
 * when the wallet is on another account than the one first connected.
 */
export function keepAccount<T extends object>(first: T, renew: () => Promise<T>): T {
  let api = first;
  let renewing: Promise<void> | null = null;
  const method = (name: string | symbol) =>
    (api as Record<string | symbol, (...args: unknown[]) => unknown>)[name]!;
  return new Proxy({} as T, {
    has: (_, name) => name in api,
    get(_, name) {
      const value = (api as Record<string | symbol, unknown>)[name];
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        try {
          return await method(name).apply(api, args);
        } catch (error) {
          if (!isAccountChange(error)) throw error;
          // Calls that fail together share one renewal: the wallet is asked once.
          renewing ??= renew()
            .then((fresh) => {
              api = fresh;
            })
            .finally(() => {
              renewing = null;
            });
          await renewing;
          return method(name).apply(api, args);
        }
      };
    },
  });
}

/** Connect an installed wallet for a role. The wallet asks its owner first. */
export async function connectWallet(chain: Chain, role: Role, id: string): Promise<Connected> {
  const entry = injected()[id];
  if (!entry) throw new Error(`The ${id} wallet is not installed in this browser`);
  const enable = async () => {
    const api = (await entry.enable()) as SigningWallet & { getNetworkId?: () => Promise<number> };
    if ((await api.getNetworkId?.()) === 1) {
      throw new Error("That wallet is on mainnet. Switch it to a test network first.");
    }
    return { api, address: (await new TxBuilder(chain).readPayer(api)).changeAddress };
  };
  const { api, address } = await enable();
  const keyHash = paymentKeyHash(address);
  const label = entry.name ?? id;
  const wallet = keepAccount<SigningWallet>(api, async () => {
    const again = await enable();
    if (paymentKeyHash(again.address) !== keyHash) {
      throw new Error(
        `${label} is now on another account. Switch it back to ${short(address, 8)}, or disconnect here and connect again`,
      );
    }
    return again.api;
  });
  saveExtension(role, id);
  return { role, label, wallet, address, keyHash };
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

/** `coins` is every token the wallet holds, by unit (policy id and name, in hex). */
export type Balance = { lovelace: bigint; coins: Record<string, bigint> };

export const NO_BALANCE: Balance = { lovelace: 0n, coins: {} };

/** How much of the token `unit` a balance holds. */
export const heldOf = (balance: Balance | undefined, unit: string): bigint => balance?.coins[unit] ?? 0n;

export async function balanceOf(chain: Chain, address: string): Promise<Balance> {
  const utxos = await chain.provider.fetchAddressUTxOs(address);
  const balance: Balance = { lovelace: 0n, coins: {} };
  for (const { unit, quantity } of utxos.flatMap((u) => u.output.amount)) {
    if (unit === "lovelace") balance.lovelace += BigInt(quantity);
    else balance.coins[unit] = (balance.coins[unit] ?? 0n) + BigInt(quantity);
  }
  return balance;
}

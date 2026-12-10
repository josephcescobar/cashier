import { MeshWallet, type Signer, TxBuilder, type TxWallet } from "@meshsdk/core";
import { demoToken, paymentKeyHash } from "cashier-off-chain";

import { type Chain, isDevnet, networkId } from "./env";
import {
  clearTestWords,
  loadExtension,
  loadTestWords,
  saveExtension,
  saveTestWords,
} from "./storage";

// The interface acts for up to three parties, each with its own wallet:
//
//   business  creates and runs a vault, and co-signs every claim and payment
//   member    places claims and receives payouts
//   protocol  only receives fees; it never signs anything here
//
// A wallet is either a browser extension (CIP-30) or a test wallet: a key made
// in this browser and kept in its local storage. Test wallets exist so the
// whole flow can be tried on a test network without installing anything. They
// are not safe for anything of value.

export type Role = "business" | "member" | "protocol";

/** A wallet that can pay for a transaction and sign one. */
export type SigningWallet = TxWallet & Signer;

export type Connected = {
  role: Role;
  kind: "test" | "extension";
  /** The extension's name, or "Test wallet". */
  label: string;
  wallet: SigningWallet;
  address: string;
  keyHash: string;
};

type Cip30Entry = { name?: string; icon?: string; enable: () => Promise<unknown> };

/** The CIP-30 wallets installed in this browser. */
export function installedExtensions(): { id: string; name: string }[] {
  const cardano = (window as unknown as { cardano?: Record<string, Cip30Entry> }).cardano ?? {};
  return Object.entries(cardano)
    .filter(([, entry]) => typeof entry?.enable === "function" && typeof entry.name === "string")
    .map(([id, entry]) => ({ id, name: entry.name! }));
}

async function describe(
  chain: Chain,
  role: Role,
  kind: Connected["kind"],
  label: string,
  wallet: SigningWallet,
): Promise<Connected> {
  const { changeAddress } = await new TxBuilder(chain).readPayer(wallet);
  return { role, kind, label, wallet, address: changeAddress, keyHash: paymentKeyHash(changeAddress) };
}

async function openTestWallet(chain: Chain, role: Role, words: string[]): Promise<Connected> {
  const wallet = new MeshWallet({
    networkId,
    fetcher: chain.provider,
    submitter: chain.provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  return describe(chain, role, "test", "Test wallet", wallet);
}

/** Make (or reopen) the test wallet for a role. */
export async function useTestWallet(chain: Chain, role: Role): Promise<Connected> {
  let words = loadTestWords(role);
  if (words === null) {
    const brewed = MeshWallet.brew();
    words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    saveTestWords(role, words);
  }
  saveExtension(role, null);
  return openTestWallet(chain, role, words);
}

/** Connect a browser extension wallet for a role. */
export async function useExtension(chain: Chain, role: Role, id: string): Promise<Connected> {
  const cardano = (window as unknown as { cardano?: Record<string, Cip30Entry> }).cardano ?? {};
  const entry = cardano[id];
  if (!entry) throw new Error(`The ${id} wallet is not installed in this browser`);
  const api = (await entry.enable()) as SigningWallet & { getNetworkId?: () => Promise<number> };
  if ((await api.getNetworkId?.()) === 1) {
    throw new Error("That wallet is on mainnet. Switch it to a test network first.");
  }
  saveExtension(role, id);
  return describe(chain, role, "extension", entry.name ?? id, api);
}

/** Reopen whatever a role used last, without asking for anything new. */
export async function restore(chain: Chain, role: Role): Promise<Connected | null> {
  const extension = loadExtension(role);
  if (extension !== null) {
    try {
      return await useExtension(chain, role, extension);
    } catch {
      return null;
    }
  }
  const words = loadTestWords(role);
  if (words !== null) return openTestWallet(chain, role, words);
  // The protocol's wallet only receives, so it can always be a test wallet.
  return role === "protocol" ? useTestWallet(chain, role) : null;
}

export function disconnect(role: Role, forgetKey: boolean): void {
  saveExtension(role, null);
  if (forgetKey) clearTestWords(role);
}

export type Balance = { lovelace: bigint; demo: bigint };

export async function balanceOf(chain: Chain, address: string): Promise<Balance> {
  const utxos = await chain.provider.fetchAddressUTxOs(address);
  const sum = (unit: string) =>
    utxos
      .flatMap((u) => u.output.amount)
      .filter((a) => a.unit === unit)
      .reduce((total, a) => total + BigInt(a.quantity), 0n);
  return { lovelace: sum("lovelace"), demo: sum(demoToken().unit) };
}

/** On a local devnet, fund an address from its faucet. `ada` is in ADA. */
export async function faucet(chain: Chain, address: string, ada: number[]): Promise<void> {
  if (!isDevnet || !("addressTopup" in chain.provider)) {
    throw new Error("Only a local devnet has a built-in faucet");
  }
  for (const amount of ada) {
    for (let attempt = 1; ; attempt++) {
      try {
        await chain.provider.addressTopup(address, String(amount));
        break;
      } catch (error) {
        if (attempt >= 5) throw error;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }
}

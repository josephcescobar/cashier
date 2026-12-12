import type { NetworkInput } from "@meshsdk/core";

import {
  type CashierProvider,
  claimLimit,
  fromUnits,
  paymentKeyHash,
  type Pool,
  type Terms,
  type TicketUtxo,
  unitsOf,
  Vault,
  type VaultDeployment,
  vaultStatus,
} from "./cashier.js";
import { openApiKey, parseApiKey } from "./chain.js";
import { findVaultBySeed } from "./registry.js";

// What a business shows its members about its vault, and how its server gets
// it with nothing but the vault's API key: the key names its vault, the vault
// is found on chain, and the figures are read from the vault itself. All of it
// is public chain data; the key is only how the server knows which vault.

type Chain = { provider: CashierProvider; network: NetworkInput };

/** A vault's figures, as the interface shows them. Amounts are text, as people write them ("1250.5"). */
export type VaultInfo = {
  /** The vault's name, when its record gives one. */
  name?: string;
  /** The stablecoin claims are paid in, by name when it has one ("tUSDCx"). */
  token: string;
  /** Everything the vault holds. */
  vaultBalance: string;
  /** What no waiting claim or owed fee has a call on. */
  available: string;
  /** The largest claim that can be placed right now. */
  maxUsdPerClaim: string;
  /** How many claims are waiting to be paid. */
  claimsOnQueue: number;
  /** What those claims add up to. */
  claimsOnQueueTotal: string;
  /** "open", "paused", "closing" or "closed". */
  status: ReturnType<typeof vaultStatus>;
  /** Whether a new claim can be placed now: not paused, and not past the end of a closing period. */
  acceptingClaims: boolean;
  /** How many decimal places the amounts above can have. */
  decimals: number;
  /** When the figures were read, as an ISO time. */
  readAt: string;
};

function tokenName(hexName: string): string {
  const bytes = hexName.match(/.{2}/g)?.map((b) => parseInt(b, 16)) ?? [];
  const printable = bytes.length > 0 && bytes.every((b) => b >= 0x20 && b < 0x7f);
  return printable ? String.fromCharCode(...bytes) : hexName || "tokens";
}

/** The figures for a vault as it was read from the chain. */
export function summarizeVault(
  deployment: VaultDeployment,
  read: { pool: Pool; terms: Terms; tickets: Pick<TicketUtxo, "ticket">[] },
  now: number,
  name?: string,
): VaultInfo {
  const { pool, terms, tickets } = read;
  const { state } = pool;
  const { stableDecimals } = unitsOf(deployment);
  const coin = (value: bigint) => fromUnits(value, stableDecimals);
  const closingEnds = state.closingSince === null ? null : Number(state.closingSince) + deployment.closingPeriod;
  const ended = closingEnds !== null && now >= closingEnds;
  return {
    ...(name === undefined ? {} : { name }),
    token: tokenName(deployment.stable.name),
    vaultBalance: coin(pool.balance),
    available: coin(pool.available),
    // Once the closing period has ended, no new claim can be placed.
    maxUsdPerClaim: coin(ended ? 0n : claimLimit(pool.available, terms)),
    claimsOnQueue: tickets.filter((t) => t.ticket.status === "waiting").length,
    claimsOnQueueTotal: coin(state.waitingTotal),
    status: vaultStatus(pool, deployment.closingPeriod, now),
    acceptingClaims: !state.paused && !ended,
    decimals: stableDecimals,
    readAt: new Date(now).toISOString(),
  };
}

/** Read a vault's figures from the chain. */
export async function vaultInfo(vault: Vault, name?: string): Promise<VaultInfo> {
  const [pool, { terms }, tickets] = await Promise.all([vault.pool(), vault.terms(), vault.tickets()]);
  return summarizeVault(vault.deployment, { pool, terms, tickets }, Date.now(), name);
}

/**
 * The vault an API key was made for, found on chain. It fails, saying why,
 * when the key names no vault (one made before keys did), when the vault is
 * not recorded on chain, and when the key is not one of the vault's approval
 * keys, as after it has been rotated.
 */
export async function vaultOfApiKey(chain: Chain, apiKey: string): Promise<{ vault: Vault; name: string }> {
  const { vault: seed } = parseApiKey(apiKey);
  if (seed === null) {
    throw new Error("This API key does not name its vault. Rotate it on the My Vaults page to get one that does.");
  }
  const found = await findVaultBySeed(chain, seed);
  if (found === null) {
    throw new Error("This API key's vault is not recorded on chain yet. Record it on the My Vaults page.");
  }
  const vault = new Vault(chain, found.deployment);
  const wallet = await openApiKey({ apiKey, networkId: vault.networkId });
  const keyHash = paymentKeyHash(await wallet.getChangeAddress());
  if (!(await vault.approvalKeys()).includes(keyHash)) {
    throw new Error("This API key is not one of its vault's approval keys. It may have been rotated.");
  }
  return { vault, name: found.name };
}

/** A vault's figures with nothing but its API key. */
export async function vaultInfoByApiKey(chain: Chain, apiKey: string): Promise<VaultInfo> {
  const { vault, name } = await vaultOfApiKey(chain, apiKey);
  return vaultInfo(vault, name);
}

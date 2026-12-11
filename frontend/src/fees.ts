import { config } from "./env";

// Cashier's service fee: what a vault pays Cashier for each claim it pays out.
//
// A vault's fee rate and fee address are fixed into its rules when it is
// created. This page creates vaults with the two values below and does not let
// the creator choose others. Anyone can read a vault's rate and address on
// chain and compare.

/** Where Cashier receives its fees on the test networks. */
export const CASHIER_FEE_ADDRESS =
  "addr_test1qpcrq9lzumkzvur6e5f80r0e799lhwrwkdh5c0ujxfmve7gaunwmvk88vl86dtfdqctutus2k37sjtrjkfh2k69fgwsq5tq74u";

/** The fee on each paid claim, in hundredths of a percent of the claim. */
export const SERVICE_FEE_BPS = 100;

/** The fee this copy of the page creates vaults with. FEE_ADDRESS, where set, replaces the address. */
export const serviceFee = {
  address: config.feeAddress || CASHIER_FEE_ADDRESS,
  payFeeBps: SERVICE_FEE_BPS,
};

/** Whether a vault pays the service fee, at its rate and to its address. */
export const paysServiceFee = (vault: { feeAddress: string; payFeeBps: number }): boolean =>
  vault.feeAddress === serviceFee.address && vault.payFeeBps === serviceFee.payFeeBps;

/**
 * With Auto fill on, the fees owed are sent on once this many whole
 * stablecoins have built up. Sending smaller sums would cost the sender more
 * in network fees and ADA than it moves.
 */
export const AUTO_SEND_FEES_FROM = 1n;

/** That floor in a vault's smallest units. */
export const autoSendFloor = (stableDecimals: number): bigint => AUTO_SEND_FEES_FROM * 10n ** BigInt(stableDecimals);

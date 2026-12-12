import {
  applyParamsToScript,
  type Asset,
  type BuiltTx,
  certificate,
  type Data,
  deserializeAddress,
  deserializeDatum,
  guard,
  type IFetcher,
  type ISubmitter,
  mConStr,
  mConStr0,
  mConStr1,
  mConStr2,
  mint,
  type NativeScript,
  networkConfig,
  type NetworkInput,
  output,
  pubKeyAddress,
  referenceInput,
  resolveNativeScriptHash,
  resolveScriptHash,
  serializeAddressObj,
  serializePlutusScript,
  spend,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
  withdrawal,
} from "@meshsdk/core";
import {
  addressToData,
  applyParts,
  credentialToData,
  launchParts,
  mintRedeemer,
  outputRefToData,
  proposalTiming,
  proposeParts,
  SETTINGS_TOKEN_NAME,
  settingsDatumToData,
  settingsScript,
  settingsScriptAddress,
  settingsTypedScript,
  smartWalletScript,
  smartWalletScriptAddress,
  walletConfigToData,
  walletDatumToData,
  walletDepositRedeemer,
  walletMintRedeemer,
  walletSpendRedeemer,
} from "@contracts-library/meshjs";

import { bundledBlueprint, findValidator } from "./blueprint.js";
import { vaultRecordPart } from "./registry.js";

// Cashier, off-chain: builds the transactions of a vault. See ../spec/cashier.md.
//
// A vault is a contracts-library Smart Wallet (the pool) whose only rule script
// is Cashier's `cashier` validator. Two contracts-library Settings instances
// sit beside it: one holds the keys that approve payments, the other the terms.
// This module derives the vault's scripts from a `VaultDeployment`, reads its
// state from the chain and builds each transaction, UNSIGNED: sign it with
// `await built.sign(...)` and send it with `await built.submit()`.
//
// It has no Node-only dependencies, so a frontend can use it.

const V3 = "V3" as const;
const UNIT = mConStr0([]);

/** Asset name of a vault's wallet NFT: "vault" in hex. */
export const WALLET_TOKEN_NAME = "7661756c74";

/** Lovelace a ticket UTxO holds. It is returned with the payout or the refund. */
export const TICKET_DEPOSIT = 2_000_000n;

/** Lovelace the pool UTxO starts with. It stays in the pool. */
export const POOL_LOVELACE = 5_000_000n;

/** How long a transaction with an upper validity bound stays valid. */
export const TX_TTL_MS = 180_000;

export type CashierProvider = IFetcher & ISubmitter;

export type OutRef = { txHash: string; outputIndex: number };

// ------------------------------------------------------------------ types

/** The terms a business sets for future claims. Mirrors the on-chain `Terms`. */
export type Terms = {
  /** A claim of `points` pays `points * rateNum / rateDen`, rounded down. */
  rateNum: bigint;
  rateDen: bigint;
  /** The balance at or below which the claim limit stops shrinking. */
  lowBalanceLevel: bigint;
  /** The largest claim allowed at that level. */
  maxClaimAtLow: bigint;
  /** How often one member may claim. Enforced by the business. */
  claimsPerCycle: bigint;
  cycleDays: bigint;
};

/** A vault's mutable state. Mirrors the on-chain `VaultState`. */
export type VaultState = {
  nextTicket: bigint;
  nextToServe: bigint;
  waitingTotal: bigint;
  feesOwed: bigint;
  paused: boolean;
  closingSince: bigint | null;
};

/** One placed claim. Mirrors the on-chain `Ticket`. */
export type Ticket = {
  number: bigint;
  /** Bech32 address the claim is paid to. */
  payout: string;
  amount: bigint;
  points: bigint;
  /** Hex, at most 32 bytes. */
  memberRef: string;
  status: "waiting" | "cancelled";
};

/** A Settings instance: its one-shot seed, its owner and its apply delay. */
export type SettingsRecord = {
  seedUtxo: OutRef;
  /** Payment key hash that may propose and apply changes. */
  authKeyHash: string;
  /** Minimum ms between a proposal and its apply. */
  applyDelay: number;
};

/**
 * Everything needed to re-derive a vault's scripts and find it on chain. All of
 * it is public chain data, so it is safe to store and share.
 */
export type VaultDeployment = {
  /** The UTxO spent to create the vault, which makes its scripts unique. */
  seedUtxo: OutRef;
  /** Settings instance holding the approval keys. */
  keys: SettingsRecord;
  /** Settings instance holding the terms. */
  terms: SettingsRecord;
  /** The asset claims are paid in. `name` is hex. */
  stable: { policyId: string; name: string };
  /** Payment key hash that may pause, close and withdraw. */
  creatorKeyHash: string;
  /** Ms between starting to close and being able to withdraw. */
  closingPeriod: number;
  /** Bech32 address protocol fees are paid to. */
  feeAddress: string;
  /** Fee on each paid claim, in hundredths of a percent. */
  payFeeBps: number;
  /** Flat fee in lovelace for placing a claim. */
  placeFee: number;
  /**
   * The fees owed are sent on their own only once they are more than this, in
   * the stablecoin's smallest unit. Withdrawing after closing pays whatever is
   * owed. A vault made before this rule has no such field, and its scripts
   * are not the ones this code derives.
   */
  feeSendFloor: number;
  /** Where the vault's scripts are published, once `prepare` has run. */
  refs?: { cashier: OutRef; wallet: OutRef };
  /** How the vault's numbers are written for people. Not on chain. */
  units?: Units;
};

// On chain, amounts and points are whole numbers of each one's smallest unit,
// and a claim's amount is rounded down to a whole one. `Units` says how many
// decimal places those smallest units stand for when a person reads or types
// a number. It changes no rule: it is how the rounding is kept small.

export type Units = {
  /** Decimal places of the stablecoin: 6 means amounts are in millionths. */
  stableDecimals: number;
  /** Decimal places of a point: 2 means points are in hundredths. */
  pointDecimals: number;
};

/**
 * The units of a new vault: the stablecoin in millionths, as stablecoins are,
 * and points in hundredths. Rounding a claim down then costs a member less
 * than a millionth of a coin.
 */
export const STANDARD_UNITS: Units = { stableDecimals: 6, pointDecimals: 2 };

/** A vault's units. One recorded without any counts whole coins and whole points. */
export function unitsOf(deployment: Pick<VaultDeployment, "units">): Units {
  return deployment.units ?? { stableDecimals: 0, pointDecimals: 0 };
}

/**
 * A number a person typed, in smallest units: "1.5" with 6 decimals is
 * 1500000n. Null when it is not a plain number, or has more decimal places
 * than the unit holds, so nothing is ever rounded without being said.
 */
export function toUnits(text: string, decimals: number): bigint | null {
  // A leading zero may be left out, as in ".15", but there must be a digit.
  const match = /^(?=.*\d)(\d*)(?:\.(\d*))?$/.exec(text.trim());
  if (!match) return null;
  const fraction = match[2] ?? "";
  if (fraction.length > decimals) return null;
  return BigInt((match[1] || "0") + fraction.padEnd(decimals, "0"));
}

/** Smallest units as a plain number: 1500000n with 6 decimals is "1.5". */
export function fromUnits(value: bigint, decimals: number): string {
  if (decimals === 0) return value.toString();
  const digits = value.toString().padStart(decimals + 1, "0");
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return digits.slice(0, -decimals) + (fraction ? `.${fraction}` : "");
}

type PlutusScript = { code: string; version: typeof V3 };

/** The scripts and addresses of a vault, derived from its deployment. */
export type VaultScripts = {
  admin: { script: PlutusScript; hash: string; address: string };
  wallet: { script: PlutusScript; hash: string; address: string; unit: string };
  cashier: { script: PlutusScript; hash: string; address: string };
  keys: { policyId: string; address: string; unit: string };
  terms: { policyId: string; address: string; unit: string };
  stableUnit: string;
};

// ------------------------------------------------------------------ data

const bool = (value: boolean): Data => (value ? mConStr1([]) : mConStr0([]));
const optionInt = (value: bigint | null): Data =>
  value === null ? mConStr1([]) : mConStr0([value]);

export function termsToData(terms: Terms): Data {
  return mConStr0([
    terms.rateNum,
    terms.rateDen,
    terms.lowBalanceLevel,
    terms.maxClaimAtLow,
    terms.claimsPerCycle,
    terms.cycleDays,
  ]);
}

/** `TermsSetting { terms }`, the value the terms Settings instance holds. */
export function termsSettingToData(terms: Terms): Data {
  return mConStr0([termsToData(terms)]);
}

export function stateToData(state: VaultState): Data {
  return mConStr0([
    state.nextTicket,
    state.nextToServe,
    state.waitingTotal,
    state.feesOwed,
    bool(state.paused),
    optionInt(state.closingSince),
  ]);
}

export function ticketToData(ticket: Ticket): Data {
  return mConStr0([
    ticket.number,
    addressToData(ticket.payout),
    ticket.amount,
    ticket.points,
    ticket.memberRef,
    ticket.status === "waiting" ? mConStr0([]) : mConStr1([]),
  ]);
}

/** Redeemers of the `withdraw` handler. */
export const action = {
  place: (ticketOut: number, feeOut: number): Data => mConStr0([ticketOut, feeOut]),
  pay: (payoutOut: number): Data => mConStr1([payoutOut]),
  skip: (refundOut: number): Data => mConStr2([refundOut]),
  collectFees: (feeOut: number): Data => mConStr(3, [feeOut]),
  setPaused: (paused: boolean): Data => mConStr(4, [bool(paused)]),
  startClosing: (): Data => mConStr(5, []),
  cancelClosing: (): Data => mConStr(6, []),
  withdrawRemaining: (feeOut: number): Data => mConStr(7, [feeOut]),
};

/** Redeemers of the `spend` handler, for ticket UTxOs. */
export const ticketRedeemer = {
  settle: (): Data => mConStr0([]),
  cancel: (outIx: number): Data => mConStr1([outIx]),
};

/** The asset name of ticket `number`: 8 bytes, big-endian. */
export function ticketName(number: bigint): string {
  return number.toString(16).padStart(16, "0");
}

type Json = {
  constructor?: number | bigint;
  fields?: Json[];
  int?: number | bigint;
  bytes?: string;
  map?: { k: Json; v: Json }[];
  list?: Json[];
};

function constr(value: Json | undefined, what: string): { index: number; fields: Json[] } {
  const index = value?.constructor;
  if ((typeof index !== "number" && typeof index !== "bigint") || !value?.fields) {
    throw new Error(`${what} is not a constructor`);
  }
  return { index: Number(index), fields: value.fields };
}

function int(value: Json | undefined, what: string): bigint {
  if (value?.int === undefined) throw new Error(`${what} is not an integer`);
  return BigInt(value.int);
}

function bytes(value: Json | undefined, what: string): string {
  if (typeof value?.bytes !== "string") throw new Error(`${what} is not a byte string`);
  return value.bytes;
}

function decodeState(value: Json | undefined): VaultState {
  const { fields } = constr(value, "vault state");
  const closing = constr(fields[5], "closing_since");
  return {
    nextTicket: int(fields[0], "next_ticket"),
    nextToServe: int(fields[1], "next_to_serve"),
    waitingTotal: int(fields[2], "waiting_total"),
    feesOwed: int(fields[3], "fees_owed"),
    paused: constr(fields[4], "paused").index === 1,
    closingSince: closing.index === 0 ? int(closing.fields[0], "closing_since") : null,
  };
}

function decodeTerms(value: Json | undefined): Terms {
  const { fields } = constr(value, "terms");
  return {
    rateNum: int(fields[0], "rate_num"),
    rateDen: int(fields[1], "rate_den"),
    lowBalanceLevel: int(fields[2], "low_balance_level"),
    maxClaimAtLow: int(fields[3], "max_claim_at_low"),
    claimsPerCycle: int(fields[4], "claims_per_cycle"),
    cycleDays: int(fields[5], "cycle_days"),
  };
}

function decodeAddress(value: Json | undefined, networkId: number): string {
  const { fields } = constr(value, "address");
  const payment = constr(fields[0], "payment credential");
  if (payment.index !== 0) throw new Error("payout address is not a key address");
  const stake = constr(fields[1], "stake credential");
  let stakeHash: string | undefined;
  let stakeIsScript = false;
  if (stake.index === 0) {
    const inline = constr(stake.fields[0], "stake reference");
    if (inline.index !== 0) throw new Error("pointer addresses are not supported");
    const credential = constr(inline.fields[0], "stake credential");
    stakeHash = bytes(credential.fields[0], "stake hash");
    stakeIsScript = credential.index === 1;
  }
  return serializeAddressObj(
    pubKeyAddress(bytes(payment.fields[0], "payment hash"), stakeHash, stakeIsScript),
    networkId,
  );
}

function decodeTicket(value: Json | undefined, networkId: number): Ticket {
  const { fields } = constr(value, "ticket");
  return {
    number: int(fields[0], "number"),
    payout: decodeAddress(fields[1], networkId),
    amount: int(fields[2], "amount"),
    points: int(fields[3], "points"),
    memberRef: bytes(fields[4], "member_ref"),
    status: constr(fields[5], "status").index === 0 ? "waiting" : "cancelled",
  };
}

/** Plutus `Option`: `Constr 0 [x]` is Some(x), `Constr 1 []` is None. */
function decodeOption(value: Json | undefined): Json | null {
  const option = constr(value, "option");
  return option.index === 0 ? (option.fields[0] ?? null) : null;
}

/** A Settings datum: the current value, and a pending one with its apply time. */
function decodeSettings(datumCbor: string): {
  current: Json;
  pending: { value: Json; applyAfter: number } | null;
} {
  const { fields } = constr(deserializeDatum<Json>(datumCbor), "settings datum");
  const next = decodeOption(fields[1]);
  const nextApply = decodeOption(fields[2]);
  return {
    current: fields[0]!,
    pending:
      next !== null && nextApply !== null
        ? { value: next, applyAfter: Number(int(nextApply, "next_apply")) }
        : null,
  };
}

function decodeTermsSetting(value: Json): Terms {
  return decodeTerms(constr(value, "terms setting").fields[0]);
}

function decodeKeys(value: Json): string[] {
  const members = constr(value, "wallet config").fields[0]?.list ?? [];
  return members.map((member) => bytes(member, "approval key"));
}

// ------------------------------------------------------------------ rules
// The same arithmetic as on-chain/lib/cashier/rules.ak, so a claim that would
// be rejected is refused before a transaction is built.

/** The stablecoin a claim of `points` pays, rounded down. */
export function claimAmount(points: bigint, terms: Terms): bigint {
  return (points * terms.rateNum) / terms.rateDen;
}

/** The pool's balance that no waiting claim or owed fee has a call on. */
export function availableBalance(balance: bigint, state: VaultState): bigint {
  const free = balance - state.waitingTotal - state.feesOwed;
  return free > 0n ? free : 0n;
}

/** Where a vault stands in its life. */
export type VaultStatus = "open" | "paused" | "closing" | "closed";

/**
 * Where a vault stands at time `now` (POSIX ms). A vault is closed once its
 * closing period has ended and nothing is left in it but fees still owed: no
 * new claim can be placed, and there is nothing to pay one with. Until then a
 * vault that has started closing is closing, whether or not it is paused.
 */
export function vaultStatus(
  pool: { balance: bigint; state: VaultState },
  closingPeriod: number,
  now: number,
): VaultStatus {
  const { state } = pool;
  if (state.closingSince !== null) {
    const ended = now >= Number(state.closingSince) + closingPeriod;
    // Closed once nothing is left: the last withdrawal pays the fees owed too.
    return ended && pool.balance <= 0n ? "closed" : "closing";
  }
  return state.paused ? "paused" : "open";
}

/** The largest claim that can be placed right now. */
export function claimLimit(available: bigint, terms: Terms): bigint {
  const scaled = (available * terms.maxClaimAtLow) / terms.lowBalanceLevel;
  return scaled > terms.maxClaimAtLow ? scaled : terms.maxClaimAtLow;
}

/** The protocol fee for paying a claim of `amount`. */
export function payFee(amount: bigint, payFeeBps: number): bigint {
  return (amount * BigInt(payFeeBps)) / 10_000n;
}

/**
 * Whether the fees owed can be sent on their own: only once they are more
 * than the vault's floor. (Withdrawing after closing pays them whatever they
 * come to.)
 */
export function canSendFees(feesOwed: bigint, deployment: Pick<VaultDeployment, "feeSendFloor">): boolean {
  return feesOwed > 0n && feesOwed > BigInt(deployment.feeSendFloor);
}

/** The floor a new vault is given, in whole stablecoins: fees are sent once more than $25 is owed. */
export const FEE_SEND_FLOOR = 25;

/** That floor in the smallest units of a stablecoin with `stableDecimals` decimal places. */
export function feeSendFloorFor(stableDecimals: number): number {
  return FEE_SEND_FLOOR * 10 ** stableDecimals;
}

/** Whether a deployment was made for the contract this code derives: it names its fee floor. */
export function isCurrentDeployment(deployment: { feeSendFloor?: unknown }): boolean {
  return typeof deployment.feeSendFloor === "number" && Number.isInteger(deployment.feeSendFloor) && deployment.feeSendFloor >= 0;
}

/** What is said of a vault made for an earlier version of the contract. */
export const EARLIER_CONTRACT =
  "This vault was created with an earlier version of the vault contract, which this version does not read";

// ------------------------------------------------------------------ scripts

function validatorCode(suffix: string): string {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Run `just build` from the project root.",
    );
  }
  return findValidator(bundledBlueprint, suffix);
}

function settingsParams(record: SettingsRecord) {
  const auth = { kind: "key", hash: record.authKeyHash } as const;
  return {
    seedUtxo: record.seedUtxo,
    proposeAuth: auth,
    applyAuth: auth,
    applyDelay: record.applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
}

/** The approval-keys Settings script: the library's `settings`, any value. */
function keysScript(record: SettingsRecord): PlutusScript {
  return settingsScript(settingsParams(record)) as PlutusScript;
}

/** The terms Settings script: the library's `settings_typed`, one-field records. */
function termsScript(record: SettingsRecord): PlutusScript {
  return settingsTypedScript(settingsParams(record)) as PlutusScript;
}

/** Derive every script and address of a vault. */
export function vaultScripts(deployment: VaultDeployment, networkId: number): VaultScripts {
  if (!isCurrentDeployment(deployment)) throw new Error(EARLIER_CONTRACT);
  const address = (script: PlutusScript) =>
    serializePlutusScript(script, undefined, networkId).address;
  const hashOf = (script: PlutusScript) => resolveScriptHash(script.code, script.version);

  const keys = keysScript(deployment.keys);
  const terms = termsScript(deployment.terms);
  const keysPolicy = hashOf(keys);
  const termsPolicy = hashOf(terms);

  const admin: PlutusScript = {
    code: applyParamsToScript(
      validatorCode("vault_admin.withdraw"),
      [outputRefToData(deployment.seedUtxo)],
      "Mesh",
    ),
    version: V3,
  };
  const adminHash = hashOf(admin);

  const wallet = smartWalletScript({
    seedUtxo: deployment.seedUtxo,
    settingsPolicy: keysPolicy,
    settingsTokenName: SETTINGS_TOKEN_NAME,
    walletTokenName: WALLET_TOKEN_NAME,
    admin: { kind: "script", hash: adminHash },
  }) as PlutusScript;
  const walletHash = hashOf(wallet);

  const config = mConStr0([
    walletHash,
    WALLET_TOKEN_NAME,
    termsPolicy,
    SETTINGS_TOKEN_NAME,
    deployment.stable.policyId,
    deployment.stable.name,
    credentialToData({ kind: "key", hash: deployment.creatorKeyHash }),
    deployment.closingPeriod,
    addressToData(deployment.feeAddress),
    deployment.payFeeBps,
    deployment.placeFee,
    deployment.feeSendFloor,
  ]);
  const cashier: PlutusScript = {
    code: applyParamsToScript(validatorCode("cashier.withdraw"), [config], "Mesh"),
    version: V3,
  };

  return {
    admin: { script: admin, hash: adminHash, address: address(admin) },
    wallet: {
      script: wallet,
      hash: walletHash,
      address: smartWalletScriptAddress(wallet, networkId),
      unit: walletHash + WALLET_TOKEN_NAME,
    },
    cashier: { script: cashier, hash: hashOf(cashier), address: address(cashier) },
    keys: {
      policyId: keysPolicy,
      address: settingsScriptAddress(keys, networkId),
      unit: keysPolicy + SETTINGS_TOKEN_NAME,
    },
    terms: {
      policyId: termsPolicy,
      address: settingsScriptAddress(terms, networkId),
      unit: termsPolicy + SETTINGS_TOKEN_NAME,
    },
    stableUnit: deployment.stable.policyId + deployment.stable.name,
  };
}

// ------------------------------------------------------------------ demo token
// Stand-ins for stablecoins on test networks: tUSDCx for USDCx and tUSDM for
// USDM. Both are names under one policy, a native script with no conditions,
// so anyone can mint them. They have no value and must never be used on
// mainnet.

const DEMO_TOKEN_SCRIPT: NativeScript = { type: "all", scripts: [] };

/** The demo stablecoins, by the name each one shows. */
export type DemoCoin = "tUSDCx" | "tUSDM";

/** Every demo stablecoin, in the order they are offered. */
export const DEMO_COINS: readonly DemoCoin[] = ["tUSDCx", "tUSDM"];

/** Each demo stablecoin's asset name, in hex. */
export const DEMO_TOKEN_NAMES: Record<DemoCoin, string> = {
  tUSDCx: "745553444378",
  tUSDM: "745553444d",
};

/** "tUSDCx" in hex: the demo token used where none is named. */
export const DEMO_TOKEN_NAME = DEMO_TOKEN_NAMES.tUSDCx;

/** A freely mintable demo stablecoin: tUSDCx unless tUSDM is asked for. */
export function demoToken(coin: DemoCoin = "tUSDCx"): { policyId: string; name: string; unit: string } {
  const policyId = resolveNativeScriptHash(DEMO_TOKEN_SCRIPT);
  const name = DEMO_TOKEN_NAMES[coin];
  return { policyId, name, unit: policyId + name };
}

// ------------------------------------------------------------------ helpers

type Chain = { provider: CashierProvider; network: NetworkInput };

const networkIdOf = (network: NetworkInput): 0 | 1 =>
  networkConfig(network).networkId === 1 ? 1 : 0;

const sameRef = (a: OutRef, b: OutRef) =>
  a.txHash === b.txHash && a.outputIndex === b.outputIndex;

function quantityOf(amount: readonly Asset[], unit: string): bigint {
  return BigInt(amount.find((a) => a.unit === unit)?.quantity ?? "0");
}

/** `amount` with `delta` added to `unit`; an asset that reaches zero is dropped. */
function adjust(amount: readonly Asset[], unit: string, delta: bigint): Asset[] {
  const result = amount.map((a) => ({ ...a }));
  const existing = result.find((a) => a.unit === unit);
  if (existing) existing.quantity = (BigInt(existing.quantity) + delta).toString();
  else result.push({ unit, quantity: delta.toString() });
  for (const a of result) {
    if (BigInt(a.quantity) < 0n) throw new Error(`Not enough ${a.unit} in the pool`);
  }
  return result.filter((a) => BigInt(a.quantity) !== 0n);
}

/** The payment key hash behind an address. */
export function paymentKeyHash(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error(`${address} has no payment key`);
  return pubKeyHash;
}

/**
 * The chain's "now": the latest block's time, in POSIX ms. Validity ranges built
 * from it never start ahead of the slot the node checks them against, as the
 * local clock can while the next block is pending.
 */
export async function chainTime(fetcher: IFetcher): Promise<number> {
  const block = await fetcher.get("blocks/latest");
  return Number(block.time) * 1000;
}

// ------------------------------------------------------------------ setup

/**
 * Build the transaction that launches a Settings instance owned by the payer.
 * `kind` selects what it holds: the approval keys or the terms.
 */
async function launchSettings(
  chain: Chain,
  payer: TxWallet,
  kind: "keys" | "terms",
  current: Data,
  applyDelay: number,
): Promise<{ built: BuiltTx; record: SettingsRecord }> {
  const builder = new TxBuilder(chain);
  const { utxos, changeAddress } = await builder.readPayer(payer);
  const seed = utxos[0];
  if (seed === undefined) throw new Error("The wallet holds no UTxOs");

  const authKeyHash = paymentKeyHash(changeAddress);
  const record: SettingsRecord = {
    seedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    authKeyHash,
    applyDelay,
  };
  const parts = launchParts({
    script: kind === "keys" ? keysScript(record) : termsScript(record),
    seedUtxo: toMeshUtxo(seed),
    datum: { current, next: null, nextApply: null },
    applyAuth: { kind: "key", hash: authKeyHash },
    networkId: networkIdOf(chain.network),
    minUtxoLovelace: 2_000_000n,
  });
  return { built: await builder.build(parts, { payer }), record };
}

/**
 * Launch the Settings instance that holds the approval keys: the keys of which
 * one must sign every payment from the pool. Changes take effect at once.
 */
export function launchKeys(
  chain: Chain,
  payer: TxWallet,
  approvalKeyHashes: string[],
): Promise<{ built: BuiltTx; record: SettingsRecord }> {
  const config = walletConfigToData({ members: approvalKeyHashes, threshold: 1 });
  return launchSettings(chain, payer, "keys", config, 0);
}

/**
 * Launch the Settings instance that holds the terms. A change to them takes
 * effect `noticePeriod` ms after it is proposed.
 */
export function launchTerms(
  chain: Chain,
  payer: TxWallet,
  terms: Terms,
  noticePeriod: number,
): Promise<{ built: BuiltTx; record: SettingsRecord }> {
  return launchSettings(chain, payer, "terms", termsSettingToData(terms), noticePeriod);
}

/**
 * Choose the UTxO a new vault is created from: the payer's smallest UTxO that
 * holds only lovelace. Nothing else may spend it until `Vault.create` does.
 */
export async function chooseVaultSeed(chain: Chain, payer: TxWallet): Promise<OutRef> {
  const builder = new TxBuilder(chain);
  const { utxos } = await builder.readPayer(payer);
  const plain = utxos
    .filter((u) => Object.keys(u.value).every((unit) => unit === "lovelace"))
    .sort((a, b) => (BigInt(a.value.lovelace ?? 0n) < BigInt(b.value.lovelace ?? 0n) ? -1 : 1));
  const seed = plain[0];
  if (seed === undefined) throw new Error("The wallet holds no UTxO with only lovelace");
  return { txHash: seed.txHash, outputIndex: seed.outputIndex };
}

/** What a seed made by `vaultSeed` holds. It comes back when the vault is created. */
const SEED_LOVELACE = 5_000_000n;

/**
 * The UTxO to create a new vault from, for any wallet. When the payer already
 * holds a UTxO with only lovelace and something else to pay with, that UTxO is
 * the seed and `built` is null. Otherwise (a wallet funded once holds a single
 * UTxO, which cannot both be kept aside and pay for publishing the scripts)
 * `built` is a transaction that makes a seed: send it before `Vault.prepare`.
 */
export async function vaultSeed(
  chain: Chain,
  payer: TxWallet,
): Promise<{ seed: OutRef; built: BuiltTx | null }> {
  const builder = new TxBuilder(chain);
  const { utxos, changeAddress } = await builder.readPayer(payer);
  const lovelaceOnly = (value: Record<string, unknown>) =>
    Object.keys(value).every((unit) => unit === "lovelace");
  if (utxos.length > 1 && utxos.some((u) => lovelaceOnly(u.value))) {
    return { seed: await chooseVaultSeed(chain, payer), built: null };
  }
  const built = await builder.build(
    [output({ address: changeAddress, value: { lovelace: SEED_LOVELACE } })],
    { payer },
  );
  const made = built.outputs.find(
    (o) =>
      o.address === changeAddress &&
      !o.change &&
      lovelaceOnly(o.value) &&
      BigInt(o.value.lovelace ?? 0n) === SEED_LOVELACE,
  );
  if (made === undefined) throw new Error("The seed was not found in the transaction");
  return { seed: { txHash: built.txHash, outputIndex: made.outputIndex }, built };
}

/** Label of the terms' output in `startVault`. The keys' output keeps the library's own. */
const TERMS_OUTPUT = "terms";

/**
 * Build the one transaction a new vault starts from. It launches both Settings
 * instances (the approval keys, in force at once, and the terms, changed with
 * `noticePeriod` ms of notice) and sets aside the UTxO the vault is created
 * from. One UTxO of the payer's seeds both instances: their scripts differ, so
 * their policies do too. Send it before `Vault.prepare`.
 *
 * It does in one signature what `launchKeys`, `launchTerms` and `vaultSeed` do
 * in two or three.
 */
export async function startVault(
  chain: Chain,
  payer: TxWallet,
  p: { approvalKeyHashes: string[]; terms: Terms; noticePeriod: number },
): Promise<{ built: BuiltTx; keys: SettingsRecord; terms: SettingsRecord; seedUtxo: OutRef }> {
  const builder = new TxBuilder(chain);
  const { utxos, changeAddress } = await builder.readPayer(payer);
  const seed = utxos[0];
  if (seed === undefined) throw new Error("The wallet holds no UTxOs");

  const authKeyHash = paymentKeyHash(changeAddress);
  const seedUtxo = { txHash: seed.txHash, outputIndex: seed.outputIndex };
  const keys: SettingsRecord = { seedUtxo, authKeyHash, applyDelay: 0 };
  const terms: SettingsRecord = { seedUtxo, authKeyHash, applyDelay: p.noticePeriod };
  const networkId = networkIdOf(chain.network);
  const termsScriptOf = termsScript(terms);
  const termsPolicy = resolveScriptHash(termsScriptOf.code, termsScriptOf.version);

  const parts = [
    // The approval keys, as the library launches a Settings instance: it
    // spends the seed and asks for the owner's signature.
    ...launchParts({
      script: keysScript(keys),
      seedUtxo: toMeshUtxo(seed),
      datum: {
        current: walletConfigToData({ members: p.approvalKeyHashes, threshold: 1 }),
        next: null,
        nextApply: null,
      },
      applyAuth: { kind: "key", hash: authKeyHash },
      networkId,
      minUtxoLovelace: 2_000_000n,
    }),
    // The terms ride along: the same seed and signer, their own token and output.
    mint.plutus({
      script: termsScriptOf,
      redeemer: { data: (tx) => mintRedeemer(tx.output(TERMS_OUTPUT)) },
      assets: { [SETTINGS_TOKEN_NAME]: 1n },
    }),
    output({
      label: TERMS_OUTPUT,
      address: settingsScriptAddress(termsScriptOf, networkId),
      value: { lovelace: 2_000_000n, [termsPolicy + SETTINGS_TOKEN_NAME]: 1n },
      datum: {
        type: "inline",
        data: settingsDatumToData({ current: termsSettingToData(p.terms), next: null, nextApply: null }),
      },
    }),
    // What the vault is created from. It comes back when the vault is created.
    output({ address: changeAddress, value: { lovelace: SEED_LOVELACE } }),
  ];
  const built = await builder.build(parts, { payer });
  const made = built.outputs.find(
    (o) =>
      o.address === changeAddress &&
      !o.change &&
      Object.keys(o.value).every((unit) => unit === "lovelace") &&
      BigInt(o.value.lovelace ?? 0n) === SEED_LOVELACE,
  );
  if (made === undefined) throw new Error("The seed was not found in the transaction");
  return { built, keys, terms, seedUtxo: { txHash: built.txHash, outputIndex: made.outputIndex } };
}

// ------------------------------------------------------------------ the vault

/** The pool as it is on chain. */
export type Pool = {
  utxo: UTxO;
  state: VaultState;
  /** Stablecoin held. */
  balance: bigint;
  /** Stablecoin no waiting claim or owed fee has a call on. */
  available: bigint;
};

/** A ticket UTxO and the claim it holds. */
export type TicketUtxo = { utxo: UTxO; ticket: Ticket };

export class Vault {
  readonly deployment: VaultDeployment;
  readonly scripts: VaultScripts;
  readonly networkId: 0 | 1;
  private readonly chain: Chain;
  private readonly builder: TxBuilder;

  constructor(chain: Chain, deployment: VaultDeployment) {
    this.chain = chain;
    this.deployment = deployment;
    this.networkId = networkIdOf(chain.network);
    this.scripts = vaultScripts(deployment, this.networkId);
    this.builder = new TxBuilder(chain);
  }

  // ---------------------------------------------------------------- reading

  private async utxoWith(address: string, unit: string, what: string): Promise<UTxO> {
    const utxos = await this.chain.provider.fetchAddressUTxOs(address, unit);
    const utxo = utxos.find((u) => u.output.plutusData !== undefined);
    if (utxo === undefined) throw new Error(`${what} was not found on chain`);
    return utxo;
  }

  /** The pool: its UTxO, state and balance. */
  async pool(): Promise<Pool> {
    const utxo = await this.utxoWith(this.scripts.wallet.address, this.scripts.wallet.unit, "The vault");
    const datum = deserializeDatum<Json>(utxo.output.plutusData!);
    const spenders = constr(datum, "wallet datum").fields[0]?.map ?? [];
    const own = spenders.find((entry) => entry.k.bytes === this.scripts.cashier.hash);
    if (own === undefined) throw new Error("The vault does not list Cashier's rules");
    const state = decodeState(own.v);
    const balance = quantityOf(utxo.output.amount, this.scripts.stableUnit);
    return { utxo, state, balance, available: availableBalance(balance, state) };
  }

  /** The UTxO of the approval-keys Settings instance. */
  keysUtxo(): Promise<UTxO> {
    return this.utxoWith(this.scripts.keys.address, this.scripts.keys.unit, "The approval keys");
  }

  /**
   * The UTxO of the terms Settings instance, the terms now in force, and any
   * announced change with the time (POSIX ms) from which it can take effect.
   */
  async terms(): Promise<{
    utxo: UTxO;
    terms: Terms;
    pending: { terms: Terms; applyAfter: number } | null;
  }> {
    const utxo = await this.utxoWith(this.scripts.terms.address, this.scripts.terms.unit, "The terms");
    const { current, pending } = decodeSettings(utxo.output.plutusData!);
    return {
      utxo,
      terms: decodeTermsSetting(current),
      pending: pending && {
        terms: decodeTermsSetting(pending.value),
        applyAfter: pending.applyAfter,
      },
    };
  }

  /** The keys of which one must sign every payment from the pool. */
  async approvalKeys(): Promise<string[]> {
    const utxo = await this.keysUtxo();
    return decodeKeys(decodeSettings(utxo.output.plutusData!).current);
  }

  /** Every claim in the line, in ticket order. */
  async tickets(): Promise<TicketUtxo[]> {
    const utxos = await this.chain.provider.fetchAddressUTxOs(this.scripts.cashier.address);
    const tickets: TicketUtxo[] = [];
    for (const utxo of utxos) {
      const holdsTicket = utxo.output.amount.some(
        (a) => a.unit.startsWith(this.scripts.cashier.hash) && a.quantity === "1",
      );
      if (!holdsTicket || utxo.output.plutusData === undefined) continue;
      try {
        const ticket = decodeTicket(deserializeDatum<Json>(utxo.output.plutusData), this.networkId);
        tickets.push({ utxo, ticket });
      } catch {
        // Not a ticket: ignore it.
      }
    }
    return tickets.sort((a, b) => (a.ticket.number < b.ticket.number ? -1 : 1));
  }

  // ---------------------------------------------------------------- scripts

  private refs(): { cashier: OutRef; wallet: OutRef } {
    if (!this.deployment.refs) {
      throw new Error("The vault's scripts are not published yet: run `prepare` first");
    }
    return this.deployment.refs;
  }

  /** The `cashier` script, read from the UTxO that publishes it. */
  private cashierScript() {
    return {
      reference: this.refs().cashier,
      scriptHash: this.scripts.cashier.hash,
      version: V3,
    };
  }

  /** The Smart Wallet script, read from the UTxO that publishes it. */
  private walletScript() {
    return {
      reference: this.refs().wallet,
      scriptHash: this.scripts.wallet.hash,
      version: V3,
    };
  }

  private walletDatum(state: VaultState): Data {
    return walletDatumToData({
      spenders: [{ scriptHash: this.scripts.cashier.hash, data: stateToData(state) }],
      depositors: [],
    });
  }

  // ---------------------------------------------------------------- creation

  /**
   * Build the transaction that publishes the vault's two scripts on chain, so
   * later transactions can refer to them instead of carrying them, and
   * registers `vault_admin` so it can approve the vault's creation. It must not
   * spend the vault's seed. Returns the transaction and the deployment to keep.
   */
  async prepare(payer: TxWallet): Promise<{ built: BuiltTx; deployment: VaultDeployment }> {
    const { admin, cashier, wallet } = this.scripts;
    const seed = this.deployment.seedUtxo;
    const parts = [
      certificate.stakeRegistration({
        stake: { type: "SCRIPT", value: admin.hash },
        witness: { plutus: admin.script, redeemer: { data: UNIT } },
      }),
      output({ address: admin.address, value: {}, scriptRef: cashier.script }),
      output({ address: admin.address, value: {}, scriptRef: wallet.script }),
    ];
    const built = await this.builder.build(parts, {
      payer,
      canSelect: (utxo) => !sameRef(utxo, seed),
    });
    const indexOf = (hash: string) => {
      const index = built.outputs.findIndex(
        (o) => o.address === admin.address && o.script?.hash === hash,
      );
      if (index < 0) throw new Error("The published script was not found in the transaction");
      return { txHash: built.txHash, outputIndex: index };
    };
    const refs = { cashier: indexOf(cashier.hash), wallet: indexOf(wallet.hash) };
    return { built, deployment: { ...this.deployment, refs } };
  }

  /**
   * Build the transaction that creates the vault: it spends the seed, mints the
   * wallet NFT and locks it in the pool with Cashier's rules and their initial
   * state. `vault_admin` approves it, which it can do only here. With `name`,
   * it also records the vault on chain under its creator (see registry.ts),
   * so the creator's wallet finds it wherever it connects.
   */
  async create(payer: TxWallet, name?: string): Promise<BuiltTx> {
    const { admin, cashier, wallet } = this.scripts;
    const initial: VaultState = {
      nextTicket: 0n,
      nextToServe: 0n,
      waitingTotal: 0n,
      feesOwed: 0n,
      paused: false,
      closingSince: null,
    };
    const parts = [
      withdrawal.plutus({ script: admin.script, redeemer: { data: UNIT }, amount: 0n }),
      certificate.stakeRegistration({
        stake: { type: "SCRIPT", value: cashier.hash },
        witness: { plutus: this.cashierScript(), redeemer: { data: UNIT } },
      }),
      mint.plutus({
        script: this.walletScript(),
        redeemer: { data: (tx) => walletMintRedeemer(tx.output("pool")) },
        assets: { [WALLET_TOKEN_NAME]: 1n },
      }),
      spend.pubKey({ utxo: this.deployment.seedUtxo }),
      output({
        label: "pool",
        address: wallet.address,
        value: { lovelace: POOL_LOVELACE, [wallet.unit]: 1n },
        datum: { type: "inline", data: this.walletDatum(initial) },
      }),
      ...(name === undefined ? [] : [vaultRecordPart({ name, deployment: this.deployment })]),
    ];
    return this.builder.build(parts, { payer });
  }

  /** Build the transaction that adds `amount` of the stablecoin to the pool. */
  async fund(payer: TxWallet, amount: bigint): Promise<BuiltTx> {
    if (amount <= 0n) throw new Error("The amount must be positive");
    const pool = await this.pool();
    const parts = [
      spend.plutus({
        utxo: pool.utxo,
        script: this.walletScript(),
        redeemer: { data: (tx) => walletDepositRedeemer(tx.output("pool")) },
      }),
      output({
        label: "pool",
        address: this.scripts.wallet.address,
        value: adjust(pool.utxo.output.amount, this.scripts.stableUnit, amount),
        // The deposit must leave the rules' state exactly as it is.
        datum: { type: "inline", data: { type: "CBOR", content: pool.utxo.output.plutusData! } },
      }),
    ];
    return this.builder.build(parts, { payer });
  }

  // ---------------------------------------------------------------- claims

  /**
   * Build the transaction that places a claim at the back of the line. The
   * member pays for it and signs it; one approval key must sign it too.
   */
  async place(
    payer: TxWallet,
    claim: { points: bigint; payout: string; memberRef: string; approvalKeyHash: string },
  ): Promise<{ built: BuiltTx; ticket: Ticket }> {
    const [pool, { utxo: termsUtxo, terms }, keysUtxo] = await Promise.all([
      this.pool(),
      this.terms(),
      this.keysUtxo(),
    ]);
    const { state } = pool;
    const amount = claimAmount(claim.points, terms);
    const limit = claimLimit(pool.available, terms);
    if (state.paused) throw new Error("The vault is paused");
    if (claim.points <= 0n || amount <= 0n) throw new Error("The claim is too small to pay anything");
    if (amount > limit) {
      throw new Error(`The claim is over the limit: ${amount} asked, ${limit} allowed right now`);
    }
    if (claim.memberRef.length > 64) throw new Error("The member reference is longer than 32 bytes");

    const ticket: Ticket = {
      number: state.nextTicket,
      payout: claim.payout,
      amount,
      points: claim.points,
      memberRef: claim.memberRef,
      status: "waiting",
    };
    const next: VaultState = {
      ...state,
      nextTicket: state.nextTicket + 1n,
      waitingTotal: state.waitingTotal + amount,
    };
    const name = ticketName(ticket.number);
    const hasFee = this.deployment.placeFee > 0;

    const parts = [
      guard.pubKey({ keyHash: claim.approvalKeyHash }),
      withdrawal.plutus({
        script: this.cashierScript(),
        redeemer: {
          data: (tx) => action.place(tx.output("ticket"), hasFee ? tx.output("fee") : 0),
        },
        amount: 0n,
      }),
      spend.plutus({
        utxo: pool.utxo,
        script: this.walletScript(),
        redeemer: { data: walletSpendRedeemer() },
      }),
      referenceInput({ utxo: keysUtxo }),
      referenceInput({ utxo: termsUtxo }),
      mint.plutus({
        script: this.cashierScript(),
        redeemer: { data: UNIT },
        assets: { [name]: 1n },
      }),
      output({
        label: "pool",
        address: this.scripts.wallet.address,
        value: pool.utxo.output.amount,
        datum: { type: "inline", data: this.walletDatum(next) },
      }),
      output({
        label: "ticket",
        address: this.scripts.cashier.address,
        value: { lovelace: TICKET_DEPOSIT, [this.scripts.cashier.hash + name]: 1n },
        datum: { type: "inline", data: ticketToData(ticket) },
      }),
      hasFee &&
        output({
          label: "fee",
          address: this.deployment.feeAddress,
          value: { lovelace: BigInt(this.deployment.placeFee) },
        }),
      // While the vault is closing, the rules need to know the claim is in time.
      state.closingSince !== null &&
        validity({ until: (await chainTime(this.chain.provider)) + TX_TTL_MS }),
    ];
    return { built: await this.builder.build(parts, { payer }), ticket };
  }

  /**
   * Build the transaction that pays the claim at the head of the line, in full,
   * to the address on its ticket. One approval key must sign it.
   */
  async pay(payer: TxWallet, approvalKeyHash: string): Promise<{ built: BuiltTx; ticket: Ticket }> {
    const [pool, keysUtxo, tickets] = await Promise.all([
      this.pool(),
      this.keysUtxo(),
      this.tickets(),
    ]);
    const { state } = pool;
    const head = tickets.find((t) => t.ticket.number === state.nextToServe);
    if (head === undefined) throw new Error("There is no claim waiting");
    if (head.ticket.status !== "waiting") {
      throw new Error("The claim at the head of the line was cancelled: skip it instead");
    }
    const { ticket } = head;
    const fee = payFee(ticket.amount, this.deployment.payFeeBps);
    if (pool.balance - state.feesOwed < ticket.amount + fee) {
      throw new Error("The pool cannot pay the claim at the head of the line yet");
    }
    const next: VaultState = {
      ...state,
      nextToServe: state.nextToServe + 1n,
      waitingTotal: state.waitingTotal - ticket.amount,
      feesOwed: state.feesOwed + fee,
    };
    const name = ticketName(ticket.number);

    const parts = [
      guard.pubKey({ keyHash: approvalKeyHash }),
      withdrawal.plutus({
        script: this.cashierScript(),
        redeemer: { data: (tx) => action.pay(tx.output("payout")) },
        amount: 0n,
      }),
      spend.plutus({
        utxo: pool.utxo,
        script: this.walletScript(),
        redeemer: { data: walletSpendRedeemer() },
      }),
      referenceInput({ utxo: keysUtxo }),
      spend.plutus({
        utxo: head.utxo,
        script: this.cashierScript(),
        redeemer: { data: ticketRedeemer.settle() },
      }),
      mint.plutus({
        script: this.cashierScript(),
        redeemer: { data: UNIT },
        assets: { [name]: -1n },
      }),
      output({
        label: "pool",
        address: this.scripts.wallet.address,
        value: adjust(pool.utxo.output.amount, this.scripts.stableUnit, -ticket.amount),
        datum: { type: "inline", data: this.walletDatum(next) },
      }),
      output({
        label: "payout",
        address: ticket.payout,
        value: {
          lovelace: quantityOf(head.utxo.output.amount, "lovelace"),
          [this.scripts.stableUnit]: ticket.amount,
        },
      }),
    ];
    return { built: await this.builder.build(parts, { payer }), ticket };
  }

  /**
   * Build the transaction in which a member gives up their place in the line.
   * Only the key of the ticket's payout address can do it. The ticket stays in
   * the line, marked cancelled, until it reaches the head and is skipped.
   */
  async cancel(payer: TxWallet, number: bigint): Promise<BuiltTx> {
    const found = (await this.tickets()).find((t) => t.ticket.number === number);
    if (found === undefined) throw new Error(`Ticket ${number} is not in the line`);
    if (found.ticket.status !== "waiting") throw new Error(`Ticket ${number} is already cancelled`);
    const parts = [
      guard.pubKey({ keyHash: paymentKeyHash(found.ticket.payout) }),
      spend.plutus({
        utxo: found.utxo,
        script: this.cashierScript(),
        redeemer: { data: (tx) => ticketRedeemer.cancel(tx.output("ticket")) },
      }),
      output({
        label: "ticket",
        address: this.scripts.cashier.address,
        value: found.utxo.output.amount,
        datum: { type: "inline", data: ticketToData({ ...found.ticket, status: "cancelled" }) },
      }),
    ];
    return this.builder.build(parts, { payer });
  }

  /**
   * Build the transaction that removes a cancelled claim from the head of the
   * line and returns its deposit to the member. One approval key must sign it.
   */
  async skip(payer: TxWallet, approvalKeyHash: string): Promise<{ built: BuiltTx; ticket: Ticket }> {
    const [pool, keysUtxo, tickets] = await Promise.all([
      this.pool(),
      this.keysUtxo(),
      this.tickets(),
    ]);
    const { state } = pool;
    const head = tickets.find((t) => t.ticket.number === state.nextToServe);
    if (head === undefined) throw new Error("There is no claim in the line");
    if (head.ticket.status !== "cancelled") {
      throw new Error("The claim at the head of the line is waiting: pay it instead");
    }
    const { ticket } = head;
    const name = ticketName(ticket.number);
    const parts = [
      this.poolParts({
        pool,
        keysUtxo,
        approvalKeyHash,
        redeemer: (tx) => action.skip(tx.output("refund")),
        next: {
          ...state,
          nextToServe: state.nextToServe + 1n,
          waitingTotal: state.waitingTotal - ticket.amount,
        },
      }),
      spend.plutus({
        utxo: head.utxo,
        script: this.cashierScript(),
        redeemer: { data: ticketRedeemer.settle() },
      }),
      mint.plutus({
        script: this.cashierScript(),
        redeemer: { data: UNIT },
        assets: { [name]: -1n },
      }),
      output({
        label: "refund",
        address: ticket.payout,
        value: { lovelace: quantityOf(head.utxo.output.amount, "lovelace") },
      }),
    ];
    return { built: await this.builder.build(parts, { payer }), ticket };
  }

  // ---------------------------------------------------------------- the pool

  /**
   * The parts every pool-only action shares: an approval key's signature,
   * Cashier's rules with the action, the pool spent through the Smart Wallet,
   * and the pool recreated with its next state and value.
   */
  private poolParts(p: {
    pool: Pool;
    keysUtxo: UTxO;
    approvalKeyHash: string;
    redeemer: Data | ((tx: { output: (label: string) => number }) => Data);
    next: VaultState;
    /** The pool's value afterwards; unchanged when left out. */
    value?: Asset[];
    /** The creator must sign too. */
    byCreator?: boolean;
  }) {
    return [
      guard.pubKey({ keyHash: p.approvalKeyHash }),
      p.byCreator === true && guard.pubKey({ keyHash: this.deployment.creatorKeyHash }),
      withdrawal.plutus({
        script: this.cashierScript(),
        redeemer: { data: p.redeemer },
        amount: 0n,
      }),
      spend.plutus({
        utxo: p.pool.utxo,
        script: this.walletScript(),
        redeemer: { data: walletSpendRedeemer() },
      }),
      referenceInput({ utxo: p.keysUtxo }),
      output({
        label: "pool",
        address: this.scripts.wallet.address,
        value: p.value ?? p.pool.utxo.output.amount,
        datum: { type: "inline", data: this.walletDatum(p.next) },
      }),
    ];
  }

  /**
   * A payment of `owed` in fees to the fee address. It carries the spent
   * pool's output reference, as the rules ask: one payment cannot stand for
   * the fees of two vaults.
   */
  private feesOutput(pool: Pool, owed: bigint) {
    return output({
      label: "fees",
      address: this.deployment.feeAddress,
      value: { [this.scripts.stableUnit]: owed },
      datum: { type: "inline", data: outputRefToData(pool.utxo.input) },
    });
  }

  /**
   * Build the transaction that sends the fees held in the pool to the fee
   * address. One approval key must sign it. Fees are sent on their own only
   * once more than the vault's floor is owed; withdrawing after closing pays
   * them whatever they come to.
   */
  async collectFees(payer: TxWallet, approvalKeyHash: string): Promise<BuiltTx> {
    const [pool, keysUtxo] = await Promise.all([this.pool(), this.keysUtxo()]);
    const owed = pool.state.feesOwed;
    if (owed <= 0n) throw new Error("No fees are owed");
    if (!canSendFees(owed, this.deployment)) {
      throw new Error(
        `Fees are sent once more than ${this.deployment.feeSendFloor} is owed, in the stablecoin's smallest unit: ${owed} is owed`,
      );
    }
    const parts = [
      this.poolParts({
        pool,
        keysUtxo,
        approvalKeyHash,
        redeemer: (tx) => action.collectFees(tx.output("fees")),
        next: { ...pool.state, feesOwed: 0n },
        value: adjust(pool.utxo.output.amount, this.scripts.stableUnit, -owed),
      }),
      this.feesOutput(pool, owed),
    ];
    return this.builder.build(parts, { payer });
  }

  /**
   * Build the transaction that pauses or resumes new claims. The creator must
   * sign it. Claims already in the line are still paid while paused.
   */
  async setPaused(payer: TxWallet, approvalKeyHash: string, paused: boolean): Promise<BuiltTx> {
    const [pool, keysUtxo] = await Promise.all([this.pool(), this.keysUtxo()]);
    if (pool.state.paused === paused) {
      throw new Error(paused ? "The vault is already paused" : "The vault is not paused");
    }
    const parts = this.poolParts({
      pool,
      keysUtxo,
      approvalKeyHash,
      redeemer: action.setPaused(paused),
      next: { ...pool.state, paused },
      byCreator: true,
    });
    return this.builder.build(parts, { payer });
  }

  /**
   * Build the transaction that starts closing the vault. The creator must sign
   * it. Returns the transaction and the time (POSIX ms) from which the creator
   * can withdraw what no claim can use.
   */
  async startClosing(
    payer: TxWallet,
    approvalKeyHash: string,
    ttlMs = TX_TTL_MS,
  ): Promise<{ built: BuiltTx; withdrawAfter: number }> {
    const [pool, keysUtxo] = await Promise.all([this.pool(), this.keysUtxo()]);
    if (pool.state.closingSince !== null) throw new Error("The vault is already closing");
    // Closing starts at the end of the transaction's validity, which is never
    // earlier than the moment it lands. Align it to a slot: the rules compare it
    // with the bound the ledger reports.
    const now = await chainTime(this.chain.provider);
    const until = this.builder.timeAt(this.builder.slotAt(now + ttlMs));
    const parts = [
      this.poolParts({
        pool,
        keysUtxo,
        approvalKeyHash,
        redeemer: action.startClosing(),
        next: { ...pool.state, closingSince: BigInt(until) },
        byCreator: true,
      }),
      validity({ until }),
    ];
    return {
      built: await this.builder.build(parts, { payer }),
      withdrawAfter: until + this.deployment.closingPeriod,
    };
  }

  /** Build the transaction that stops closing the vault. The creator must sign it. */
  async cancelClosing(payer: TxWallet, approvalKeyHash: string): Promise<BuiltTx> {
    const [pool, keysUtxo] = await Promise.all([this.pool(), this.keysUtxo()]);
    if (pool.state.closingSince === null) throw new Error("The vault is not closing");
    const parts = this.poolParts({
      pool,
      keysUtxo,
      approvalKeyHash,
      redeemer: action.cancelClosing(),
      next: { ...pool.state, closingSince: null },
      byCreator: true,
    });
    return this.builder.build(parts, { payer });
  }

  /**
   * Build the transaction in which the creator, after the closing period, takes
   * the stablecoin no claim can use. The fees owed are paid to the fee address
   * in the same transaction, whatever they come to: the rules do not let the
   * vault be emptied with its fees unpaid. It is refused while the claim at
   * the head of the line can still be paid.
   */
  async withdrawRemaining(payer: TxWallet, approvalKeyHash: string): Promise<BuiltTx> {
    const [pool, keysUtxo, tickets] = await Promise.all([
      this.pool(),
      this.keysUtxo(),
      this.tickets(),
    ]);
    const { state } = pool;
    if (state.closingSince === null) throw new Error("The vault is not closing");
    const owed = state.feesOwed;
    if (pool.balance <= 0n) throw new Error("There is nothing to withdraw");
    const now = await chainTime(this.chain.provider);
    const from = Number(state.closingSince) + this.deployment.closingPeriod;
    if (now < from) {
      throw new Error(`The closing period has not ended: it ends at ${new Date(from).toISOString()}`);
    }
    // With claims still in the line, the rules ask to see the one at the head,
    // to check that the pool cannot pay it.
    const head = tickets.find((t) => t.ticket.number === state.nextToServe);
    if (state.nextToServe !== state.nextTicket && head === undefined) {
      throw new Error("The claim at the head of the line was not found");
    }
    const parts = [
      this.poolParts({
        pool,
        keysUtxo,
        approvalKeyHash,
        redeemer: (tx) => action.withdrawRemaining(owed > 0n ? tx.output("fees") : 0),
        next: { ...state, feesOwed: 0n },
        // Everything leaves the pool: the fees to the fee address, the rest to the creator.
        value: adjust(pool.utxo.output.amount, this.scripts.stableUnit, -pool.balance),
        byCreator: true,
      }),
      owed > 0n && this.feesOutput(pool, owed),
      head !== undefined && referenceInput({ utxo: head.utxo }),
      validity({ from: now }),
    ];
    return this.builder.build(parts, { payer });
  }

  // ---------------------------------------------------------------- settings

  private async proposeSetting(
    payer: TxWallet,
    kind: "keys" | "terms",
    newValue: Data,
    ttlMs: number,
  ): Promise<{ built: BuiltTx; applyAfter: number }> {
    const record = this.deployment[kind];
    const utxo = kind === "keys" ? await this.keysUtxo() : (await this.terms()).utxo;
    const timing = {
      validFrom: await chainTime(this.chain.provider),
      applyDelay: record.applyDelay,
      ttlMs,
    };
    const parts = proposeParts({
      ...timing,
      script: kind === "keys" ? keysScript(record) : termsScript(record),
      settingsUtxo: utxo,
      datum: this.settingsDatum(utxo),
      newValue,
      proposeAuth: { kind: "key", hash: record.authKeyHash },
    });
    return {
      built: await this.builder.build(parts, { payer }),
      applyAfter: proposalTiming(timing).nextApply,
    };
  }

  private async applySetting(payer: TxWallet, kind: "keys" | "terms"): Promise<BuiltTx> {
    const record = this.deployment[kind];
    const utxo = kind === "keys" ? await this.keysUtxo() : (await this.terms()).utxo;
    const { pending } = decodeSettings(utxo.output.plutusData!);
    const now = await chainTime(this.chain.provider);
    if (pending === null) throw new Error("No change has been announced");
    if (now < pending.applyAfter) {
      throw new Error(
        `The change cannot take effect yet: its notice ends at ${new Date(pending.applyAfter).toISOString()}`,
      );
    }
    const parts = applyParts({
      script: kind === "keys" ? keysScript(record) : termsScript(record),
      settingsUtxo: utxo,
      datum: this.settingsDatum(utxo),
      validFrom: now,
      applyAuth: { kind: "key", hash: record.authKeyHash },
    });
    return this.builder.build(parts, { payer });
  }

  /** A Settings UTxO's datum, as the library's builders take it. */
  private settingsDatum(utxo: UTxO) {
    const cbor = (value: Json): Data => jsonToData(value);
    const { current, pending } = decodeSettings(utxo.output.plutusData!);
    return {
      current: cbor(current),
      next: pending ? cbor(pending.value) : null,
      nextApply: pending ? pending.applyAfter : null,
    };
  }

  /**
   * Build the transaction that announces new terms. They can take effect once
   * the notice period has passed: `applyAfter` (POSIX ms). Until then the
   * current terms stay in force, and everyone can read the announced ones.
   */
  proposeTerms(payer: TxWallet, terms: Terms, ttlMs = TX_TTL_MS) {
    return this.proposeSetting(payer, "terms", termsSettingToData(terms), ttlMs);
  }

  /** Build the transaction that puts announced terms into force. */
  applyTerms(payer: TxWallet): Promise<BuiltTx> {
    return this.applySetting(payer, "terms");
  }

  /** Build the transaction that names new approval keys. No notice period. */
  proposeApprovalKeys(payer: TxWallet, keyHashes: string[], ttlMs = TX_TTL_MS) {
    const config = walletConfigToData({ members: keyHashes, threshold: 1 });
    return this.proposeSetting(payer, "keys", config, ttlMs);
  }

  /** Build the transaction that puts the new approval keys into force. */
  applyApprovalKeys(payer: TxWallet): Promise<BuiltTx> {
    return this.applySetting(payer, "keys");
  }
}

/** Decoded Plutus data, back as Mesh `Data`. */
function jsonToData(value: Json): Data {
  if (value.int !== undefined) return BigInt(value.int);
  if (typeof value.bytes === "string") return value.bytes;
  if (value.list !== undefined) return value.list.map(jsonToData);
  if (value.map !== undefined) {
    return new Map(value.map.map((entry) => [jsonToData(entry.k), jsonToData(entry.v)]));
  }
  const { index, fields } = constr(value, "data");
  return mConStr(index, fields.map(jsonToData));
}

/** Build the transaction that mints `amount` of a demo stablecoin (tUSDCx unless named) to the payer. */
export async function mintDemoToken(
  chain: Chain,
  payer: TxWallet,
  amount: bigint,
  coin: DemoCoin = "tUSDCx",
): Promise<BuiltTx> {
  const builder = new TxBuilder(chain);
  const parts = [
    mint.native({ script: DEMO_TOKEN_SCRIPT, assets: { [DEMO_TOKEN_NAMES[coin]]: amount } }),
  ];
  return builder.build(parts, { payer });
}

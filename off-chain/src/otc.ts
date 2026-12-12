import {
  applyParamsToScript,
  type BuiltTx,
  type Data,
  deserializeDatum,
  guard,
  mConStr0,
  mConStr1,
  networkConfig,
  type NetworkInput,
  output,
  pubKeyAddress,
  resolveScriptHash,
  serializeAddressObj,
  serializePlutusScript,
  spend,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";
import { addressToData, outputRefToData } from "@contracts-library/meshjs";

import { bundledBlueprint, findValidator } from "./blueprint.js";
import { type CashierProvider, chainTime, type OutRef, paymentKeyHash, TX_TTL_MS } from "./cashier.js";

// OTC Desk, off-chain: posts, fills and cancels offers. See ../spec/otc.md.
//
// An offer is one UTxO at the desk's `otc_offer` address: it holds one side of
// a trade (ADA or the stablecoin) and asks for the other. A taker fills it
// whole in one transaction. Every builder here returns the transaction
// UNSIGNED: sign it with `await built.sign(...)` and send it with
// `await built.submit()`. No Node-only dependencies.

const V3 = "V3" as const;

type Chain = { provider: CashierProvider; network: NetworkInput };

// ------------------------------------------------------------------ types

/** Which way an offer trades. Mirrors the on-chain `Side`. */
export type Side = "sellAda" | "sellStable";

/** One firm quote. Mirrors the on-chain `Offer`. */
export type Offer = {
  /** Bech32 address the maker is paid at. Its payment key may cancel. */
  maker: string;
  side: Side;
  /** What the offer holds: lovelace (sellAda) or stablecoin units (sellStable). */
  give: bigint;
  /** What the maker is paid: stablecoin units (sellAda) or lovelace (sellStable). */
  ask: bigint;
  /** The only payment key hash that may fill it, or null for anyone. */
  taker: string | null;
  /** POSIX ms after which it cannot be filled, or null for never. */
  expiresAt: number | null;
};

/** What fixes a desk: the stablecoin it trades ADA against and where its fees go. */
export type DeskConfig = {
  /** `name` is hex. */
  stable: { policyId: string; name: string };
  /** Bech32 address fees are paid to. */
  feeAddress: string;
};

export type OfferUtxo = { utxo: UTxO; ref: OutRef; offer: Offer };

// ------------------------------------------------------------------ desk policy

/** The stablecoin's smallest unit is a millionth of a dollar. */
export const STABLE_DECIMALS = 6;

const DOLLAR = 10n ** BigInt(STABLE_DECIMALS);

/** Fee tiers, by notional: below each limit, that many hundredths of a percent. */
export const FEE_TIERS: { below: bigint | null; bps: number }[] = [
  { below: 100_000n * DOLLAR, bps: 25 },
  { below: 1_000_000n * DOLLAR, bps: 15 },
  { below: null, bps: 10 },
];

/**
 * The smallest trade the desk takes, in stablecoin units: $25,000. A desk
 * policy, applied by the interface on mainnet; the contract does not check it.
 */
export const MIN_NOTIONAL = 25_000n * DOLLAR;

/** ADA held beside the stablecoin in an offer that sells it. It goes back to the maker. */
export const OFFER_DEPOSIT = 2_000_000n;

/** ADA that goes with the stablecoin in the maker's payment and in the fee output. */
export const TOKEN_OUTPUT_LOVELACE = 1_500_000n;

/** The smallest amount of ADA an offer can sell. */
export const MIN_ADA_GIVE = 2_000_000n;

// ------------------------------------------------------------------ rules
// The same arithmetic as on-chain/lib/otc/rules.ak.

/** The fee rate, in hundredths of a percent, for a trade worth `notional`. */
export function feeBps(notional: bigint): number {
  for (const tier of FEE_TIERS) {
    if (tier.below === null || notional < tier.below) return tier.bps;
  }
  return FEE_TIERS[FEE_TIERS.length - 1]!.bps;
}

/** The fee for a trade worth `notional` stablecoin units, rounded down. */
export function otcFee(notional: bigint): bigint {
  return (notional * BigInt(feeBps(notional))) / 10_000n;
}

/** What a trade is worth: its stablecoin side. */
export function notionalOf(offer: Pick<Offer, "side" | "give" | "ask">): bigint {
  return offer.side === "sellAda" ? offer.ask : offer.give;
}

/**
 * The price of an offer in stablecoin units per whole ADA, for showing.
 * 0 when either side is zero.
 */
export function pricePerAda(offer: Pick<Offer, "side" | "give" | "ask">): number {
  const lovelace = offer.side === "sellAda" ? offer.give : offer.ask;
  const stable = notionalOf(offer);
  if (lovelace === 0n) return 0;
  // Both sides have 6 decimal places, so the ratio of smallest units is the price.
  return Number((stable * 1_000_000n) / lovelace) / 1_000_000;
}

/** What a taker pays and gets for filling an offer, fee included. */
export function fillTerms(offer: Pick<Offer, "side" | "give" | "ask">): {
  fee: bigint;
  /** Stablecoin units (sellAda) or lovelace (sellStable) the taker pays. */
  pays: bigint;
  /** Lovelace (sellAda) or stablecoin units (sellStable) the taker gets. */
  gets: bigint;
} {
  const fee = otcFee(notionalOf(offer));
  return offer.side === "sellAda"
    ? { fee, pays: offer.ask + fee, gets: offer.give }
    : { fee, pays: offer.ask, gets: offer.give - fee };
}

// ------------------------------------------------------------------ data

const option = (value: Data | null): Data => (value === null ? mConStr1([]) : mConStr0([value]));

export function deskConfigToData(config: DeskConfig): Data {
  return mConStr0([config.stable.policyId, config.stable.name, addressToData(config.feeAddress)]);
}

export function offerToData(offer: Offer): Data {
  return mConStr0([
    addressToData(offer.maker),
    offer.side === "sellAda" ? mConStr0([]) : mConStr1([]),
    offer.give,
    offer.ask,
    option(offer.taker),
    option(offer.expiresAt === null ? null : BigInt(offer.expiresAt)),
  ]);
}

/** Redeemers of the `otc_offer` spend handler. */
export const offerRedeemer = {
  fill: (makerOut: number, feeOut: number): Data => mConStr0([makerOut, feeOut]),
  cancel: (): Data => mConStr1([]),
};

type Json = { constructor?: number | bigint; fields?: Json[]; int?: number | bigint; bytes?: string };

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

function decodeOption(value: Json | undefined, what: string): Json | null {
  const o = constr(value, what);
  return o.index === 0 ? (o.fields[0] ?? null) : null;
}

function decodeMaker(value: Json | undefined, networkId: number): string {
  const { fields } = constr(value, "maker address");
  const payment = constr(fields[0], "payment credential");
  if (payment.index !== 0) throw new Error("the maker's address is not a key address");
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

/** An offer datum, decoded. Throws on anything that is not one. */
export function decodeOffer(datumCbor: string, networkId: number): Offer {
  const { fields } = constr(deserializeDatum<Json>(datumCbor), "offer");
  const taker = decodeOption(fields[4], "taker");
  const expires = decodeOption(fields[5], "expires_at");
  return {
    maker: decodeMaker(fields[0], networkId),
    side: constr(fields[1], "side").index === 0 ? "sellAda" : "sellStable",
    give: int(fields[2], "give"),
    ask: int(fields[3], "ask"),
    taker: taker === null ? null : bytes(taker, "taker"),
    expiresAt: expires === null ? null : Number(int(expires, "expires_at")),
  };
}

// ------------------------------------------------------------------ the desk

/** Whether the bundled blueprint has the OTC Desk's validator. */
export function hasDeskValidator(): boolean {
  return (
    bundledBlueprint !== null &&
    bundledBlueprint.validators.some((v) => v.title.endsWith("otc_offer.spend"))
  );
}

/** The desk's script, its hash and its address. */
export function deskScript(config: DeskConfig, networkId: number) {
  if (bundledBlueprint === null) {
    throw new Error("No blueprint was bundled into this build. Run `just build` from the project root.");
  }
  const script = {
    code: applyParamsToScript(
      findValidator(bundledBlueprint, "otc_offer.spend"),
      [deskConfigToData(config)],
      "Mesh",
    ),
    version: V3,
  };
  return {
    script,
    hash: resolveScriptHash(script.code, script.version),
    address: serializePlutusScript(script, undefined, networkId).address,
  };
}

const networkIdOf = (network: NetworkInput): 0 | 1 =>
  networkConfig(network).networkId === 1 ? 1 : 0;

function quantity(utxo: UTxO, unit: string): bigint {
  return BigInt(utxo.output.amount.find((a) => a.unit === unit)?.quantity ?? "0");
}

export class Desk {
  readonly config: DeskConfig;
  readonly networkId: 0 | 1;
  readonly script: ReturnType<typeof deskScript>;
  readonly stableUnit: string;
  private readonly chain: Chain;
  private readonly builder: TxBuilder;

  constructor(chain: Chain, config: DeskConfig) {
    this.chain = chain;
    this.config = config;
    this.networkId = networkIdOf(chain.network);
    this.script = deskScript(config, this.networkId);
    this.stableUnit = config.stable.policyId + config.stable.name;
    this.builder = new TxBuilder(chain);
  }

  /** Whether an offer's UTxO holds what its datum says it gives. */
  holdsGive(utxo: UTxO, offer: Offer): boolean {
    return offer.side === "sellAda"
      ? quantity(utxo, "lovelace") >= offer.give
      : quantity(utxo, this.stableUnit) >= offer.give;
  }

  /**
   * Every open offer on the desk that can be filled as it says.
   * UTxOs at the address that are not well-formed offers are left out.
   */
  async offers(): Promise<OfferUtxo[]> {
    const utxos = await this.chain.provider.fetchAddressUTxOs(this.script.address);
    const found: OfferUtxo[] = [];
    for (const utxo of utxos) {
      if (utxo.output.plutusData === undefined) continue;
      try {
        const offer = decodeOffer(utxo.output.plutusData, this.networkId);
        if (offer.give <= 0n || offer.ask <= 0n || !this.holdsGive(utxo, offer)) continue;
        found.push({ utxo, ref: { txHash: utxo.input.txHash, outputIndex: utxo.input.outputIndex }, offer });
      } catch {
        // Not an offer.
      }
    }
    return found;
  }

  private async find(ref: OutRef): Promise<OfferUtxo> {
    const found = (await this.offers()).find(
      (o) => o.ref.txHash === ref.txHash && o.ref.outputIndex === ref.outputIndex,
    );
    if (found === undefined) throw new Error("That offer is no longer open");
    return found;
  }

  /**
   * Build the transaction that posts an offer. The maker is the payer: they
   * are paid at the payer's address, and its payment key may cancel.
   */
  async post(
    payer: TxWallet,
    quote: { side: Side; give: bigint; ask: bigint; taker: string | null; expiresAt: number | null },
  ): Promise<{ built: BuiltTx; offer: Offer }> {
    if (quote.give <= 0n || quote.ask <= 0n) throw new Error("Both sides of the trade must be above zero");
    if (quote.side === "sellAda" && quote.give < MIN_ADA_GIVE) {
      throw new Error("An offer must sell at least 2 ADA");
    }
    if (quote.expiresAt !== null && quote.expiresAt <= Date.now()) {
      throw new Error("The expiry is already past");
    }
    const { changeAddress } = await this.builder.readPayer(payer);
    paymentKeyHash(changeAddress); // The maker must be a key, so they can cancel.
    const offer: Offer = { maker: changeAddress, ...quote };
    const value =
      offer.side === "sellAda"
        ? { lovelace: offer.give }
        : { lovelace: OFFER_DEPOSIT, [this.stableUnit]: offer.give };
    const parts = [
      output({
        address: this.script.address,
        value,
        datum: { type: "inline", data: offerToData(offer) },
      }),
    ];
    return { built: await this.builder.build(parts, { payer }), offer };
  }

  /**
   * Build the transaction that fills an offer whole. The taker is the payer:
   * they pay the maker and the fee, and get what the offer held.
   */
  async fill(payer: TxWallet, ref: OutRef): Promise<{ built: BuiltTx; offer: Offer; fee: bigint }> {
    const { utxo, offer } = await this.find(ref);
    const { changeAddress } = await this.builder.readPayer(payer);
    const takerKey = paymentKeyHash(changeAddress);
    if (offer.taker !== null && offer.taker !== takerKey) {
      throw new Error("This offer is private to another wallet");
    }
    const now = await chainTime(this.chain.provider);
    if (offer.expiresAt !== null && now >= offer.expiresAt) throw new Error("This offer has expired");

    const fee = otcFee(notionalOf(offer));
    const tag = { type: "inline" as const, data: outputRefToData(ref) };
    const deposit = quantity(utxo, "lovelace");
    const makerValue =
      offer.side === "sellAda"
        ? { lovelace: TOKEN_OUTPUT_LOVELACE, [this.stableUnit]: offer.ask }
        : { lovelace: offer.ask + deposit };

    const parts = [
      offer.taker !== null && guard.pubKey({ keyHash: takerKey }),
      spend.plutus({
        utxo,
        script: this.script.script,
        redeemer: {
          data: (tx) => offerRedeemer.fill(tx.output("maker"), fee > 0n ? tx.output("fee") : 0),
        },
      }),
      output({ label: "maker", address: offer.maker, value: makerValue, datum: tag }),
      fee > 0n &&
        output({
          label: "fee",
          address: this.config.feeAddress,
          value: { lovelace: TOKEN_OUTPUT_LOVELACE, [this.stableUnit]: fee },
          datum: tag,
        }),
      offer.expiresAt !== null && validity({ until: Math.min(offer.expiresAt, now + TX_TTL_MS) }),
    ];
    return { built: await this.builder.build(parts, { payer }), offer, fee };
  }

  /** Build the transaction in which the maker takes an offer back. */
  async cancel(payer: TxWallet, ref: OutRef): Promise<BuiltTx> {
    const { utxo, offer } = await this.find(ref);
    const parts = [
      guard.pubKey({ keyHash: paymentKeyHash(offer.maker) }),
      spend.plutus({ utxo, script: this.script.script, redeemer: { data: offerRedeemer.cancel() } }),
      output({ address: offer.maker, value: utxo.output.amount }),
    ];
    return this.builder.build(parts, { payer });
  }
}

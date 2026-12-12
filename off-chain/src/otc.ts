import {
  applyParamsToScript,
  type BuiltTx,
  type Data,
  deserializeDatum,
  guard,
  mConStr,
  mConStr0,
  mConStr1,
  mConStr2,
  type MetadataPart,
  networkConfig,
  type NetworkInput,
  output,
  resolveScriptHash,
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
import { bytes, constr, decodeKeyAddress, decodeOption, int, type Json } from "./data.js";

// OTC Desk, off-chain: posts, fills and cancels offers, and runs witnessed
// trades through their escrow. See ../spec/otc.md.
//
// A desk trades one pair: its base asset (ADA, or a second stablecoin) against
// its stablecoin. An offer is one UTxO at the desk's `otc_offer` address: it
// holds one side of a trade and asks for the other. Trades are sized, and fees
// counted, in the stablecoin; on a desk that trades two stablecoins the taker
// may pay the desk fee in either.
//
// - Without a witness, a taker fills it whole in one transaction.
// - With a witness, the taker accepts it into an escrow at the same address;
//   the witness then approves or rejects it, and after 96 hours with no
//   decision anyone can refund it.
//
// Every builder here returns the transaction UNSIGNED: sign it with
// `await built.sign(...)` and send it with `await built.submit()`. No
// Node-only dependencies.

const V3 = "V3" as const;

type Chain = { provider: CashierProvider; network: NetworkInput };

// ------------------------------------------------------------------ types

/** Which way an offer trades. Mirrors the on-chain `Side`. */
export type Side = "sellBase" | "sellStable";

/** One firm quote. Mirrors the on-chain `Offer`. */
export type Offer = {
  /** Bech32 address the maker is paid at. Its payment key may cancel. */
  maker: string;
  side: Side;
  /** What the offer holds: base units, lovelace on an ADA desk (sellBase), or stablecoin units (sellStable). */
  give: bigint;
  /** What the maker is paid: stablecoin units (sellBase) or base units (sellStable). */
  ask: bigint;
  /** The only payment key hash that may take it, or null for anyone. */
  taker: string | null;
  /** POSIX ms after which it cannot be taken, or null for never. */
  expiresAt: number | null;
  /** Bech32 address of the witness who must approve it, or null for none. */
  witness: string | null;
};

/** A witnessed trade under review. Mirrors the on-chain `Escrow`. */
export type Escrow = {
  offer: Offer;
  /** The offer UTxO the escrow came from. */
  offerRef: OutRef;
  /** Bech32 address the taker is paid at. Its payment key accepted. */
  taker: string;
  /** Lovelace the offer held, which goes back to the maker. */
  deposit: bigint;
  /** POSIX ms: the witness may approve until then; after it, anyone may refund. */
  deadline: number;
};

/** An asset by its policy and its name, in hex. */
export type Coin = { policyId: string; name: string };

/** What fixes a desk: its pair and where its fees go. */
export type DeskConfig = {
  /**
   * What the desk trades against its stablecoin: ADA, or another dollar
   * stablecoin with the same 6 decimal places. Never the stablecoin itself.
   */
  base: "ada" | Coin;
  /** The stablecoin trades are sized and fees are counted in. */
  stable: Coin;
  /** Bech32 address fees are paid to. */
  feeAddress: string;
};

/** Which coin the taker pays the desk fee in. "base" only where the base is a stablecoin too. */
export type FeeIn = "stable" | "base";

export type OfferUtxo = { utxo: UTxO; ref: OutRef; offer: Offer };

export type EscrowUtxo = { utxo: UTxO; ref: OutRef; escrow: Escrow };

// ------------------------------------------------------------------ desk policy

/** The stablecoin's smallest unit is a millionth of a dollar. */
export const STABLE_DECIMALS = 6;

const DOLLAR = 10n ** BigInt(STABLE_DECIMALS);

/** Desk fee tiers, by notional: below each limit, that many hundredths of a percent. */
export const FEE_TIERS: { below: bigint | null; bps: number }[] = [
  { below: 100_000n * DOLLAR, bps: 25 },
  { below: 1_000_000n * DOLLAR, bps: 15 },
  { below: null, bps: 10 },
];

/** The witness fee: 0.10% of the notional, at least $100. */
export const WITNESS_BPS = 10;
export const WITNESS_MINIMUM = 100n * DOLLAR;

/** The platform's share of a witness fee, in percent. The witness gets the rest. */
export const PLATFORM_SHARE = 20;

/** How long a witness has to decide: 96 hours. */
export const REVIEW_WINDOW_MS = 96 * 60 * 60 * 1000;

/**
 * How wide the validity range of an acceptance may be: 30 minutes. The review
 * window is counted from the range's start, so the contract keeps the range
 * narrow. A transaction built here stays valid for `TX_TTL_MS`, well within it.
 */
export const ACCEPT_RANGE_MS = 30 * 60 * 1000;

/**
 * The smallest trade the desk takes, in stablecoin units: $10,000. A desk
 * policy, applied by the interface on mainnet; the contract does not check it.
 */
export const MIN_NOTIONAL = 10_000n * DOLLAR;

/** ADA held beside the tokens in an offer that sells a token. It goes back to the maker. */
export const OFFER_DEPOSIT = 2_000_000n;

/** ADA that goes with the tokens in each payment output. */
export const TOKEN_OUTPUT_LOVELACE = 1_500_000n;

/**
 * ADA the taker puts into an escrow beside the trade, to carry the stablecoin
 * outputs when it settles. Returned to the taker on a rejection or refund.
 */
export const ESCROW_SETTLE_LOVELACE = 5_000_000n;

/** The smallest amount of ADA an offer can sell, on an ADA desk. */
export const MIN_ADA_GIVE = 2_000_000n;

// ------------------------------------------------------------------ rules
// The same arithmetic as on-chain/lib/otc/rules.ak.

/** The desk fee rate, in hundredths of a percent, for a trade worth `notional`. */
export function feeBps(notional: bigint): number {
  for (const tier of FEE_TIERS) {
    if (tier.below === null || notional < tier.below) return tier.bps;
  }
  return FEE_TIERS[FEE_TIERS.length - 1]!.bps;
}

/** The desk fee for a trade worth `notional` stablecoin units, rounded down. */
export function otcFee(notional: bigint): bigint {
  return (notional * BigInt(feeBps(notional))) / 10_000n;
}

/** What a trade is worth: its stablecoin side. */
export function notionalOf(offer: Pick<Offer, "side" | "give" | "ask">): bigint {
  return offer.side === "sellBase" ? offer.ask : offer.give;
}

/** The witness fee for a trade worth `notional`: 0.10%, at least $100. */
export function witnessFee(notional: bigint): bigint {
  const fee = (notional * BigInt(WITNESS_BPS)) / 10_000n;
  return fee > WITNESS_MINIMUM ? fee : WITNESS_MINIMUM;
}

/** The maker's half of a witness fee, rounded down. */
export const makerHalf = (fee: bigint): bigint => fee / 2n;

/** The taker's half: the rest. */
export const takerHalf = (fee: bigint): bigint => fee - makerHalf(fee);

/** The platform's share of a witness fee, rounded down. */
export const platformCut = (fee: bigint): bigint => (fee * BigInt(PLATFORM_SHARE)) / 100n;

type Terms = Pick<Offer, "side" | "give" | "ask" | "witness">;

/** Stablecoin a witnessed offer selling the stablecoin holds beside `give`: the maker's half. */
export function makerPrepaid(offer: Terms): bigint {
  return offer.witness !== null && offer.side === "sellStable"
    ? makerHalf(witnessFee(notionalOf(offer)))
    : 0n;
}

/** What the taker puts into an escrow, in the taker's asset (settlement ADA aside). */
export function takerContribution(offer: Terms): bigint {
  return offer.side === "sellBase"
    ? offer.ask + otcFee(offer.ask) + takerHalf(witnessFee(offer.ask))
    : offer.ask;
}

/**
 * The price of an offer in stablecoin per whole unit of the base asset (per
 * ADA, on an ADA desk), for showing. 0 when either side is zero.
 */
export function priceOf(offer: Pick<Offer, "side" | "give" | "ask">): number {
  const base = offer.side === "sellBase" ? offer.give : offer.ask;
  const stable = notionalOf(offer);
  if (base === 0n) return 0;
  // Both sides have 6 decimal places, so the ratio of smallest units is the price.
  return Number((stable * 1_000_000n) / base) / 1_000_000;
}

/**
 * What each party pays and gets when a trade settles, all fees included.
 * `feeIn` is the coin the taker pays the desk fee in. A witnessed trade's
 * fees are locked in the stablecoin when it is accepted, so there it is
 * always the stablecoin.
 */
export function fillTerms(offer: Terms, feeIn: FeeIn = "stable"): {
  /** The desk fee, paid by the taker. */
  fee: bigint;
  /** The whole witness fee, and each party's half of it. Zero without a witness. */
  witnessFee: bigint;
  makerShare: bigint;
  takerShare: bigint;
  /** The coin the desk fee is paid in. */
  feeIn: FeeIn;
  /** Stablecoin units (sellBase) or base units (sellStable) the taker pays. */
  pays: bigint;
  /** Base units (sellBase) or stablecoin units (sellStable) the taker gets. */
  gets: bigint;
  /** Stablecoin units (sellBase) or base units (sellStable) the maker gets. */
  makerGets: bigint;
} {
  const size = notionalOf(offer);
  const fee = otcFee(size);
  const wFee = offer.witness === null ? 0n : witnessFee(size);
  const makerShare = offer.witness === null ? 0n : makerHalf(wFee);
  const takerShare = offer.witness === null ? 0n : takerHalf(wFee);
  const inBase = feeIn === "base" && offer.witness === null;
  const shared = { fee, witnessFee: wFee, makerShare, takerShare, feeIn: inBase ? ("base" as const) : ("stable" as const) };
  // The taker pays the fee on top of what they pay when it is in the coin
  // they pay with, and out of what they get when it is in the coin they get.
  return offer.side === "sellBase"
    ? {
        ...shared,
        pays: offer.ask + (inBase ? 0n : fee) + takerShare,
        gets: offer.give - (inBase ? fee : 0n),
        makerGets: offer.ask - makerShare,
      }
    : {
        ...shared,
        pays: offer.ask + (inBase ? fee : 0n),
        gets: offer.give - (inBase ? 0n : fee) - takerShare,
        makerGets: offer.ask,
      };
}

/**
 * How much better or worse than the market a trade is for whoever takes it,
 * all fees included: what they get, at the market's price, against what they
 * pay, as a fraction of what they pay. 0.01 is 1% ahead of the market, -0.01
 * is 1% behind. `basePrice` is the market's price of one whole unit of the
 * base, in stablecoin units: 500_000n when one ADA is worth $0.50, and
 * 1_000_000n on the pair of two stablecoins, which the market trades one for
 * one. Null when the taker would pay nothing.
 *
 * This is a reading for the page to show. The contract knows no market price.
 */
export function takerEdge(offer: Terms, basePrice: bigint, feeIn: FeeIn = "stable"): number | null {
  const { pays, gets } = fillTerms(offer, feeIn);
  // The base and the stablecoins all have 6 decimal places.
  const worth = (base: bigint) => (base * basePrice) / 1_000_000n;
  const paid = offer.side === "sellBase" ? pays : worth(pays);
  const got = offer.side === "sellBase" ? worth(gets) : gets;
  if (paid <= 0n) return null;
  return Number(((got - paid) * 1_000_000_000n) / paid) / 1_000_000_000;
}

/**
 * The price at which an offer sells what it sells `bps` away from its market
 * value: -500 is 5% below it, a discount for whoever takes the offer; 500 is
 * 5% above it. The price is, as everywhere, stablecoin units for one whole
 * unit of the base, and so is `basePrice`, the market's.
 *
 * Selling the base 5% below its value is a price 5% below the market's.
 * Selling the stablecoin 5% below its value is asking for less of the base
 * for each coin, which is a price for the base above the market's: the
 * market's divided by 0.95. Null when there is no such price.
 */
export function priceAgainstMarket(side: Side, basePrice: bigint, bps: number): bigint | null {
  const factor = 10_000n + BigInt(Math.round(bps));
  if (factor <= 0n || basePrice <= 0n) return null;
  const price = side === "sellBase" ? (basePrice * factor) / 10_000n : (basePrice * 10_000n) / factor;
  return price > 0n ? price : null;
}

// ------------------------------------------------------------------ data

const option = (value: Data | null): Data => (value === null ? mConStr1([]) : mConStr0([value]));

export function deskConfigToData(config: DeskConfig): Data {
  const base = config.base === "ada" ? mConStr0([]) : mConStr1([config.base.policyId, config.base.name]);
  return mConStr0([base, config.stable.policyId, config.stable.name, addressToData(config.feeAddress)]);
}

export function offerToData(offer: Offer): Data {
  return mConStr0([
    addressToData(offer.maker),
    offer.side === "sellBase" ? mConStr0([]) : mConStr1([]),
    offer.give,
    offer.ask,
    option(offer.taker),
    option(offer.expiresAt === null ? null : BigInt(offer.expiresAt)),
    option(offer.witness === null ? null : addressToData(offer.witness)),
  ]);
}

export function escrowToData(escrow: Escrow): Data {
  return mConStr0([
    offerToData(escrow.offer),
    outputRefToData(escrow.offerRef),
    addressToData(escrow.taker),
    escrow.deposit,
    BigInt(escrow.deadline),
  ]);
}

/** `OtcDatum`: an open offer, or a witnessed trade under review. */
export const otcDatum = {
  offer: (offer: Offer): Data => mConStr0([offerToData(offer)]),
  escrow: (escrow: Escrow): Data => mConStr1([escrowToData(escrow)]),
};

/** Redeemers of the `otc_offer` spend handler. */
export const otcRedeemer = {
  fill: (makerOut: number, feeOut: number): Data => mConStr0([makerOut, feeOut]),
  cancel: (): Data => mConStr1([]),
  accept: (escrowOut: number): Data => mConStr2([escrowOut]),
  approve: (makerOut: number, takerOut: number, feeOut: number, witnessOut: number): Data =>
    mConStr(3, [makerOut, takerOut, feeOut, witnessOut]),
  reject: (makerOut: number, takerOut: number): Data => mConStr(4, [makerOut, takerOut]),
  refund: (makerOut: number, takerOut: number): Data => mConStr(5, [makerOut, takerOut]),
};

function decodeOfferFields(value: Json | undefined, networkId: number): Offer {
  const { fields } = constr(value, "offer");
  const taker = decodeOption(fields[4], "taker");
  const expires = decodeOption(fields[5], "expires_at");
  const witness = decodeOption(fields[6], "witness");
  return {
    maker: decodeKeyAddress(fields[0], networkId, "the maker's address"),
    side: constr(fields[1], "side").index === 0 ? "sellBase" : "sellStable",
    give: int(fields[2], "give"),
    ask: int(fields[3], "ask"),
    taker: taker === null ? null : bytes(taker, "taker"),
    expiresAt: expires === null ? null : Number(int(expires, "expires_at")),
    witness: witness === null ? null : decodeKeyAddress(witness, networkId, "the witness's address"),
  };
}

function decodeEscrowFields(value: Json | undefined, networkId: number): Escrow {
  const { fields } = constr(value, "escrow");
  const ref = constr(fields[1], "offer_ref");
  return {
    offer: decodeOfferFields(fields[0], networkId),
    offerRef: {
      txHash: bytes(ref.fields[0], "transaction id"),
      outputIndex: Number(int(ref.fields[1], "output index")),
    },
    taker: decodeKeyAddress(fields[2], networkId, "the taker's address"),
    deposit: int(fields[3], "deposit"),
    deadline: Number(int(fields[4], "deadline")),
  };
}

/**
 * The output reference an inline datum holds, or null when it holds anything
 * else. Every payout of a trade is tagged with the reference of the desk UTxO
 * it settles, which is how a payout is matched to its trade afterwards.
 */
export function decodeOutRef(datumCbor: string): OutRef | null {
  try {
    const { index, fields } = constr(deserializeDatum<Json>(datumCbor), "output reference");
    if (index !== 0 || fields.length !== 2) return null;
    return { txHash: bytes(fields[0], "transaction id"), outputIndex: Number(int(fields[1], "output index")) };
  } catch {
    return null;
  }
}

/** A datum at the desk's address, decoded. Throws on anything else. */
export function decodeOtcDatum(
  datumCbor: string,
  networkId: number,
): { kind: "offer"; offer: Offer } | { kind: "escrow"; escrow: Escrow } {
  const { index, fields } = constr(deserializeDatum<Json>(datumCbor), "desk datum");
  if (index === 0) return { kind: "offer", offer: decodeOfferFields(fields[0], networkId) };
  if (index === 1) return { kind: "escrow", escrow: decodeEscrowFields(fields[0], networkId) };
  throw new Error("not a desk datum");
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

const refOf = (utxo: UTxO): OutRef => ({ txHash: utxo.input.txHash, outputIndex: utxo.input.outputIndex });

const sameRef = (a: OutRef, b: OutRef) => a.txHash === b.txHash && a.outputIndex === b.outputIndex;

type Value = Record<string, bigint>;

/** `value` with `quantity` more of `unit`. */
function plus(value: Value, unit: string, quantity: bigint): Value {
  return { ...value, [unit]: (value[unit] ?? 0n) + quantity };
}

/** The larger of a deposit and the ADA a token output needs. */
const carry = (deposit: bigint): bigint => (deposit > TOKEN_OUTPUT_LOVELACE ? deposit : TOKEN_OUTPUT_LOVELACE);

export class Desk {
  readonly config: DeskConfig;
  readonly networkId: 0 | 1;
  readonly script: ReturnType<typeof deskScript>;
  readonly stableUnit: string;
  /** The base asset's unit: "lovelace" on an ADA desk. */
  readonly baseUnit: string;
  /** Whether the desk trades ADA against its stablecoin, and not two stablecoins. */
  readonly baseIsAda: boolean;
  private readonly chain: Chain;
  private readonly builder: TxBuilder;

  constructor(chain: Chain, config: DeskConfig) {
    this.chain = chain;
    this.config = config;
    this.networkId = networkIdOf(chain.network);
    this.stableUnit = config.stable.policyId + config.stable.name;
    this.baseIsAda = config.base === "ada";
    this.baseUnit = config.base === "ada" ? "lovelace" : config.base.policyId + config.base.name;
    if (this.baseUnit === this.stableUnit) throw new Error("A desk trades two different assets");
    this.script = deskScript(config, this.networkId);
    this.builder = new TxBuilder(chain);
  }

  /** `quantity` of the stablecoin, with the ADA a token output carries. */
  private stable(quantity: bigint, lovelace: bigint = TOKEN_OUTPUT_LOVELACE): Value {
    return { lovelace, [this.stableUnit]: quantity };
  }

  /**
   * `quantity` of the base asset beside `deposit` lovelace. On an ADA desk the
   * two add up; on the other, an output with no deposit still carries the ADA
   * a token output needs.
   */
  private base(quantity: bigint, deposit: bigint = 0n): Value {
    return this.baseIsAda
      ? { lovelace: quantity + deposit }
      : { lovelace: carry(deposit), [this.baseUnit]: quantity };
  }

  // ---------------------------------------------------------------- reading

  /** Whether an offer's UTxO holds what its datum says it gives. */
  holdsGive(utxo: UTxO, offer: Offer): boolean {
    return offer.side === "sellBase"
      ? quantity(utxo, this.baseUnit) >= offer.give
      : quantity(utxo, this.stableUnit) >= offer.give + makerPrepaid(offer);
  }

  /**
   * Whether an escrow's UTxO holds both sides of its trade, as the contract
   * requires when an offer is accepted and again when the escrow is settled
   * (`holds_both_sides` in the rules).
   *
   * Anyone can send a UTxO to the desk's address with an escrow datum of their
   * own making. If one that held less than it says were settled, whoever
   * settled it would make up the difference from their own wallet. The
   * contract refuses to settle it; here it is not even a trade, and is never
   * listed.
   */
  escrowFunded(utxo: UTxO, escrow: Escrow): boolean {
    const { offer } = escrow;
    if (offer.witness === null || offer.give <= 0n || offer.ask <= 0n || escrow.deposit < 0n) return false;
    const size = notionalOf(offer);
    if (size <= otcFee(size) + witnessFee(size)) return false;
    const lovelace = quantity(utxo, "lovelace");
    // The base asset beside a deposit: on an ADA desk the two are one asset and add up.
    const holdsBase = (amount: bigint, deposit: bigint) =>
      this.baseIsAda
        ? lovelace >= amount + deposit
        : quantity(utxo, this.baseUnit) >= amount && lovelace >= deposit;
    return offer.side === "sellBase"
      ? holdsBase(offer.give, this.baseIsAda ? 0n : escrow.deposit) &&
          quantity(utxo, this.stableUnit) >= takerContribution(offer)
      : quantity(utxo, this.stableUnit) >= offer.give + makerPrepaid(offer) &&
          holdsBase(takerContribution(offer), escrow.deposit);
  }

  /** The open offers that can be taken as they say, and the trades under review that hold what they say. */
  async read(): Promise<{ offers: OfferUtxo[]; escrows: EscrowUtxo[] }> {
    const utxos = await this.chain.provider.fetchAddressUTxOs(this.script.address);
    const offers: OfferUtxo[] = [];
    const escrows: EscrowUtxo[] = [];
    for (const utxo of utxos) {
      if (utxo.output.plutusData === undefined) continue;
      // A script stored on the UTxO makes whoever spends it pay for its size. The desk never stores one.
      if (utxo.output.scriptRef) continue;
      try {
        const datum = decodeOtcDatum(utxo.output.plutusData, this.networkId);
        if (datum.kind === "offer") {
          const { offer } = datum;
          if (offer.give <= 0n || offer.ask <= 0n || !this.holdsGive(utxo, offer)) continue;
          offers.push({ utxo, ref: refOf(utxo), offer });
        } else {
          if (!this.escrowFunded(utxo, datum.escrow)) continue;
          escrows.push({ utxo, ref: refOf(utxo), escrow: datum.escrow });
        }
      } catch {
        // Not the desk's.
      }
    }
    return { offers, escrows };
  }

  /** Every open offer on the desk that can be taken as it says. */
  async offers(): Promise<OfferUtxo[]> {
    return (await this.read()).offers;
  }

  /** Every witnessed trade waiting for its witness, or for its refund. */
  async escrows(): Promise<EscrowUtxo[]> {
    return (await this.read()).escrows;
  }

  private async findOffer(ref: OutRef): Promise<OfferUtxo> {
    const found = (await this.offers()).find((o) => sameRef(o.ref, ref));
    if (found === undefined) throw new Error("That offer is no longer open");
    return found;
  }

  private async findEscrow(ref: OutRef): Promise<EscrowUtxo> {
    const found = (await this.escrows()).find((e) => sameRef(e.ref, ref));
    if (found === undefined) throw new Error("That trade is no longer under review");
    return found;
  }

  // ---------------------------------------------------------------- offers

  /**
   * Build the transaction that posts an offer. The maker is the payer: they
   * are paid at the payer's address, and its payment key may cancel.
   */
  async post(
    payer: TxWallet,
    quote: {
      side: Side;
      give: bigint;
      ask: bigint;
      taker: string | null;
      expiresAt: number | null;
      witness: string | null;
    },
  ): Promise<{ built: BuiltTx; offer: Offer }> {
    if (quote.give <= 0n || quote.ask <= 0n) throw new Error("Both sides of the trade must be above zero");
    if (this.baseIsAda && quote.side === "sellBase" && quote.give < MIN_ADA_GIVE) {
      throw new Error("An offer must sell at least 2 ADA");
    }
    if (quote.expiresAt !== null && quote.expiresAt <= Date.now()) {
      throw new Error("The expiry is already past");
    }
    if (quote.witness !== null) {
      paymentKeyHash(quote.witness); // A witness signs with the key of their address.
      const size = notionalOf(quote);
      if (size <= otcFee(size) + witnessFee(size)) {
        throw new Error("A witnessed trade must be worth more than its fees");
      }
    }
    const { changeAddress } = await this.builder.readPayer(payer);
    paymentKeyHash(changeAddress); // The maker must be a key, so they can cancel.
    const offer: Offer = { maker: changeAddress, ...quote };
    // An offer selling a token holds a deposit of ADA beside it.
    const value =
      offer.side === "sellStable"
        ? this.stable(offer.give + makerPrepaid(offer), OFFER_DEPOSIT)
        : this.baseIsAda
          ? { lovelace: offer.give }
          : this.base(offer.give, OFFER_DEPOSIT);
    const parts = [
      output({
        address: this.script.address,
        value,
        datum: { type: "inline", data: otcDatum.offer(offer) },
      }),
    ];
    return { built: await this.builder.build(parts, { payer }), offer };
  }

  /** The checks every taking of an offer makes, and the chain's time. */
  private async taking(payer: TxWallet, offer: Offer) {
    const { changeAddress } = await this.builder.readPayer(payer);
    const takerKey = paymentKeyHash(changeAddress);
    if (offer.taker !== null && offer.taker !== takerKey) {
      throw new Error("This offer is private to another wallet");
    }
    const now = await chainTime(this.chain.provider);
    if (offer.expiresAt !== null && now >= offer.expiresAt) throw new Error("This offer has expired");
    const until = offer.expiresAt === null ? now + TX_TTL_MS : Math.min(offer.expiresAt, now + TX_TTL_MS);
    return { changeAddress, takerKey, now, until };
  }

  /**
   * Build the transaction that fills an offer without a witness, whole. The
   * taker is the payer: they pay the maker and the fee, and get what the
   * offer held. On a desk that trades two stablecoins, `feeIn` chooses which
   * of them the fee is paid in.
   */
  async fill(
    payer: TxWallet,
    ref: OutRef,
    feeIn: FeeIn = "stable",
    /** Records the same transaction carries, as when a quote is accepted and its request closed. */
    also: MetadataPart[] = [],
  ): Promise<{ built: BuiltTx; offer: Offer; fee: bigint }> {
    const { utxo, offer } = await this.findOffer(ref);
    if (offer.witness !== null) throw new Error("This offer needs its witness: accept it instead");
    if (feeIn === "base" && this.baseIsAda) throw new Error("This desk takes its fee in its stablecoin only");
    const { takerKey, until } = await this.taking(payer, offer);

    const fee = otcFee(notionalOf(offer));
    const tag = { type: "inline" as const, data: outputRefToData(ref) };
    const deposit = quantity(utxo, "lovelace");
    // The maker of an offer that held a token gets its deposit back with the payment.
    const makerValue =
      offer.side === "sellStable"
        ? this.base(offer.ask, deposit)
        : this.baseIsAda
          ? this.stable(offer.ask)
          : this.stable(offer.ask, carry(deposit));

    const parts = [
      offer.taker !== null && guard.pubKey({ keyHash: takerKey }),
      spend.plutus({
        utxo,
        script: this.script.script,
        redeemer: {
          data: (tx) => otcRedeemer.fill(tx.output("maker"), fee > 0n ? tx.output("fee") : 0),
        },
      }),
      output({ label: "maker", address: offer.maker, value: makerValue, datum: tag }),
      fee > 0n &&
        output({
          label: "fee",
          address: this.config.feeAddress,
          value: feeIn === "base" ? this.base(fee) : this.stable(fee),
          datum: tag,
        }),
      offer.expiresAt !== null && validity({ until }),
      ...also,
    ];
    return { built: await this.builder.build(parts, { payer }), offer, fee };
  }

  /** Build the transaction in which the maker takes an open offer back. */
  async cancel(payer: TxWallet, ref: OutRef): Promise<BuiltTx> {
    const { utxo, offer } = await this.findOffer(ref);
    const parts = [
      guard.pubKey({ keyHash: paymentKeyHash(offer.maker) }),
      spend.plutus({ utxo, script: this.script.script, redeemer: { data: otcRedeemer.cancel() } }),
      output({ address: offer.maker, value: utxo.output.amount }),
    ];
    return this.builder.build(parts, { payer });
  }

  // ---------------------------------------------------------------- witnessed trades

  /**
   * Build the transaction in which the taker signs a witnessed trade. Both
   * sides go into an escrow at the desk's address, with the fees and 5 ADA
   * to settle it with, for the witness to review within 96 hours.
   */
  async accept(payer: TxWallet, ref: OutRef): Promise<{ built: BuiltTx; escrow: Escrow }> {
    const { utxo, offer } = await this.findOffer(ref);
    if (offer.witness === null) throw new Error("This offer has no witness: fill it instead");
    const { changeAddress, takerKey, now, until } = await this.taking(payer, offer);

    const deposit = quantity(utxo, "lovelace");
    // The lower bound becomes a slot, which starts on a whole second.
    const start = Math.floor(now / 1000) * 1000;
    const escrow: Escrow = {
      offer,
      offerRef: ref,
      taker: changeAddress,
      deposit,
      deadline: start + REVIEW_WINDOW_MS,
    };
    // Everything the offer held, the taker's side in the taker's asset, and
    // the ADA to settle it with.
    const held: Value = {};
    for (const a of utxo.output.amount) held[a.unit] = BigInt(a.quantity);
    const value = plus(
      plus(held, "lovelace", ESCROW_SETTLE_LOVELACE),
      offer.side === "sellBase" ? this.stableUnit : this.baseUnit,
      takerContribution(offer),
    );

    const parts = [
      guard.pubKey({ keyHash: takerKey }),
      spend.plutus({
        utxo,
        script: this.script.script,
        redeemer: { data: (tx) => otcRedeemer.accept(tx.output("escrow")) },
      }),
      output({
        label: "escrow",
        address: this.script.address,
        value,
        datum: { type: "inline", data: otcDatum.escrow(escrow) },
      }),
      validity({ from: start, until }),
    ];
    return { built: await this.builder.build(parts, { payer }), escrow };
  }

  /**
   * Build the transaction in which the witness approves a trade: the maker,
   * the taker, the desk and the witness are paid. The witness is the payer
   * and signs.
   */
  async approve(payer: TxWallet, ref: OutRef): Promise<BuiltTx> {
    const { utxo, escrow } = await this.findEscrow(ref);
    const { offer } = escrow;
    const witness = offer.witness!;
    const now = await chainTime(this.chain.provider);
    if (now >= escrow.deadline) throw new Error("The review window has closed: the trade can only be refunded");

    const size = notionalOf(offer);
    const deskFee = otcFee(size);
    const wFee = witnessFee(size);
    const cut = platformCut(wFee);
    const tag = { type: "inline" as const, data: outputRefToData(ref) };
    const stable = (n: bigint) => this.stable(n);

    // A maker whose offer held a token gets its deposit back with the payment.
    const toMaker =
      offer.side === "sellStable"
        ? this.base(offer.ask, escrow.deposit)
        : this.baseIsAda
          ? stable(offer.ask - makerHalf(wFee))
          : this.stable(offer.ask - makerHalf(wFee), carry(escrow.deposit));
    const toTaker =
      offer.side === "sellBase" ? this.base(offer.give) : stable(offer.give - deskFee - takerHalf(wFee));

    const parts = [
      guard.pubKey({ keyHash: paymentKeyHash(witness) }),
      spend.plutus({
        utxo,
        script: this.script.script,
        redeemer: {
          data: (tx) =>
            otcRedeemer.approve(tx.output("maker"), tx.output("taker"), tx.output("fee"), tx.output("witness")),
        },
      }),
      output({ label: "maker", address: offer.maker, value: toMaker, datum: tag }),
      output({ label: "taker", address: escrow.taker, value: toTaker, datum: tag }),
      output({ label: "fee", address: this.config.feeAddress, value: stable(deskFee + cut), datum: tag }),
      output({ label: "witness", address: witness, value: stable(wFee - cut), datum: tag }),
      validity({ until: Math.min(escrow.deadline, now + TX_TTL_MS) }),
    ];
    return this.builder.build(parts, { payer });
  }

  /** Each party's refund: exactly what they put in, and the taker's settlement ADA. */
  private refundParts(utxo: UTxO, escrow: Escrow, ref: OutRef, redeemer: "reject" | "refund") {
    const { offer } = escrow;
    const tag = { type: "inline" as const, data: outputRefToData(ref) };
    const toMaker =
      offer.side === "sellStable"
        ? this.stable(offer.give + makerPrepaid(offer), escrow.deposit)
        : this.baseIsAda
          ? { lovelace: offer.give }
          : this.base(offer.give, escrow.deposit);
    const toTaker =
      offer.side === "sellBase"
        ? this.stable(takerContribution(offer), ESCROW_SETTLE_LOVELACE)
        : this.base(takerContribution(offer), ESCROW_SETTLE_LOVELACE);
    return [
      spend.plutus({
        utxo,
        script: this.script.script,
        redeemer: { data: (tx) => otcRedeemer[redeemer](tx.output("maker"), tx.output("taker")) },
      }),
      output({ label: "maker", address: offer.maker, value: toMaker, datum: tag }),
      output({ label: "taker", address: escrow.taker, value: toTaker, datum: tag }),
    ];
  }

  /** Build the transaction in which the witness rejects a trade. No fees; both parties get their funds back. */
  async reject(payer: TxWallet, ref: OutRef): Promise<BuiltTx> {
    const { utxo, escrow } = await this.findEscrow(ref);
    const parts = [
      guard.pubKey({ keyHash: paymentKeyHash(escrow.offer.witness!) }),
      ...this.refundParts(utxo, escrow, ref, "reject"),
    ];
    return this.builder.build(parts, { payer });
  }

  /**
   * Build the transaction that refunds a trade whose witness did not decide
   * within 96 hours. Anyone may submit it; the funds only go back to the two
   * parties.
   */
  async refund(payer: TxWallet, ref: OutRef): Promise<BuiltTx> {
    const { utxo, escrow } = await this.findEscrow(ref);
    const now = await chainTime(this.chain.provider);
    // The lower bound must be after the deadline: the next whole second.
    const from = Math.floor(escrow.deadline / 1000) * 1000 + 1000;
    if (now < from) {
      throw new Error(`The review window is open until ${new Date(escrow.deadline).toISOString()}`);
    }
    const parts = [...this.refundParts(utxo, escrow, ref, "refund"), validity({ from })];
    return this.builder.build(parts, { payer });
  }
}

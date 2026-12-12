//// OTC Desk — on-chain types. See `spec/otc.md`.

use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference}

/// Everything fixed for every offer on the desk. The single parameter of the
/// `otc_offer` validator: one stablecoin and one fee address make one desk,
/// with one script address where all of its offers sit.
pub type DeskConfig {
  /// The stablecoin ADA is traded against (USDCx; tUSDCx on test networks).
  stable_policy: PolicyId,
  stable_name: AssetName,
  /// Where the desk's fees, and its share of witness fees, are paid.
  fee_address: Address,
}

/// Which way an offer trades.
pub type Side {
  /// The offer holds ADA and asks for the stablecoin.
  SellAda
  /// The offer holds the stablecoin and asks for ADA.
  SellStable
}

/// One firm quote, filled whole or not at all.
pub type Offer {
  /// Where the maker is paid. Its payment part is a key, which also
  /// authorises cancelling.
  maker: Address,
  side: Side,
  /// What the offer holds: lovelace for `SellAda`, stablecoin units for
  /// `SellStable`.
  give: Int,
  /// What the maker is paid: stablecoin units for `SellAda`, lovelace for
  /// `SellStable`.
  ask: Int,
  /// The only key that may take the offer, for a private deal. None: anyone.
  taker: Option<VerificationKeyHash>,
  /// POSIX ms after which the offer can no longer be taken. None: never.
  expires_at: Option<Int>,
  /// A witness who must approve the trade before it settles. Paid at this
  /// address, whose payment part is the key that signs. None: no witness.
  witness: Option<Address>,
}

/// A witnessed trade both parties have signed, waiting for its witness.
pub type Escrow {
  /// The offer, as the maker posted it.
  offer: Offer,
  /// The offer UTxO this escrow came from, so one escrow answers for one offer.
  offer_ref: OutputReference,
  /// Where the taker is paid. Its payment part is the key that accepted.
  taker: Address,
  /// Lovelace the maker's offer held, which goes back to the maker.
  deposit: Int,
  /// POSIX ms. The witness may approve until then; after it, either party
  /// may take their own funds back.
  deadline: Int,
}

/// What a UTxO at the desk's address holds.
pub type OtcDatum {
  /// An open offer.
  OfferDatum { offer: Offer }
  /// A witnessed trade waiting for review.
  EscrowDatum { escrow: Escrow }
}

pub type OtcRedeemer {
  /// An offer without a witness is filled. `maker_out` pays the maker,
  /// `fee_out` the desk.
  Fill { maker_out: Int, fee_out: Int }
  /// The maker takes an open offer back.
  Cancel
  /// The taker of an offer with a witness signs the trade, and both sides go
  /// into escrow at `escrow_out`.
  Accept { escrow_out: Int }
  /// The witness approves: the escrow pays both parties, the desk and the
  /// witness.
  Approve { maker_out: Int, taker_out: Int, fee_out: Int, witness_out: Int }
  /// The witness rejects: each party gets back what they put in. No fees.
  Reject { maker_out: Int, taker_out: Int }
  /// The deadline passed without a decision: each party gets back what they
  /// put in. No fees. Anyone may submit it.
  Refund { maker_out: Int, taker_out: Int }
}

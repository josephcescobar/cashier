//// OTC Desk — on-chain types. See `spec/otc.md`.

use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}

/// Everything fixed for every offer on the desk. The single parameter of the
/// `otc_offer` validator: one stablecoin and one fee address make one desk,
/// with one script address where all of its offers sit.
pub type DeskConfig {
  /// The stablecoin ADA is traded against (USDCx; a test token on testnets).
  stable_policy: PolicyId,
  stable_name: AssetName,
  /// Where the desk's fees are paid.
  fee_address: Address,
}

/// Which way an offer trades.
pub type Side {
  /// The offer holds ADA and asks for the stablecoin.
  SellAda
  /// The offer holds the stablecoin and asks for ADA.
  SellStable
}

/// Datum of an offer UTxO: one firm quote, filled whole or not at all.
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
  /// The only key that may fill the offer, for a private deal. None: anyone.
  taker: Option<VerificationKeyHash>,
  /// POSIX ms after which the offer can no longer be filled. None: never.
  expires_at: Option<Int>,
}

pub type OfferRedeemer {
  /// The offer is filled. `maker_out` is the output that pays the maker,
  /// `fee_out` the output that pays the fee.
  Fill { maker_out: Int, fee_out: Int }
  /// The maker takes the offer back.
  Cancel
}

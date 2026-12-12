//// OTC Desk — the rules of an offer. See `spec/otc.md`.
////
//// An offer is one UTxO at the `otc_offer` address. It holds what the maker
//// gives and, in its datum, what the maker asks for. It leaves the script in
//// one of two ways: filled whole, in one transaction that pays the maker and
//// the desk's fee, or cancelled by the maker.

use aiken/collection/list
use aiken/interval.{Finite}
use cardano/address.{VerificationKey}
use cardano/assets.{Value}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use otc/types.{DeskConfig, Offer, SellAda, SellStable}

// ------------------------------------------------------------ fees

/// Trade sizes, in the stablecoin's smallest units (6 decimal places), at
/// which the fee steps down: $100,000 and $1,000,000.
pub const tier_one_limit = 100_000_000_000

pub const tier_two_limit = 1_000_000_000_000

/// The fee rate, in hundredths of a percent, for a trade worth `notional`
/// stablecoin units: 0.25% below $100,000, 0.15% below $1,000,000, 0.10%
/// from there up.
pub fn fee_bps(notional: Int) -> Int {
  if notional < tier_one_limit {
    25
  } else if notional < tier_two_limit {
    15
  } else {
    10
  }
}

/// The fee for a trade worth `notional` stablecoin units, rounded down.
pub fn fee(notional: Int) -> Int {
  notional * fee_bps(notional) / 10_000
}

/// What a trade is worth: its stablecoin side.
pub fn notional(offer: Offer) -> Int {
  when offer.side is {
    SellAda -> offer.ask
    SellStable -> offer.give
  }
}

// ------------------------------------------------------------ helpers

fn stable_of(value: Value, config: DeskConfig) -> Int {
  assets.quantity_of(value, config.stable_policy, config.stable_name)
}

/// An output that pays for this one offer: it carries the offer's output
/// reference as its inline datum, so one payment cannot settle two offers.
fn tagged(output: Output, own_ref: OutputReference) -> Bool {
  let tag: Data = own_ref
  output.datum == InlineDatum(tag)
}

/// Whether the transaction can only be valid at or before `deadline`.
fn ends_by(self: Transaction, deadline: Int) -> Bool {
  when self.validity_range.upper_bound.bound_type is {
    Finite(upper) -> upper <= deadline
    _ -> False
  }
}

// ------------------------------------------------------------ actions

/// The offer is filled whole: the maker gets what they asked for, the desk
/// gets its fee, and the taker gets the rest.
pub fn validate_fill(
  config: DeskConfig,
  offer: Offer,
  own_ref: OutputReference,
  maker_out: Int,
  fee_out: Int,
  self: Transaction,
) -> Bool {
  expect Some(own_input) = transaction.find_input(self.inputs, own_ref)
  let held = own_input.output.value
  let deposit = assets.lovelace_of(held)
  expect Some(paid) = list.at(self.outputs, maker_out)

  let for_taker = when offer.taker is {
    None -> True
    Some(key) -> list.has(self.extra_signatories, key)
  }
  let in_time = when offer.expires_at is {
    None -> True
    Some(deadline) -> ends_by(self, deadline)
  }
  // The offer holds what its datum says it gives.
  let holds_give = when offer.side is {
    SellAda -> deposit >= offer.give
    SellStable -> stable_of(held, config) >= offer.give
  }
  // The maker is paid what they asked for. Selling the stablecoin, they also
  // get back the ADA the offer held beside it.
  let maker_paid = when offer.side is {
    SellAda -> stable_of(paid.value, config) >= offer.ask
    SellStable -> assets.lovelace_of(paid.value) >= offer.ask + deposit
  }
  let due = fee(notional(offer))
  let fee_paid = due == 0 || {
      expect Some(fee_output) = list.at(self.outputs, fee_out)
      and {
        fee_output.address == config.fee_address,
        stable_of(fee_output.value, config) >= due,
        tagged(fee_output, own_ref),
      }
    }

  and {
    offer.give > 0,
    offer.ask > 0,
    for_taker,
    in_time,
    holds_give,
    paid.address == offer.maker,
    maker_paid,
    tagged(paid, own_ref),
    fee_paid,
  }
}

/// The maker takes the offer back. Only the key of the maker's address can.
pub fn validate_cancel(offer: Offer, self: Transaction) -> Bool {
  expect VerificationKey(key) = offer.maker.payment_credential
  list.has(self.extra_signatories, key)
}

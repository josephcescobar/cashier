//// OTC Desk — the rules of an offer and of a witnessed trade. See
//// `spec/otc.md`.
////
//// An offer is one UTxO at the `otc_offer` address. It holds what the maker
//// gives and, in its datum, what the maker asks for.
////
//// A desk trades one pair: its base asset (ADA, or a second stablecoin)
//// against its stablecoin. Trades are sized, and fees counted, in the
//// stablecoin. On a desk that trades two stablecoins the fee may be paid in
//// either of them.
////
//// - Without a witness, it is filled whole in one transaction that pays the
////   maker and the desk's fee, or cancelled by the maker.
//// - With a witness, the taker's acceptance puts both sides into an escrow
////   UTxO at the same address. The witness then approves (everyone is paid)
////   or rejects (everyone gets their own funds back). If the witness does
////   nothing for 96 hours, either party can take their own funds back.

use aiken/collection/list
use aiken/interval.{Finite}
use aiken/math
use cardano/address.{Address, VerificationKey}
use cardano/assets.{Assets}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction,
}
use otc/types.{
  Ada, Coin, DeskConfig, Escrow, EscrowDatum, Offer, OtcDatum, SellBase,
  SellStable,
}

// ------------------------------------------------------------ fees

/// Trade sizes, in the stablecoin's smallest units (6 decimal places), at
/// which the desk fee steps down: $100,000 and $1,000,000.
pub const tier_one_limit = 100_000_000_000

pub const tier_two_limit = 1_000_000_000_000

/// The desk fee rate, in hundredths of a percent, for a trade worth
/// `notional`: 0.25% below $100,000, 0.15% below $1,000,000, 0.10% from there.
pub fn fee_bps(notional: Int) -> Int {
  if notional < tier_one_limit {
    25
  } else if notional < tier_two_limit {
    15
  } else {
    10
  }
}

/// The desk fee for a trade worth `notional` stablecoin units, rounded down.
/// The taker pays it.
pub fn fee(notional: Int) -> Int {
  notional * fee_bps(notional) / 10_000
}

/// What a trade is worth: its stablecoin side.
pub fn notional(offer: Offer) -> Int {
  when offer.side is {
    SellBase -> offer.ask
    SellStable -> offer.give
  }
}

/// The witness fee rate, in hundredths of a percent: 0.10%.
pub const witness_bps = 10

/// The smallest witness fee: $100.
pub const witness_minimum = 100_000_000

/// The platform's share of a witness fee, in percent. The witness gets the rest.
pub const platform_share = 20

/// How long a witness has to decide, in ms: 96 hours, so a review that falls
/// on a weekend still has a working day on each side of it.
pub const review_window = 345_600_000

/// How wide the validity range of an acceptance may be, in ms: 30 minutes.
/// The review window is counted from the range's lower bound, and a
/// transaction lands inside its range, so a witness always has 96 hours less
/// at most this much. Without it, a taker could date the lower bound far in
/// the past and leave the witness no time at all.
pub const accept_range = 1_800_000

/// The witness fee for a trade worth `notional`: 0.10%, at least $100.
pub fn witness_fee(notional: Int) -> Int {
  math.max(notional * witness_bps / 10_000, witness_minimum)
}

/// The maker's half of a witness fee, rounded down.
pub fn maker_half(witness_fee: Int) -> Int {
  witness_fee / 2
}

/// The taker's half of a witness fee: the rest of it.
pub fn taker_half(witness_fee: Int) -> Int {
  witness_fee - maker_half(witness_fee)
}

/// The platform's share of a witness fee, rounded down.
pub fn platform_cut(witness_fee: Int) -> Int {
  witness_fee * platform_share / 100
}

// ------------------------------------------------------------ what each side puts in

/// The stablecoin an offer with a witness must hold beside its `give` when it
/// sells the stablecoin: the maker's half of the witness fee. Zero otherwise.
pub fn maker_prepaid(offer: Offer) -> Int {
  when offer.witness is {
    None -> 0
    Some(_) ->
      when offer.side is {
        SellBase -> 0
        SellStable -> maker_half(witness_fee(notional(offer)))
      }
  }
}

/// What the escrow must hold from the taker, in the taker's asset: the price,
/// plus the desk fee and the taker's half of the witness fee when the taker
/// pays in the stablecoin.
pub fn taker_contribution(offer: Offer) -> Int {
  when offer.side is {
    SellBase -> offer.ask + fee(offer.ask) + taker_half(witness_fee(offer.ask))
    SellStable -> offer.ask
  }
}

// ------------------------------------------------------------ helpers

fn stable_of(value: Assets, config: DeskConfig) -> Int {
  assets.quantity_of(value, config.stable_policy, config.stable_name)
}

/// How much of the desk's base asset `value` holds: lovelace on an ADA desk.
fn base_of(value: Assets, config: DeskConfig) -> Int {
  when config.base is {
    Ada -> assets.lovelace_of(value)
    Coin { policy, name } -> assets.quantity_of(value, policy, name)
  }
}

/// Whether `value` holds `amount` of the base asset and, beside it, `deposit`
/// lovelace. On an ADA desk the two are the same asset and add up.
fn holds_base(
  value: Assets,
  config: DeskConfig,
  amount: Int,
  deposit: Int,
) -> Bool {
  when config.base is {
    Ada -> assets.lovelace_of(value) >= amount + deposit
    Coin { policy, name } -> and {
        assets.quantity_of(value, policy, name) >= amount,
        assets.lovelace_of(value) >= deposit,
      }
  }
}

/// Whether `value` holds both sides of a witnessed trade: what the maker put
/// in beside the deposit the offer held, and what the taker owes for it. An
/// escrow must hold this when it is made, and still hold it when it is
/// settled: anyone can send a UTxO here with an escrow datum of their own
/// making, and one that held less would be settled out of the settler's
/// own wallet.
fn holds_both_sides(
  config: DeskConfig,
  offer: Offer,
  value: Assets,
  deposit: Int,
) -> Bool {
  let back = deposit_back(config, offer, deposit)
  when offer.side is {
    SellBase -> and {
        holds_base(value, config, offer.give, back),
        stable_of(value, config) >= taker_contribution(offer),
      }
    SellStable -> and {
        stable_of(value, config) >= offer.give + maker_prepaid(offer),
        holds_base(value, config, taker_contribution(offer), back),
      }
  }
}

/// How much of the lovelace an offer held is a deposit that goes back to its
/// maker: all of it, except on an offer selling ADA, where the lovelace is
/// the trade itself.
fn deposit_back(config: DeskConfig, offer: Offer, deposit: Int) -> Int {
  when offer.side is {
    SellStable -> deposit
    SellBase ->
      when config.base is {
        Ada -> 0
        Coin { .. } -> deposit
      }
  }
}

/// What `value` counts for toward a fee. The desk's stablecoin always counts.
/// On a desk that trades two stablecoins the other one counts too, unit for
/// unit: the desk accepts its fee in either.
fn fee_value(value: Assets, config: DeskConfig) -> Int {
  let stable = stable_of(value, config)
  when config.base is {
    Ada -> stable
    Coin { policy, name } ->
      if policy == config.stable_policy && name == config.stable_name {
        // Not a pair: the one coin is not counted twice.
        stable
      } else {
        stable + assets.quantity_of(value, policy, name)
      }
  }
}

/// An output that pays for one offer or escrow: it carries that UTxO's output
/// reference as its inline datum, so one payment cannot settle two of them.
fn tagged(output: Output, own_ref: OutputReference) -> Bool {
  let tag: Data = own_ref
  output.datum == InlineDatum(tag)
}

/// The output at `index`, paid to `to` and tagged for `own_ref`.
fn payment(
  self: Transaction,
  index: Int,
  to: Address,
  own_ref: OutputReference,
) -> Output {
  expect Some(output) = list.at(self.outputs, index)
  expect output.address == to
  expect tagged(output, own_ref)
  output
}

/// Whether the transaction can only be valid at or before `deadline`.
fn ends_by(self: Transaction, deadline: Int) -> Bool {
  when self.validity_range.upper_bound.bound_type is {
    Finite(upper) -> upper <= deadline
    _ -> False
  }
}

/// Whether the transaction can only be valid after `deadline`.
fn starts_after(self: Transaction, deadline: Int) -> Bool {
  when self.validity_range.lower_bound.bound_type is {
    Finite(lower) -> lower > deadline
    _ -> False
  }
}

fn signed_by_key_of(self: Transaction, address: Address) -> Bool {
  expect VerificationKey(key) = address.payment_credential
  list.has(self.extra_signatories, key)
}

fn own_input(self: Transaction, own_ref: OutputReference) -> Input {
  expect Some(input) = transaction.find_input(self.inputs, own_ref)
  input
}

/// What every taking of an offer checks: it is well-formed, holds what it
/// says, is open to this taker and has not expired.
fn can_take(
  config: DeskConfig,
  offer: Offer,
  held: Assets,
  self: Transaction,
) -> Bool {
  let for_taker = when offer.taker is {
    None -> True
    Some(key) -> list.has(self.extra_signatories, key)
  }
  let in_time = when offer.expires_at is {
    None -> True
    Some(deadline) -> ends_by(self, deadline)
  }
  let holds_give = when offer.side is {
    SellBase -> base_of(held, config) >= offer.give
    SellStable -> stable_of(held, config) >= offer.give + maker_prepaid(offer)
  }
  and {
    offer.give > 0,
    offer.ask > 0,
    for_taker,
    in_time,
    holds_give,
  }
}

// ------------------------------------------------------------ offers

/// An offer without a witness is filled whole: the maker gets what they asked
/// for, the desk gets its fee, and the taker gets the rest.
pub fn validate_fill(
  config: DeskConfig,
  offer: Offer,
  own_ref: OutputReference,
  maker_out: Int,
  fee_out: Int,
  self: Transaction,
) -> Bool {
  expect None = offer.witness
  let held = own_input(self, own_ref).output.value
  let deposit = assets.lovelace_of(held)
  let paid = payment(self, maker_out, offer.maker, own_ref)

  // Selling a token, the maker also gets back the ADA held beside it.
  let back = deposit_back(config, offer, deposit)
  let maker_paid = when offer.side is {
    SellBase -> and {
        stable_of(paid.value, config) >= offer.ask,
        assets.lovelace_of(paid.value) >= back,
      }
    SellStable -> holds_base(paid.value, config, offer.ask, back)
  }
  let due = fee(notional(offer))
  let fee_paid = due == 0 || and {
    fee_out != maker_out,
    fee_value(payment(self, fee_out, config.fee_address, own_ref).value, config) >= due,
  }

  and {
    can_take(config, offer, held, self),
    maker_paid,
    fee_paid,
  }
}

/// The maker takes an open offer back. Only the key of the maker's address can.
pub fn validate_cancel(offer: Offer, self: Transaction) -> Bool {
  signed_by_key_of(self, offer.maker)
}

/// The taker of an offer with a witness signs the trade. Both sides, the desk
/// fee and both halves of the witness fee go into one escrow UTxO, at this
/// script, with a deadline 96 hours from the transaction's start. The
/// transaction's validity range is at most 30 minutes wide, so its start is
/// close to the moment it lands.
pub fn validate_accept(
  config: DeskConfig,
  offer: Offer,
  own_ref: OutputReference,
  escrow_out: Int,
  self: Transaction,
) -> Bool {
  expect Some(_) = offer.witness
  let input = own_input(self, own_ref)
  let held = input.output.value
  let deposit = assets.lovelace_of(held)

  expect Some(output) = list.at(self.outputs, escrow_out)
  expect InlineDatum(raw) = output.datum
  expect EscrowDatum { escrow }: OtcDatum = raw
  expect Finite(start) = self.validity_range.lower_bound.bound_type
  expect Finite(end) = self.validity_range.upper_bound.bound_type
  let size = notional(offer)

  and {
    can_take(config, offer, held, self),
    // A trade must be worth more than what is taken out of it.
    size > fee(size) + witness_fee(size),
    output.address == input.output.address,
    output.reference_script == None,
    escrow.offer == offer,
    escrow.offer_ref == own_ref,
    escrow.deposit == deposit,
    end - start <= accept_range,
    escrow.deadline == start + review_window,
    signed_by_key_of(self, escrow.taker),
    // Both sides and the fees, in the escrow.
    holds_both_sides(config, offer, output.value, deposit),
  }
}

// ------------------------------------------------------------ escrows

/// Whether the escrow being spent holds both sides of its trade.
fn escrow_is_whole(
  config: DeskConfig,
  escrow: Escrow,
  own_ref: OutputReference,
  self: Transaction,
) -> Bool {
  holds_both_sides(
    config,
    escrow.offer,
    own_input(self, own_ref).output.value,
    escrow.deposit,
  )
}

/// Each party gets back exactly what they put in, tagged for this escrow.
fn refunded(
  config: DeskConfig,
  escrow: Escrow,
  own_ref: OutputReference,
  maker_out: Int,
  taker_out: Int,
  self: Transaction,
) -> Bool {
  let offer = escrow.offer
  let to_maker = payment(self, maker_out, offer.maker, own_ref).value
  let to_taker = payment(self, taker_out, escrow.taker, own_ref).value
  let maker_back = when offer.side is {
    SellBase ->
      holds_base(
        to_maker,
        config,
        offer.give,
        deposit_back(config, offer, escrow.deposit),
      )
    SellStable -> and {
        stable_of(to_maker, config) >= offer.give + maker_prepaid(offer),
        assets.lovelace_of(to_maker) >= escrow.deposit,
      }
  }
  let taker_back = when offer.side is {
    SellBase -> stable_of(to_taker, config) >= taker_contribution(offer)
    SellStable -> base_of(to_taker, config) >= taker_contribution(offer)
  }
  and {
    escrow_is_whole(config, escrow, own_ref, self),
    maker_out != taker_out,
    maker_back,
    taker_back,
  }
}

/// The witness approves before the deadline. The maker gets their price less
/// their half of the witness fee, the taker gets what the offer held less the
/// desk fee and their half when they are paid in the stablecoin, the desk
/// gets its fee and its share of the witness fee, and the witness the rest.
/// The witness is paid in the desk's stablecoin.
pub fn validate_approve(
  config: DeskConfig,
  escrow: Escrow,
  own_ref: OutputReference,
  maker_out: Int,
  taker_out: Int,
  fee_out: Int,
  witness_out: Int,
  self: Transaction,
) -> Bool {
  let offer = escrow.offer
  expect Some(witness) = offer.witness
  let size = notional(offer)
  let desk_fee = fee(size)
  let w_fee = witness_fee(size)
  let cut = platform_cut(w_fee)

  let to_maker = payment(self, maker_out, offer.maker, own_ref).value
  let to_taker = payment(self, taker_out, escrow.taker, own_ref).value
  let to_desk = payment(self, fee_out, config.fee_address, own_ref).value
  let to_witness = payment(self, witness_out, witness, own_ref).value

  let parties_paid = when offer.side is {
    SellBase -> and {
        stable_of(to_maker, config) >= offer.ask - maker_half(w_fee),
        assets.lovelace_of(to_maker) >= deposit_back(
          config,
          offer,
          escrow.deposit,
        ),
        base_of(to_taker, config) >= offer.give,
      }
    SellStable -> and {
        holds_base(to_maker, config, offer.ask, escrow.deposit),
        stable_of(to_taker, config) >= offer.give - desk_fee - taker_half(w_fee),
      }
  }

  and {
    signed_by_key_of(self, witness),
    ends_by(self, escrow.deadline),
    escrow_is_whole(config, escrow, own_ref, self),
    // Four different outputs, so one cannot count twice.
    list.unique([maker_out, taker_out, fee_out, witness_out]) == [
      maker_out, taker_out, fee_out, witness_out,
    ],
    parties_paid,
    fee_value(to_desk, config) >= desk_fee + cut,
    stable_of(to_witness, config) >= w_fee - cut,
  }
}

/// The witness rejects: no trade, no fees.
pub fn validate_reject(
  config: DeskConfig,
  escrow: Escrow,
  own_ref: OutputReference,
  maker_out: Int,
  taker_out: Int,
  self: Transaction,
) -> Bool {
  expect Some(witness) = escrow.offer.witness
  and {
    signed_by_key_of(self, witness),
    refunded(config, escrow, own_ref, maker_out, taker_out, self),
  }
}

/// The deadline has passed with no decision: no trade, no fees. Anyone may
/// submit it, since the funds can only go back where they came from.
pub fn validate_refund(
  config: DeskConfig,
  escrow: Escrow,
  own_ref: OutputReference,
  maker_out: Int,
  taker_out: Int,
  self: Transaction,
) -> Bool {
  and {
    starts_after(self, escrow.deadline),
    refunded(config, escrow, own_ref, maker_out, taker_out, self),
  }
}

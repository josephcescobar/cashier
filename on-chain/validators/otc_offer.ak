//// OTC Desk — the offers of one desk. See `spec/otc.md`.
////
//// Every offer on a desk sits at this script's address. The rules themselves
//// live in `otc/rules`.

use aiken/interval
use cardano/address.{Address, from_script, from_verification_key}
use cardano/assets.{Value}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use otc/rules
use otc/types.{
  Cancel, DeskConfig, Fill, Offer, OfferRedeemer, SellAda, SellStable,
}

validator otc_offer(config: DeskConfig) {
  spend(
    datum: Option<Offer>,
    redeemer: OfferRedeemer,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(offer) = datum
    when redeemer is {
      Fill { maker_out, fee_out } ->
        rules.validate_fill(config, offer, own_ref, maker_out, fee_out, self)
      Cancel -> rules.validate_cancel(offer, self)
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

const stable_policy = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const stable_name = "tUSD"

const maker_key = #"11111111111111111111111111111111111111111111111111111111"

const taker_key = #"22222222222222222222222222222222222222222222222222222222"

const fee_key = #"33333333333333333333333333333333333333333333333333333333"

const script_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

/// $25,000 in the stablecoin's smallest units.
const usd_25k = 25_000_000_000

/// 50,000 ADA in lovelace.
const ada_50k = 50_000_000_000

fn desk() -> DeskConfig {
  DeskConfig {
    stable_policy,
    stable_name,
    fee_address: from_verification_key(fee_key),
  }
}

fn own_ref() -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: 0,
  }
}

fn other_ref() -> OutputReference {
  let base = own_ref()
  OutputReference { ..base, output_index: 1 }
}

fn tag(reference: OutputReference) -> Data {
  let data: Data = reference
  data
}

fn sell_ada() -> Offer {
  Offer {
    maker: from_verification_key(maker_key),
    side: SellAda,
    give: ada_50k,
    ask: usd_25k,
    taker: None,
    expires_at: None,
  }
}

fn sell_stable() -> Offer {
  let base = sell_ada()
  Offer { ..base, side: SellStable, give: usd_25k, ask: ada_50k }
}

fn stable(quantity: Int) -> Value {
  assets.from_asset(stable_policy, stable_name, quantity)
    |> assets.add(assets.ada_policy_id, assets.ada_asset_name, 2_000_000)
}

/// The offer UTxO being spent, holding what `offer` gives.
fn offer_input(offer: Offer) -> Input {
  let value = when offer.side is {
    SellAda -> assets.from_lovelace(offer.give)
    SellStable -> stable(offer.give)
  }
  Input {
    output_reference: own_ref(),
    output: Output {
      address: from_script(script_hash),
      value,
      datum: InlineDatum(offer),
      reference_script: None,
    },
  }
}

fn pays(to: Address, value: Value, tagged_with: Data) -> Output {
  Output { address: to, value, datum: InlineDatum(tagged_with), reference_script: None }
}

/// A well-formed fill: the maker is paid what they asked, tagged with the
/// offer, and the fee goes to the fee address, tagged too.
fn filling(offer: Offer) -> Transaction {
  let maker_value = when offer.side is {
    SellAda -> stable(offer.ask)
    SellStable -> assets.from_lovelace(offer.ask + 2_000_000)
  }
  Transaction {
    ..placeholder,
    inputs: [offer_input(offer)],
    outputs: [
      pays(offer.maker, maker_value, tag(own_ref())),
      pays(
        desk().fee_address,
        stable(rules.fee(rules.notional(offer))),
        tag(own_ref()),
      ),
    ],
  }
}

fn fill(offer: Offer, self: Transaction) -> Bool {
  otc_offer.spend(
    desk(),
    Some(offer),
    Fill { maker_out: 0, fee_out: 1 },
    own_ref(),
    self,
  )
}

// ---- fees

test fee_is_25_bps_below_100k() {
  rules.fee(usd_25k) == 62_500_000
}

test fee_is_15_bps_from_100k() {
  rules.fee(100_000_000_000) == 150_000_000
}

test fee_is_10_bps_from_1m() {
  rules.fee(1_000_000_000_000) == 1_000_000_000
}

// ---- fill

test fills_an_ada_offer() {
  fill(sell_ada(), filling(sell_ada()))
}

test fills_a_stablecoin_offer() {
  fill(sell_stable(), filling(sell_stable()))
}

test refuses_paying_the_maker_less_than_asked() fail {
  let offer = sell_ada()
  let tx = filling(offer)
  expect [_, fee_output] = tx.outputs
  fill(
    offer,
    Transaction {
      ..tx,
      outputs: [
        pays(offer.maker, stable(offer.ask - 1), tag(own_ref())),
        fee_output,
      ],
    },
  )
}

test refuses_paying_someone_else() fail {
  let offer = sell_ada()
  let tx = filling(offer)
  expect [_, fee_output] = tx.outputs
  fill(
    offer,
    Transaction {
      ..tx,
      outputs: [
        pays(from_verification_key(taker_key), stable(offer.ask), tag(own_ref())),
        fee_output,
      ],
    },
  )
}

/// Selling the stablecoin, the maker also gets back the ADA held beside it.
test refuses_keeping_the_makers_deposit() fail {
  let offer = sell_stable()
  let tx = filling(offer)
  expect [_, fee_output] = tx.outputs
  fill(
    offer,
    Transaction {
      ..tx,
      outputs: [
        pays(offer.maker, assets.from_lovelace(offer.ask), tag(own_ref())),
        fee_output,
      ],
    },
  )
}

/// One payment cannot settle two offers: it names the offer it pays for.
test refuses_a_payment_tagged_for_another_offer() fail {
  let offer = sell_ada()
  let tx = filling(offer)
  expect [_, fee_output] = tx.outputs
  fill(
    offer,
    Transaction {
      ..tx,
      outputs: [pays(offer.maker, stable(offer.ask), tag(other_ref())), fee_output],
    },
  )
}

test refuses_a_short_fee() fail {
  let offer = sell_ada()
  let tx = filling(offer)
  expect [maker_output, _] = tx.outputs
  let due = rules.fee(rules.notional(offer))
  fill(
    offer,
    Transaction {
      ..tx,
      outputs: [
        maker_output,
        pays(desk().fee_address, stable(due - 1), tag(own_ref())),
      ],
    },
  )
}

test refuses_a_fee_paid_elsewhere() fail {
  let offer = sell_ada()
  let tx = filling(offer)
  expect [maker_output, fee_output] = tx.outputs
  fill(
    offer,
    Transaction {
      ..tx,
      outputs: [
        maker_output,
        Output { ..fee_output, address: from_verification_key(taker_key) },
      ],
    },
  )
}

/// An offer that holds less than its datum says cannot be filled.
test refuses_an_offer_holding_less_than_it_gives() fail {
  let offer = sell_stable()
  let tx = filling(offer)
  let input = offer_input(offer)
  let held = input.output
  let short = Output { ..held, value: stable(offer.give - 1) }
  fill(offer, Transaction { ..tx, inputs: [Input { ..input, output: short }] })
}

// ---- private offers

test fills_a_private_offer_signed_by_its_taker() {
  let base = sell_ada()
  let offer = Offer { ..base, taker: Some(taker_key) }
  fill(offer, Transaction { ..filling(offer), extra_signatories: [taker_key] })
}

test refuses_a_private_offer_to_anyone_else() fail {
  let base = sell_ada()
  let offer = Offer { ..base, taker: Some(taker_key) }
  fill(offer, Transaction { ..filling(offer), extra_signatories: [fee_key] })
}

// ---- expiry

test fills_before_expiry() {
  let base = sell_ada()
  let offer = Offer { ..base, expires_at: Some(10_000) }
  fill(
    offer,
    Transaction { ..filling(offer), validity_range: interval.before(9_000) },
  )
}

test refuses_a_fill_that_could_land_after_expiry() fail {
  let base = sell_ada()
  let offer = Offer { ..base, expires_at: Some(10_000) }
  fill(
    offer,
    Transaction { ..filling(offer), validity_range: interval.before(11_000) },
  )
}

test refuses_a_fill_with_no_upper_bound_once_it_expires() fail {
  let base = sell_ada()
  let offer = Offer { ..base, expires_at: Some(10_000) }
  fill(offer, filling(offer))
}

// ---- cancel

test maker_cancels() {
  otc_offer.spend(
    desk(),
    Some(sell_ada()),
    Cancel,
    own_ref(),
    Transaction { ..placeholder, extra_signatories: [maker_key] },
  )
}

test nobody_else_cancels() fail {
  otc_offer.spend(
    desk(),
    Some(sell_ada()),
    Cancel,
    own_ref(),
    Transaction { ..placeholder, extra_signatories: [taker_key] },
  )
}

test refuses_an_offer_with_no_datum() fail {
  otc_offer.spend(
    desk(),
    None,
    Cancel,
    own_ref(),
    Transaction { ..placeholder, extra_signatories: [maker_key] },
  )
}

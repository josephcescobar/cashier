//// OTC Desk — the offers and witnessed trades of one desk. See `spec/otc.md`.
////
//// Every offer, and every witnessed trade waiting for review, sits at this
//// script's address. The rules themselves live in `otc/rules`.

use aiken/interval
use cardano/address.{Address, from_script, from_verification_key}
use cardano/assets.{Assets}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use otc/rules
use otc/types.{
  Accept, Ada, Approve, Cancel, Coin, DeskConfig, Escrow, EscrowDatum, Fill,
  Offer, OfferDatum, OtcDatum, OtcRedeemer, Refund, Reject, SellBase, SellStable,
}

validator otc_offer(config: DeskConfig) {
  spend(
    datum: Option<OtcDatum>,
    redeemer: OtcRedeemer,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(held) = datum
    when held is {
      OfferDatum { offer } ->
        when redeemer is {
          Fill { maker_out, fee_out } ->
            rules.validate_fill(
              config,
              offer,
              own_ref,
              maker_out,
              fee_out,
              self,
            )
          Cancel -> rules.validate_cancel(offer, self)
          Accept { escrow_out } ->
            rules.validate_accept(config, offer, own_ref, escrow_out, self)
          _ -> False
        }
      EscrowDatum { escrow } ->
        when redeemer is {
          Approve { maker_out, taker_out, fee_out, witness_out } ->
            rules.validate_approve(
              config,
              escrow,
              own_ref,
              maker_out,
              taker_out,
              fee_out,
              witness_out,
              self,
            )
          Reject { maker_out, taker_out } ->
            rules.validate_reject(
              config,
              escrow,
              own_ref,
              maker_out,
              taker_out,
              self,
            )
          Refund { maker_out, taker_out } ->
            rules.validate_refund(
              config,
              escrow,
              own_ref,
              maker_out,
              taker_out,
              self,
            )
          _ -> False
        }
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

const stable_policy =
  #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const stable_name = "tUSDCx"

const maker_key = #"11111111111111111111111111111111111111111111111111111111"

const taker_key = #"22222222222222222222222222222222222222222222222222222222"

const fee_key = #"33333333333333333333333333333333333333333333333333333333"

const witness_key = #"44444444444444444444444444444444444444444444444444444444"

const script_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

/// $25,000 in the stablecoin's smallest units.
const usd_25k = 25_000_000_000

/// 50,000 ADA in lovelace.
const ada_50k = 50_000_000_000

/// When the example witnessed trade is accepted (POSIX ms).
const accepted_at = 1_000_000

fn desk() -> DeskConfig {
  DeskConfig {
    base: Ada,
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
    side: SellBase,
    give: ada_50k,
    ask: usd_25k,
    taker: None,
    expires_at: None,
    witness: None,
  }
}

fn sell_stable() -> Offer {
  let base = sell_ada()
  Offer { ..base, side: SellStable, give: usd_25k, ask: ada_50k }
}

fn witnessed(offer: Offer) -> Offer {
  Offer { ..offer, witness: Some(from_verification_key(witness_key)) }
}

fn stable(quantity: Int) -> Assets {
  assets.from_asset(stable_policy, stable_name, quantity)
    |> assets.add(assets.ada_policy_id, assets.ada_asset_name, 2_000_000)
}

fn at_script(value: Assets, datum: OtcDatum) -> Output {
  Output {
    address: from_script(script_hash),
    value,
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

/// The offer UTxO being spent, holding what `offer` gives.
fn offer_input(offer: Offer) -> Input {
  let value = when offer.side is {
    SellBase -> assets.from_lovelace(offer.give)
    SellStable -> stable(offer.give + rules.maker_prepaid(offer))
  }
  Input {
    output_reference: own_ref(),
    output: at_script(value, OfferDatum { offer }),
  }
}

fn pays(to: Address, value: Assets, tagged_with: Data) -> Output {
  Output {
    address: to,
    value,
    datum: InlineDatum(tagged_with),
    reference_script: None,
  }
}

// ---- trades without a witness

/// A well-formed fill: the maker is paid what they asked, tagged with the
/// offer, and the fee goes to the fee address, tagged too.
fn filling(offer: Offer) -> Transaction {
  let maker_value = when offer.side is {
    SellBase -> stable(offer.ask)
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

fn spend_offer(offer: Offer, redeemer: OtcRedeemer, self: Transaction) -> Bool {
  otc_offer.spend(desk(), Some(OfferDatum { offer }), redeemer, own_ref(), self)
}

fn fill(offer: Offer, self: Transaction) -> Bool {
  spend_offer(offer, Fill { maker_out: 0, fee_out: 1 }, self)
}

test fee_is_25_bps_below_100k() {
  rules.fee(usd_25k) == 62_500_000
}

test fee_is_15_bps_from_100k() {
  rules.fee(100_000_000_000) == 150_000_000
}

test fee_is_10_bps_from_1m() {
  rules.fee(1_000_000_000_000) == 1_000_000_000
}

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
        pays(
          from_verification_key(taker_key),
          stable(offer.ask),
          tag(own_ref()),
        ),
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
      outputs: [
        pays(offer.maker, stable(offer.ask), tag(other_ref())),
        fee_output,
      ],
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

/// An offer with a witness cannot skip the witness.
test refuses_filling_a_witnessed_offer_directly() fail {
  let offer = witnessed(sell_ada())
  fill(offer, filling(offer))
}

test maker_cancels() {
  spend_offer(
    sell_ada(),
    Cancel,
    Transaction { ..placeholder, extra_signatories: [maker_key] },
  )
}

test nobody_else_cancels() fail {
  spend_offer(
    sell_ada(),
    Cancel,
    Transaction { ..placeholder, extra_signatories: [taker_key] },
  )
}

test refuses_a_utxo_with_no_datum() fail {
  otc_offer.spend(
    desk(),
    None,
    Cancel,
    own_ref(),
    Transaction { ..placeholder, extra_signatories: [maker_key] },
  )
}

// ---- witnessed trades

test witness_fee_has_a_100_dollar_minimum() {
  rules.witness_fee(usd_25k) == 100_000_000
}

test witness_fee_is_10_bps_above_the_minimum() {
  rules.witness_fee(200_000_000_000) == 200_000_000
}

test witness_fee_splits_80_20_and_in_halves() {
  let w = rules.witness_fee(usd_25k)
  and {
    rules.platform_cut(w) == 20_000_000,
    rules.maker_half(w) + rules.taker_half(w) == w,
  }
}

fn escrow_of(offer: Offer) -> Escrow {
  Escrow {
    offer,
    offer_ref: own_ref(),
    taker: from_verification_key(taker_key),
    deposit: when offer.side is {
      SellBase -> offer.give
      SellStable -> 2_000_000
    },
    deadline: accepted_at + rules.review_window,
  }
}

/// What the escrow holds once both sides are in it.
fn escrow_value(offer: Offer) -> Assets {
  when offer.side is {
    SellBase ->
      assets.from_lovelace(offer.give)
        |> assets.add(
            stable_policy,
            stable_name,
            rules.taker_contribution(offer),
          )
    SellStable ->
      assets.from_lovelace(2_000_000 + rules.taker_contribution(offer))
        |> assets.add(
            stable_policy,
            stable_name,
            offer.give + rules.maker_prepaid(offer),
          )
  }
}

fn accepting(offer: Offer) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [offer_input(offer)],
    outputs: [
      at_script(escrow_value(offer), EscrowDatum { escrow: escrow_of(offer) }),
    ],
    validity_range: interval.between(accepted_at, accepted_at + 60_000),
    extra_signatories: [taker_key],
  }
}

fn accept(offer: Offer, self: Transaction) -> Bool {
  spend_offer(offer, Accept { escrow_out: 0 }, self)
}

test accepts_a_witnessed_ada_offer() {
  let offer = witnessed(sell_ada())
  accept(offer, accepting(offer))
}

test accepts_a_witnessed_stablecoin_offer() {
  let offer = witnessed(sell_stable())
  accept(offer, accepting(offer))
}

test refuses_accepting_an_offer_without_a_witness() fail {
  accept(sell_ada(), accepting(sell_ada()))
}

test refuses_an_acceptance_the_taker_did_not_sign() fail {
  let offer = witnessed(sell_ada())
  accept(offer, Transaction { ..accepting(offer), extra_signatories: [] })
}

test refuses_an_escrow_short_of_the_takers_side() fail {
  let offer = witnessed(sell_ada())
  let short = assets.from_lovelace(offer.give)
    |> assets.add(
        stable_policy,
        stable_name,
        rules.taker_contribution(offer) - 1,
      )
  accept(
    offer,
    Transaction {
      ..accepting(offer),
      outputs: [at_script(short, EscrowDatum { escrow: escrow_of(offer) })],
    },
  )
}

/// The review window is 96 hours from the acceptance, no less and no more.
test refuses_a_shorter_review_window() fail {
  let offer = witnessed(sell_ada())
  let escrow = escrow_of(offer)
  let early = Escrow { ..escrow, deadline: escrow.deadline - 1 }
  accept(
    offer,
    Transaction {
      ..accepting(offer),
      outputs: [at_script(escrow_value(offer), EscrowDatum { escrow: early })],
    },
  )
}

/// The review window starts at the transaction's lower bound, so the range
/// must be narrow: the lower bound cannot be dated far before it lands.
test accepts_with_a_validity_range_of_30_minutes() {
  let offer = witnessed(sell_ada())
  accept(
    offer,
    Transaction {
      ..accepting(offer),
      validity_range: interval.between(
        accepted_at,
        accepted_at + rules.accept_range,
      ),
    },
  )
}

test refuses_an_acceptance_dated_before_it_can_land() fail {
  let offer = witnessed(sell_ada())
  accept(
    offer,
    Transaction {
      ..accepting(offer),
      validity_range: interval.between(
        accepted_at,
        accepted_at + rules.accept_range + 1,
      ),
    },
  )
}

test refuses_an_acceptance_with_no_upper_bound() fail {
  let offer = witnessed(sell_ada())
  accept(
    offer,
    Transaction {
      ..accepting(offer),
      validity_range: interval.after(accepted_at),
    },
  )
}

fn spend_escrow(offer: Offer, redeemer: OtcRedeemer, self: Transaction) -> Bool {
  otc_offer.spend(
    desk(),
    Some(EscrowDatum { escrow: escrow_of(offer) }),
    redeemer,
    own_ref(),
    self,
  )
}

fn escrow_input(offer: Offer) -> Input {
  Input {
    output_reference: own_ref(),
    output: at_script(
      escrow_value(offer),
      EscrowDatum { escrow: escrow_of(offer) },
    ),
  }
}

/// An escrow sent to the desk with a datum of its sender's making and next to
/// nothing in it: the payouts it names would come from whoever settled it.
fn hollow(self: Transaction, offer: Offer) -> Transaction {
  let input = escrow_input(offer)
  let empty = Output { ..input.output, value: assets.from_lovelace(5_000_000) }
  Transaction { ..self, inputs: [Input { ..input, output: empty }] }
}

/// A well-formed approval of a witnessed trade selling ADA.
fn approving(offer: Offer) -> Transaction {
  let size = rules.notional(offer)
  let w = rules.witness_fee(size)
  let cut = rules.platform_cut(w)
  Transaction {
    ..placeholder,
    inputs: [escrow_input(offer)],
    outputs: [
      pays(offer.maker, stable(offer.ask - rules.maker_half(w)), tag(own_ref())),
      pays(
        from_verification_key(taker_key),
        assets.from_lovelace(offer.give),
        tag(own_ref()),
      ),
      pays(desk().fee_address, stable(rules.fee(size) + cut), tag(own_ref())),
      pays(from_verification_key(witness_key), stable(w - cut), tag(own_ref())),
    ],
    validity_range: interval.before(accepted_at + rules.review_window),
    extra_signatories: [witness_key],
  }
}

fn approve_all() -> OtcRedeemer {
  Approve { maker_out: 0, taker_out: 1, fee_out: 2, witness_out: 3 }
}

test witness_approves() {
  let offer = witnessed(sell_ada())
  spend_escrow(offer, approve_all(), approving(offer))
}

test only_the_witness_approves() fail {
  let offer = witnessed(sell_ada())
  spend_escrow(
    offer,
    approve_all(),
    Transaction {
      ..approving(offer),
      extra_signatories: [maker_key, taker_key],
    },
  )
}

test refuses_an_approval_after_the_deadline() fail {
  let offer = witnessed(sell_ada())
  spend_escrow(
    offer,
    approve_all(),
    Transaction {
      ..approving(offer),
      validity_range: interval.before(accepted_at + rules.review_window + 1),
    },
  )
}

test refuses_shorting_the_witness() fail {
  let offer = witnessed(sell_ada())
  let tx = approving(offer)
  expect [m, t, f, _] = tx.outputs
  spend_escrow(
    offer,
    approve_all(),
    Transaction {
      ..tx,
      outputs: [
        m,
        t,
        f,
        pays(from_verification_key(witness_key), stable(1), tag(own_ref())),
      ],
    },
  )
}

test refuses_approving_an_escrow_that_holds_less_than_it_says() fail {
  let offer = witnessed(sell_ada())
  spend_escrow(offer, approve_all(), hollow(approving(offer), offer))
}

/// Short of the taker's side by one unit of the stablecoin.
test refuses_approving_an_escrow_one_unit_short() fail {
  let offer = witnessed(sell_ada())
  let input = escrow_input(offer)
  let short = assets.add(escrow_value(offer), stable_policy, stable_name, -1)
  spend_escrow(
    offer,
    approve_all(),
    Transaction {
      ..approving(offer),
      inputs: [
        Input { ..input, output: Output { ..input.output, value: short } },
      ],
    },
  )
}

/// One output cannot be both the desk's and the witness's.
test refuses_counting_one_output_twice() fail {
  let offer = witnessed(sell_ada())
  spend_escrow(
    offer,
    Approve { maker_out: 0, taker_out: 1, fee_out: 2, witness_out: 2 },
    approving(offer),
  )
}

/// Each party gets back exactly what they put in.
fn refunding(offer: Offer) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [escrow_input(offer)],
    outputs: [
      pays(offer.maker, assets.from_lovelace(offer.give), tag(own_ref())),
      pays(
        from_verification_key(taker_key),
        stable(rules.taker_contribution(offer)),
        tag(own_ref()),
      ),
    ],
  }
}

test witness_rejects() {
  let offer = witnessed(sell_ada())
  spend_escrow(
    offer,
    Reject { maker_out: 0, taker_out: 1 },
    Transaction { ..refunding(offer), extra_signatories: [witness_key] },
  )
}

test refuses_rejecting_an_escrow_that_holds_less_than_it_says() fail {
  let offer = witnessed(sell_ada())
  spend_escrow(
    offer,
    Reject { maker_out: 0, taker_out: 1 },
    hollow(
      Transaction { ..refunding(offer), extra_signatories: [witness_key] },
      offer,
    ),
  )
}

test refuses_refunding_an_escrow_that_holds_less_than_it_says() fail {
  let offer = witnessed(sell_ada())
  spend_escrow(
    offer,
    Refund { maker_out: 0, taker_out: 1 },
    hollow(
      Transaction {
        ..refunding(offer),
        validity_range: interval.after(accepted_at + rules.review_window + 1),
      },
      offer,
    ),
  )
}

test only_the_witness_rejects() fail {
  let offer = witnessed(sell_ada())
  spend_escrow(
    offer,
    Reject { maker_out: 0, taker_out: 1 },
    Transaction { ..refunding(offer), extra_signatories: [maker_key] },
  )
}

test anyone_refunds_after_the_deadline() {
  let offer = witnessed(sell_ada())
  spend_escrow(
    offer,
    Refund { maker_out: 0, taker_out: 1 },
    Transaction {
      ..refunding(offer),
      validity_range: interval.after(accepted_at + rules.review_window + 1),
    },
  )
}

test nobody_refunds_before_the_deadline() fail {
  let offer = witnessed(sell_ada())
  spend_escrow(
    offer,
    Refund { maker_out: 0, taker_out: 1 },
    Transaction {
      ..refunding(offer),
      validity_range: interval.after(accepted_at + rules.review_window),
    },
  )
}

test refuses_a_refund_that_keeps_the_takers_funds() fail {
  let offer = witnessed(sell_ada())
  let tx = refunding(offer)
  expect [m, _] = tx.outputs
  spend_escrow(
    offer,
    Refund { maker_out: 0, taker_out: 1 },
    Transaction {
      ..tx,
      outputs: [
        m,
        pays(from_verification_key(taker_key), stable(1), tag(own_ref())),
      ],
      validity_range: interval.after(accepted_at + rules.review_window + 1),
    },
  )
}

// ---- a desk that trades two stablecoins

const base_policy = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const base_name = "tUSDM"

/// The deposit every offer on this desk holds beside its tokens.
const coin_deposit = 2_000_000

/// A desk trading tUSDM (its base) against tUSDCx (its stablecoin).
fn coin_desk() -> DeskConfig {
  DeskConfig { ..desk(), base: Coin { policy: base_policy, name: base_name } }
}

fn base_coin(quantity: Int) -> Assets {
  assets.from_asset(base_policy, base_name, quantity)
    |> assets.add(assets.ada_policy_id, assets.ada_asset_name, coin_deposit)
}

/// $25,000 of the base coin for $25,000 of the stablecoin.
fn sell_coin() -> Offer {
  Offer { ..sell_ada(), give: usd_25k, ask: usd_25k }
}

fn buy_coin() -> Offer {
  Offer { ..sell_coin(), side: SellStable }
}

fn coin_offer_input(offer: Offer) -> Input {
  let value = when offer.side is {
    SellBase -> base_coin(offer.give)
    SellStable -> stable(offer.give + rules.maker_prepaid(offer))
  }
  Input {
    output_reference: own_ref(),
    output: at_script(value, OfferDatum { offer }),
  }
}

/// A well-formed fill on the two-stablecoin desk, with the fee as given.
fn coin_filling(offer: Offer, fee: Assets) -> Transaction {
  let maker_value = when offer.side is {
    SellBase -> stable(offer.ask)
    SellStable -> base_coin(offer.ask)
  }
  Transaction {
    ..placeholder,
    inputs: [coin_offer_input(offer)],
    outputs: [
      pays(offer.maker, maker_value, tag(own_ref())),
      pays(desk().fee_address, fee, tag(own_ref())),
    ],
  }
}

fn coin_fill(offer: Offer, self: Transaction) -> Bool {
  otc_offer.spend(
    coin_desk(),
    Some(OfferDatum { offer }),
    Fill { maker_out: 0, fee_out: 1 },
    own_ref(),
    self,
  )
}

fn coin_fee(offer: Offer) -> Int {
  rules.fee(rules.notional(offer))
}

test fills_an_offer_selling_the_base_coin() {
  let offer = sell_coin()
  coin_fill(offer, coin_filling(offer, stable(coin_fee(offer))))
}

test fills_an_offer_buying_the_base_coin() {
  let offer = buy_coin()
  coin_fill(offer, coin_filling(offer, stable(coin_fee(offer))))
}

/// The desk accepts its fee in either stablecoin.
test takes_the_fee_in_the_base_coin() {
  let offer = sell_coin()
  coin_fill(offer, coin_filling(offer, base_coin(coin_fee(offer))))
}

test takes_the_fee_in_the_base_coin_when_buying_it() {
  let offer = buy_coin()
  coin_fill(offer, coin_filling(offer, base_coin(coin_fee(offer))))
}

/// Both coins count toward one fee, unit for unit.
test takes_a_fee_paid_partly_in_each_coin() {
  let offer = sell_coin()
  let due = coin_fee(offer)
  let both = stable(due / 2)
    |> assets.add(base_policy, base_name, due - due / 2)
  coin_fill(offer, coin_filling(offer, both))
}

test refuses_a_short_fee_in_the_base_coin() fail {
  let offer = sell_coin()
  coin_fill(offer, coin_filling(offer, base_coin(coin_fee(offer) - 1)))
}

/// On an ADA desk only its stablecoin counts toward the fee.
test an_ada_desk_refuses_its_fee_in_another_coin() fail {
  let offer = sell_ada()
  let tx = filling(offer)
  expect [maker_output, _] = tx.outputs
  fill(
    offer,
    Transaction {
      ..tx,
      outputs: [
        maker_output,
        pays(
          desk().fee_address,
          base_coin(rules.fee(rules.notional(offer))),
          tag(own_ref()),
        ),
      ],
    },
  )
}

/// A desk whose two coins are the same is not a pair: half a fee does not
/// count twice.
test refuses_half_a_fee_when_both_coins_are_the_same() fail {
  let same = DeskConfig {
    ..desk(),
    base: Coin { policy: stable_policy, name: stable_name },
  }
  let offer = sell_coin()
  let due = coin_fee(offer)
  otc_offer.spend(
    same,
    Some(OfferDatum { offer }),
    Fill { maker_out: 0, fee_out: 1 },
    own_ref(),
    Transaction {
      ..placeholder,
      inputs: [
        Input {
          output_reference: own_ref(),
          output: at_script(stable(offer.give), OfferDatum { offer }),
        },
      ],
      outputs: [
        pays(offer.maker, stable(offer.ask), tag(own_ref())),
        pays(desk().fee_address, stable(due / 2 + 1), tag(own_ref())),
      ],
    },
  )
}

/// Selling a token, the maker gets back the ADA held beside it.
test refuses_keeping_the_deposit_of_an_offer_selling_the_base_coin() fail {
  let offer = sell_coin()
  let tx = coin_filling(offer, stable(coin_fee(offer)))
  expect [_, fee_output] = tx.outputs
  let short = assets.from_asset(stable_policy, stable_name, offer.ask)
    |> assets.add(assets.ada_policy_id, assets.ada_asset_name, coin_deposit - 1)
  coin_fill(
    offer,
    Transaction {
      ..tx,
      outputs: [pays(offer.maker, short, tag(own_ref())), fee_output],
    },
  )
}

test refuses_paying_the_maker_in_the_wrong_coin() fail {
  let offer = buy_coin()
  let tx = coin_filling(offer, stable(coin_fee(offer)))
  expect [_, fee_output] = tx.outputs
  coin_fill(
    offer,
    Transaction {
      ..tx,
      outputs: [
        pays(offer.maker, stable(offer.ask), tag(own_ref())),
        fee_output,
      ],
    },
  )
}

test refuses_a_base_coin_offer_holding_less_than_it_gives() fail {
  let offer = sell_coin()
  let tx = coin_filling(offer, stable(coin_fee(offer)))
  let input = coin_offer_input(offer)
  let short = Output { ..input.output, value: base_coin(offer.give - 1) }
  coin_fill(
    offer,
    Transaction { ..tx, inputs: [Input { ..input, output: short }] },
  )
}

// ---- witnessed trades on the two-stablecoin desk

fn coin_escrow_of(offer: Offer) -> Escrow {
  Escrow {
    offer,
    offer_ref: own_ref(),
    taker: from_verification_key(taker_key),
    deposit: coin_deposit,
    deadline: accepted_at + rules.review_window,
  }
}

/// What the escrow holds once both sides are in it: the deposit, and both
/// coins.
fn coin_escrow_value(offer: Offer) -> Assets {
  when offer.side is {
    SellBase ->
      base_coin(offer.give)
        |> assets.add(
            stable_policy,
            stable_name,
            rules.taker_contribution(offer),
          )
    SellStable ->
      base_coin(rules.taker_contribution(offer))
        |> assets.add(
            stable_policy,
            stable_name,
            offer.give + rules.maker_prepaid(offer),
          )
  }
}

fn coin_accepting(offer: Offer) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [coin_offer_input(offer)],
    outputs: [
      at_script(
        coin_escrow_value(offer),
        EscrowDatum { escrow: coin_escrow_of(offer) },
      ),
    ],
    validity_range: interval.between(accepted_at, accepted_at + 60_000),
    extra_signatories: [taker_key],
  }
}

fn coin_accept(offer: Offer, self: Transaction) -> Bool {
  otc_offer.spend(
    coin_desk(),
    Some(OfferDatum { offer }),
    Accept { escrow_out: 0 },
    own_ref(),
    self,
  )
}

test accepts_a_witnessed_offer_selling_the_base_coin() {
  let offer = witnessed(sell_coin())
  coin_accept(offer, coin_accepting(offer))
}

test accepts_a_witnessed_offer_buying_the_base_coin() {
  let offer = witnessed(buy_coin())
  coin_accept(offer, coin_accepting(offer))
}

test refuses_an_escrow_short_of_the_base_coin() fail {
  let offer = witnessed(sell_coin())
  let short = base_coin(offer.give - 1)
    |> assets.add(stable_policy, stable_name, rules.taker_contribution(offer))
  coin_accept(
    offer,
    Transaction {
      ..coin_accepting(offer),
      outputs: [at_script(short, EscrowDatum { escrow: coin_escrow_of(offer) })],
    },
  )
}

fn spend_coin_escrow(
  offer: Offer,
  redeemer: OtcRedeemer,
  self: Transaction,
) -> Bool {
  otc_offer.spend(
    coin_desk(),
    Some(EscrowDatum { escrow: coin_escrow_of(offer) }),
    redeemer,
    own_ref(),
    self,
  )
}

fn coin_escrow_input(offer: Offer) -> Input {
  Input {
    output_reference: own_ref(),
    output: at_script(
      coin_escrow_value(offer),
      EscrowDatum { escrow: coin_escrow_of(offer) },
    ),
  }
}

/// A well-formed approval on the two-stablecoin desk, either way round.
fn coin_approving(offer: Offer) -> Transaction {
  let size = rules.notional(offer)
  let w = rules.witness_fee(size)
  let cut = rules.platform_cut(w)
  let to_maker = when offer.side is {
    SellBase -> stable(offer.ask - rules.maker_half(w))
    SellStable -> base_coin(offer.ask)
  }
  let to_taker = when offer.side is {
    SellBase -> base_coin(offer.give)
    SellStable -> stable(offer.give - rules.fee(size) - rules.taker_half(w))
  }
  Transaction {
    ..placeholder,
    inputs: [coin_escrow_input(offer)],
    outputs: [
      pays(offer.maker, to_maker, tag(own_ref())),
      pays(from_verification_key(taker_key), to_taker, tag(own_ref())),
      pays(desk().fee_address, stable(rules.fee(size) + cut), tag(own_ref())),
      pays(from_verification_key(witness_key), stable(w - cut), tag(own_ref())),
    ],
    validity_range: interval.before(accepted_at + rules.review_window),
    extra_signatories: [witness_key],
  }
}

test witness_approves_a_trade_selling_the_base_coin() {
  let offer = witnessed(sell_coin())
  spend_coin_escrow(offer, approve_all(), coin_approving(offer))
}

test witness_approves_a_trade_buying_the_base_coin() {
  let offer = witnessed(buy_coin())
  spend_coin_escrow(offer, approve_all(), coin_approving(offer))
}

test refuses_an_approval_that_shorts_the_taker_of_the_base_coin() fail {
  let offer = witnessed(sell_coin())
  let tx = coin_approving(offer)
  expect [m, _, f, w] = tx.outputs
  spend_coin_escrow(
    offer,
    approve_all(),
    Transaction {
      ..tx,
      outputs: [
        m,
        pays(
          from_verification_key(taker_key),
          base_coin(offer.give - 1),
          tag(own_ref()),
        ),
        f,
        w,
      ],
    },
  )
}

/// Each party gets back the coin they put in.
fn coin_refunding(offer: Offer) -> Transaction {
  let to_maker = when offer.side is {
    SellBase -> base_coin(offer.give)
    SellStable -> stable(offer.give + rules.maker_prepaid(offer))
  }
  let to_taker = when offer.side is {
    SellBase -> stable(rules.taker_contribution(offer))
    SellStable -> base_coin(rules.taker_contribution(offer))
  }
  Transaction {
    ..placeholder,
    inputs: [coin_escrow_input(offer)],
    outputs: [
      pays(offer.maker, to_maker, tag(own_ref())),
      pays(from_verification_key(taker_key), to_taker, tag(own_ref())),
    ],
    extra_signatories: [witness_key],
  }
}

test witness_rejects_a_trade_selling_the_base_coin() {
  let offer = witnessed(sell_coin())
  spend_coin_escrow(
    offer,
    Reject { maker_out: 0, taker_out: 1 },
    coin_refunding(offer),
  )
}

test witness_rejects_a_trade_buying_the_base_coin() {
  let offer = witnessed(buy_coin())
  spend_coin_escrow(
    offer,
    Reject { maker_out: 0, taker_out: 1 },
    coin_refunding(offer),
  )
}

/// A refund pays each party in the coin they put in, not the other one.
test refuses_a_refund_that_swaps_the_coins() fail {
  let offer = witnessed(sell_coin())
  let tx = coin_refunding(offer)
  spend_coin_escrow(
    offer,
    Reject { maker_out: 0, taker_out: 1 },
    Transaction {
      ..tx,
      outputs: [
        pays(offer.maker, stable(offer.give), tag(own_ref())),
        pays(
          from_verification_key(taker_key),
          base_coin(rules.taker_contribution(offer)),
          tag(own_ref()),
        ),
      ],
    },
  )
}

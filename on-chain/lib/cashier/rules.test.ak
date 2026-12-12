//// Tests for the rules of a vault. Each rule has a passing case and the
//// attempts to break it that the specification's threat model lists.

use aiken/collection/list
use aiken/crypto.{ScriptHash}
use aiken/interval
use cardano/address.{Address, Script, from_script, from_verification_key}
use cardano/assets.{Assets}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use cashier/rules.{
  available, claim_amount, config_valid, initial_state_valid, pay_fee,
  ticket_name, validate_ticket_spend, validate_withdraw, within_claim_limit,
}
use cashier/types.{
  Action, Cancel, CancelClosing, Cancelled, CollectFees, Config, Pay, Place,
  SetPaused, Settle, Skip, StartClosing, Terms, TermsSetting, Ticket,
  TicketStatus, VaultState, Waiting, WithdrawRemaining,
}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use contracts_library/smart_wallet/types.{WalletDatum} as wallet_types

// ------------------------------------------------------------ fixtures

const own_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const wallet_hash = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const terms_policy = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const stable_policy =
  #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

const creator_key = #"11111111111111111111111111111111111111111111111111111111"

const fee_key = #"22222222222222222222222222222222222222222222222222222222"

const member_key = #"33333333333333333333333333333333333333333333333333333333"

const other_key = #"44444444444444444444444444444444444444444444444444444444"

const tx_id =
  #"0000000000000000000000000000000000000000000000000000000000000000"

const wallet_token = "wallet"

const terms_token = "settings"

const stable_name = "tUSD"

/// 90 days in milliseconds.
const closing_period = 7_776_000_000

/// Lovelace a ticket UTxO holds.
const deposit = 2_000_000

/// Lovelace the pool UTxO holds.
const pool_lovelace = 5_000_000

fn config() -> Config {
  Config {
    wallet: wallet_hash,
    wallet_token_name: wallet_token,
    terms_policy,
    terms_token_name: terms_token,
    stable_policy,
    stable_name,
    creator: address.VerificationKey(creator_key),
    closing_period,
    fee_address: from_verification_key(fee_key),
    pay_fee_bps: 100,
    place_fee: 0,
    fee_send_floor: 25,
  }
}

/// 10 points buy 1 unit. At a balance of 2,500 the largest claim is 25.
fn terms() -> Terms {
  Terms {
    rate_num: 1,
    rate_den: 10,
    low_balance_level: 2_500,
    max_claim_at_low: 25,
    claims_per_cycle: 1,
    cycle_days: 7,
  }
}

fn fresh() -> VaultState {
  VaultState {
    next_ticket: 0,
    next_to_serve: 0,
    waiting_total: 0,
    fees_owed: 0,
    paused: False,
    closing_since: None,
  }
}

fn member() -> Address {
  from_verification_key(member_key)
}

fn out_ref(index: Int) -> OutputReference {
  OutputReference { transaction_id: tx_id, output_index: index }
}

fn pool_value(balance: Int) -> Assets {
  assets.from_lovelace(pool_lovelace)
    |> assets.add(wallet_hash, wallet_token, 1)
    |> assets.add(stable_policy, stable_name, balance)
}

fn pool_with(value: Assets, state: VaultState) -> Output {
  let data: Data = state
  Output {
    address: from_script(wallet_hash),
    value,
    datum: InlineDatum(
      WalletDatum { spenders: [Pair(own_hash, data)], depositors: [] },
    ),
    reference_script: None,
  }
}

fn pool(balance: Int, state: VaultState) -> Output {
  pool_with(pool_value(balance), state)
}

fn pool_input(balance: Int, state: VaultState) -> Input {
  Input { output_reference: out_ref(0), output: pool(balance, state) }
}

fn terms_input(value: Terms) -> Input {
  let current: Data = TermsSetting { terms: value }
  Input {
    output_reference: out_ref(9),
    output: Output {
      address: from_script(terms_policy),
      value: assets.from_lovelace(2_000_000)
        |> assets.add(terms_policy, terms_token, 1),
      datum: InlineDatum(
        SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

fn ticket(number: Int, amount: Int, status: TicketStatus) -> Ticket {
  Ticket {
    number,
    payout: member(),
    amount,
    points: amount * 10,
    member_ref: "member-1",
    status,
  }
}

fn ticket_output(value: Ticket) -> Output {
  Output {
    address: from_script(own_hash),
    value: assets.from_lovelace(deposit)
      |> assets.add(own_hash, ticket_name(value.number), 1),
    datum: InlineDatum(value),
    reference_script: None,
  }
}

fn ticket_input(value: Ticket) -> Input {
  Input { output_reference: out_ref(1), output: ticket_output(value) }
}

fn pay_to(recipient: Address, lovelace: Int, stable: Int) -> Output {
  Output {
    address: recipient,
    value: assets.from_lovelace(lovelace)
      |> assets.add(stable_policy, stable_name, stable),
    datum: NoDatum,
    reference_script: None,
  }
}

/// What a claim's member receives: tagged with the ticket being settled.
fn payout_to(recipient: Address, lovelace: Int, stable: Int) -> Output {
  let tag: Data = out_ref(1)
  Output { ..pay_to(recipient, lovelace, stable), datum: InlineDatum(tag) }
}

/// A placing fee: lovelace to `recipient`, tagged with the spent pool.
fn place_fee_to(recipient: Address, lovelace: Int) -> Output {
  let tag: Data = out_ref(0)
  Output { ..pay_to(recipient, lovelace, 0), datum: InlineDatum(tag) }
}

/// A payment of fees: `stable` to `recipient`, tagged with the spent pool.
fn fee_to(recipient: Address, stable: Int) -> Output {
  let tag: Data = out_ref(0)
  Output { ..pay_to(recipient, 1_500_000, stable), datum: InlineDatum(tag) }
}

fn ticket_mint(number: Int, quantity: Int) -> Assets {
  assets.from_asset(own_hash, ticket_name(number), quantity)
}

fn run(action: Action, tx: Transaction) -> Bool {
  validate_withdraw(config(), own_hash, action, tx)
}

fn run_with(cfg: Config, action: Action, tx: Transaction) -> Bool {
  validate_withdraw(cfg, own_hash, action, tx)
}

fn signed_by_creator(tx: Transaction) -> Transaction {
  Transaction { ..tx, extra_signatories: [creator_key] }
}

// ------------------------------------------------------------ pure rules

test ticket_names_are_distinct_and_fixed_width() {
  and {
    ticket_name(0) == #"0000000000000000",
    ticket_name(1) == #"0000000000000001",
    ticket_name(256) == #"0000000000000100",
  }
}

test initial_state_is_all_zero() {
  let data: Data = fresh()
  initial_state_valid(data)
}

test initial_state_rejects_a_head_start() fail {
  let data: Data = VaultState { ..fresh(), next_to_serve: 1 }
  initial_state_valid(data)
}

test initial_state_rejects_owed_fees() fail {
  let data: Data = VaultState { ..fresh(), fees_owed: 1 }
  initial_state_valid(data)
}

test claim_amount_rounds_down() {
  claim_amount(259, terms()) == 25
}

test pay_fee_is_one_percent_rounded_down() {
  pay_fee(25, 100) == 0 && pay_fee(250, 100) == 2 && pay_fee(10_000, 100) == 100
}

test available_excludes_waiting_claims_and_fees() {
  available(1_000, VaultState { ..fresh(), waiting_total: 300, fees_owed: 50 }) == 650
}

test available_never_negative() {
  available(100, VaultState { ..fresh(), waiting_total: 300 }) == 0
}

/// The table in the specification: the limit scales with the balance above the
/// low-balance level and holds at the set figure at or below it.
test claim_limit_scales_with_available_balance() {
  let t = terms()
  and {
    within_claim_limit(100, 10_000, t),
    !within_claim_limit(101, 10_000, t),
    within_claim_limit(50, 5_000, t),
    !within_claim_limit(51, 5_000, t),
    within_claim_limit(25, 2_500, t),
    !within_claim_limit(26, 2_500, t),
    within_claim_limit(25, 1_000, t),
    !within_claim_limit(26, 1_000, t),
    within_claim_limit(25, 0, t),
    !within_claim_limit(26, 0, t),
  }
}

// ------------------------------------------------------------ Place

/// A claim of `amount` placed on a pool of `balance` in `state`.
fn place_tx(balance: Int, state: VaultState, amount: Int) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [pool_input(balance, state)],
    reference_inputs: [terms_input(terms())],
    outputs: [
      pool(
        balance,
        VaultState {
          ..state,
          next_ticket: state.next_ticket + 1,
          waiting_total: state.waiting_total + amount,
        },
      ),
      ticket_output(ticket(state.next_ticket, amount, Waiting)),
    ],
    mint: ticket_mint(state.next_ticket, 1),
  }
}

const place = Place { ticket_out: 1, fee_out: 0 }

fn with_outputs(tx: Transaction, outputs: List<Output>) -> Transaction {
  Transaction { ..tx, outputs }
}

fn replace_ticket(tx: Transaction, value: Ticket) -> Transaction {
  expect [first, ..] = tx.outputs
  Transaction { ..tx, outputs: [first, ticket_output(value)] }
}

test place_ok() {
  run(place, place_tx(10_000, fresh(), 100))
}

test place_ok_at_the_back_of_a_long_line() {
  let state = VaultState {
    ..fresh(),
    next_ticket: 7,
    next_to_serve: 2,
    waiting_total: 900,
  }
  run(place, place_tx(100, state, 25))
}

test place_fails_over_the_limit() fail {
  run(place, place_tx(10_000, fresh(), 101))
}

/// Waiting claims count against the balance, so the limit falls back to the
/// set figure when the line is longer than the pool.
test place_fails_over_the_limit_when_line_exceeds_balance() fail {
  let state = VaultState { ..fresh(), next_ticket: 3, waiting_total: 10_000 }
  run(place, place_tx(10_000, state, 26))
}

test place_fails_when_paused() fail {
  run(place, place_tx(10_000, VaultState { ..fresh(), paused: True }, 25))
}

test place_fails_at_a_better_rate_than_the_terms() fail {
  let tx = place_tx(10_000, fresh(), 25)
    |> replace_ticket(Ticket { ..ticket(0, 25, Waiting), points: 100 })
  run(place, tx)
}

test place_fails_at_a_worse_rate_than_the_terms() fail {
  let tx = place_tx(10_000, fresh(), 25)
    |> replace_ticket(Ticket { ..ticket(0, 25, Waiting), points: 900 })
  run(place, tx)
}

test place_fails_jumping_the_line() fail {
  let state = VaultState { ..fresh(), next_ticket: 5 }
  let tx = Transaction {
    ..place_tx(10_000, state, 25) |> replace_ticket(ticket(0, 25, Waiting)),
    mint: ticket_mint(0, 1),
  }
  run(place, tx)
}

test place_fails_without_minting_the_ticket_token() fail {
  run(place, Transaction { ..place_tx(10_000, fresh(), 25), mint: assets.zero })
}

test place_fails_minting_a_second_ticket_token() fail {
  let tx = Transaction {
    ..place_tx(10_000, fresh(), 25),
    mint: ticket_mint(0, 1) |> assets.add(own_hash, ticket_name(1), 1),
  }
  run(place, tx)
}

test place_fails_when_the_token_is_kept_out_of_the_ticket() fail {
  let tx = place_tx(10_000, fresh(), 25)
  expect [first, second] = tx.outputs
  run(
    place,
    with_outputs(
      tx,
      [first, Output { ..second, value: assets.from_lovelace(deposit) }],
    ),
  )
}

test place_fails_when_the_ticket_is_not_at_the_script() fail {
  let tx = place_tx(10_000, fresh(), 25)
  expect [first, second] = tx.outputs
  run(place, with_outputs(tx, [first, Output { ..second, address: member() }]))
}

test place_fails_already_cancelled() fail {
  run(
    place,
    place_tx(10_000, fresh(), 25) |> replace_ticket(ticket(0, 25, Cancelled)),
  )
}

test place_fails_with_a_script_payout_address() fail {
  let tx = place_tx(10_000, fresh(), 25)
    |> replace_ticket(
        Ticket { ..ticket(0, 25, Waiting), payout: from_script(other_key) },
      )
  run(place, tx)
}

test place_fails_with_an_oversized_member_ref() fail {
  let tx = place_tx(10_000, fresh(), 25)
    |> replace_ticket(
        Ticket {
          ..ticket(0, 25, Waiting),
          member_ref: "0123456789012345678901234567890123",
        },
      )
  run(place, tx)
}

test place_fails_without_the_terms() fail {
  run(
    place,
    Transaction { ..place_tx(10_000, fresh(), 25), reference_inputs: [] },
  )
}

test place_fails_with_malformed_terms() fail {
  let tx = Transaction {
    ..place_tx(10_000, fresh(), 25),
    reference_inputs: [terms_input(Terms { ..terms(), rate_den: 0 })],
  }
  run(place, tx)
}

test place_fails_when_the_line_is_not_advanced() fail {
  let tx = place_tx(10_000, fresh(), 25)
  expect [_, second] = tx.outputs
  run(place, with_outputs(tx, [pool(10_000, fresh()), second]))
}

test place_fails_understating_the_waiting_total() fail {
  let tx = place_tx(10_000, fresh(), 25)
  expect [_, second] = tx.outputs
  run(
    place,
    with_outputs(
      tx,
      [pool(10_000, VaultState { ..fresh(), next_ticket: 1 }), second],
    ),
  )
}

test place_fails_taking_funds_from_the_pool() fail {
  let tx = place_tx(10_000, fresh(), 25)
  expect [_, second] = tx.outputs
  run(
    place,
    with_outputs(
      tx,
      [
        pool(9_000, VaultState { ..fresh(), next_ticket: 1, waiting_total: 25 }),
        second,
      ],
    ),
  )
}

/// Invariant 3: a placed claim cannot be rewritten in a later transaction.
test place_fails_while_spending_an_existing_ticket() fail {
  let state = VaultState { ..fresh(), next_ticket: 1, waiting_total: 25 }
  let tx = place_tx(10_000, state, 25)
  run(
    place,
    Transaction {
      ..tx,
      inputs: list.concat(tx.inputs, [ticket_input(ticket(0, 25, Waiting))]),
    },
  )
}

test place_ok_during_the_closing_period() {
  let state = VaultState { ..fresh(), closing_since: Some(1_000) }
  let tx = Transaction {
    ..place_tx(10_000, state, 25),
    validity_range: interval.between(2_000, 3_000),
  }
  run(place, tx)
}

test place_fails_once_the_closing_period_has_ended() fail {
  let state = VaultState { ..fresh(), closing_since: Some(1_000) }
  let tx = Transaction {
    ..place_tx(10_000, state, 25),
    validity_range: interval.between(2_000, 1_000 + closing_period),
  }
  run(place, tx)
}

test place_fails_while_closing_with_an_open_ended_validity() fail {
  let state = VaultState { ..fresh(), closing_since: Some(1_000) }
  run(place, place_tx(10_000, state, 25))
}

fn config_with_place_fee() -> Config {
  Config { ..config(), place_fee: 1_000_000 }
}

test place_ok_paying_the_placing_fee() {
  let tx = place_tx(10_000, fresh(), 25)
  let fee = place_fee_to(from_verification_key(fee_key), 1_000_000)
  run_with(
    config_with_place_fee(),
    Place { ticket_out: 1, fee_out: 2 },
    with_outputs(tx, list.concat(tx.outputs, [fee])),
  )
}

test place_fails_underpaying_the_placing_fee() fail {
  let tx = place_tx(10_000, fresh(), 25)
  let fee = place_fee_to(from_verification_key(fee_key), 999_999)
  run_with(
    config_with_place_fee(),
    Place { ticket_out: 1, fee_out: 2 },
    with_outputs(tx, list.concat(tx.outputs, [fee])),
  )
}

test place_fails_paying_the_placing_fee_elsewhere() fail {
  let tx = place_tx(10_000, fresh(), 25)
  let fee = place_fee_to(from_verification_key(other_key), 1_000_000)
  run_with(
    config_with_place_fee(),
    Place { ticket_out: 1, fee_out: 2 },
    with_outputs(tx, list.concat(tx.outputs, [fee])),
  )
}

/// The placing fee must name the pool it is for.
test place_fails_paying_the_placing_fee_without_the_pools_tag() fail {
  let tx = place_tx(10_000, fresh(), 25)
  let fee = pay_to(from_verification_key(fee_key), 1_000_000, 0)
  run_with(
    config_with_place_fee(),
    Place { ticket_out: 1, fee_out: 2 },
    with_outputs(tx, list.concat(tx.outputs, [fee])),
  )
}

/// A vault that could be emptied the moment it starts closing is refused.
test config_refuses_no_closing_period() fail {
  config_valid(Config { ..config(), closing_period: 0 })
}

test config_accepts_a_closing_period() {
  config_valid(config())
}

// ------------------------------------------------------------ Pay

/// A line of two claims of 100 and 50, on a pool of `balance`.
fn two_waiting() -> VaultState {
  VaultState { ..fresh(), next_ticket: 2, waiting_total: 150 }
}

/// Paying ticket 0 (100 units, fee 1) from a pool of `balance`.
fn pay_tx(balance: Int) -> Transaction {
  let state = two_waiting()
  Transaction {
    ..placeholder,
    inputs: [pool_input(balance, state), ticket_input(ticket(0, 100, Waiting))],
    outputs: [
      pool(
        balance - 100,
        VaultState {
          ..state,
          next_to_serve: 1,
          waiting_total: 50,
          fees_owed: 1,
        },
      ),
      payout_to(member(), deposit, 100),
    ],
    mint: ticket_mint(0, -1),
  }
}

const pay = Pay { payout_out: 1 }

fn replace_payout(tx: Transaction, payout: Output) -> Transaction {
  expect [first, ..] = tx.outputs
  Transaction { ..tx, outputs: [first, payout] }
}

fn replace_pool(tx: Transaction, new_pool: Output) -> Transaction {
  expect [_, ..rest] = tx.outputs
  Transaction { ..tx, outputs: [new_pool, ..rest] }
}

fn replace_ticket_input(tx: Transaction, value: Ticket) -> Transaction {
  expect [first, ..] = tx.inputs
  Transaction { ..tx, inputs: [first, ticket_input(value)] }
}

test pay_ok() {
  run(pay, pay_tx(1_000))
}

test pay_ok_leaving_exactly_the_fee() {
  run(pay, pay_tx(101))
}

test pay_fails_when_the_fee_is_not_covered() fail {
  run(pay, pay_tx(100))
}

test pay_fails_out_of_order() fail {
  let tx = Transaction {
    ..pay_tx(1_000) |> replace_ticket_input(ticket(1, 50, Waiting)),
    mint: ticket_mint(1, -1),
  }
  run(pay, tx)
}

test pay_fails_to_another_address() fail {
  run(
    pay,
    pay_tx(1_000)
      |> replace_payout(
          payout_to(from_verification_key(other_key), deposit, 100),
        ),
  )
}

test pay_fails_in_part() fail {
  run(pay, pay_tx(1_000) |> replace_payout(payout_to(member(), deposit, 99)))
}

test pay_fails_keeping_the_members_deposit() fail {
  run(
    pay,
    pay_tx(1_000) |> replace_payout(payout_to(member(), deposit - 1, 100)),
  )
}

test pay_fails_taking_more_than_the_claim_from_the_pool() fail {
  let state = VaultState {
    ..two_waiting(),
    next_to_serve: 1,
    waiting_total: 50,
    fees_owed: 1,
  }
  run(pay, pay_tx(1_000) |> replace_pool(pool(800, state)))
}

test pay_fails_taking_lovelace_from_the_pool() fail {
  let state = VaultState {
    ..two_waiting(),
    next_to_serve: 1,
    waiting_total: 50,
    fees_owed: 1,
  }
  let value = assets.from_lovelace(pool_lovelace - 1_000_000)
    |> assets.add(wallet_hash, wallet_token, 1)
    |> assets.add(stable_policy, stable_name, 900)
  run(pay, pay_tx(1_000) |> replace_pool(pool_with(value, state)))
}

test pay_fails_without_recording_the_fee() fail {
  let state = VaultState {
    ..two_waiting(),
    next_to_serve: 1,
    waiting_total: 50,
  }
  run(pay, pay_tx(1_000) |> replace_pool(pool(900, state)))
}

test pay_fails_without_moving_the_line() fail {
  let state = VaultState { ..two_waiting(), waiting_total: 50, fees_owed: 1 }
  run(pay, pay_tx(1_000) |> replace_pool(pool(900, state)))
}

test pay_fails_without_burning_the_ticket_token() fail {
  run(pay, Transaction { ..pay_tx(1_000), mint: assets.zero })
}

test pay_fails_for_a_cancelled_ticket() fail {
  run(pay, pay_tx(1_000) |> replace_ticket_input(ticket(0, 100, Cancelled)))
}

/// A UTxO at the ticket address without the ticket token is not a ticket.
test pay_fails_for_a_forged_ticket() fail {
  let tx = pay_tx(1_000)
  expect [first, second] = tx.inputs
  let forged = Input {
    ..second,
    output: Output { ..second.output, value: assets.from_lovelace(deposit) },
  }
  run(pay, Transaction { ..tx, inputs: [first, forged] })
}

test pay_fails_spending_two_tickets() fail {
  let tx = pay_tx(1_000)
  let extra = Input {
    output_reference: out_ref(2),
    output: ticket_output(ticket(1, 50, Waiting)),
  }
  run(pay, Transaction { ..tx, inputs: list.concat(tx.inputs, [extra]) })
}

test pay_fails_without_the_pool() fail {
  let tx = pay_tx(1_000)
  expect [_, second] = tx.inputs
  run(pay, Transaction { ..tx, inputs: [second] })
}

/// A UTxO that copies the pool's datum but is not at the wallet's address
/// with the wallet NFT is not the pool.
test pay_fails_against_a_fake_pool() fail {
  let tx = pay_tx(1_000)
  expect [first, second] = tx.inputs
  let fake = Input {
    ..first,
    output: Output { ..first.output, address: from_script(other_key) },
  }
  run(pay, Transaction { ..tx, inputs: [fake, second] })
}

/// The payout must name the ticket it pays.
test pay_fails_without_the_tickets_tag() fail {
  run(pay, pay_tx(1_000) |> replace_payout(pay_to(member(), deposit, 100)))
}

/// A payout tagged for another ticket, as when two vaults are spent in one
/// transaction and one output is offered for both claims, does not count.
test pay_fails_with_another_tickets_tag() fail {
  let other: Data = out_ref(9)
  let paid = Output {
    ..pay_to(member(), deposit, 100),
    datum: InlineDatum(other),
  }
  run(pay, pay_tx(1_000) |> replace_payout(paid))
}

// ------------------------------------------------------------ Skip

fn skip_tx() -> Transaction {
  let state = two_waiting()
  Transaction {
    ..placeholder,
    inputs: [pool_input(1_000, state), ticket_input(ticket(0, 100, Cancelled))],
    outputs: [
      pool(1_000, VaultState { ..state, next_to_serve: 1, waiting_total: 50 }),
      payout_to(member(), deposit, 0),
    ],
    mint: ticket_mint(0, -1),
  }
}

const skip = Skip { refund_out: 1 }

test skip_ok() {
  run(skip, skip_tx())
}

test skip_fails_for_a_waiting_ticket() fail {
  run(skip, skip_tx() |> replace_ticket_input(ticket(0, 100, Waiting)))
}

test skip_fails_keeping_the_members_deposit() fail {
  run(skip, skip_tx() |> replace_payout(payout_to(member(), deposit - 1, 0)))
}

test skip_fails_without_the_tickets_tag() fail {
  run(skip, skip_tx() |> replace_payout(pay_to(member(), deposit, 0)))
}

test skip_fails_taking_funds_from_the_pool() fail {
  let state = VaultState {
    ..two_waiting(),
    next_to_serve: 1,
    waiting_total: 50,
  }
  run(skip, skip_tx() |> replace_pool(pool(900, state)))
}

test skip_fails_for_a_ticket_behind_the_head() fail {
  let tx = Transaction {
    ..skip_tx() |> replace_ticket_input(ticket(1, 50, Cancelled)),
    mint: ticket_mint(1, -1),
  }
  run(skip, tx)
}

// ------------------------------------------------------------ CollectFees

fn collect_tx(to: Address, amount: Int) -> Transaction {
  let state = VaultState { ..fresh(), fees_owed: 40 }
  Transaction {
    ..placeholder,
    inputs: [pool_input(1_000, state)],
    outputs: [pool(960, fresh()), fee_to(to, amount)],
  }
}

const collect = CollectFees { fee_out: 1 }

test collect_fees_ok() {
  run(collect, collect_tx(from_verification_key(fee_key), 40))
}

test collect_fees_fails_to_another_address() fail {
  run(collect, collect_tx(from_verification_key(creator_key), 40))
}

test collect_fees_fails_short() fail {
  run(collect, collect_tx(from_verification_key(fee_key), 39))
}

test collect_fees_fails_when_nothing_is_owed() fail {
  let tx = Transaction {
    ..placeholder,
    inputs: [pool_input(1_000, fresh())],
    outputs: [
      pool(1_000, fresh()),
      pay_to(from_verification_key(fee_key), 1_500_000, 0),
    ],
  }
  run(collect, tx)
}

test collect_fees_fails_taking_more_than_owed() fail {
  let tx = collect_tx(from_verification_key(fee_key), 40)
  run(collect, tx |> replace_pool(pool(900, fresh())))
}

/// `owed` in fees, sent whole to the fee address.
fn collect_owed(owed: Int) -> Transaction {
  let state = VaultState { ..fresh(), fees_owed: owed }
  Transaction {
    ..placeholder,
    inputs: [pool_input(1_000, state)],
    outputs: [
      pool(1_000 - owed, fresh()),
      fee_to(from_verification_key(fee_key), owed),
    ],
  }
}

/// The floor is 25: fees are sent once more than that is owed.
test collect_fees_ok_just_over_the_floor() {
  run(collect, collect_owed(26))
}

test collect_fees_fails_at_the_floor() fail {
  run(collect, collect_owed(25))
}

test collect_fees_fails_under_the_floor() fail {
  run(collect, collect_owed(1))
}

test collect_fees_ok_with_no_floor() {
  run_with(Config { ..config(), fee_send_floor: 0 }, collect, collect_owed(1))
}

/// The payment must name the pool it is for.
test collect_fees_fails_without_the_pools_tag() fail {
  let tx = collect_tx(from_verification_key(fee_key), 40)
  run(
    collect,
    tx
      |> with_outputs(
          [
            pool(960, fresh()),
            pay_to(from_verification_key(fee_key), 1_500_000, 40),
          ],
        ),
  )
}

/// A payment tagged for another pool does not count for this one.
test collect_fees_fails_with_another_pools_tag() fail {
  let tx = collect_tx(from_verification_key(fee_key), 40)
  let other: Data = out_ref(9)
  let paid = Output {
    ..pay_to(from_verification_key(fee_key), 1_500_000, 40),
    datum: InlineDatum(other),
  }
  run(collect, tx |> with_outputs([pool(960, fresh()), paid]))
}

// ------------------------------------------------------------ creator actions

/// A state change that moves no value.
fn update_tx(before: VaultState, after: VaultState) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [pool_input(1_000, before)],
    outputs: [pool(1_000, after)],
  }
}

fn paused() -> VaultState {
  VaultState { ..fresh(), paused: True }
}

test pause_ok() {
  run(
    SetPaused { paused: True },
    update_tx(fresh(), paused()) |> signed_by_creator,
  )
}

test unpause_ok() {
  run(
    SetPaused { paused: False },
    update_tx(paused(), fresh()) |> signed_by_creator,
  )
}

test pause_fails_without_the_creator() fail {
  run(SetPaused { paused: True }, update_tx(fresh(), paused()))
}

test pause_fails_signed_by_someone_else() fail {
  run(
    SetPaused { paused: True },
    Transaction {
      ..update_tx(fresh(), paused()),
      extra_signatories: [other_key],
    },
  )
}

test pause_fails_when_nothing_changes() fail {
  run(
    SetPaused { paused: False },
    update_tx(fresh(), fresh()) |> signed_by_creator,
  )
}

test pause_fails_changing_another_field() fail {
  run(
    SetPaused { paused: True },
    update_tx(fresh(), VaultState { ..paused(), next_to_serve: 1 })
      |> signed_by_creator,
  )
}

test pause_fails_taking_funds() fail {
  let tx = update_tx(fresh(), paused()) |> signed_by_creator
  run(SetPaused { paused: True }, tx |> replace_pool(pool(900, paused())))
}

/// A ticket cannot be forged in a transaction whose action is about something
/// else.
test pause_fails_minting_a_ticket_token() fail {
  let tx = update_tx(fresh(), paused()) |> signed_by_creator
  run(SetPaused { paused: True }, Transaction { ..tx, mint: ticket_mint(0, 1) })
}

/// Nor can an existing ticket be spent and rewritten.
test pause_fails_spending_a_ticket() fail {
  let tx = update_tx(fresh(), paused()) |> signed_by_creator
  run(
    SetPaused { paused: True },
    Transaction {
      ..tx,
      inputs: list.concat(tx.inputs, [ticket_input(ticket(0, 25, Waiting))]),
    },
  )
}

fn closing_at(since: Int) -> VaultState {
  VaultState { ..fresh(), closing_since: Some(since) }
}

test start_closing_ok() {
  let tx = Transaction {
    ..update_tx(fresh(), closing_at(5_000)) |> signed_by_creator,
    validity_range: interval.between(4_000, 5_000),
  }
  run(StartClosing, tx)
}

test start_closing_fails_backdated() fail {
  let tx = Transaction {
    ..update_tx(fresh(), closing_at(1)) |> signed_by_creator,
    validity_range: interval.between(4_000, 5_000),
  }
  run(StartClosing, tx)
}

test start_closing_fails_without_an_upper_bound() fail {
  run(StartClosing, update_tx(fresh(), closing_at(5_000)) |> signed_by_creator)
}

test start_closing_fails_when_already_closing() fail {
  let tx = Transaction {
    ..update_tx(closing_at(1_000), closing_at(5_000)) |> signed_by_creator,
    validity_range: interval.between(4_000, 5_000),
  }
  run(StartClosing, tx)
}

test start_closing_fails_without_the_creator() fail {
  let tx = Transaction {
    ..update_tx(fresh(), closing_at(5_000)),
    validity_range: interval.between(4_000, 5_000),
  }
  run(StartClosing, tx)
}

test cancel_closing_ok() {
  run(CancelClosing, update_tx(closing_at(1_000), fresh()) |> signed_by_creator)
}

test cancel_closing_fails_when_not_closing() fail {
  run(CancelClosing, update_tx(fresh(), fresh()) |> signed_by_creator)
}

// ------------------------------------------------------------ WithdrawRemaining

/// The creator takes `taken` from a pool of 1,000 in `state`, at time `now`.
fn withdraw_tx(state: VaultState, taken: Int, now: Int) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [pool_input(1_000, state)],
    outputs: [pool(1_000 - taken, state)],
    validity_range: interval.after(now),
  }
    |> signed_by_creator
}

const after_closing = 1_000 + closing_period

const withdraw = WithdrawRemaining { fee_out: 1 }

test withdraw_remaining_ok_with_an_empty_line() {
  run(withdraw, withdraw_tx(closing_at(1_000), 1_000, after_closing))
}

test withdraw_remaining_fails_before_the_closing_period_ends() fail {
  run(withdraw, withdraw_tx(closing_at(1_000), 1_000, after_closing - 1))
}

test withdraw_remaining_fails_when_not_closing() fail {
  run(withdraw, withdraw_tx(fresh(), 1_000, after_closing))
}

test withdraw_remaining_fails_without_the_creator() fail {
  let tx = withdraw_tx(closing_at(1_000), 1_000, after_closing)
  run(withdraw, Transaction { ..tx, extra_signatories: [] })
}

test withdraw_remaining_fails_without_a_lower_bound() fail {
  let tx = withdraw_tx(closing_at(1_000), 1_000, after_closing)
  run(withdraw, Transaction { ..tx, validity_range: interval.everything })
}

/// The creator empties a closing pool of 1,000 that owes `owed` in fees, with
/// the outputs after the pool as given.
fn settle_tx(owed: Int, rest: List<Output>) -> Transaction {
  let state = VaultState { ..closing_at(1_000), fees_owed: owed }
  let tx = withdraw_tx(state, 1_000, after_closing)
  Transaction {
    ..tx,
    outputs: [pool(0, VaultState { ..state, fees_owed: 0 }), ..rest],
  }
}

/// Withdrawing pays the fees owed in the same transaction.
test withdraw_remaining_ok_paying_the_owed_fees() {
  run(withdraw, settle_tx(40, [fee_to(from_verification_key(fee_key), 40)]))
}

/// However little is owed: the floor is for sending fees on their own.
test withdraw_remaining_ok_paying_fees_under_the_floor() {
  run(withdraw, settle_tx(3, [fee_to(from_verification_key(fee_key), 3)]))
}

test withdraw_remaining_fails_without_paying_the_owed_fees() fail {
  run(withdraw, settle_tx(40, []))
}

test withdraw_remaining_fails_paying_the_fees_short() fail {
  run(withdraw, settle_tx(40, [fee_to(from_verification_key(fee_key), 39)]))
}

test withdraw_remaining_fails_paying_the_fees_to_the_creator() fail {
  run(withdraw, settle_tx(40, [fee_to(from_verification_key(creator_key), 40)]))
}

test withdraw_remaining_fails_paying_the_fees_untagged() fail {
  run(
    withdraw,
    settle_tx(40, [pay_to(from_verification_key(fee_key), 1_500_000, 40)]),
  )
}

/// The old way: leave the fees in the pool and take the rest. No longer allowed.
test withdraw_remaining_fails_leaving_the_fees_in_the_pool() fail {
  let state = VaultState { ..closing_at(1_000), fees_owed: 40 }
  run(withdraw, withdraw_tx(state, 960, after_closing))
}

/// Paying the fees does not excuse leaving them on the books.
test withdraw_remaining_fails_keeping_fees_owed_in_the_state() fail {
  let state = VaultState { ..closing_at(1_000), fees_owed: 40 }
  let tx = withdraw_tx(state, 1_000, after_closing)
  run(
    withdraw,
    Transaction {
      ..tx,
      outputs: [pool(0, state), fee_to(from_verification_key(fee_key), 40)],
    },
  )
}

test withdraw_remaining_fails_taking_the_pools_lovelace() fail {
  let state = closing_at(1_000)
  let tx = withdraw_tx(state, 1_000, after_closing)
  let value = assets.from_lovelace(pool_lovelace - 1)
    |> assets.add(wallet_hash, wallet_token, 1)
  run(withdraw, tx |> replace_pool(pool_with(value, state)))
}

test withdraw_remaining_fails_while_a_claim_is_waiting_without_proof() fail {
  let state = VaultState {
    ..closing_at(1_000),
    next_ticket: 1,
    waiting_total: 100,
  }
  run(withdraw, withdraw_tx(state, 1_000, after_closing))
}

fn head_reference(value: Ticket) -> Input {
  Input { output_reference: out_ref(5), output: ticket_output(value) }
}

/// The head of the line can be paid, so the funds are still the members'.
test withdraw_remaining_fails_while_the_head_can_be_paid() fail {
  let state = VaultState {
    ..closing_at(1_000),
    next_ticket: 1,
    waiting_total: 100,
  }
  let tx = withdraw_tx(state, 1_000, after_closing)
  run(
    withdraw,
    Transaction {
      ..tx,
      reference_inputs: [head_reference(ticket(0, 100, Waiting))],
    },
  )
}

/// The head asks for more than the pool holds, so no claim can be paid.
test withdraw_remaining_ok_when_the_head_cannot_be_paid() {
  let state = VaultState {
    ..closing_at(1_000),
    next_ticket: 1,
    waiting_total: 2_000,
  }
  let tx = withdraw_tx(state, 1_000, after_closing)
  run(
    withdraw,
    Transaction {
      ..tx,
      reference_inputs: [head_reference(ticket(0, 2_000, Waiting))],
    },
  )
}

/// The claim alone fits, but the claim plus its fee does not.
test withdraw_remaining_ok_when_only_the_fee_is_missing() {
  let state = VaultState {
    ..closing_at(1_000),
    next_ticket: 1,
    waiting_total: 1_000,
  }
  let tx = withdraw_tx(state, 1_000, after_closing)
  run(
    withdraw,
    Transaction {
      ..tx,
      reference_inputs: [head_reference(ticket(0, 1_000, Waiting))],
    },
  )
}

test withdraw_remaining_fails_showing_a_ticket_behind_the_head() fail {
  let state = VaultState {
    ..closing_at(1_000),
    next_ticket: 2,
    waiting_total: 2_100,
  }
  let tx = withdraw_tx(state, 1_000, after_closing)
  run(
    withdraw,
    Transaction {
      ..tx,
      reference_inputs: [head_reference(ticket(1, 2_000, Waiting))],
    },
  )
}

test withdraw_remaining_fails_when_the_head_is_cancelled() fail {
  let state = VaultState {
    ..closing_at(1_000),
    next_ticket: 1,
    waiting_total: 2_000,
  }
  let tx = withdraw_tx(state, 1_000, after_closing)
  run(
    withdraw,
    Transaction {
      ..tx,
      reference_inputs: [head_reference(ticket(0, 2_000, Cancelled))],
    },
  )
}

// ------------------------------------------------------------ ticket UTxOs

fn cancel_tx(before: Ticket, after: Ticket) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [ticket_input(before)],
    outputs: [ticket_output(after)],
    extra_signatories: [member_key],
  }
}

fn spend_ticket(
  value: Ticket,
  redeemer: types.TicketRedeemer,
  tx: Transaction,
) -> Bool {
  validate_ticket_spend(Some(value), redeemer, out_ref(1), tx)
}

const cancel = Cancel { out_ix: 0 }

test cancel_ok() {
  let before = ticket(3, 25, Waiting)
  spend_ticket(before, cancel, cancel_tx(before, ticket(3, 25, Cancelled)))
}

test cancel_fails_without_the_owner() fail {
  let before = ticket(3, 25, Waiting)
  let tx = cancel_tx(before, ticket(3, 25, Cancelled))
  spend_ticket(
    before,
    cancel,
    Transaction { ..tx, extra_signatories: [creator_key] },
  )
}

test cancel_fails_when_already_cancelled() fail {
  let before = ticket(3, 25, Cancelled)
  spend_ticket(before, cancel, cancel_tx(before, before))
}

test cancel_fails_changing_the_amount() fail {
  let before = ticket(3, 25, Waiting)
  spend_ticket(before, cancel, cancel_tx(before, ticket(3, 250, Cancelled)))
}

test cancel_fails_leaving_the_ticket_waiting() fail {
  let before = ticket(3, 25, Waiting)
  spend_ticket(before, cancel, cancel_tx(before, before))
}

test cancel_fails_taking_the_ticket_token() fail {
  let before = ticket(3, 25, Waiting)
  let tx = cancel_tx(before, ticket(3, 25, Cancelled))
  expect [output] = tx.outputs
  spend_ticket(
    before,
    cancel,
    Transaction {
      ..tx,
      outputs: [Output { ..output, value: assets.from_lovelace(deposit) }],
    },
  )
}

test cancel_fails_moving_the_ticket_elsewhere() fail {
  let before = ticket(3, 25, Waiting)
  let tx = cancel_tx(before, ticket(3, 25, Cancelled))
  expect [output] = tx.outputs
  spend_ticket(
    before,
    cancel,
    Transaction { ..tx, outputs: [Output { ..output, address: member() }] },
  )
}

fn script_credential(hash: ScriptHash) -> address.Credential {
  Script(hash)
}

test settle_ok_alongside_the_pools_rules() {
  let before = ticket(0, 25, Waiting)
  let tx = Transaction {
    ..placeholder,
    inputs: [ticket_input(before)],
    withdrawals: [Pair(script_credential(own_hash), 0)],
  }
  spend_ticket(before, Settle, tx)
}

/// Without the `withdraw` handler nothing checks the order or the payout.
test settle_fails_without_the_pools_rules() fail {
  let before = ticket(0, 25, Waiting)
  spend_ticket(
    before,
    Settle,
    Transaction { ..placeholder, inputs: [ticket_input(before)] },
  )
}

test settle_fails_alongside_another_scripts_withdrawal() fail {
  let before = ticket(0, 25, Waiting)
  let tx = Transaction {
    ..placeholder,
    inputs: [ticket_input(before)],
    withdrawals: [Pair(script_credential(other_key), 0)],
  }
  spend_ticket(before, Settle, tx)
}

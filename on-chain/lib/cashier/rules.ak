//// Cashier — the rules of a vault. See `spec/cashier.md`.
////
//// The pool is a contracts-library Smart Wallet. It lets value leave only in a
//// `Spend`, which needs a signature from an approval key and the approval of
//// every script in its `spenders` map. `cashier` is the only script in that
//// map, and `validate_withdraw` is what it checks. The wallet itself enforces
//// that a spend never adds value, keeps the same rule scripts and recreates
//// the pool at the same address.

use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{ScriptHash}
use aiken/interval.{Finite}
use aiken/math
use aiken/primitive/bytearray
use cardano/address.{Script, VerificationKey}
use cardano/assets.{AssetName, Assets}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, find_input,
}
use cashier/types.{
  Action, Cancel, CancelClosing, Cancelled, CollectFees, Config, Pay, Place,
  SetPaused, Settle, Skip, StartClosing, Terms, TermsSetting, Ticket,
  TicketRedeemer, TicketStatus, VaultState, Waiting, WithdrawRemaining,
}
use contracts_library/authorization.{is_authorized}
use contracts_library/settings/utils.{get_settings_datum}
use contracts_library/smart_wallet/types.{WalletDatum} as wallet_types

// ------------------------------------------------------------ pure rules

/// The asset name of the ticket token for ticket `number`.
pub fn ticket_name(number: Int) -> AssetName {
  bytearray.from_int_big_endian(number, 8)
}

/// The state a vault must start in.
pub fn initial_state_valid(data: Data) -> Bool {
  expect state: VaultState = data
  state == VaultState {
    next_ticket: 0,
    next_to_serve: 0,
    waiting_total: 0,
    fees_owed: 0,
    paused: False,
    closing_since: None,
  }
}

/// Whether a vault's fixed parameters make sense.
pub fn config_valid(config: Config) -> Bool {
  and {
    // A vault that could be closed and emptied at once would promise nothing.
    config.closing_period > 0,
    config.pay_fee_bps >= 0,
    config.pay_fee_bps <= 10_000,
    config.place_fee >= 0,
  }
}

/// Whether a set of terms can be used to place a claim.
pub fn terms_valid(terms: Terms) -> Bool {
  and {
    terms.rate_num > 0,
    terms.rate_den > 0,
    terms.low_balance_level > 0,
    terms.max_claim_at_low > 0,
    terms.max_claim_at_low <= terms.low_balance_level,
  }
}

/// The stablecoin a claim of `points` pays under `terms`, rounded down.
pub fn claim_amount(points: Int, terms: Terms) -> Int {
  points * terms.rate_num / terms.rate_den
}

/// The pool's balance that no waiting claim or owed fee has a call on.
pub fn available(balance: Int, state: VaultState) -> Int {
  math.max(0, balance - state.waiting_total - state.fees_owed)
}

/// The claim limit. A claim may always be as large as `max_claim_at_low`.
/// Above the low-balance level it may be the same share of the available
/// balance: `available * max_claim_at_low / low_balance_level`.
pub fn within_claim_limit(amount: Int, available: Int, terms: Terms) -> Bool {
  amount <= terms.max_claim_at_low || amount * terms.low_balance_level <= available * terms.max_claim_at_low
}

/// The fee owed to the protocol for paying a claim of `amount`.
pub fn pay_fee(amount: Int, pay_fee_bps: Int) -> Int {
  amount * pay_fee_bps / 10_000
}

// ------------------------------------------------------------ reading the tx

/// The pool as it appears on one side of the transaction.
type Pool {
  value: Assets,
  state: VaultState,
}

/// Whether `output` is the vault's pool: at the wallet's credential and holding
/// the wallet NFT.
fn is_pool(output: Output, config: Config) -> Bool {
  output.address.payment_credential == Script(config.wallet) && assets.quantity_of(
    output.value,
    config.wallet,
    config.wallet_token_name,
  ) == 1
}

/// Read the pool's value and `cashier`'s own state from a pool output.
fn read_pool(output: Output, own_hash: ScriptHash) -> Pool {
  expect InlineDatum(raw) = output.datum
  expect datum: WalletDatum = raw
  expect Some(data) = pairs.get_first(datum.spenders, own_hash)
  expect state: VaultState = data
  Pool { value: output.value, state }
}

/// The pool being spent. Fails when the transaction does not spend it.
fn pool_in(self: Transaction, config: Config, own_hash: ScriptHash) -> Pool {
  expect Some(input) = list.find(
    self.inputs,
    fn(input) { is_pool(input.output, config) },
  )
  read_pool(input.output, own_hash)
}

/// The output reference of the pool being spent.
fn pool_ref(self: Transaction, config: Config) -> OutputReference {
  expect Some(input) = list.find(
    self.inputs,
    fn(input) { is_pool(input.output, config) },
  )
  input.output_reference
}

/// Whether output `fee_out` pays `owed` of the stablecoin to the fee address.
/// The output carries the spent pool's output reference as its inline datum,
/// so one payment cannot stand for the fees of two vaults spent together.
fn fees_paid(config: Config, owed: Int, fee_out: Int, self: Transaction) -> Bool {
  expect Some(output) = list.at(self.outputs, fee_out)
  let tag: Data = pool_ref(self, config)
  and {
    output.address == config.fee_address,
    output.datum == InlineDatum(tag),
    stable_of(output.value, config) >= owed,
  }
}

/// The pool being recreated. Fails when the transaction does not recreate it.
fn pool_out(self: Transaction, config: Config, own_hash: ScriptHash) -> Pool {
  expect Some(output) = list.find(
    self.outputs,
    fn(output) { is_pool(output, config) },
  )
  read_pool(output, own_hash)
}

fn stable_of(value: Assets, config: Config) -> Int {
  assets.quantity_of(value, config.stable_policy, config.stable_name)
}

/// The current terms, from the terms Settings UTxO among the reference inputs.
fn read_terms(self: Transaction, config: Config) -> Terms {
  let datum = get_settings_datum(
    self,
    config.terms_policy,
    config.terms_token_name,
  )
  expect TermsSetting { terms }: TermsSetting = datum.current
  terms
}

fn at_script(output: Output, hash: ScriptHash) -> Bool {
  output.address.payment_credential == Script(hash)
}

/// Exactly `quantity` of the ticket token `name` is minted or burned, and
/// nothing else under the ticket policy.
fn tickets_minted(
  self: Transaction,
  own_hash: ScriptHash,
  name: AssetName,
  quantity: Int,
) -> Bool {
  dict.to_pairs(assets.tokens(self.mint, own_hash)) == [Pair(name, quantity)]
}

/// No ticket token is minted or burned.
fn no_tickets_minted(self: Transaction, own_hash: ScriptHash) -> Bool {
  assets.tokens(self.mint, own_hash) == dict.empty
}

/// No ticket UTxO is spent.
fn no_ticket_spent(self: Transaction, own_hash: ScriptHash) -> Bool {
  list.all(self.inputs, fn(input) { !at_script(input.output, own_hash) })
}

/// An action that concerns only the pool: it neither mints nor burns a ticket
/// token and spends no ticket UTxO. Without this, a ticket could be forged or
/// rewritten in a transaction whose action is about something else.
fn tickets_untouched(self: Transaction, own_hash: ScriptHash) -> Bool {
  no_tickets_minted(self, own_hash) && no_ticket_spent(self, own_hash)
}

fn authorised_by_creator(self: Transaction, config: Config) -> Bool {
  is_authorized(config.creator, self.extra_signatories, self.withdrawals)
}

// ------------------------------------------------------------ actions

/// A claim joins the back of the line.
fn validate_place(
  config: Config,
  own_hash: ScriptHash,
  before: Pool,
  after: Pool,
  ticket_out: Int,
  fee_out: Int,
  self: Transaction,
) -> Bool {
  let state = before.state
  let terms = read_terms(self, config)
  let name = ticket_name(state.next_ticket)

  expect Some(output) = list.at(self.outputs, ticket_out)
  expect InlineDatum(raw) = output.datum
  expect ticket: Ticket = raw
  // A key owns the ticket, so it can always be cancelled and paid.
  expect VerificationKey(_) = ticket.payout.payment_credential

  // While closing, claims are accepted until the closing period ends.
  let still_open = when state.closing_since is {
    None -> True
    Some(since) -> {
      expect Finite(upper) = self.validity_range.upper_bound.bound_type
      upper < since + config.closing_period
    }
  }

  // The placing fee is tagged with the pool, like every other payment to the
  // fee address, so one payment cannot stand for two vaults.
  let fee_paid = config.place_fee == 0 || {
    expect Some(fee_output) = list.at(self.outputs, fee_out)
    let tag: Data = pool_ref(self, config)
    and {
      fee_output.address == config.fee_address,
      fee_output.datum == InlineDatum(tag),
      assets.lovelace_of(fee_output.value) >= config.place_fee,
    }
  }
  and {
    !state.paused,
    still_open,
    terms_valid(terms),
    no_ticket_spent(self, own_hash),
    tickets_minted(self, own_hash, name, 1),
    at_script(output, own_hash),
    assets.quantity_of(output.value, own_hash, name) == 1,
    output.reference_script == None,
    ticket.number == state.next_ticket,
    ticket.status == Waiting,
    ticket.points > 0,
    ticket.amount > 0,
    ticket.amount == claim_amount(ticket.points, terms),
    bytearray.length(ticket.member_ref) <= 32,
    within_claim_limit(
      ticket.amount,
      available(stable_of(before.value, config), state),
      terms,
    ),
    fee_paid,
    after.value == before.value,
    after.state == VaultState {
      ..state,
      next_ticket: state.next_ticket + 1,
      waiting_total: state.waiting_total + ticket.amount,
    },
  }
}

/// The ticket at the head of the line, which the transaction must spend and
/// whose token it must burn. Returns the ticket, the lovelace it held and the
/// tag its payment must carry: the ticket UTxO's own output reference.
fn head_ticket(
  own_hash: ScriptHash,
  state: VaultState,
  status: TicketStatus,
  self: Transaction,
) -> (Ticket, Int, Data) {
  let name = ticket_name(state.next_to_serve)
  // Exactly one ticket UTxO is spent, so one payout cannot settle two tickets.
  expect [input] = list.filter(
    self.inputs,
    fn(input) { at_script(input.output, own_hash) },
  )
  expect assets.quantity_of(input.output.value, own_hash, name) == 1
  expect InlineDatum(raw) = input.output.datum
  expect ticket: Ticket = raw
  expect ticket.number == state.next_to_serve
  expect ticket.status == status
  expect tickets_minted(self, own_hash, name, -1)
  let tag: Data = input.output_reference
  (ticket, assets.lovelace_of(input.output.value), tag)
}

/// The head of the line is paid in full.
fn validate_pay(
  config: Config,
  own_hash: ScriptHash,
  before: Pool,
  after: Pool,
  payout_out: Int,
  self: Transaction,
) -> Bool {
  let state = before.state
  let (ticket, deposit, tag) = head_ticket(own_hash, state, Waiting, self)
  let fee = pay_fee(ticket.amount, config.pay_fee_bps)
  expect Some(payout) = list.at(self.outputs, payout_out)

  and {
    payout.address == ticket.payout,
    // The payout names the ticket it pays, so one output cannot settle two
    // claims to the same address, here and in another vault or on a desk.
    payout.datum == InlineDatum(tag),
    stable_of(payout.value, config) >= ticket.amount,
    assets.lovelace_of(payout.value) >= deposit,
    after.value == assets.add(
      before.value,
      config.stable_policy,
      config.stable_name,
      -ticket.amount,
    ),
    // The fee stays in the pool, on top of the claim.
    stable_of(after.value, config) >= state.fees_owed + fee,
    after.state == VaultState {
      ..state,
      next_to_serve: state.next_to_serve + 1,
      waiting_total: state.waiting_total - ticket.amount,
      fees_owed: state.fees_owed + fee,
    },
  }
}

/// A cancelled ticket at the head of the line is removed.
fn validate_skip(
  own_hash: ScriptHash,
  before: Pool,
  after: Pool,
  refund_out: Int,
  self: Transaction,
) -> Bool {
  let state = before.state
  let (ticket, deposit, tag) = head_ticket(own_hash, state, Cancelled, self)
  expect Some(refund) = list.at(self.outputs, refund_out)

  and {
    refund.address == ticket.payout,
    refund.datum == InlineDatum(tag),
    assets.lovelace_of(refund.value) >= deposit,
    after.value == before.value,
    after.state == VaultState {
      ..state,
      next_to_serve: state.next_to_serve + 1,
      waiting_total: state.waiting_total - ticket.amount,
    },
  }
}

/// The fees held in the pool are sent to the fee address, once they have built
/// up past the vault's floor.
fn validate_collect_fees(
  config: Config,
  own_hash: ScriptHash,
  before: Pool,
  after: Pool,
  fee_out: Int,
  self: Transaction,
) -> Bool {
  let state = before.state

  and {
    state.fees_owed > 0,
    state.fees_owed > config.fee_send_floor,
    tickets_untouched(self, own_hash),
    fees_paid(config, state.fees_owed, fee_out, self),
    after.value == assets.add(
      before.value,
      config.stable_policy,
      config.stable_name,
      -state.fees_owed,
    ),
    after.state == VaultState { ..state, fees_owed: 0 },
  }
}

/// A creator-only change to the state that moves no value.
fn validate_creator_update(
  config: Config,
  own_hash: ScriptHash,
  before: Pool,
  after: Pool,
  next: VaultState,
  self: Transaction,
) -> Bool {
  and {
    authorised_by_creator(self, config),
    tickets_untouched(self, own_hash),
    next != before.state,
    after.value == before.value,
    after.state == next,
  }
}

/// Whether the ticket at the head of the line, given as a reference input,
/// is waiting and cannot be paid from `balance`.
fn head_unpayable(
  config: Config,
  own_hash: ScriptHash,
  state: VaultState,
  balance: Int,
  self: Transaction,
) -> Bool {
  let name = ticket_name(state.next_to_serve)
  expect Some(input) = list.find(
    self.reference_inputs,
    fn(input) {
      at_script(input.output, own_hash) && assets.quantity_of(
        input.output.value,
        own_hash,
        name,
      ) == 1
    },
  )
  expect InlineDatum(raw) = input.output.datum
  expect ticket: Ticket = raw
  ticket.status == Waiting && ticket.amount + pay_fee(
    ticket.amount,
    config.pay_fee_bps,
  ) > balance - state.fees_owed
}

/// After the closing period, the creator takes what no claim can use. The
/// fees owed are paid to the fee address in the same transaction, whatever
/// they come to: the vault cannot be emptied and its fees left unpaid.
fn validate_withdraw_remaining(
  config: Config,
  own_hash: ScriptHash,
  before: Pool,
  after: Pool,
  fee_out: Int,
  self: Transaction,
) -> Bool {
  let state = before.state
  expect Some(since) = state.closing_since
  expect Finite(lower) = self.validity_range.lower_bound.bound_type
  let balance = stable_of(before.value, config)

  and {
    authorised_by_creator(self, config),
    tickets_untouched(self, own_hash),
    lower >= since + config.closing_period,
    state.next_to_serve == state.next_ticket || head_unpayable(
      config,
      own_hash,
      state,
      balance,
      self,
    ),
    assets.lovelace_of(after.value) == assets.lovelace_of(before.value),
    state.fees_owed == 0 || fees_paid(config, state.fees_owed, fee_out, self),
    after.state == VaultState { ..state, fees_owed: 0 },
  }
}

// ------------------------------------------------------------ handlers

/// The `withdraw` handler: what `cashier` requires of a wallet `Spend`.
pub fn validate_withdraw(
  config: Config,
  own_hash: ScriptHash,
  action: Action,
  self: Transaction,
) -> Bool {
  let before = pool_in(self, config, own_hash)
  let after = pool_out(self, config, own_hash)
  let state = before.state

  when action is {
    Place { ticket_out, fee_out } ->
      validate_place(config, own_hash, before, after, ticket_out, fee_out, self)
    Pay { payout_out } ->
      validate_pay(config, own_hash, before, after, payout_out, self)
    Skip { refund_out } ->
      validate_skip(own_hash, before, after, refund_out, self)
    CollectFees { fee_out } ->
      validate_collect_fees(config, own_hash, before, after, fee_out, self)
    SetPaused { paused } ->
      validate_creator_update(
        config,
        own_hash,
        before,
        after,
        VaultState { ..state, paused },
        self,
      )
    StartClosing -> {
      // Anchored to the upper bound, which cannot be earlier than the moment
      // the transaction lands, so closing cannot be backdated.
      expect Finite(upper) = self.validity_range.upper_bound.bound_type
      state.closing_since == None && validate_creator_update(
        config,
        own_hash,
        before,
        after,
        VaultState { ..state, closing_since: Some(upper) },
        self,
      )
    }
    CancelClosing ->
      validate_creator_update(
        config,
        own_hash,
        before,
        after,
        VaultState { ..state, closing_since: None },
        self,
      )
    WithdrawRemaining { fee_out } ->
      validate_withdraw_remaining(
        config,
        own_hash,
        before,
        after,
        fee_out,
        self,
      )
  }
}

/// The `spend` handler: when a ticket UTxO may be spent.
pub fn validate_ticket_spend(
  datum: Option<Ticket>,
  redeemer: TicketRedeemer,
  own_ref: OutputReference,
  self: Transaction,
) -> Bool {
  expect Some(own_input) = find_input(self.inputs, own_ref)
  expect Script(own_hash) = own_input.output.address.payment_credential

  when redeemer is {
    // The `withdraw` handler runs in this transaction and checks the rest.
    Settle -> pairs.has_key(self.withdrawals, Script(own_hash))
    Cancel { out_ix } -> {
      expect Some(ticket) = datum
      expect VerificationKey(owner) = ticket.payout.payment_credential
      expect Some(output) = list.at(self.outputs, out_ix)
      let cancelled: Data = Ticket { ..ticket, status: Cancelled }

      and {
        ticket.status == Waiting,
        list.has(self.extra_signatories, owner),
        output.address == own_input.output.address,
        output.value == own_input.output.value,
        output.datum == InlineDatum(cancelled),
        output.reference_script == None,
      }
    }
  }
}

/// Whether `input` is a ticket UTxO of the vault whose `cashier` hash is
/// `own_hash`. Exposed for tests.
pub fn is_ticket_input(input: Input, own_hash: ScriptHash) -> Bool {
  at_script(input.output, own_hash)
}

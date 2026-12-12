//// Cashier — the rules of one vault. See `spec/cashier.md`.
////
//// One script with four handlers, so one hash serves as the rule script the
//// vault's Smart Wallet lists in `spenders`, the ticket policy id and the
//// ticket script address. The rules themselves live in `cashier/rules`.

use aiken/collection/pairs
use cardano/address.{Credential, Script, VerificationKey, from_verification_key}
use cardano/assets.{PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{OutputReference, Transaction, placeholder}
use cashier/rules
use cashier/types.{Action, Config, StartClosing, Ticket, TicketRedeemer}
use contracts_library/smart_wallet/withdrawal.{Spender, reference_publish}

validator cashier(config: Config) {
  /// Runs on every `Spend` of the vault's Smart Wallet.
  withdraw(action: Action, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    rules.validate_withdraw(config, own_hash, action, self)
  }

  /// Ticket tokens are minted and burned only alongside the `withdraw`
  /// handler, which checks the exact amounts for every action.
  mint(_redeemer: Data, policy_id: PolicyId, self: Transaction) {
    pairs.has_key(self.withdrawals, Script(policy_id))
  }

  /// Ticket UTxOs.
  spend(
    datum: Option<Ticket>,
    redeemer: TicketRedeemer,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    rules.validate_ticket_spend(datum, redeemer, own_ref, self)
  }

  /// Registering the script's stake credential, which the Smart Wallet
  /// requires when it lists a rule script. Accepted only with a valid
  /// configuration and the vault's initial state.
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    reference_publish(
      certificate,
      self,
      Script(config.wallet),
      config.wallet_token_name,
      Spender,
      fn(data) { rules.config_valid(config) && rules.initial_state_valid(data) },
    )
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------
// The rules are tested in `lib/cashier/rules.test.ak`. These cover what the
// handlers add on top.

const own_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const other_hash = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

fn test_config() -> Config {
  Config {
    wallet: other_hash,
    wallet_token_name: "wallet",
    terms_policy: other_hash,
    terms_token_name: "settings",
    stable_policy: other_hash,
    stable_name: "tUSD",
    creator: Script(other_hash),
    closing_period: 1_000,
    fee_address: from_verification_key(other_hash),
    pay_fee_bps: 100,
    place_fee: 0,
    fee_send_floor: 0,
  }
}

fn withdrawing_from(hash: ByteArray) -> Transaction {
  let credential: Credential = Script(hash)
  Transaction { ..placeholder, withdrawals: [Pair(credential, 0)] }
}

test mint_ok_alongside_the_pools_rules() {
  cashier.mint(test_config(), Void, own_hash, withdrawing_from(own_hash))
}

/// A ticket token cannot be minted on its own.
test mint_fails_without_the_pools_rules() fail {
  cashier.mint(test_config(), Void, own_hash, placeholder)
}

test mint_fails_alongside_another_scripts_withdrawal() fail {
  cashier.mint(test_config(), Void, own_hash, withdrawing_from(other_hash))
}

/// The rules are a script's: a key cannot stand in for them.
test withdraw_fails_for_a_key_credential() fail {
  cashier.withdraw(
    test_config(),
    StartClosing,
    VerificationKey(own_hash),
    placeholder,
  )
}

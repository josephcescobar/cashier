//// Cashier — the admin of a vault's Smart Wallet. See `spec/cashier.md`.
////
//// The Smart Wallet's `admin` may create the wallet, rewrite its rule scripts
//// and close it. This script approves only a transaction that spends `seed`,
//// the same UTxO that makes the wallet NFT unique. A UTxO is spent once, so it
//// approves the wallet's creation and nothing after it: nobody can replace
//// the vault's rules or close its wallet.

use cardano/address.{Credential, Script, from_verification_key}
use cardano/assets
use cardano/certificate.{Certificate, RegisterCredential, UnregisterCredential}
use cardano/transaction.{
  Input, NoDatum, Output, OutputReference, Transaction, find_input, placeholder,
}
use contracts_library/withdraw_zero.{accept_registration}

validator vault_admin(seed: OutputReference) {
  withdraw(_redeemer: Data, _account: Credential, self: Transaction) {
    find_input(self.inputs, seed) != None
  }

  /// A zero withdrawal needs a registered stake credential. Registration is
  /// accepted; nothing else is, so the credential stays registered.
  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

const own_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

fn out_ref(index: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: index,
  }
}

fn spending(reference: OutputReference) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [
      Input {
        output_reference: reference,
        output: Output {
          address: from_verification_key(
            #"11111111111111111111111111111111111111111111111111111111",
          ),
          value: assets.from_lovelace(5_000_000),
          datum: NoDatum,
          reference_script: None,
        },
      },
    ],
  }
}

test approves_the_transaction_that_spends_the_seed() {
  vault_admin.withdraw(out_ref(0), Void, Script(own_hash), spending(out_ref(0)))
}

/// After the seed is spent, no transaction can satisfy the admin again.
test approves_nothing_else() fail {
  vault_admin.withdraw(out_ref(0), Void, Script(own_hash), spending(out_ref(1)))
}

test accepts_registering_its_credential() {
  vault_admin.publish(
    out_ref(0),
    Void,
    RegisterCredential { credential: Script(own_hash), deposit: Never },
    placeholder,
  )
}

/// Unregistering would stop the admin from ever running, which is harmless,
/// but refusing it keeps the rule simple: registration is the only certificate.
test refuses_unregistering_its_credential() fail {
  vault_admin.publish(
    out_ref(0),
    Void,
    UnregisterCredential { credential: Script(own_hash), refund: Never },
    placeholder,
  )
}

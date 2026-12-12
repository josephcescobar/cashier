//// Cashier — on-chain types. See `spec/cashier.md`.

use aiken/crypto.{ScriptHash}
use cardano/address.{Address, Credential}
use cardano/assets.{AssetName, PolicyId}

/// Everything fixed when a vault is created. The single parameter of the
/// `cashier` validator, so each vault has its own script hash.
pub type Config {
  /// Script hash of the vault's Smart Wallet. Also the wallet NFT's policy id.
  wallet: ScriptHash,
  /// Asset name of the wallet NFT.
  wallet_token_name: AssetName,
  /// The NFT that identifies the terms Settings UTxO.
  terms_policy: PolicyId,
  terms_token_name: AssetName,
  /// The asset claims are paid in.
  stable_policy: PolicyId,
  stable_name: AssetName,
  /// Authorises pausing, closing and withdrawing. A key or a script.
  creator: Credential,
  /// Milliseconds between starting to close and being able to withdraw.
  closing_period: Int,
  /// Where protocol fees are paid.
  fee_address: Address,
  /// Fee on each paid claim, in hundredths of a percent of the claim.
  pay_fee_bps: Int,
  /// Flat fee in lovelace for placing a claim. Zero disables it.
  place_fee: Int,
  /// The fees owed are sent on their own only once they are more than this,
  /// in the stablecoin's smallest unit. Withdrawing after closing pays
  /// whatever is owed, however little.
  fee_send_floor: Int,
}

/// The vault's mutable state. Stored as `cashier`'s own data in the Smart
/// Wallet datum's `spenders` map.
pub type VaultState {
  /// The number the next placed claim receives.
  next_ticket: Int,
  /// The lowest ticket number not yet paid or skipped.
  next_to_serve: Int,
  /// Sum of the amounts of all tickets not yet paid or skipped.
  waiting_total: Int,
  /// Pay fees held in the pool and not yet sent to the fee address.
  fees_owed: Int,
  /// While true, no claim can be placed.
  paused: Bool,
  /// POSIX ms at which closing started, if it has.
  closing_since: Option<Int>,
}

/// The terms a business sets for future claims.
pub type Terms {
  /// A claim of `points` pays `points * rate_num / rate_den`, rounded down.
  rate_num: Int,
  rate_den: Int,
  /// The balance at or below which the claim limit stops shrinking.
  low_balance_level: Int,
  /// The largest claim allowed at that level.
  max_claim_at_low: Int,
  /// How often one member may claim. Public; enforced by the business when it
  /// approves a claim, not by this contract.
  claims_per_cycle: Int,
  cycle_days: Int,
}

/// The value held by the terms Settings UTxO. The library's `settings_typed`
/// validator requires a one-field record.
pub type TermsSetting {
  terms: Terms,
}

pub type TicketStatus {
  Waiting
  Cancelled
}

/// Datum of a ticket UTxO: one placed claim.
pub type Ticket {
  number: Int,
  /// Where the claim is paid. Its payment part is a key, which also authorises
  /// cancelling.
  payout: Address,
  /// Stablecoin units owed.
  amount: Int,
  /// Points redeemed for it.
  points: Int,
  /// An opaque reference to the member, chosen by the business. At most 32
  /// bytes.
  member_ref: ByteArray,
  status: TicketStatus,
}

/// Redeemer of the `withdraw` handler: what a wallet `Spend` does.
pub type Action {
  Place { ticket_out: Int, fee_out: Int }
  Pay { payout_out: Int }
  Skip { refund_out: Int }
  CollectFees { fee_out: Int }
  SetPaused { paused: Bool }
  StartClosing
  CancelClosing
  /// `fee_out` locates the payment of the fees owed. Not read when none are.
  WithdrawRemaining { fee_out: Int }
}

/// Redeemer of the `spend` handler, for ticket UTxOs.
pub type TicketRedeemer {
  /// Leave the line in a `Pay` or a `Skip`.
  Settle
  /// The owner gives up their place; `out_ix` locates the cancelled ticket.
  Cancel { out_ix: Int }
}

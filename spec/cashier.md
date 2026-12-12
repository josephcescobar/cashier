# Cashier protocol

> Status: the two validators are implemented and unit-tested, and every
> transaction below is built off-chain and has been run on a local devnet. A
> demo vault is deployed on preprod, where it was created, funded and has paid
> a claim; its addresses are in the README. This document is updated in the
> same change as the code it describes.

## Overview

A **business** that rewards its users with points creates a **vault** and funds
it with a stablecoin. Its **members** redeem points for **claims** on the vault.
Each claim gets the next **ticket** number in the vault's line. The vault pays
only the lowest waiting ticket, in full, or it waits for more funds.

The protocol guarantees three things:

- A placed claim cannot be changed or removed by the business.
- The vault's stablecoin leaves only as payment to the ticket at the head of the
  line, as fees, or back to the business after a public closing period.
- The vault's terms change only after a public notice period.

It does not guarantee that a claim is paid. The business decides who may place a
claim, funds the vault, and signs each payment. See [Threat model](#threat-model).

Cashier is built on the
[contracts-library](https://github.com/input-output-hk/contracts-library)
(pre-release, not audited):

| Part of a vault | Contract | Origin |
|---|---|---|
| The pool that holds the stablecoin | Smart Wallet | contracts-library, used as shipped |
| The approval keys | Settings (`settings`) | contracts-library, used as shipped |
| The terms | Settings (`settings_typed`) | contracts-library, used as shipped |
| The line, the claim limit, fees and closing | `cashier` | this project |
| Freezing the pool's rule set | `vault_admin` | this project |

## Actors

| Actor | Role |
|---|---|
| Business | Creates and funds the vault, sets its terms, approves claims, signs payments. Holds the **creator** credential and the **approval keys**. |
| Member | Places a claim that the business approved, is paid at the claim's address, and may cancel a waiting claim. |
| Cashier | Receives the protocol fees at the **fee address**. Holds no key to any vault. |
| Anyone | May add funds to a vault and may read every vault's balance, terms and line. |

## Assets

- **Stablecoin**: the single asset a vault pays claims in, fixed when the vault
  is created. Amounts are in its smallest unit.
- **Points** are the business's own and never on chain as an asset. A ticket
  records how many were redeemed, in the smallest unit of a point.

Every amount and every number of points on chain is a whole number of smallest
units, and `amount = points * rate_num / rate_den` is rounded down to one. How
many decimal places a smallest unit stands for is a convention kept off-chain
with the vault's public details: 6 for the stablecoin and 2 for points in a
new vault, so that rounding costs a member less than a millionth of a coin.
Off-chain code refuses a typed number those units cannot hold exactly. No rule
depends on the convention.
- **Wallet NFT**: identifies the vault's pool UTxO. One-shot, minted by the
  Smart Wallet under its own policy. The policy id is the **vault id**.
- **Ticket token**: one per claim, under the `cashier` policy of that vault. Its
  asset name encodes the ticket number. It is minted when the claim is placed
  and burned when the claim is paid or skipped, so a ticket UTxO holding it is
  genuine and unique.
- **Settings NFTs**: identify the vault's two Settings UTxOs (approval keys and
  terms).
- **Test tokens** (demo only): tUSDCx and tUSDM, tokens anyone can mint, which
  stand in for USDCx and USDM on test networks. A vault holds and pays one
  stablecoin, fixed when it is created: on test networks, one of these two,
  never both. They are two names under one policy, a native script with no
  conditions. They are not part of the protocol and have no value.

## How the library contracts are used

### Smart Wallet: the pool

The pool is one Smart Wallet UTxO. The Smart Wallet lets value leave only in a
`Spend`, which requires both of the following, and Cashier relies on both:

1. Signatures from `threshold` of the `members` listed in the wallet's Settings
   UTxO. Cashier sets `members` to the business's **approval keys** and
   `threshold` to 1. This is how the business approves a claim and signs a
   payment.
2. Approval by every script in the wallet datum's `spenders` map, each run as a
   zero withdrawal. Cashier lists exactly one: `cashier`. Its own data in that
   map is the vault's [state](#vault-state).

The wallet also enforces that a `Spend` never adds value, never changes the set
of rule scripts, and recreates the pool at the same address with the NFT.

- **Top-ups** are the wallet's `Deposit`. The `depositors` map is empty, so
  anyone may deposit. A deposit cannot change `spenders`, so it cannot change
  the vault state.
- **`UpdatePermissions` and `Close`** need the wallet's `admin`. Cashier sets
  `admin` to the vault's `vault_admin` script, which approves only the
  transaction that creates the wallet. After creation nobody can replace
  `cashier`, remove it, or close the wallet. The pool lives on; the business
  recovers leftover funds through `WithdrawRemaining`.

### Settings: approval keys

A `settings` instance with `apply_delay = 0`, proposed and applied by the
creator. Its value is the wallet's `WalletConfig { members, threshold }`.
Replacing an approval key takes effect as soon as it is proposed and applied.

The interface keeps two approval keys: the creator's own, and one **API key**
for the business's server. The API key is an ordinary key pair made off-chain;
nothing on-chain tells it apart. What limits it is that every action other
than `Place`, `Pay`, `Skip` and `CollectFees` also needs `creator`. The
creator's key stays among the approval keys because the creator's own actions
are wallet `Spend`s too, and so need an approval key's signature.

### Settings: terms

A `settings_typed` instance whose `apply_delay` is the vault's **notice
period** (7 days as standard), proposed and applied by the creator. Its value is
`TermsSetting { terms: Terms }`:

| Field | Meaning |
|---|---|
| `rate_num`, `rate_den` | A claim of `points` pays `points * rate_num / rate_den` units, rounded down. |
| `low_balance_level` | The balance at or below which the claim limit stops shrinking. |
| `max_claim_at_low` | The largest claim allowed at that level. |
| `claims_per_cycle`, `cycle_days` | How often one member may claim. Public, and enforced by the business when it approves. |

A change is public from the moment it is proposed, and `cashier` reads only the
`current` value, so new terms cannot be used before the notice period has
passed. Proposing again replaces the pending change and restarts the wait.

## Validators

### `cashier`

One script with four handlers. Its hash is the ticket policy id, the ticket
script address and the credential the wallet lists in `spenders`.

It takes one parameter, a `Config` record, fixed when the vault is created.
Its fields:

| Field | Meaning |
|---|---|
| `wallet`, `wallet_token_name` | The vault's Smart Wallet credential and NFT name. |
| `terms_policy`, `terms_token_name` | The NFT of the terms Settings UTxO. |
| `stable_policy`, `stable_name` | The stablecoin. |
| `creator` | Credential that authorises pausing, closing and withdrawing. A key or a script. |
| `closing_period` | Milliseconds between starting to close and being able to withdraw. 90 days as standard. Above zero: the contract refuses a vault that could be closed and emptied at once. On mainnet the off-chain library and the interface take at least 7 days. |
| `fee_address` | Where protocol fees are paid. |
| `pay_fee_bps` | Fee on each paid claim, in hundredths of a percent of the claim. |
| `place_fee` | Flat fee in lovelace for placing a claim. Zero disables it. |
| `fee_send_floor` | The fees owed are sent on their own (`CollectFees`) only once they are more than this, in the stablecoin's smallest unit. The interface sets it to 25 whole stablecoins. `WithdrawRemaining` pays whatever is owed, however little. |

#### Vault state

Stored as `cashier`'s data in the wallet datum:

| Field | Meaning |
|---|---|
| `next_ticket` | The number the next placed claim receives. Starts at 0. |
| `next_to_serve` | The lowest ticket number not yet paid or skipped. |
| `waiting_total` | Sum of the amounts of all tickets not yet paid or skipped. |
| `fees_owed` | Pay fees collected inside the pool and not yet sent to the fee address. |
| `paused` | While true, no claim can be placed. |
| `closing_since` | When closing started, or none. |

Derived, with `balance` the pool's stablecoin:

- `available = max(0, balance - waiting_total - fees_owed)`
- A claim of `amount` is within the **claim limit** when
  `amount <= max_claim_at_low`, or
  `amount * low_balance_level <= available * max_claim_at_low`.

#### Ticket datum

| Field | Meaning |
|---|---|
| `number` | The ticket number. |
| `payout` | The address the claim is paid to. Its payment part is a key. |
| `amount` | Stablecoin units owed. |
| `points` | Points redeemed for it. |
| `member_ref` | An opaque reference to the member, at most 32 bytes, chosen by the business. |
| `status` | `Waiting` or `Cancelled`. |

#### `withdraw` handler: the pool's rules

Runs on every wallet `Spend`. In every action the pool input and its
continuation are located by the wallet NFT, the state is read from both, and
everything in the pool not named below is unchanged: the same lovelace, the same
other assets and, apart from the fields named, the same state.

| Action | Must hold |
|---|---|
| `Place { ticket_out, fee_out }` | Not `paused`. If closing has started, the transaction's upper bound is before `closing_since + closing_period`. The terms Settings UTxO is a reference input with well-formed terms. Exactly one ticket token is minted, named for `next_ticket`. Output `ticket_out` is at the `cashier` script address, holds that token, has no reference script, and carries an inline ticket datum with `number = next_ticket`, `status = Waiting`, `points > 0`, `amount > 0`, `amount = points * rate_num / rate_den`, a key payment credential in `payout`, and a `member_ref` of at most 32 bytes. `amount` is within the claim limit. If `place_fee > 0`, output `fee_out` pays at least that much lovelace to `fee_address`, tagged like a fee payment (below) with the pool being spent. No ticket UTxO is spent. Pool value unchanged. State: `next_ticket + 1`, `waiting_total + amount`. |
| `Pay { payout_out }` | Exactly one ticket UTxO is spent. Its `number = next_to_serve` and its `status = Waiting`. Its token is burned. Output `payout_out` is at the ticket's `payout` address with at least `amount` of the stablecoin and at least the ticket UTxO's lovelace, and is a **tagged payout** (below). With `fee = amount * pay_fee_bps / 10000`: the pool's stablecoin falls by exactly `amount`, and what remains is at least `fees_owed + fee`. State: `next_to_serve + 1`, `waiting_total - amount`, `fees_owed + fee`. |
| `Skip { refund_out }` | Exactly one ticket UTxO is spent. Its `number = next_to_serve` and its `status = Cancelled`. Its token is burned. Output `refund_out` is at the ticket's `payout` address with at least the ticket UTxO's lovelace, and is a **tagged payout** (below). Pool value unchanged. State: `next_to_serve + 1`, `waiting_total - amount`. |
| `CollectFees { fee_out }` | `fees_owed > 0` and `fees_owed > fee_send_floor`. Output `fee_out` is a **fee payment** of `fees_owed` (below). The pool's stablecoin falls by exactly `fees_owed`. State: `fees_owed = 0`. |
| `SetPaused { paused }` | Authorised by `creator`. The new value differs from the old. State: `paused`. |
| `StartClosing` | Authorised by `creator`. `closing_since` is none. The transaction has a finite upper bound. State: `closing_since` is set to a time at or after that upper bound. |
| `CancelClosing` | Authorised by `creator`. `closing_since` is set. State: `closing_since` is none. |
| `WithdrawRemaining { fee_out }` | Authorised by `creator`. `closing_since` is set and the transaction's lower bound is at or after `closing_since + closing_period`. No waiting claim can be paid: either `next_to_serve = next_ticket`, or the ticket numbered `next_to_serve` is a reference input, is `Waiting`, and its `amount` plus its pay fee is more than `balance - fees_owed`. The pool keeps its lovelace. If `fees_owed > 0`, output `fee_out` is a **fee payment** of `fees_owed`, whatever it comes to. State: `fees_owed = 0`. |

"Authorised by `creator`" uses the library's `is_authorized`: a signature for a
key, a zero withdrawal for a script.

A **fee payment** of `n` is an output at `fee_address` holding at least `n` of
the stablecoin and carrying, as its inline datum, the output reference of the
pool UTxO being spent. The reference ties the payment to its vault: when two
vaults are spent in one transaction, one output cannot stand for the fees of
both.

A **tagged payout** is an output that carries, as its inline datum, the output
reference of the ticket UTxO being settled. The reference ties the payment to
its claim: when two vaults are spent in one transaction, or a vault and an
OTC Desk offer, one output to a member's address cannot be counted for two
things the member is owed.

Every action other than `Place`, `Pay` and `Skip` also requires that no ticket
token is minted or burned and no ticket UTxO is spent, so a ticket cannot be
forged or rewritten in a transaction whose action is about something else.

#### `mint` handler: ticket tokens

Any mint or burn under the policy requires `cashier`'s own `withdraw` handler to
run in the same transaction. That handler checks the exact amounts.

#### `spend` handler: ticket UTxOs

| Redeemer | Must hold |
|---|---|
| `Settle` | `cashier`'s own `withdraw` handler runs in the same transaction (a `Pay` or a `Skip`). |
| `Cancel { out_ix }` | The ticket is `Waiting`. The transaction is signed by the payment key of `payout`. Output `out_ix` is at the same address with the same value and the same datum, except `status = Cancelled`. |

#### `publish` handler

The library's `reference_publish`, in the spender role. Registering the script's
credential is accepted only in a transaction whose wallet output lists `cashier`
with the initial state: all counters zero, not paused and not closing. The
Smart Wallet requires that registration in the transaction that creates the
wallet.

### `vault_admin`

Parameter: `seed`, the same UTxO that makes the wallet NFT unique.

- `withdraw`: holds only if `seed` is spent in the transaction. A UTxO is spent
  once, so this script approves exactly one transaction: the wallet's creation.
- `publish`: accepts registering its own credential (the library's
  `accept_registration`).

## Transactions

Every transaction that touches the pool spends the same UTxO, so a vault takes
one such transaction per block. Off-chain code retries when two collide.

### Create a vault

1. Launch the two Settings instances and set aside `seed`, in one
   transaction. One UTxO seeds both instances: their scripts differ, so their
   policy ids do too.
2. Publish the `cashier` and Smart Wallet scripts as reference scripts and
   register `vault_admin`, without spending `seed`. Later transactions refer to
   the published scripts instead of carrying them: together they are too large
   for one transaction. They are held at the `vault_admin` script address,
   which has no spend handler, so they cannot be removed.
3. Mint the wallet NFT, spending `seed`, authorised by `vault_admin`. The wallet
   datum lists `cashier` with the initial state, and `cashier` is published in
   this transaction, as the Smart Wallet requires.

Step 3 also carries a **vault record**: transaction metadata under label
`61211` with the vault's name, its creator's payment key hash and its
deployment (`{ v: 1, creator, vault }`, the vault as base64 JSON in 64-byte
pieces). No validator reads it. It lets an interface list the vaults a wallet
created wherever that wallet connects. A record is believed only when its
transaction spends an input of the named creator, so only the creator can put a
vault in its own list. A reference input does not count: it is only read, and
needs no signature. A vault created before records existed is recorded later
by a transaction that carries only the record, paid for by the creator.

### Top up

| | |
|---|---|
| Inputs | The pool UTxO (wallet `Deposit`), and the funds. |
| Outputs | The pool with the added funds and an unchanged datum. |

### Place a claim

| | |
|---|---|
| Inputs | The pool UTxO (wallet `Spend`), and the member's funds. |
| Reference inputs | The approval-keys Settings UTxO, the terms Settings UTxO. |
| Mint | `+1` ticket token. |
| Withdrawals | Zero from `cashier`, action `Place`. |
| Signatures | An approval key, and the member as payer. |
| Outputs | The pool with advanced state. The ticket UTxO, funded by the member. The placing fee, if any. |

### Pay the next claim

| | |
|---|---|
| Inputs | The pool UTxO (wallet `Spend`), the head ticket UTxO (`Settle`). |
| Reference inputs | The approval-keys Settings UTxO. |
| Mint | `-1` ticket token. |
| Withdrawals | Zero from `cashier`, action `Pay`. |
| Signatures | An approval key. |
| Outputs | The pool, less the claim. The payout to the member, with the ticket's lovelace. |

### Cancel, then skip

- **Cancel**: the member spends their ticket UTxO with `Cancel` and recreates it
  as `Cancelled`. The pool is not involved, so no approval is needed.
- **Skip**: when a cancelled ticket reaches the head of the line, a `Skip`
  removes it, returns its lovelace to the member and moves the line on. A
  cancelled ticket at the head must be skipped before `WithdrawRemaining`.

### Change the terms, replace approval keys

The library's `Propose` and `Apply` on the matching Settings UTxO.

### Pause, start or cancel closing, collect fees, withdraw

A wallet `Spend` with the matching `cashier` action, as in the table above.

## Invariants

1. **One line, in order.** Ticket numbers are assigned in sequence and never
   reused. A ticket leaves the line only when its number equals
   `next_to_serve`.
2. **Paid in full, once.** Paying a ticket sends its full `amount` to its
   `payout` address and burns its token. A ticket is paid or skipped at most
   once.
3. **Placed claims are fixed.** No action changes a ticket's `number`, `amount`,
   `points`, `payout` or `member_ref`. Only its owner can cancel it.
4. **Where the money can go.** The pool's stablecoin falls only by a `Pay` (to
   the head ticket's address), a `CollectFees` (to the fee address) or a
   `WithdrawRemaining` (the fees owed to the fee address, the rest to whoever
   the creator chooses).
5. **Closing needs notice.** `WithdrawRemaining` is possible only once
   `closing_period` has passed since closing started, and only while no waiting
   claim can be paid.
6. **Terms need notice.** A claim is priced and limited by terms that have been
   public for at least the notice period.
7. **Claim limit.** No claim is placed above the limit computed from the pool's
   available balance at that moment.
8. **Fees are covered, and paid.** The pool always holds at least `fees_owed`.
   The creator cannot withdraw without paying them: `WithdrawRemaining` sends
   `fees_owed` to the fee address in the same transaction and sets it to zero.
   Fees are not sent in sums at or under `fee_send_floor`, except in that
   withdrawal.
9. **The rules cannot be replaced.** After creation, the wallet's `spenders` and
   `depositors` cannot change and the wallet cannot be closed.
10. **Vaults are isolated.** Every script of a vault is parameterised by that
    vault's own identifiers, so tickets, state and funds of different vaults
    cannot be mixed.
11. **Rule actions need a real spend.** Every `cashier` action changes the vault
    state or lowers the pool's value. Neither is possible in a `Deposit`, so an
    action cannot take effect without the wallet's `Spend` checks.

## Threat model

| Threat | Outcome |
|---|---|
| The business tries to take the funds back | Blocked. Invariants 4, 5 and 9. |
| The business tries to pay out of order, pay a favoured address, or pay less | Blocked. Invariants 1 and 2. |
| The business worsens the rate for members without notice | Blocked. Invariant 6. |
| The business alters or removes a placed claim | Blocked. Invariant 3. |
| The business spends two of its vaults in one transaction and offers one output for a claim in each, or for a claim and an OTC Desk payment | Blocked. A payout and a refund are tagged with the ticket they settle, a fee with its pool, so no output counts twice. |
| Someone forges a ticket | Blocked. A ticket counts only with its token, minted only by a valid `Place`. |
| Someone deposits unrelated tokens into the pool | No funds are at risk: only the stablecoin is counted. The tokens stay in the pool and enlarge its UTxO, which raises the cost of every later transaction. Not prevented in this version. A depositor rule script that accepts only the stablecoin would prevent it. |
| A member cancels and expects to keep their place | They do not. A new claim gets a new, higher number. |
| An approval key leaks | The attacker can place claims within the claim limit and trigger payments in order, until the creator replaces the key, which takes effect at once. Placed tickets stay valid. |
| The business stops approving claims | Allowed. Approval is the business's decision. |
| The business stops signing payments, or goes offline | Claims in line wait. Funds cannot move out of order or back to the business, and the business cannot withdraw while a waiting claim can be paid. This is the main limit of building the pool on a wallet that requires a signature on every spend. |
| The business closes one of its Settings instances | Closing the terms stops new claims for good. Closing the approval keys stops every payment for good, including the business's own withdrawal. Neither moves funds to the business. |
| The business does not sign `CollectFees` | Fees stay in the pool. The business cannot take them: `Pay` leaves `fees_owed` in place, and `WithdrawRemaining` pays them to the fee address before anything goes to the business. A business that neither sends them nor ever withdraws leaves them, and its own unused funds, in the pool. |
| A vault was made for an earlier version of the contract | Its scripts are the ones its own version derives, so this version does not read or spend it. A deployment records its `contract` version (2 for this one); the interface lists only vaults of the current version. |
| A vault is created with different scripts or parameters | Not preventable on-chain. A vault is genuine only if its scripts recompute from its published parameters, which off-chain code checks before showing or using it. |

## Assumptions

- The stablecoin behaves like an ordinary native asset.
- The approval keys are kept by the business: one in the creator's wallet, one
  (the API key) on the business's server. `threshold` is 1.
- Validity ranges are short, so on-chain time is close to real time.
- The contracts-library contracts behave as their specifications state. They
  are pre-release and not audited, and neither is this project.
- The fee address and the payout addresses can receive ordinary outputs.

## Out of scope

- Partial payment of a claim.
- Enforcing the claim frequency on-chain. The contract cannot know who a member
  is. The frequency is public in the terms, and `member_ref` on each ticket lets
  anyone check it afterwards.
- Paying claims without the business's signature.
- Points themselves. They are the business's own records.
- Member accounts, embedded wallets, sponsored transaction fees and
  anti-money-laundering checks.

## Implementation

- Validators: `on-chain/validators/cashier.ak` and
  `on-chain/validators/vault_admin.ak`. The rules are in
  `on-chain/lib/cashier/rules.ak`, their types in `types.ak` and their tests in
  `rules.test.ak`: a passing case for every action and the attempts to break it
  listed in the threat model.
- Transactions: `off-chain/src/cashier.ts` (MeshJS), using the contracts-library
  script constructors, data encoders and Settings builders. It builds every
  transaction in this document. Its arithmetic mirrors the rules, so a claim
  the contract would reject is refused before a transaction is built;
  `off-chain/src/cashier.test.ts` checks it against the same cases as the
  contract tests.
- End-to-end test: `off-chain/src/cashier.integration.test.ts`, run by
  `just test` against a local Yaci devnet. One vault goes from creation to
  closing: fund, place with both signatures, pay, cancel, skip, collect fees,
  name an API key, place and pay a claim with it alone, rotate it, pause,
  change the terms with notice, start closing, withdraw. It also checks that
  the chain rejects a claim the business did not sign, a cancellation the
  ticket's owner did not sign, a pause signed by the API key alone, and a
  claim approved by an API key that has been rotated out.
- Compiled validators: `blueprint/plutus.json` (CIP-57 blueprint). The Smart
  Wallet and Settings validators ship precompiled in `@contracts-library/meshjs`.
- Pinned versions: `contracts-library-aiken` v0.1.0 and
  `@contracts-library/meshjs` 0.2.0.

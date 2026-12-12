# OTC Desk protocol

> Status: MVP. The `otc_offer` validator and its unit tests, the off-chain
> builders and the interface are written. Nothing has been run on a devnet or
> on preprod yet. This document is updated in the same change as the code it
> describes.

## Overview

The **OTC Desk** of Over the Counter trades ADA against a stablecoin (USDCx on
mainnet; a test token on test networks) in blocks too large for Cardano's DEX
pools to take without moving the price.

A **maker** posts an **offer**: a firm quote that holds one side of the trade
and asks for the other. A **taker** fills it whole, in one transaction that
pays the maker, pays the desk's fee and hands the taker what the offer held.
Nobody holds anyone's funds in between, and there is no settlement window: the
swap happens in one transaction, or nothing happens.

The protocol guarantees:

- An offer's funds leave the script only to fill the offer as quoted, or back
  to its maker.
- A filled offer pays the maker at least the amount asked, at the maker's
  address, and the desk at least its fee.
- A private offer can be filled only by the key it names.
- An offer with an expiry cannot be filled by a transaction that could land
  after it.

It does not guarantee that an offer is filled, or that its price is fair. The
two parties agree the price; the desk publishes the fee.

## Actors

| Actor | Role |
|---|---|
| Maker | Posts an offer, and may cancel it at any time before it is filled. Is paid at the address on the offer. |
| Taker | Fills an offer whole. For a private offer, must be the key the offer names. |
| Desk | Receives the fee at the **fee address**. Holds no key to any offer. |
| Anyone | May read every open offer. |

## Assets

- **ADA**, in lovelace.
- **Stablecoin**: the one asset a desk trades ADA against, fixed in the
  validator's parameter. USDCx on mainnet; tUSDCx, the demo token, on test
  networks. Amounts are in its smallest unit, which stands for a
  millionth of a dollar (6 decimal places), as USDCx's does. The fee tiers
  depend on that convention.

No token is minted. An offer is identified by its UTxO.

## Validators

### `otc_offer`

A spending validator. Every offer on a desk sits at its address.

**Parameter**: `DeskConfig`, fixed for the desk.

| Field | Meaning |
|---|---|
| `stable_policy`, `stable_name` | The stablecoin traded against ADA. |
| `fee_address` | Where fees are paid. The interface uses the same address as the Cash Out Desk's service fee (`frontend/src/fees.ts`). |

**Datum**: `Offer`, inline.

| Field | Meaning |
|---|---|
| `maker` | Where the maker is paid. Its payment part is a key, which also authorises cancelling. |
| `side` | `SellAda`: the offer holds ADA and asks for the stablecoin. `SellStable`: the reverse. |
| `give` | What the offer holds: lovelace for `SellAda`, stablecoin units for `SellStable`. |
| `ask` | What the maker is paid: stablecoin units for `SellAda`, lovelace for `SellStable`. |
| `taker` | `Some(key)`: only this key may fill the offer (a private deal). `None`: anyone may. |
| `expires_at` | `Some(ms)`: the offer cannot be filled after this POSIX time. `None`: no expiry. |

An offer selling the stablecoin also holds some ADA beside it, as every UTxO
holding a token must. That ADA is the maker's **deposit** and goes back to the
maker when the offer is filled or cancelled.

**Redeemer**: `OfferRedeemer`.

#### `Fill { maker_out, fee_out }`

Requires all of:

1. `give > 0` and `ask > 0`.
2. If `taker` is `Some(key)`, `key` signed the transaction.
3. If `expires_at` is `Some(t)`, the transaction's validity range has a finite
   upper bound, at or before `t`.
4. The offer UTxO holds at least `give` of what it gives.
5. Output `maker_out` is at the `maker` address, carries the offer's output
   reference as its inline datum, and holds at least `ask` stablecoin units
   (`SellAda`) or at least `ask` lovelace plus the offer's deposit
   (`SellStable`).
6. If the fee is above zero, output `fee_out` is at the `fee_address`, carries
   the offer's output reference as its inline datum, and holds at least the fee
   in the stablecoin.

The taker receives whatever the offer held beyond that. Rule 5 and 6's datum
tag is what keeps one payment from settling two offers in one transaction
(double satisfaction).

#### `Cancel`

Requires the key of the `maker` address's payment part to sign.

## Fees

The fee is charged on the trade's **notional**: its stablecoin side (`ask` for
`SellAda`, `give` for `SellStable`). The taker pays it, in the stablecoin:
on top of the payment when buying ADA, out of what they receive when buying
the stablecoin.

| Notional | Fee |
|---|---|
| Below $100,000 | 0.25% (25 bps) |
| $100,000 to below $1,000,000 | 0.15% (15 bps) |
| $1,000,000 and up | 0.10% (10 bps) |

`fee = notional * bps / 10_000`, rounded down. The tiers are about half the
spread the largest desks quote for an altcoin at the same size; see the
desk's competitive notes in the interface.

## Desk policy (off-chain only)

These are rules the interface applies. The contract does not enforce them, and
another interface could ignore them without putting anyone's funds at risk.

- **Minimum trade**: $25,000 of notional. On test networks the interface
  allows any size, so the desk can be tried with demo tokens.
- **Quote lifetime**: the interface offers expiries from 15 minutes to 7 days,
  or none.

## Transactions

| Transaction | Inputs | Outputs | Signers |
|---|---|---|---|
| Post an offer | Maker's UTxOs | The offer, at the script, with its datum | Maker |
| Fill | The offer (redeemer `Fill`), taker's UTxOs | Maker's payment (tagged), fee (tagged), taker's change | Taker |
| Cancel | The offer (redeemer `Cancel`) | Back to the maker | Maker |

## Invariants

- The value held at an offer UTxO leaves only by `Fill` or `Cancel`.
- `Fill` pays the maker at least `ask` (plus the deposit when selling the
  stablecoin) at exactly the `maker` address.
- `Fill` pays the fee address at least `fee(notional)`.
- A private offer is filled only by a transaction signed by its `taker`.
- `Cancel` is signed by the maker's payment key.

## Threat model

- **Front-running a public offer.** Anyone may fill a public offer, at its
  quoted price. A maker who wants a specific counterparty names their key.
- **A stale price.** An offer is a firm quote. If the market moves, the maker
  should cancel it or give it an expiry. Expiry is checked against the
  transaction's validity range, so a fill can land at most until `expires_at`.
- **A malformed offer.** An offer whose UTxO holds less than its `give` cannot
  be filled (rule 4); its maker can still cancel it. An offer whose `maker` has
  a script payment part can be filled but not cancelled; the interface never
  posts one.
- **Rounding.** The fee rounds down, in the taker's favour, by less than one
  smallest unit.
- **Not audited.** This is a prototype for test networks.

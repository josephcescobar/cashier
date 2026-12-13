# OTC Desk protocol

> Status: MVP, with optional witnessed trades. The `otc_offer` validator and its unit tests, the off-chain
> builders and the interface are written. Nothing has been run on a devnet or
> on preprod yet. This document is updated in the same change as the code it
> describes.

## Overview

The **OTC Desk** of Over the Counter trades in blocks too large for Cardano's
DEX pools to take without moving the price. It trades three **pairs**, each on
a desk of its own:

| Pair | Base | Stablecoin |
|---|---|---|
| ADA / USDCx | ADA | USDCx |
| ADA / USDM | ADA | USDM |
| USDM / USDCx | USDM | USDCx |

On test networks the stablecoins are the demo tokens tUSDCx and tUSDM. A
pair's **base** is what is traded against its **stablecoin**; trades are
sized, and fees counted, in the stablecoin.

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

### Witnessed trades (optional)

A maker can require a **witness**: a security specialist the platform lists,
who reviews the trade and signs it by hand before it settles. A witness
decides whether a trade settles for up to 96 hours after it is accepted, so
one who worked with either party could wait to see where the price went. The
list is what a taker relies on. It is `frontend/src/witnesses.ts`, in the
repository, so a change to it can be read by anyone. The contract does not
know the list: it is the interface that offers only listed witnesses to a
maker, and refuses to accept a trade whose witness is not listed. On a test
network any wallet can be named, to try the flow, and such a trade is marked
as having an unlisted witness and asks the taker to confirm. Then:

1. The maker posts the offer naming the witness (the maker's signature).
2. The taker accepts it (the taker's signature). Both sides, the desk fee and
   the witness fee go into one **escrow** UTxO at the desk's address. From
   here neither party can pull out on their own.
3. The witness either **approves** (everyone is paid in one transaction) or
   **rejects** (each party gets back exactly what they put in, and no fee is
   charged).
4. If the witness does nothing for **96 hours** after the acceptance, anyone
   can submit the **refund**: each party gets back what they put in, with no
   fee. 96 hours leaves a working day on each side of a weekend.

## Actors

| Actor | Role |
|---|---|
| Maker | Posts an offer, and may cancel it at any time before it is filled. Is paid at the address on the offer. |
| Taker | Fills an offer whole. For a private offer, must be the key the offer names. |
| Desk | Receives the fee, and its share of witness fees, at the **fee address**. Holds no key to any offer. |
| Witness | Optional, named in the offer. Approves or rejects a witnessed trade by signing with the key of their address, where they are paid. Holds no other power: they cannot send funds anywhere but to the two parties, the desk and themselves, in the amounts below. |
| Anyone | May read every open offer. |

## Assets

- **Base**: what a desk trades against its stablecoin, fixed in the
  validator's parameter. ADA, in lovelace, or a second dollar stablecoin.
- **Stablecoin**: the asset a desk's trades are sized in, fixed in the
  validator's parameter. USDCx or USDM on mainnet; tUSDCx or tUSDM, the demo
  tokens, on test networks. Amounts are in its smallest unit, which stands for
  a millionth of a dollar (6 decimal places), as USDCx's does. The fee tiers
  depend on that convention.

Where the base is a stablecoin too, it must have the same 6 decimal places,
and one unit of it counts as one unit of the desk's stablecoin toward a fee.
A desk whose base and stablecoin are the same asset is not a pair: the
off-chain code refuses to build one, and the validator does not count the one
coin twice toward a fee.

No token is minted. An offer is identified by its UTxO.

## Validators

### `otc_offer`

A spending validator. Every offer on a desk sits at its address.

**Parameter**: `DeskConfig`, fixed for the desk.

| Field | Meaning |
|---|---|
| `base` | `Ada`, or `Coin { policy, name }` for a second stablecoin. |
| `stable_policy`, `stable_name` | The stablecoin the base is traded against. |
| `fee_address` | Where fees are paid. The interface uses the same address as the Cash Out Desk's service fee (`frontend/src/fees.ts`). |

**Datum**: `OtcDatum`, inline: `OfferDatum { offer: Offer }` for an open
offer, `EscrowDatum { escrow: Escrow }` for a witnessed trade under review.

`Offer`:

| Field | Meaning |
|---|---|
| `maker` | Where the maker is paid. Its payment part is a key, which also authorises cancelling. |
| `side` | `SellBase`: the offer holds the base and asks for the stablecoin. `SellStable`: the reverse. |
| `give` | What the offer holds: base units (lovelace on an ADA desk) for `SellBase`, stablecoin units for `SellStable`. |
| `ask` | What the maker is paid: stablecoin units for `SellBase`, base units for `SellStable`. |
| `taker` | `Some(key)`: only this key may fill the offer (a private deal). `None`: anyone may. |
| `expires_at` | `Some(ms)`: the offer cannot be filled after this POSIX time. `None`: no expiry. |
| `witness` | `Some(address)`: the trade needs this witness's approval; its payment key signs and it is paid there. `None`: no witness. |

`Escrow`:

| Field | Meaning |
|---|---|
| `offer` | The offer as posted. |
| `offer_ref` | The offer UTxO the escrow came from. |
| `taker` | Where the taker is paid; its payment key signed the acceptance. |
| `deposit` | The lovelace the offer held, which goes back to the maker. |
| `deadline` | The acceptance's start plus 96 hours (POSIX ms). |

An offer selling a token (the stablecoin, or a base that is a stablecoin)
also holds some ADA beside it, as every UTxO holding a token must. That ADA is
the maker's **deposit** and goes back to the maker when the offer is filled or
cancelled. An offer selling ADA has no deposit: its lovelace is the trade.

In the rules below, "**base** ≥ *n* beside the deposit" means, on an ADA desk,
at least *n* plus the deposit in lovelace; on a desk whose base is a
stablecoin, at least *n* of the base and at least the deposit in lovelace.

**Redeemer**: `OtcRedeemer`. `Fill`, `Cancel` and `Accept` spend an open
offer; `Approve`, `Reject` and `Refund` spend an escrow. Any other pairing
fails.

Every payment output below must carry the spent UTxO's output reference as its
inline datum (its **tag**), so one payment cannot settle two offers or
escrows in one transaction (double satisfaction).

#### `Fill { maker_out, fee_out }`

Only for an offer with no witness. Requires all of:

1. `give > 0` and `ask > 0`.
2. If `taker` is `Some(key)`, `key` signed the transaction.
3. If `expires_at` is `Some(t)`, the transaction's validity range has a finite
   upper bound, at or before `t`.
4. The offer UTxO holds at least `give` of what it gives (plus, for a
   witnessed offer selling the stablecoin, the maker's half of the witness
   fee).
5. Output `maker_out` is at the `maker` address, carries the offer's output
   reference as its inline datum, and holds at least `ask` stablecoin units
   and the offer's deposit (`SellBase`), or at least `ask` of the base beside
   the offer's deposit (`SellStable`).
6. If the fee is above zero, output `fee_out` is at the `fee_address`, carries
   the offer's output reference as its inline datum, and holds at least the fee
   **counted in fee coins**: the desk's stablecoin and, on a desk whose base
   is a stablecoin too, the base, unit for unit. The desk accepts its fee in
   either, or partly in each.

The taker receives whatever the offer held beyond that. Rule 5 and 6's datum
tag is what keeps one payment from settling two offers in one transaction
(double satisfaction).

#### `Cancel`

Requires the key of the `maker` address's payment part to sign. Only an open
offer can be cancelled; an escrow cannot.

#### `Accept { escrow_out }`

Only for an offer with a witness. Requires rules 1 to 4 of `Fill`, and:

- The trade's notional is larger than its desk fee plus its witness fee.
- Output `escrow_out` is at the offer's own address, with no reference script,
  and its datum is `EscrowDatum` with the same `offer`, `offer_ref` = the
  offer's output reference, `deposit` = the offer's lovelace, and `deadline` =
  the transaction's validity lower bound plus 96 hours.
- The validity range has both bounds and is at most 30 minutes wide. A
  transaction lands inside its range, so the lower bound, and with it the
  start of the review window, is at most 30 minutes before the acceptance.
- The key of `escrow.taker` signed.
- The escrow holds both sides: for `SellBase`, at least `give` of the base
  beside the deposit and at least `ask + desk fee + taker's half` of the
  stablecoin; for `SellStable`, at least `give + maker's half` of the
  stablecoin and at least `ask` of the base beside the deposit.

#### `Approve { maker_out, taker_out, fee_out, witness_out }`

Requires the witness's key to sign, the validity upper bound to be at or
before `deadline`, the escrow being spent to hold both sides as `Accept`
required of it, the four indices to be different, and these tagged outputs:

| Output | `SellBase` | `SellStable` |
|---|---|---|
| `maker_out`, at `maker` | ≥ `ask − maker's half` stablecoin, and ≥ the deposit in lovelace | ≥ `ask` of the base beside the deposit |
| `taker_out`, at `taker` | ≥ `give` of the base | ≥ `give − desk fee − taker's half` stablecoin |
| `fee_out`, at `fee_address` | ≥ desk fee + platform's share, counted in fee coins | same |
| `witness_out`, at the witness | ≥ witness fee − platform's share, in the stablecoin | same |

A witnessed trade's fees are paid into the escrow in the desk's stablecoin
when it is accepted, so that is the coin they are paid out in. The witness is
always paid in the desk's stablecoin.

#### `Reject { maker_out, taker_out }`

Requires the witness's key to sign, the escrow being spent to hold both sides
as `Accept` required of it, and the tagged refunds below. No fee.

#### `Refund { maker_out, taker_out }`

Requires the validity lower bound to be after `deadline`, and the escrow
being spent to hold both sides as `Accept` required of it; anyone may submit
it. The tagged refunds:

| Output | `SellBase` | `SellStable` |
|---|---|---|
| `maker_out`, at `maker` | ≥ `give` of the base beside the deposit | ≥ `give + maker's half` stablecoin and ≥ `deposit` lovelace |
| `taker_out`, at `taker` | ≥ `ask + desk fee + taker's half` stablecoin | ≥ `ask` of the base |

## Fees

The fee is charged on the trade's **notional**: its stablecoin side (`ask` for
`SellBase`, `give` for `SellStable`). The taker pays it, in the stablecoin:
on top of the payment when buying the base, out of what they receive when
buying the stablecoin.

**Either stablecoin.** On a desk that trades two stablecoins (USDM / USDCx),
the taker of an offer without a witness may pay the fee in the base instead,
the same number of units: out of what they receive when buying the base, on
top of the payment when buying the stablecoin. The interface asks which. On
the ADA desks the fee is in that desk's stablecoin, so the platform is paid in
USDCx on one and in USDM on the other.

| Notional | Fee |
|---|---|
| Below $100,000 | 0.25% (25 bps) |
| $100,000 to below $1,000,000 | 0.15% (15 bps) |
| $1,000,000 and up | 0.10% (10 bps) |

`fee = notional * bps / 10_000`, rounded down.

### Witness fee

Only on witnessed trades, on top of the desk fee:

- **Size**: 0.10% of the notional, at least $100.
- **Who pays**: half each, rounded down for the maker; the taker pays the
  rest. The maker's half comes out of the stablecoin they receive (`SellBase`)
  or is locked in the offer beside `give` (`SellStable`). The taker's half is
  paid into the escrow with the price (`SellBase`) or comes out of the
  stablecoin they receive (`SellStable`).
- **Who gets it**: the witness 80%, the platform 20% (at the fee address),
  rounded down for the platform.
- **On a rejection or a refund**: no witness fee and no desk fee. Everyone gets
  back what they put in. The tiers are about half the
spread the largest desks quote for an altcoin at the same size.

## Desk policy (off-chain only)

These are rules the interface applies. The contract does not enforce them, and
another interface could ignore them without putting anyone's funds at risk.

- **Pairs**: the interface offers the three pairs above, each with the
  service's fee address. Each is a different parameter, so a different script
  and address: an offer posted on one pair is not on another.
- **Minimum trade**: $10,000 of notional. On test networks the interface
  allows any size, so the desk can be tried with demo tokens.
- **Quote lifetime**: the interface offers expiries from 15 minutes to 7 days,
  or none.
- **vs market**: beside each open offer the interface shows how far it is
  from the market for whoever fills it: what they would get, at the market's
  price, against what they would pay, all fees included, as a percentage of
  what they pay (`takerEdge` in `off-chain/src/otc.ts`). The market's price of
  ADA is read from CoinMarketCap, a few minutes old at most; a stablecoin is
  taken as one dollar, and two stablecoins as trading one for one. It is a
  reading for the trader. The contract knows no market price, and nothing
  about a trade depends on it.
- **Pricing against the market**: the form an offer is posted with takes its
  price either as typed, or as a percentage below or above the market
  (`priceAgainstMarket`): 5% below sells what the offer sells for 5% less than
  it is worth there, a discount for whoever takes it. The form says how far
  the offer is from the market for its taker, and when the taker would gain
  10% or more it warns and asks before posting, since such an offer gives
  funds away. The contract takes any price.
- **Expired offers**: an offer past its expiry cannot be filled, so the Global
  Orderbook does not list it. Its funds stay in it until its maker cancels
  it; the interface shows it to its maker under *My Orders History*, with
  the button that takes the funds back.
- **History**: an offer that was filled or cancelled is no longer a UTxO, so
  the interface reads a wallet's past orders from that wallet's own
  transactions (its last 50). An offer counts as *filled* only when the
  transaction that spent it paid its maker an output tagged with it, which is
  what `Fill` demands; otherwise it was *cancelled*. A witnessed trade is
  *approved* when the transaction that spent its escrow paid more than the
  maker and the taker, and otherwise *rejected*, or *refunded* when it came
  after the deadline. The code is `off-chain/src/history.ts`.

## Request for quote (off-chain only)

This is how a traditional desk trades: a client asks, dealers answer with firm
prices, and the client takes the best. Here the dealers are **market makers**:
any wallet. The desk holds no funds of its own and runs no server, and the
contract is unchanged. A request for quote is made of two things the protocol
already has.

- A **request** is a metadata record under label `61212`, in a transaction
  the client pays for: `{ v: 1, kind: "request", by, data }`, where `by` is
  the client's payment key hash and `data` is the request as JSON (`baseUnit`,
  `stableUnit`, `sells`: `"base"` or `"stable"`, `amount`, `requester`: the
  client's address, `expiresAt`). It locks nothing up. A record is believed
  only when its transaction spends an input of the key it names, so nobody
  can ask in another wallet's name. A reference input does not count: it is
  only read, and needs no signature. A request lasts at most 7 days.
- A **quote** is an ordinary offer on the pair's desk: private to the client
  (`taker` is the client's key), asking for exactly the amount the client
  sells, with an expiry no later than the request's, and no witness. The
  maker's funds are in it, so the price is firm: the client can take it
  without the maker doing anything more, and the maker gets them back by
  `Cancel` at any time before that.
- **Accepting** is a `Fill` of the chosen quote. The same transaction carries
  `{ v: 1, kind: "close", by, request }`, which closes the request. The client
  is the taker, so the client pays the desk fee.
- A request is **closed** by its expiry, or by a close record its own
  requester paid for. Closing a request does nothing to the quotes already
  on it: each maker takes theirs back, or lets it expire.
- The **board** market makers see is kept short, because a record costs its
  publisher next to nothing: the newest 15 open requests, and of any one
  wallet its newest 3, so one wallet cannot fill it. A wallet's own requests
  are all read whatever else is on the board. One reading checks at most 40
  records of other wallets against the chain that it has not checked before.
  Several wallets can still crowd the board; making that costly would take a
  deposit on each request, which this version does not have.

The price a maker types is the stablecoin value of one unit of the base, as on
a fixed-price offer. No price feed is read: the market is whatever the makers
quote, and the client compares the quotes.

What follows from this, and is accepted: a request is public, so anyone can
see what a client wants to trade and how much; a maker who quotes locks funds
for the quote's lifetime; and a client is never obliged to accept. Another
interface can ignore requests entirely. A quote is still an offer the contract
protects in full.

## Transactions

| Transaction | Inputs | Outputs | Signers |
|---|---|---|---|
| Post an offer | Maker's UTxOs | The offer, at the script, with its datum | Maker |
| Fill | The offer (redeemer `Fill`), taker's UTxOs | Maker's payment (tagged), fee (tagged), taker's change | Taker |
| Cancel | The offer (redeemer `Cancel`) | Back to the maker | Maker |
| Request quotes | Client's UTxOs | Client's change; the request, as metadata | Client |
| Send a quote | As *Post an offer*, private to the client | The offer | Maker |
| Accept a quote | As *Fill*, with the close record as metadata | As *Fill* | Client |
| Close a request | Client's UTxOs | Client's change; the close record, as metadata | Client |
| Accept (witnessed) | The offer (`Accept`), taker's UTxOs | The escrow | Taker |
| Approve | The escrow (`Approve`), witness's UTxOs for the network fee | Maker, taker, fee, witness (all tagged) | Witness |
| Reject | The escrow (`Reject`) | Maker and taker refunds (tagged) | Witness |
| Refund | The escrow (`Refund`) | Maker and taker refunds (tagged) | Anyone, after the deadline |

The taker also puts 5 ADA into the escrow beside the trade. It pays for the
ADA every output holding the stablecoin must carry when the escrow is settled
or refunded; the contract does not count it.

## Invariants

- The value held at an offer UTxO leaves only by `Fill` or `Cancel`.
- `Fill` pays the maker at least `ask` (plus the deposit when the offer held a
  token) at exactly the `maker` address.
- `Fill` pays the fee address at least `fee(notional)`, in the desk's
  stablecoin or, where the base is a stablecoin too, in either.
- Only the desk's own coins count toward its fee: on an ADA desk, its
  stablecoin alone.
- A private offer is filled only by a transaction signed by its `taker`.
- `Cancel` is signed by the maker's payment key.
- An offer with a witness is never filled directly; it settles only through an
  escrow its witness approved.
- An escrow's value leaves only to its maker, its taker, the fee address and
  its witness on `Approve`, and only to its maker and taker otherwise.
- A witness who does nothing cannot hold the funds past 96 hours.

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
- **An escrow nobody accepted.** Anyone can send a UTxO to the desk's address
  with an escrow datum of their own making. If it held less than its datum
  says, whoever settled it would make up the difference from their own
  wallet. The contract refuses to settle an escrow that does not hold both
  sides, and the off-chain library reads an escrow only when it does, names a
  witness, and is worth more than its fees; it never lists any other. The
  same reading passes over any UTxO that carries a reference script, which
  its spender would pay for.
- **A backdated acceptance.** The review window is counted from the
  acceptance's validity lower bound. A taker who dated it far in the past
  would leave the witness no time and could refund the trade at once, taking
  the maker's offer off the book. The 30-minute limit on the range prevents
  it: a witness always has at least 95 and a half hours.
- **Rounding.** The fee rounds down, in the taker's favour, by less than one
  smallest unit.
- **A witness who colludes with one party.** A witness can only approve the
  trade as quoted or refund it; it cannot redirect funds. It can delay a
  trade by up to 96 hours.
- **A witness who disappears.** The refund opens after 96 hours, and anyone
  can submit it.
- **Not audited.** This is a prototype for test networks.

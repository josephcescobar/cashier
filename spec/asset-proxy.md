# Delegation Desk

> First named Asset Proxy. The interface now says Delegation Desk, and speaks
> of delegating assets, delegated assets and the delegation address; this
> document and the code keep "proxy" for the same things.

The Delegation Desk lets a holder keep an asset in one wallet (the cold wallet) and
have it count as held by another (the hot wallet), without the hot wallet ever
being able to move it. It is a desk of Over the Counter beside the Cash Out
Desk. It uses no validator: the arrangement is an address.

## How it works

A Cardano base address has a payment part and a stake part. The payment part
says who can spend what is at the address. The stake part says whose stake it
counts as. The two need not come from the same wallet.

The **proxy address** of a cold wallet for a hot wallet is the base address
made of

- the payment key hash of the cold wallet's address, and
- the stake key hash of the hot wallet.

An asset at that address

- can be spent only with the cold wallet's payment key, and
- is found under the hot wallet's stake key by anything that looks holdings
  up by stake key: token-gated access, holder checks, snapshots.

Nothing is registered and nothing is locked in a script. To end the
arrangement the cold wallet spends the output to an address of its own.

## Actors

- **Cold wallet**: holds the assets and signs both transactions. It is the
  wallet connected to the interface.
- **Hot wallet**: named by its stake address, or by any of its addresses. It
  signs nothing and is not asked.

## Transactions

| Transaction | Signed by | What it does |
|---|---|---|
| Proxy | cold wallet | One output at the proxy address holding the chosen assets and the least ADA an output with them needs. Change returns to the cold wallet. |
| Bring back | cold wallet | Spends every output at one proxy address. Everything in them goes to the cold wallet's own address. |

## What follows from the stake part

- **ADA at the proxy address is staked by the hot wallet**, which also
  receives its rewards and its voting power. The Proxy transaction therefore
  sends only the minimum ADA, and ADA itself cannot be chosen.
- **The hot wallet does not consent.** Any address can name any stake key, so
  "this stake key holds X" does not prove its owner agreed.
- **Only stake-key lookups see it.** An application that needs the asset among
  the connected wallet's own outputs, to list or deposit it, does not.

## Reading

What a wallet has proxied is read from the chain: outputs at an address with
its payment key and a stake key that is not its own. The interface looks for
such addresses in three places, because none is sure by itself:

- among the addresses the wallet itself lists outputs at: a wallet that
  follows its payment keys lists what it has proxied, and many do not;
- at the indexer, asked for the outputs under the wallet's payment key
  (`addr_vkh…`, as indexers take a payment credential in place of an
  address): not every indexer answers this, and one that does not is passed
  over;
- at the proxy addresses of the hot wallets this browser remembers the wallet
  delegated to: their stake addresses, which are public, are kept in the
  browser's local storage when a delegation is sent.

So a wallet finds its proxies wherever it connects when its wallet software or
the indexer can tell, and otherwise in the browser it delegated from. What the
wallet holds to delegate is read from the wallet, apart from this, so a
failure to read the proxies does not hide it.

The transaction that brings assets back names the cold wallet's payment key
among its required signers. A wallet signs for the outputs it knows as its
own, and may not know one at a proxy address; it does sign for a key of its
own that a transaction asks for.

### What has been delegated to a wallet

The hot wallet's side is read too, and shown as *Delegated to Me*: the outputs
at addresses with the connected wallet's stake key and another wallet's
payment key, each tagged with the cold wallet it came from. A wallet does not
list these, since it cannot spend them, so they are read from the indexer by
stake address (`accounts/{stake address}/addresses`, then each address).
Left out: the addresses the wallet lists as its own, addresses paid to a
script (a contract holding the wallet's funds under its stake key is not a
delegation), and addresses that hold no token. The code is `findReceived` in
`off-chain/src/proxy.ts`.

This section is where the hot wallet's holder sees what it holds. Wallet
software shows a delegated asset in the cold wallet, as if nothing had
happened, and not in the hot wallet; the desk is for uses that read holdings
by stake key, and says so.

## Test NFTs

So that the desk can be tried, the interface mints test NFTs to the connected
wallet, from the wallet section of every desk: three at a time, one of each, named `TestNFT-` and six random hex
digits, with CIP-25 metadata (a name and a small picture) so that wallets show
them. Their policy is a native script with no conditions (`atLeast 0` of
nothing), a policy of its own beside the demo stablecoins', so anyone can mint
under it. They have no value and are for test networks only.

## Open questions, to settle with real wallets

- Whether a wallet lists outputs at a proxy address as its own, and signs for
  them when asked (`signTx` with a partial signature). The interface says
  which it sees, and says so plainly when a signature is missing.
- Whether hardware wallets sign for an address with a foreign stake part, and
  with what warning.

## Where it is

- `off-chain/src/proxy.ts`: the proxy address, reading, both transactions and
  the minting of test NFTs,
  with tests in `proxy.test.ts`.
- `frontend/src/views/AssetProxyView.tsx`: the desk.

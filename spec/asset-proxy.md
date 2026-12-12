# Asset Proxy

Asset Proxy lets a holder keep an asset in one wallet (the cold wallet) and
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

The interface keeps nothing in the browser. What a wallet has proxied is read
from the chain: the outputs under its payment key (`addr_vkh…`, as indexers
take a payment credential in place of an address) whose stake key is not its
own. So a wallet finds its proxies wherever it connects.

## Open questions, to settle with real wallets

- Whether a wallet lists outputs at a proxy address as its own, and signs for
  them when asked (`signTx` with a partial signature). The interface says
  which it sees, and says so plainly when a signature is missing.
- Whether hardware wallets sign for an address with a foreign stake part, and
  with what warning.

## Where it is

- `off-chain/src/proxy.ts`: the proxy address, reading, and both transactions,
  with tests in `proxy.test.ts`.
- `frontend/src/views/AssetProxyView.tsx`: the desk.

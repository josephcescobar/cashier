# Over the Counter

Over the Counter is three desks on Cardano. Each does one job, to trade, to
cash out or to delegate, and none of them takes custody of anyone's funds: the
visitor's own wallet signs every step, and everything settles on chain.

It runs on the Cardano **preprod** test network and can be opened at
**<https://overthecounter.io>**.

| Desk | Who it is for | What it does |
|---|---|---|
| [**OTC Desk**](#otc-desk) | Wallets that trade in size | Trades large amounts of ADA and stablecoins directly between two wallets, at a price they agree, in one transaction. Ask market makers for a quote, post an offer at your own price, or take one from the orderbook. |
| [**Cash Out Desk**](#cash-out-desk) | A business that rewards its users with points, and those users | The business backs its points with a stablecoin in a vault. Its members cash their points out from it and are paid strictly in the order they asked. The service behind it is called **Cashier**. |
| [**Delegation Desk**](#delegation-desk) | Holders of NFTs and tokens | Keeps assets in cold storage while a hot wallet counts as their holder, for token-gated access, snapshots and airdrops. |

> Over the Counter is a minimum viable product (MVP) to be built upon. It runs
> on a test network, where tADA and the test stablecoins have no value. It has
> not been audited: do not use it with anything of value.

## What the desks share

- **Your wallet stays yours.** A visitor connects a Cardano wallet installed in
  the browser (CIP-30). The page builds each transaction and the wallet signs
  it. The page never holds a wallet's key or its recovery phrase.
- **The chain is the record.** Orders, vaults and delegations are read from the
  blockchain, where anyone can check them. There is no database and no
  account. The only code that runs on a server is two small functions: one
  passes the page's requests to a chain provider, the other asks what one ADA
  is worth.
- **One wallet section on every desk.** It connects the wallet, shows its
  balances and mints what the desks need to be tried: the test stablecoins
  tUSDCx and tUSDM, and test NFTs.
- **A Learn About page.** It explains the platform and each desk in one place.
  The Cash Out Desk adds two guides, a demo and a simulator for a business
  that is setting up its vault.
- **Twelve languages.** English, Chinese, Hindi, Spanish, Arabic, French,
  Bengali, Portuguese, Russian, Indonesian, Urdu and German, with Arabic and
  Urdu laid out from right to left. The page opens in the language the browser
  asks for, and a button in the header changes it.
- **Open rules.** Each desk has a specification in [`spec/`](spec/), and its
  contracts, its transactions and the interface are all in this repository.

## Try it

On the hosted copy there is nothing to install but a wallet:

1. Install a Cardano wallet extension in your browser, set it to **preprod**,
   and get tADA (test ADA) from the
   [Cardano testnet faucet](https://docs.cardano.org/cardano-testnets/tools/faucet).
2. Open <https://overthecounter.io>, choose a desk and select
   **Connect my wallet**.
3. In the wallet section, mint tUSDCx or tUSDM, and test NFTs.
4. Then, on each desk:
   - **OTC Desk**: post an offer on one of the three trade tabs, or take one
     from the Global Orderbook.
   - **Cash Out Desk**: create a vault on Create Vaults, fund it on My Vaults
     and create its API key under Keys. Then place a claim and pay it with the
     claim simulator on the Learn tab.
   - **Delegation Desk**: delegate a test NFT to another wallet's stake
     address, see it listed on both sides, and bring it back.

## The three desks

### OTC Desk

The OTC Desk trades in blocks too large for Cardano's DEX pools,
on three pairs: ADA against USDCx, ADA against USDM, and USDM against USDCx
(on test networks, the demo tokens tUSDCx and tUSDM). The page has five tabs:
the **Global Orderbook**, which the desk opens on and which lists every open
order on every pair, the largest first, with a filter by kind, and under it
**My Orders History**, the connected wallet's expired, filled and cancelled
orders; **Request a Quote**, where a client says what they sell and how much,
market makers answer with firm prices good for a few minutes, and the client
accepts the best; and, after a dividing line,
one tab for each kind of fixed-price order,
**ADA to Stable**, **Stable to ADA** and **Stable to Stable**, where an order
of that kind is posted and the connected wallet's own are listed, to cancel or
take back. A maker posts a firm
quote, public or private to one wallet, with an optional expiry; a taker fills
it whole in one transaction that pays the maker and the desk's fee (0.25%
below $100,000, 0.15% to $1,000,000, 0.10% above). Nobody holds anyone's funds
in between. The fee is paid in the pair's stablecoin; on the pair of two
stablecoins the taker may pay it in either. Each open order shows, under
**vs market**, what whoever fills it gains or loses against the market price
of ADA (from CoinMarketCap), fees included.

A trade can optionally name a **witness**, a security specialist the platform
lists, for an extra 0.10% (at least $100), split half and half between maker
and taker, 80% to the witness and 20% to the platform. Both parties sign, the
funds wait in escrow, and the witness approves or rejects by hand. With no
decision within 96 hours, each party takes their own funds back, with no fees.
The list of witnesses is `frontend/src/witnesses.ts`. The rules are in
[`spec/otc.md`](spec/otc.md); the validator is `on-chain/validators/otc_offer.ak`
and the transactions are in `off-chain/src/otc.ts`. Requests for quote need
nothing new from the contract: a request is a record on chain, a quote is a
private offer, and both are in `off-chain/src/rfq.ts`.

### Cash Out Desk

The Cash Out Desk is where **Cashier** runs: the service that lets a business
that rewards its users with points back those points with real money. The
business funds a **vault** with a stablecoin. Its members redeem points for
**claims** on the vault, and claims are paid strictly in the order they were
placed, each in full or not yet.

The vault's rules are enforced on Cardano, not by the business:

- **Paid in order, in full.** Only the claim at the head of the line can be
  paid, and only to the address on its ticket.
- **The funds are a promise.** The business cannot take them back while a claim
  it could pay is waiting. It can withdraw only after a closing period, and
  only what no claim can use. The withdrawal pays the service fees still owed
  in the same transaction: the vault cannot be emptied with fees unpaid.
- **A claim limit that follows the balance.** The largest claim scales with
  what is available in the vault, so one member cannot empty it.
- **Terms change with notice.** A new rate or limit is announced on chain and
  takes effect only after a notice period. Pausing new claims and replacing a
  leaked approval key take effect at once.
- **Anyone can check.** The balance, the terms, any announced change and the
  whole line are public.

The full description, with every rule, the invariants and the threat model, is
in [`spec/cashier.md`](spec/cashier.md).

The desk has three tabs:

- **My Vaults**: the vaults the connected wallet created, found on chain
  wherever that wallet connects, and everything to run them. The vault's card
  shows what anyone can see: the balance, what is available and the largest
  claim right now. **Manage Vault** opens the rest. For the wallet that
  runs the vault that is its settings: **Vault Funding**, **Claims Queue**,
  **Vault Terms**, **Vault Controls** and **Keys** (fund it, pay the line,
  announce new terms, pause, send fees, create or rotate the API key, close and
  withdraw), then the public details: the line, the terms and any announced
  change, and the vault's addresses and policy ids. Under
  Vault Controls, **Claim Fills** switches between Manual (the business presses
  Pay for each claim) and Auto (the page pays the queue by itself, clears
  cancelled claims, and sends the fees owed to the fee address once more than
  25 of the vault's stablecoin has built up and no claim can be paid, signing
  with the vault's API key). The vault's contract holds every sending of fees
  to that floor, by hand or by Auto fill; fees under it are paid when the
  vault is closed and withdrawn from. Auto asks for the API
  key, keeps it in the page's memory only, and runs while the browser tab
  stays open; a reload turns it off. It never turns itself off: when the
  vault cannot cover the next claim it waits and pays once the vault is
  funded, and after three failed tries it holds off and tries again by itself. At the bottom, **Vault History** lists
  the wallet's vaults that have closed: a vault moves there once it has closed
  and nothing is left in it.
- **Create Vaults**: create a new vault, and nothing else. A vault
  made here pays Cashier's service fee: 1% of each paid claim, paid by the
  vault on top of the claim to Cashier's fee address. The creator cannot choose
  another rate or address (both are in `frontend/src/fees.ts`), and the Vault
  page says so when an opened vault has others. Once created, the vault opens
  on My Vaults.
- **Learn**: two guides, a demo and a simulator, chosen at the top of the tab. The vault
  setup guide goes from no wallet to a funded vault. The platform integration
  guide, which needs that vault, takes a business from its API key to showing
  its vault, submitting claims and paying them from its own server. The demo
  rewards site is an illustration with sample figures of what a business's
  members could see, and says which step of the integration guide builds each
  part. It connects to no wallet and no vault. The claim simulator is the
  working version of it: paste a vault's API key and it places real claims on
  the test network for a made-up member, signed as a business's server would
  sign them, shows them in the queue, lets the member cancel, and pays the
  queue. The key is held in the page's memory only.

To see a claim through, connect your wallet on the My Vaults tab, mint demo
tokens, create a vault on the Create Vaults tab and fund it on My Vaults. A
claim is placed from a business's own server, from the claim simulator on the
Learn tab, or from the terminal with `cashier place` (see *The API key*
below), and is paid on the My Vaults tab.

### Delegation Desk

The Delegation Desk (first named Asset Proxy, which the file and function
names keep) lets a holder keep assets in a cold wallet and have a hot wallet
count as their holder: the assets sit at an address with the cold wallet's
payment key and the hot wallet's stake key. The asset keeps its utility
wherever holdings are checked by stake key (token-gated access, snapshots,
airdrops) without leaving cold storage.

- **Only the cold wallet can move the assets.** The hot wallet cannot send,
  sell or list them, even if it is compromised. One signature from the cold
  wallet brings them back to its own address at any time.
- **Both sides are listed on the desk.** Wallet software does not show a
  delegation, so the desk is where it is seen: with the cold wallet connected,
  what it delegated and to whom; with the hot wallet connected, what was
  delegated to it and from whom.
- **It works where holdings are checked by stake key.** An app that needs the
  asset inside the connected wallet, to list it, sell it or deposit it, will
  not see it in the hot wallet.
- **It uses no validator.** The delegation address is an ordinary Cardano
  address, so there is no contract to trust.

To try it, the wallet section of every desk mints test NFTs to the connected
wallet. See [`spec/asset-proxy.md`](spec/asset-proxy.md).

## Team

Solo entry: [josephcescobar](https://github.com/josephcescobar).

## How it is built

This project was generated with
[cardano-init](https://github.com/input-output-hk/cardano-init), and the Cash
Out Desk is built on IOG's
[contracts-library](https://github.com/input-output-hk/contracts-library)
(beta). The contracts are written in [Aiken](https://aiken-lang.org), the
transactions are built in TypeScript with [MeshJS](https://meshjs.dev), and the
interface is Vite and React.

| Desk | On chain | Transactions | Screens | Specification |
|---|---|---|---|---|
| OTC Desk | The `otc_offer` validator: one script and address for each pair | `off-chain/src/otc.ts`, with requests for quote in `rfq.ts` and a wallet's past orders in `history.ts` | `frontend/src/views/OtcDeskView.tsx` and `views/otc/` | [`spec/otc.md`](spec/otc.md) |
| Cash Out Desk | The `cashier` and `vault_admin` validators, with contracts-library's Smart Wallet and Settings | `off-chain/src/cashier.ts` | `VaultView.tsx`, `BusinessView.tsx`, `ManageVault.tsx` and the guides, in `frontend/src/views/` | [`spec/cashier.md`](spec/cashier.md) |
| Delegation Desk | No validator: an ordinary Cardano address | `off-chain/src/proxy.ts` | `frontend/src/views/AssetProxyView.tsx` | [`spec/asset-proxy.md`](spec/asset-proxy.md) |

The parts of the code meet in two places only. The contracts' build writes a
blueprint (`blueprint/plutus.json`), which the off-chain library reads. The
interface builds every transaction in the browser with that library, as built,
and takes each rule's arithmetic from it, so the page cannot drift from the
contracts.

A vault of the Cash Out Desk is made of these parts:

| Part | Where it comes from |
|---|---|
| The pool that holds a vault's funds | contracts-library **Smart Wallet**, used as shipped. It lets value leave only with an approval key's signature and the consent of every rule script it lists. |
| The approval keys | contracts-library **Settings**, one instance per vault, changes at once. |
| The terms and their notice period | contracts-library **Settings** (typed), one instance per vault, changes after a delay. |
| The vault's rules: the line, the claim limit, fees, pausing, closing | New: the `cashier` validator, the only rule script the pool lists. |
| Locking the pool's rules for good | New: the `vault_admin` validator. It approves a vault's creation and nothing after it, so nobody can swap the rules or close the pool. |
| Transactions | New: `off-chain/src/cashier.ts`, using the library's script constructors, data encoders and Settings builders. |
| Web interface | New: `frontend/`, which builds its transactions in the browser with the off-chain code above. |

Nothing in this repository existed before the hackathon. The only code not
written for it is what cardano-init generated (the project layout, the
Justfiles, the devnet scripts and the helpers in `off-chain/src/node.ts`) and
the libraries it depends on. The gift-card example that cardano-init generates
has been removed.

```
cashier/
├── Justfile        # build, test, clean
├── on-chain/       # Aiken: the cashier, vault_admin and otc_offer validators and their tests
├── off-chain/      # TypeScript (MeshJS): transactions, terminal commands, tests
├── frontend/       # TypeScript (Vite + React): the web interface
├── devnet/         # Yaci DevKit: a local chain for the end-to-end test
├── blueprint/      # the compiled validators (plutus.json), written by the build
├── spec/           # the three desks' specifications
└── docs/           # draft terms of service and privacy policy
```

## Run the interface

```bash
cp frontend/.env.example frontend/.env.local   # then set a preprod provider key in it
just frontend                                  # http://localhost:5173
```

The interface runs against **preprod** with your own provider key, set in
`frontend/.env.local`. Either of two works: `DEMETER_API_KEY`, a
[Demeter](https://demeter.run) API key (that of a Blockfrost port on Cardano
preprod in a Demeter project), or `BLOCKFROST_PROJECT_ID`, a
[Blockfrost](https://blockfrost.io) project id for preprod. The key is used by
the local server only and is never sent to the page.

Each desk needs a Cardano wallet installed in the browser as an extension
(CIP-30), set to preprod and holding tADA (test ADA) from the
[Cardano testnet faucet](https://docs.cardano.org/cardano-testnets/tools/faucet).
**Connect my wallet** lists the wallets the browser has and connects the one
you choose. The page never holds a wallet's key: the wallet signs, and asks
each time.

With a local devnet running (`just -f devnet/Justfile dev`) the interface reads
it instead and needs no key. It can show a devnet's vaults but not sign for
them: a browser wallet reads its funds from a public network. On a devnet,
transactions are sent with the command-line tool.

### A hosted copy

A copy of the interface is running against preprod at
**<https://overthecounter.io>**, so it can be opened without
installing anything. [`frontend/vercel.json`](frontend/vercel.json) describes
that for Vercel, with `frontend/` as the project's root directory:

- [`frontend/scripts/hosted-build.sh`](frontend/scripts/hosted-build.sh)
  builds everything from a bare checkout: it fetches the Aiken compiler,
  compiles the contracts, builds the off-chain library, then the interface.
- [`frontend/api/chain.js`](frontend/api/chain.js) is a small function that
  stands where the local server's `/chain` path does. It forwards the page's
  requests to the provider with the key the host keeps (`DEMETER_API_KEY`, set
  in the host's environment), so the key is never
  sent to the page. It forwards to test networks only, and lets the page send
  nothing but transactions.
- [`frontend/api/price.js`](frontend/api/price.js) asks CoinMarketCap what one
  ADA is worth, for the OTC Desk's "vs market" column, and the host keeps the
  answer for five minutes. With `CMC_API_KEY` set in the host's environment
  (CoinMarketCap's free plan is enough) it uses that key; without one it uses
  CoinMarketCap's keyless access, which is rate-limited and meant for trying
  things out.

## Build and test

Everything here needs [just](https://just.systems),
[Aiken](https://aiken-lang.org) v1.1.24 and Node.js 22 or later. The end-to-end test also needs
[Yaci DevKit](https://devkit.yaci.xyz) (`npm install -g @bloxbean/yaci-devkit`,
Linux or macOS); without it that test is skipped.

```bash
just build    # compile the validators, build the off-chain library and the interface
just test     # contract tests, off-chain and interface tests, and the end-to-end test on a local devnet
```

What the tests cover:

- **Contract tests** (`on-chain/lib/cashier/rules.test.ak` and the three
  validator files): a passing case for every action of a vault and of an OTC
  trade, and the attempts to break it: those listed in the Cashier
  specification's threat model, and for the OTC Desk a short payment, a
  payment to someone else, a fee paid elsewhere, a fill after expiry, and a
  witnessed trade approved, rejected or refunded by the wrong party or at the
  wrong time.
- **Off-chain tests** (`off-chain/src/*.test.ts`): the arithmetic that mirrors
  the rules (`cashier.test.ts`, `otc.test.ts`), reading and writing amounts in
  a vault's units, that every vault gets its own scripts, that an API key
  always opens the same wallet, requests for quote and the quote board
  (`rfq.test.ts`), and the Delegation Desk's address, readings and two
  transactions (`proxy.test.ts`).
- **Build tests** (`cashier.build.test.ts`, `otc.build.test.ts`): a vault from
  creation to closing, and every OTC Desk trade on each pair, built against a
  chain that exists only in the test. Building runs the real validators over
  each transaction, so these need no devnet.
- **Interface tests** (`frontend/src/**/*.test.*`): the claims queue and Auto
  fill, what the page stores, the two hosted functions, the list of witnesses,
  and the twelve languages: every line is present in every language with the
  same names and marks, and the Cash Out Desk's screens are rendered in each.
- **End-to-end test** (`off-chain/src/cashier.integration.test.ts`): one vault,
  from creation to closing, on a local devnet. Fund, place a claim with the
  member's and the business's signatures, pay, cancel, skip, collect fees,
  give the business's server an API key and rotate it, pause, change the terms
  with notice, close and withdraw.

## Try it from the terminal

The terminal commands are the Cash Out Desk's: they create and run a vault.
The OTC Desk and the Delegation Desk are used from the interface. With a local
devnet, no keys or funds are needed:

```bash
just -f devnet/Justfile dev                      # in one terminal: a local chain
cp off-chain/.env.example off-chain/.env.local   # then set MNEMONIC to a throwaway wallet
just -f off-chain/Justfile cashier mint-demo 10000
just -f off-chain/Justfile cashier create-vault
just -f off-chain/Justfile cashier fund 10000
just -f off-chain/Justfile cashier place 1000    # 1,000 points, worth 100
just -f off-chain/Justfile cashier               # the vault's balance, terms and line
just -f off-chain/Justfile cashier pay
```

The wallet in `MNEMONIC` acts as the business and, to try things out, as a
member too. The other commands (`cancel`, `skip`, `collect-fees`, `pause`,
`propose-terms`, `start-closing`, `withdraw` and more) are listed at the top of
[`off-chain/src/cli.ts`](off-chain/src/cli.ts).

The demo token is a stand-in for a stablecoin that anyone can mint. It has no
value.

### Units and rounding

On chain, a vault counts in whole numbers of each side's smallest unit, and a
claim's amount is `points × rate`, rounded down. A new vault counts the
stablecoin to **6 decimal places**, as stablecoins do, and points to **2**. So
15.5 points at "10 points are worth 1" pay exactly 1.55, and the most a member
can lose to rounding is one millionth of a coin. Rounding down also means a
vault never pays more than its rate allows.

Amounts and points are typed and shown as people write them ("1.55"), in the
interface and in the terminal. A number that the vault's units cannot hold
exactly is refused, not rounded. The units are a convention recorded with the
vault's public details; no rule on chain depends on them. A vault made before
this counts both in whole numbers and keeps doing so.

### The API key: a business's own server

A business's platform approves its members' claims from its own server. For
that it holds the vault's **API key**, made on the My Vaults page under
**Keys**. There is no service behind the key: it is a signing key, made in the
browser, whose key hash is named among the vault's approval keys.

- It can approve claims and keep the line moving (pay, skip a cancelled claim,
  send the fees owed to their address). It cannot pause, close, withdraw or
  change the keys: those need the creator's wallet as well.
- It is shown once and stored nowhere. A lost key is replaced by rotating it.
- Rotating it names a new key on the vault. The old one stops working as soon
  as that is in force, a minute or two later, because the contract no longer
  accepts its signature.
- The creator's own key stays registered next to it, since pausing, paying,
  closing and withdrawing also need an approval key's signature.
- It names its vault. The key an admin copies is the signing key followed by
  the vault's seed (`xprv1….<tx hash>.<index>`), which is public. A server
  that holds the key finds the vault on chain by itself, from the record its
  creation left there.

On the server, the key goes in the environment in place of `MNEMONIC`. Nothing
else about the vault is needed: the first command finds the key's vault on
chain and keeps its public details in `off-chain/vault.json`.

```bash
CASHIER_API_KEY=xprv1...   # in off-chain/.env.local
just -f off-chain/Justfile cashier wallet                             # the key's own wallet: send it some ADA
just -f off-chain/Justfile cashier info                               # the vault's figures, as JSON
just -f off-chain/Justfile cashier place 1000 <memberRef> <address>   # a claim that pays out to a member
just -f off-chain/Justfile cashier pay
```

`info` prints what a business shows its members, so they can see the funds
behind their points before they claim:

```json
{
  "token": "tUSDCx",
  "vaultBalance": "10000",
  "available": "9848.5",
  "maxUsdPerClaim": "98.485",
  "claimsOnQueue": 2,
  "claimsOnQueueTotal": "150.5",
  "status": "open",
  "acceptingClaims": true,
  "decimals": 6,
  "readAt": "2026-12-11T15:00:00.000Z"
}
```

The key's wallet pays the transaction fee and each claim's deposit. In code,
`vaultOfApiKey` from the off-chain library gives the key's vault,
`vaultInfo` its figures (`vaultInfoByApiKey` does both), and `openApiKey` the
wallet to pass to `vault.place` and `vault.pay`. The figures are public chain
data: the key is how the server knows which vault is its own. `vaultOfApiKey`
refuses a key that has been rotated out.

## Network

The network is set by `CARDANO_NETWORK` in [`.env`](.env). This project targets
**preprod**:

```bash
CARDANO_NETWORK=preprod
```

On a public network the terminal commands need a provider key of their own,
set in `off-chain/.env.local`: `DEMETER_API_KEY`
([Demeter](https://demeter.run)). When a local devnet is running it is used
instead and no key is needed.

Blockfrost's own service is closing (preprod on 30 December 2026), so this
project uses Demeter, which serves the same API. A `BLOCKFROST_PROJECT_ID` is
still read when no Demeter key is set, for as long as that service answers.

## Deployed on preprod

### The OTC Desk's contract

One `otc_offer` script for each pair, since the pair and the fee address are
its parameters. Open offers and witnessed trades in escrow sit at these
addresses, and they are the ones the hosted copy at
<https://overthecounter.io> trades at.

| Pair | Address | Script hash |
|---|---|---|
| tADA / tUSDCx | `addr_test1wpgjs65epd5yhq9xd2v7d4m3s6vy2mlqm2r3g80vw7s30ccndcp47` | `51286a990b684b80a66a99e6d7718698456fe0da87141dec77a117e3` |
| tADA / tUSDM | `addr_test1wpav27ywfgnqe5acs72gd3508hxmhf0rwrqcfcfeu77z2hgasue06` | `7ac5788e4a260cd3b8879486c68f3dcdbba5e370c184e139e7bc255d` |
| tUSDM / tUSDCx | `addr_test1wzlsh68v00saxn9hvkcpestrw90426lzq6sns4gsuk0cu2cqvapkp` | `bf0be8ec7be1d34cb765b01cc163715f556be206a1385510e59f8e2b` |

The two test stablecoins share one policy, a native script anyone can mint
under: `d441227553a0f1a965fee7d60a0f724b368dd1bddbc208730fccebcf`. Fees on the
test networks, the OTC Desk's and Cashier's, are paid to the address in
[`frontend/src/fees.ts`](frontend/src/fees.ts).

### The Cash Out Desk's contracts

Every vault a wallet creates on the Cash Out Desk has its own scripts, because
they are derived from the UTxO the vault was created from. So there is no one
address for the desk: a vault's addresses and policy ids are listed on its
page, under Manage Vault. These are the ones of a vault created on the hosted
copy with the contracts in this repository (the vault contract's version 2).
It is funded, and claims have been placed against it.

| What | Address | Script hash / policy id |
|---|---|---|
| `cashier`: the vault's rules, the ticket policy and the ticket address | `addr_test1wqg6e33ywzyk3a44m0z8a3cuv0gez8f9p5wqz5xe0wc0vqgt2gntt` | `11acc624708968f6b5dbc47ec71c63d1911d250d1c0150d97bb0f601` |
| `vault_admin`: approves the vault's creation; holds the two published scripts | `addr_test1wzr0fmgdg8ne0r9p2s7wvx6skn2vdamzhnvenzshm4es84q5ztn4m` | `86f4ed0d41e7978ca1543ce61b50b4d4c6f762bcd9998a17dd7303d4` |
| The pool (contracts-library Smart Wallet); its hash is the vault NFT's policy id | `addr_test1wqu5xwx9upxss7s0dvmcrd5yw5eunrvggtxqpdndffaa7pg22q2tf` | `394338c5e04d087a0f6b3781b6847533c98d8842cc00b66d4a7bdf05` |
| The terms (contracts-library Settings) | `addr_test1wqkfxargcmv8yqh594p489jetja50fjvh0clzknkdu6mtqc73u53l` | `2c937468c6d87202f42d435396595cbb47a64cbbf1f15a766f35b583` |
| The approval keys (contracts-library Settings) | `addr_test1wz894nqfnp23dhq9fer7qaukk5g9z6sr9hftf0evglcdhecmjkcwx` | `8e5acc09985516dc054e47e07796b510516a032dd2b4bf2c47f0dbe7` |
| The stablecoin it pays in, tUSDCx | | `d441227553a0f1a965fee7d60a0f724b368dd1bddbc208730fccebcf` |

| Step | Transaction |
|---|---|
| `cashier` and the Smart Wallet published as reference scripts | [`3930b4b3…`](https://preprod.cardanoscan.io/transaction/3930b4b30a43d918f470450b94292d4179d22a8ed3def1ffeab155731cdce7cf) |
| Vault created | [`8ce05b43…`](https://preprod.cardanoscan.io/transaction/8ce05b43a2d9bfbe03eae364d74df3c923e91cf53680e36d0896162c73213cf6) |

### Delegations

The Delegation Desk deploys nothing. A delegation address is worked out from
the two wallets' keys. The test NFTs the wallet section mints are under the
policy `3530cc9ae7f2895111a99b7a02184dd7c0cea7424f1632d73951b1d7`, a native
script anyone can mint under.

### The first demo vault

The first vault, made with the first version of the vault contract. The
interface no longer reads it; it is kept here as the record of a vault's
first steps on chain. It was made before vaults counted in decimals,
so its amounts and points are whole numbers.

| What | Address | Script hash / policy id |
|---|---|---|
| `cashier`: the vault's rules, the ticket policy and the ticket address | `addr_test1wzqnlw5xgyxx26vu7tfhkq7xc8ary94wrczvs5ddep6rxtshuh5qj` | `813fba86410c65699cf2d37b03c6c1fa3216ae1e04c851adc874332e` |
| `vault_admin`: approves the vault's creation; holds the two published scripts | `addr_test1wpzfsul7fz8p0y2zuvfmxw5r7jzw7fjg5w0g00ew4ps4cacuq6jt9` | `449873fe488e179142e313b33a83f484ef2648a39e87bf2ea8615c77` |
| The pool (contracts-library Smart Wallet) | `addr_test1wrhsameytatjh6dk9mxtskydlv90c6tneeyp5q8kdlscessy97sph` | `ef0eef245f572be9b62eccb8588dfb0afc6973ce481a00f66fe18cc2` |
| The terms (contracts-library Settings) | `addr_test1wpdjjn9watru9p3awd7q4veudpgu9j3z233ga29k44q9pzqjvht0u` | `5b294caeeac7c2863d737c0ab33c6851c2ca2254628ea8b6ad405088` |
| The approval keys (contracts-library Settings) | `addr_test1wrucl5ua9rrtqdc3hqxm4scm9amr6xykjq3tkwyyc84hxrs45w3kh` | `f98fd39d28c6b03711b80dbac31b2f763d18969022bb3884c1eb730e` |
| The demo stablecoin, tUSD (a native script anyone can mint) | | `d441227553a0f1a965fee7d60a0f724b368dd1bddbc208730fccebcf` |

This demo vault was created with **tUSD**, the demo token's name before it
was renamed **tUSDCx** to match USDCx, and is being retired. The interface now
mints and shows two demo stablecoins, **tUSDCx** and **tUSDM**, on both desks.
A new vault pays in one of the two, chosen when it is created.

Its life so far, on chain:

| Step | Transaction |
|---|---|
| Approval keys recorded | [`870c4aee…`](https://preprod.cardanoscan.io/transaction/870c4aeea560fcce5d256ab126370b366f3bd7ad17d4b788572c1a5915ab8475) |
| Terms recorded (7 days' notice for changes) | [`995f37b0…`](https://preprod.cardanoscan.io/transaction/995f37b0e283f64897b0c13cc2708d8c57779ba7e6a746c37136351b5aff9a41) |
| `cashier` and the Smart Wallet published as reference scripts; `vault_admin` registered | [`8d8e9397…`](https://preprod.cardanoscan.io/transaction/8d8e9397e5f1663c72d40d2a2da8855d37e1a62b9b943e5527bce32848af35f6) |
| Vault created | [`fba3aad8…`](https://preprod.cardanoscan.io/transaction/fba3aad8c4543f6d55ca20617d9ded02bbe673bbdfad1fa931ea870f6861c3af) |
| Funded with 10,000 tUSD | [`3a98b666…`](https://preprod.cardanoscan.io/transaction/3a98b66638b71a9d5a898bd9dd7e6f445a205167dc382c8a4f1567cc11218250) |
| Claim #0 placed: 1,000 points for 100 tUSD | [`52dbb331…`](https://preprod.cardanoscan.io/transaction/52dbb3313d3dc9a3b0c4e46ce46099071fc9c681aaac2f0ea9a34dc459853dea) |
| Claim #0 paid | [`9c1cf90d…`](https://preprod.cardanoscan.io/transaction/9c1cf90d736bcf32d5ce64052a706f392630a2b076fd45d1f0275b2528e351af) |
| Protocol fee sent | [`33ea75d2…`](https://preprod.cardanoscan.io/transaction/33ea75d2c673b10649bbb2aa309fef078c2be8cd0a85b25f61f7284ae942008a) |
| Claim #1 placed: 500 points for 50 tUSD, left waiting in line | [`f88e7184…`](https://preprod.cardanoscan.io/transaction/f88e71842d4dee260fbe2543b5cf0a4c7841d9059e61f7fa20c3c25b29d01a12) |

Each link opens the transaction on a preprod explorer. The vault's deployment,
which is all public chain data, is in
[`frontend/src/demo-vault.preprod.json`](frontend/src/demo-vault.preprod.json).
For a vault of your own, `just -f off-chain/Justfile cashier addresses` prints
the same list.

## Known limits

The whole platform:

- It is a minimum viable product on a test network and has not been audited.
- A free provider key is rate limited. Requests that are refused for that
  reason are sent again after a pause, so an action can take a little longer.
- The interface reads in twelve languages: English, Chinese, Hindi, Spanish,
  Arabic, French, Bengali, Portuguese, Russian, Indonesian, Urdu and German.
  The translations have not been reviewed by native speakers. The terms of
  service, the privacy policy and the specifications are in English, and so
  is an error the page has no words for.

The OTC Desk:

- An offer is filled whole or not at all. There are no partial fills.
- The minimum trade ($10,000, not applied on test networks) is a rule of this
  interface, not of the contract, which takes any size and any price.
- So is the list of witnesses. The contract accepts whichever witness an offer
  names; it is this interface that offers and accepts only the ones the
  platform has vetted.
- The market price is a guide from one source, CoinMarketCap, with a
  stablecoin counted as one dollar. Nothing on chain depends on it.
- A witness can only approve a trade as quoted or send both sides their funds
  back, but can hold a trade up for as long as 96 hours.
- The quote board shows the 15 newest open requests, and at most three from
  any one wallet. A wallet's past orders are read from its last 50
  transactions.

The Cash Out Desk:

- Every payment needs an approval key's signature, so a business that stops
  signing stalls its line. It still cannot pay out of order or take the funds
  back.
- How often one member may claim is a public term that the business enforces
  when it approves a claim. The contract does not track members.
- Anyone can add unrelated tokens to a pool. No funds are at risk, but the
  pool's later transactions cost more.
- In the interface, the business and the member sign in the same browser. A
  business would approve claims from its own server instead.

The Delegation Desk:

- It works only where holdings are read by stake key. An app that needs the
  asset inside the connected wallet will not see it in the hot wallet.
- Wallet software does not show a delegation, and whether a given wallet signs
  for an address that carries another wallet's stake key is still being
  settled wallet by wallet. Hardware wallets have not been tried. When a
  wallet does not sign, the page says so and the assets stay where they are.
- One transaction delegates at most 20 kinds of asset.

The threat models in [`spec/cashier.md`](spec/cashier.md#threat-model) and
[`spec/otc.md`](spec/otc.md#threat-model), and the open questions in
[`spec/asset-proxy.md`](spec/asset-proxy.md), list these and the rest.

## Roadmap

Before mainnet: an independent audit of the three contracts; the real USDCx
and USDM in place of the test stablecoins, with the $10,000 minimum applied; a
vetted list of witnesses for mainnet; and formal verification of the rules
once tooling for it is available.

Not built, in rough order: sign-in with an existing account and an embedded
wallet, so members need no wallet of their own; sponsored transaction fees, so
members need no ADA; anti-money-laundering checks; a hosted dashboard for
businesses.

## Documents

- [`Over_the_Counter_pitch_deck.pdf`](Over_the_Counter_pitch_deck.pdf): the
  hackathon pitch deck (13 slides): the problem, the three desks, the
  business model and the road to mainnet.
- [`spec/otc.md`](spec/otc.md), [`spec/cashier.md`](spec/cashier.md) and
  [`spec/asset-proxy.md`](spec/asset-proxy.md): the specifications of the OTC
  Desk, the Cash Out Desk and the Delegation Desk.
- [`docs/terms-of-service.md`](docs/terms-of-service.md) and
  [`docs/privacy-policy.md`](docs/privacy-policy.md): drafts, not legal advice.
- [`AGENTS.md`](AGENTS.md): how the components fit together, for anyone (or any
  coding agent) changing the code.

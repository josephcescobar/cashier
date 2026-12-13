# Over the Counter

**Cashier**, a service of Over the Counter, lets a business that rewards its
users with points back those points with real money. The business funds a
**vault** with a stablecoin. Its members redeem points for **claims** on the
vault, and claims are paid strictly in the order they were placed, each in
full or not yet.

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

> Cashier is a prototype for test networks. It has not been audited. Do not use
> it with funds that have value.

The **Delegation Desk**, a third desk of Over the Counter (first named Asset
Proxy, which the file and function names keep), lets a holder keep assets
in a cold wallet and have a hot wallet count as their holder: the assets sit
at an address with the cold wallet's payment key and the hot wallet's stake
key. The asset keeps its utility wherever holdings are checked by stake key
(token-gated access, snapshots, airdrops) without leaving cold storage. Wallet
software does not show a delegation, so the desk is where both sides see it:
what a wallet delegated and to whom, and what was delegated to it and from
whom. It uses no validator. To try it, the wallet section of every desk
mints test NFTs to the connected wallet. See [`spec/asset-proxy.md`](spec/asset-proxy.md).

## Team

Solo entry: [josephcescobar](https://github.com/josephcescobar).

## How it is built

This project was generated with
[cardano-init](https://github.com/input-output-hk/cardano-init) and is built on
IOG's [contracts-library](https://github.com/input-output-hk/contracts-library)
(beta).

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
├── spec/           # the protocol specification
└── docs/           # draft terms of service and privacy policy
```

## OTC Desk

The platform's second desk trades in blocks too large for Cardano's DEX pools,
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

## Run the interface

```bash
cp frontend/.env.example frontend/.env.local   # then set DEMETER_API_KEY (preprod)
just frontend                                  # http://localhost:5173
```

The interface runs against **preprod** with your own provider key: a
[Demeter](https://demeter.run) API key (that of a Blockfrost port on Cardano
preprod in a Demeter project), set in `frontend/.env.local`. The key
is used by the local server only and is never sent to the page.

It has three parts:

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

Each part needs a Cardano wallet installed in the browser as an extension
(CIP-30), set to preprod and holding tADA (test ADA) from the
[Cardano testnet faucet](https://docs.cardano.org/cardano-testnets/tools/faucet).
**Connect my wallet** lists the wallets the browser has and connects the one
you choose. The page never holds a wallet's key: the wallet signs, and asks
each time.
To see a claim through, connect your wallet on the My Vaults tab, mint demo
tokens, create a vault on the Create Vaults tab and fund it on My Vaults. A
claim is placed from a business's own server, or from the terminal with
`cashier place` (see *The API key* below), and is paid on the My Vaults tab.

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

- **Contract tests** (`on-chain/lib/cashier/rules.test.ak` and the two
  validator files): a passing case for every action, and the attempts to break
  it listed in the specification's threat model.
- **Off-chain tests** (`off-chain/src/cashier.test.ts`, `chain.test.ts`): the
  arithmetic that mirrors the rules, reading and writing amounts in a vault's
  units, that every vault gets its own scripts, and that an API key always
  opens the same wallet.
- **End-to-end test** (`off-chain/src/cashier.integration.test.ts`): one vault,
  from creation to closing, on a local devnet. Fund, place a claim with the
  member's and the business's signatures, pay, cancel, skip, collect fees,
  give the business's server an API key and rotate it, pause, change the terms
  with notice, close and withdraw.

## Try it from the terminal

With a local devnet, no keys or funds are needed:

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

A demo vault is running on preprod. Every vault has its own script addresses
and policy ids, because its scripts are derived from the UTxO it was created
from; these are the demo vault's. It was made before vaults counted in
decimals, so its amounts and points are whole numbers.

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

- Every payment needs an approval key's signature, so a business that stops
  signing stalls its line. It still cannot pay out of order or take the funds
  back.
- How often one member may claim is a public term that the business enforces
  when it approves a claim. The contract does not track members.
- Anyone can add unrelated tokens to a pool. No funds are at risk, but the
  pool's later transactions cost more.
- A free provider key is rate limited. Requests that are refused for that
  reason are sent again after a pause, so an action can take a little longer.
- In the interface, the business and the member sign in the same browser. A
  business would approve claims from its own server instead.
- The interface reads in twelve languages: English, Chinese, Hindi, Spanish,
  Arabic, French, Bengali, Portuguese, Russian, Indonesian, Urdu and German.
  It opens in the language the browser asks for, and a button in the header
  changes it. The translations have not been reviewed by native speakers.
  The terms of service, the privacy policy and the specifications are in
  English, and so is an error the page has no words for.

The specification's [threat model](spec/cashier.md#threat-model) lists these
and the rest.

## Roadmap

Not built, in rough order: sign-in with an existing account and an embedded
wallet, so members need no wallet of their own; sponsored transaction fees, so
members need no ADA; anti-money-laundering checks; a hosted dashboard for
businesses. Before mainnet: an independent audit, and formal verification of
the rules once tooling for it is available.

## Documents

- [`spec/cashier.md`](spec/cashier.md): the protocol specification.
- [`docs/terms-of-service.md`](docs/terms-of-service.md) and
  [`docs/privacy-policy.md`](docs/privacy-policy.md): drafts for the prototype,
  not legal advice.
- [`AGENTS.md`](AGENTS.md): how the components fit together, for anyone (or any
  coding agent) changing the code.

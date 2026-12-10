# Cashier

Cashier lets a business that rewards its users with points back those points
with real money. The business funds a **vault** with a stablecoin. Its members
redeem points for **claims** on the vault, and claims are paid strictly in the
order they were placed, each in full or not yet.

The vault's rules are enforced on Cardano, not by the business:

- **Paid in order, in full.** Only the claim at the head of the line can be
  paid, and only to the address on its ticket.
- **The funds are a promise.** The business cannot take them back while a claim
  it could pay is waiting. It can withdraw only after a closing period, and
  only what no claim can use.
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
├── on-chain/       # Aiken: the cashier and vault_admin validators and their tests
├── off-chain/      # TypeScript (MeshJS): transactions, terminal commands, tests
├── frontend/       # TypeScript (Vite + React): the web interface
├── devnet/         # Yaci DevKit: a local chain for the end-to-end test
├── blueprint/      # the compiled validators (plutus.json), written by the build
├── spec/           # the protocol specification
└── docs/           # draft terms of service and privacy policy
```

## Run the interface

```bash
cp frontend/.env.example frontend/.env.local   # then set BLOCKFROST_PROJECT_ID (preprod)
just frontend                                  # http://localhost:5173
```

The interface runs against **preprod** with your own provider key: a
[Blockfrost](https://blockfrost.io) project id or a
[Demeter](https://demeter.run) API key, set in `frontend/.env.local`. The key
is used by the local server only and is never sent to the page.

It has three parts:

- **Vault**: what anyone can see. The balance, what is available, the largest
  claim right now, the terms and any announced change, the line, and the
  vault's addresses and policy ids.
- **Business**: create a vault, fund it, pay the line, announce new terms,
  pause, send fees, replace approval keys, close and withdraw.
- **Member**: a demo rewards site, standing in for a business's own. A member
  redeems points for a claim, sees their place in line, and can cancel.

Each part needs a wallet on preprod. Connect a browser wallet (CIP-30), or use
a **test wallet** the interface makes in the browser, and fund it from the
[Cardano testnet faucet](https://docs.cardano.org/cardano-testnets/tools/faucet).
To see a claim through, connect a business wallet and a member wallet, mint
demo tokens, create a vault and fund it, then redeem points on the Member tab
and pay the claim on the Business tab. The same browser plays both parts: the
member signs a claim, then the business approves it.

With a local devnet running (`just -f devnet/Justfile dev`) the interface uses
it instead, needs no key, and gets test ADA from the devnet's faucet.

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
- **Off-chain tests** (`off-chain/src/cashier.test.ts`): the arithmetic that
  mirrors the rules, and that every vault gets its own scripts.
- **End-to-end test** (`off-chain/src/cashier.integration.test.ts`): one vault,
  from creation to closing, on a local devnet. Fund, place a claim with the
  member's and the business's signatures, pay, cancel, skip, collect fees,
  pause, change the terms with notice, close and withdraw.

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

## Network

The network is set by `CARDANO_NETWORK` in [`.env`](.env). This project targets
**preprod**:

```bash
CARDANO_NETWORK=preprod
```

On a public network the terminal commands need a provider key of their own,
set in `off-chain/.env.local`: either `BLOCKFROST_PROJECT_ID`
([Blockfrost](https://blockfrost.io)) or `DEMETER_API_KEY`
([Demeter](https://demeter.run)). When a local devnet is running it is used
instead and no key is needed.

Cashier is not deployed to preprod yet. Every vault has its own script
addresses and policy ids, derived from the UTxO it was created from;
`just -f off-chain/Justfile cashier addresses` prints them for a vault.

## Known limits

- Every payment needs an approval key's signature, so a business that stops
  signing stalls its line. It still cannot pay out of order or take the funds
  back.
- How often one member may claim is a public term that the business enforces
  when it approves a claim. The contract does not track members.
- Anyone can add unrelated tokens to a pool. No funds are at risk, but the
  pool's later transactions cost more.
- In the interface, the business and the member sign in the same browser. A
  business would approve claims from its own server instead.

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

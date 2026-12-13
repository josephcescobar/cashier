# Protocol specification

This folder holds the **specification** of cashier: what the protocol
does and why it is safe, written as plain text (Markdown) for people to read.
Nothing in it is executed or built.

Use it to design a change before writing validators, and to review changes
against: if the code and the spec disagree, one of them is wrong.

## Conventions

- One document per protocol or feature (e.g. `cashier.md`). Add new ones next
  to it and list them below.
- Each document describes **actors**, **assets**, **validators** (parameters,
  datum, redeemer, and the rules they enforce), **transactions** (inputs,
  outputs, mint), and the **invariants** the protocol must keep.
- Keep the spec in step with the code: a pull request that changes a validator
  updates its spec in the same change.
- Formal, machine-checked specifications belong to the formal-methods
  component, not here. This folder is the human-readable source of intent.

## Documents

- [`cashier.md`](cashier.md): the Cashier protocol, as implemented in
  `on-chain/` and `off-chain/`.
- [`otc.md`](otc.md): the OTC Desk protocol, ADA traded against a stablecoin
  in one atomic transaction.
- [`asset-proxy.md`](asset-proxy.md): the Delegation Desk (first named Asset
  Proxy), assets held by a cold wallet and counted under a hot wallet's stake
  key. It has no validator.

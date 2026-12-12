# Over the Counter: Terms of Service for Cashier

Last updated: 11 December 2026

> **Status of this document.** Cashier is a prototype built for a hackathon. It runs on the Cardano preprod test network with test tokens that have no value. These terms are a draft written for that prototype. They have not been reviewed by a lawyer and are not legal advice. They will be replaced before any version of Cashier handles real funds.

## 1. What Cashier is

Cashier is a service of Over the Counter. It is open-source software: a set of smart contracts on Cardano and a web interface for using them.

A business that rewards its users with points can create a Cashier vault and fund it. Its members can then redeem points for claims on that vault. Claims are paid from the vault in the order they were placed.

In these terms:

- **"Over the Counter", "we" and "us"** mean the Over the Counter project and the people who maintain it.
- **"Cashier"** means the service described above.
- **"Business"** means anyone who creates or manages a vault.
- **"Member"** means anyone who places a claim on a vault.
- **"You"** means anyone using Cashier, as a business or as a member.

By using Cashier you agree to these terms. If you do not agree, do not use it.

## 2. A prototype on a test network

- This version runs on the Cardano **preprod test network** only. The tokens it uses, including the token that stands in for a stablecoin, are test tokens with no monetary value.
- The contracts have **not been audited**. They are built on libraries that are pre-release and also not audited.
- Do not use this version with real funds. Nothing in it is designed or offered for that.
- The contracts, the interface and these terms can change at any time during development.

## 3. What Cashier does not do

Cashier is software. It is not a bank, a payment institution, an exchange or a custodian.

- **We never hold your money or your keys.** A vault's funds sit in a smart contract. Nobody, including us, has a key that can move them outside the contract's rules.
- **We do not issue, value or manage reward points.** Points belong to the business's own programme.
- **We are not a party to the relationship between a business and its members.** Whether a member has earned points, and whether a claim is approved, is decided by the business.
- **We do not promise that a claim will be paid.** A claim is paid only when the vault holds enough funds and the claims ahead of it have been paid. Funding a vault is the business's decision.

## 4. How a vault behaves

The rules below are enforced by the contracts. The specification in this repository (`spec/`) describes them in full. If these terms and the deployed contracts differ, the contracts decide what actually happens.

- **Order.** Each claim receives a ticket number. A vault pays the lowest waiting number first, in full, or it waits.
- **Claim limit.** The largest claim that can be placed depends on the vault's available balance and on limits set by the business.
- **Changes to terms.** A business can change its vault's terms. A change is announced on-chain and takes effect 7 days later. It applies to claims placed after that. Pausing new claims and replacing approval keys take effect at once.
- **Placed claims.** A business cannot cancel or change a claim that has been placed. A member can cancel their own waiting claim.
- **Closing.** A business that closes a vault must first start a public closing period. The standard period is 90 days. It can withdraw remaining funds only after that period.

## 5. What the business controls, and the limits of the protection

Cashier reduces how much a member has to trust a business. It does not remove that trust.

- The business decides who may place a claim and can stop approving claims at any time.
- The business's approval is needed for each payout. If the business stops signing, claims already in line wait.
- A vault can be empty. A long line of unpaid claims is public, but being in it is not a guarantee of payment.

## 6. Your responsibilities

**Everyone**

- You are responsible for your own wallet, its recovery phrase and its keys. We cannot recover them or reverse a transaction.
- Check what you sign. The interface shows a transaction before your wallet asks you to approve it.
- Use Cashier only in ways that are lawful where you are.
- Do not attack, overload or interfere with Cashier, its contracts or other people's use of them.

**Businesses**

- You are responsible for your points programme, for what you tell your members about it, and for honouring it.
- You are responsible for keeping your approval keys safe, including the API key on your server, and for replacing them if they are exposed. An API key is shown once; we do not keep it and cannot recover it.
- You are responsible for your own legal and tax obligations, including any that concern payments to your members, consumer protection, sanctions and anti-money-laundering rules. This version of Cashier includes no checks of that kind.

**Members**

- You are responsible for any tax that applies to what you receive.
- Your relationship over points is with the business. Questions about points, eligibility or an unapproved claim go to the business.

## 7. Fees

- **Cashier fees.** A vault created in the interface pays a service fee of 1% of each claim it pays. The fee comes from the vault, on top of the claim, so the member receives the claim in full. The rate and the address the fee goes to are fixed when the vault is created and are public on chain. The fees a vault owes are set aside in the vault and sent on once they come to more than 25 of its stablecoin. A business that closes its vault pays any fees still owed in the same transaction that withdraws its remaining funds. Placing or cancelling a claim carries no Cashier fee today.
- **Network fees.** Every transaction on Cardano has a network fee, paid by whoever submits it. Placing a claim also needs a small deposit in ADA, which is returned when the claim is paid or cancelled.
- The interface shows the amounts before you sign. On the test network all of these are paid in test tokens.

## 8. Public and permanent

Transactions on Cardano are public and cannot be undone or deleted. Wallet addresses, claim amounts, ticket numbers and a vault's terms are visible to anyone. See the [Privacy Policy](privacy-policy.md).

## 9. Services we do not control

Cashier relies on things run by others: your wallet software, the Cardano network, and the data provider the interface uses to read the chain and submit transactions. Their terms apply to your use of them, and we are not responsible for their availability or behaviour.

## 10. No warranty

Cashier is provided "as is" and "as available", without warranties of any kind, to the fullest extent the law allows. We do not warrant that it is free of errors, that it will be available, or that it is fit for any particular purpose.

## 11. Limit of liability

To the fullest extent the law allows, Over the Counter and its maintainers are not liable for any loss arising from your use of Cashier, including loss of tokens, lost profits, unpaid claims, or losses caused by errors in the contracts, by a business's actions, by your wallet, or by the network.

Nothing in these terms limits liability that cannot be limited by law.

## 12. Source code

Cashier's source code is public in this repository. Any licence stated in the repository governs your use of the code. These terms govern your use of the deployed contracts and the interface.

## 13. Changes to these terms

We may update these terms. The current version is the one in this repository, and its history is public. Continuing to use Cashier after a change means you accept the updated terms.

## 14. Contact

Questions about these terms can be raised as an issue in the project's repository: https://github.com/josephcescobar/cashier/issues

# Over the Counter: Privacy Policy for Cashier

Last updated: 11 December 2026

> **Status of this document.** Cashier is a prototype built for a hackathon. It runs on the Cardano preprod test network. This policy is a draft that describes that prototype. It has not been reviewed by a lawyer and is not legal advice. It will be revised before any version of Cashier handles real funds or adds the features listed in section 9.

## 1. In short

- Cashier has **no accounts**. You do not give us a name, an email address or a password.
- Cashier has **no database of its own**. We do not store information about businesses or members on a server.
- Cashier uses **no analytics, no advertising and no tracking cookies**.
- What you do through Cashier happens **on a public blockchain**. That information is visible to anyone and cannot be deleted.

Cashier is a service of Over the Counter. "Over the Counter", "we" and "us" mean the Over the Counter project and the people who maintain it.

## 2. Information that is public on the blockchain

When you use Cashier, you sign transactions with your wallet and they are recorded on Cardano. The following is public and permanent:

- the wallet address of a business that creates, funds or manages a vault
- a vault's terms, its balance, and every change to them
- a record of each vault in the transaction that creates it: the vault's name, its creator's wallet key and the details needed to find it. This is how the interface lists a wallet's vaults wherever that wallet connects, so do not put anything private in a vault's name
- for each claim: the member's payout address, the amount, the ticket number, and when it was placed, paid or cancelled
- on the OTC Desk: each offer's maker address and terms, and for each request for quote, the requester's wallet address, what they want to sell and how much
- a reference to the member on each claim, chosen by the business. It is meant to be a scrambled value that says nothing about the member by itself, such as a hash

We do not control the blockchain. We cannot change or remove anything recorded on it, and neither can anyone else. Anyone can read this information, link the activity of one address together, and keep copies of it.

A wallet address is not a name. It can become linked to you if you make that link public yourself, or if someone who knows it, such as a business you are a member of, shares it.

## 3. Information held by the business, not by us

A business that uses Cashier runs its own website and its own points programme. It knows who its members are, how many points they hold, and which wallet address each member cashes out to.

That information is held by the business in its own systems. Cashier does not receive it or store it. The business is responsible for it, and its own privacy policy applies. Requests about that information go to the business.

## 4. Information that stays in your browser

The Cashier interface runs in your browser. It keeps a few things in your browser's local storage so that it works between visits:

- the language you chose with the language button. Until you choose one, the page opens in the first language your browser asks for that the page has. It reads that from your browser on your device: it does not look up where you are, and it does not send your browser's languages anywhere
- which installed wallet you last connected for each role. The interface never holds a wallet's key or recovery phrase: your wallet keeps them and signs for you
- the vaults you created, including closed ones kept as a history until you remove them, and how far the creation of a vault has got. When you connect a wallet, the vaults it created are also looked up on chain and added here
- the stake addresses of the hot wallets you delegated assets to on the Delegation Desk, so the page knows where to look for what you delegated. They are public on the blockchain
- the wallet address of an API key you made, so the page can show where to send it funds. The API key itself is shown once and is not kept, in your browser or anywhere else. If you turn on Auto fill and paste an API key, the page holds it in memory to sign payments until you turn Auto fill off or reload the page. The claim simulator on the Learn About tab holds a pasted API key the same way, to sign test claims, until you stop the simulator or reload the page. It is not written to your browser's storage and is not sent to us

These stay on your device. They are not sent to us. Clearing your browser's site data removes them. An earlier version of the interface could make a test wallet and keep its key in this storage; the interface no longer makes or reads one, and clearing your browser's site data removes any that is left.

## 5. Services the interface talks to

To read the blockchain and submit transactions, the interface relies on services that we do not run:

- **A blockchain data provider**, such as Demeter. The page sends its requests to the server it was loaded from, which is your own computer when you run the interface yourself, or the web host when you use a hosted copy. That server adds the provider key and passes them on. The provider receives the addresses being looked up and the transactions being submitted, together with technical details such as the IP address of the server.
- **A price service**, CoinMarketCap, for the market price of ADA the OTC Desk compares orders with. The page asks the server it was loaded from, and that server asks CoinMarketCap. The request is the same for everyone and says nothing about you: CoinMarketCap receives technical details of the server, such as its IP address, and nothing about your wallet or your orders.
- **Your wallet software.** It holds your keys and handles signing. Cashier never sees your recovery phrase or private keys.
- **The web host**, if you use a hosted copy of the interface rather than running it yourself. Like any web host, it may record technical details of visits, such as IP address and time.

Each of these has its own privacy policy, which applies to what it receives.

## 6. What we do not collect

- We do not ask for your name, email address, phone number or identity documents.
- We do not use cookies for tracking, and we run no analytics or advertising.
- We do not sell or share personal information, because we do not hold any.

## 7. Your choices and their limits

- You can stop using Cashier at any time. Nothing is left behind on our side, because we hold nothing.
- You can clear the settings in section 4 from your browser.
- **Information on the blockchain cannot be erased or corrected**, by us or by anyone. If that matters to you, consider it before you place a claim or create a vault.
- For information a business holds about you, contact that business.

## 8. Children

Cashier is not intended for anyone under 18.

## 9. Changes ahead

Features on Cashier's roadmap would change what this policy says. Business accounts, an embedded wallet for members, sponsored transaction fees and anti-money-laundering checks would each involve handling information that this version does not handle. This policy will be updated before any of them is released.

## 10. Changes to this policy

The current version is the one in this repository, and its history is public.

## 11. Contact

Questions about this policy can be raised as an issue in the project's repository: https://github.com/josephcescobar/cashier/issues

Please do not put personal information in a public issue.

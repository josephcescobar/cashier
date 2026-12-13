// The wallet section every desk shows, and the small words shared pieces use
// (copy, open, close, how long ago). `<b>` marks what is set in bold and `<a>`
// what is a link; both stay in every translation, around the words they mark.

export const wallet = {
  walletMine: "My Wallet",
  walletMember: "Member wallet",
  walletTip: "This is the wallet used to create, fund and generally interact with the vault.",
  walletConnect: "Connect my wallet",
  walletNone: "No Cardano wallet was found in this browser.",
  walletPartners: "Wallet Partners",
  walletNew: "New to Cardano? Install a wallet from one of our wallet partners to get started.",
  walletGet: "Get {name} ↗",
  walletAfterInstall: "After you install it, create a wallet, set it to <b>{network}</b>, then reload this page.",
  walletChoose: "Choose a wallet. It must be set to <b>{network}</b>, and it will ask you to allow this page.",
  walletWaiting: "waiting for the wallet…",
  walletConnectLine: "Connect your Cardano crypto wallet, set to <b>{network}</b>.",
  walletDevnet: "A browser wallet reads its funds from a public network, so it cannot sign on a local devnet. Use the command-line tool there, or run this page on a public test network.",
  walletDisconnect: "Disconnect",
  walletNeedsAda: "This wallet needs tADA. Copy its address into the <a>Cardano testnet faucet</a>.",
  walletNeedsAdaFirst: "needs tADA first",
  walletMint: "Mint 10,000 {coin}",
  walletMintBusy: "Mint {coin}",
  walletMintNfts: "Mint {count} test NFTs",
  walletMintNftsBusy: "Mint test NFTs",
  walletNftsMinted: "{count} test NFTs minted",
  copy: "Copy",
  copied: "Copied",
  open: "Open",
  close: "Close",
  noTime: "no time",
  justNow: "just now",
  ago: "{time} ago",
  walletPartnerAbout: "A Cardano wallet for your browser",
} as const;

export type Wallet = Record<keyof typeof wallet, string>;

import { DEFAULT_PROTOCOL_PARAMETERS } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { demoToken } from "./cashier.js";
import {
  findProxied,
  findReceived,
  hasForeignStake,
  MAX_TEST_NFTS,
  mintTestNfts,
  paymentCredential,
  proxyAddress,
  proxyAssets,
  returnAssets,
  stakeHolder,
  testNftPolicy,
} from "./proxy.js";

// Two unrelated preprod wallets: the cold one keeps the assets, the hot one gets their utility.
const cold = "addr_test1qr2ha8jjvqvtnpzg6tn26mr3430teh730jh9cwqex0a6d40ksknpvvzn2patw6hekf73pr08evsy47k6gsfhqekrcq8qq9e58g";
const hot = "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp";
const coldPayment = "d57e9e526018b98448d2e6ad6c71ac5ebcdfd17cae5c381933fba6d5";
const coldStake = "stake_test1urmgtfskxpf4q74hdtumylgs3hnukgz2ltdygymsvmpuqrswsudpd";
const proxy = "addr_test1qr2ha8jjvqvtnpzg6tn26mr3430teh730jh9cwqex0a6d4fjcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwqq9k4rl";

describe("the hot wallet's stake key", () => {
  it("is read from one of its addresses or from its stake address, the same either way", () => {
    const fromAddress = stakeHolder(` ${hot}\n`, 0);
    expect(fromAddress.stakeAddress.startsWith("stake_test1")).toBe(true);
    expect(stakeHolder(fromAddress.stakeAddress, 0)).toEqual(fromAddress);
  });

  it("is refused, with the reason, when it cannot be used", () => {
    expect(() => stakeHolder("", 0)).toThrow("Enter the hot wallet's");
    expect(() => stakeHolder("hello", 0)).toThrow("not a Cardano address");
    expect(() => stakeHolder("addr_test1notanaddress", 0)).toThrow("not a valid Cardano address");
    expect(() => stakeHolder(hot, 1)).toThrow("for a test network");
    expect(() => stakeHolder("addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwqfjkjv7", 0)).toThrow(
      "for the main network",
    );
    // An enterprise address has no stake part.
    expect(() => stakeHolder("addr_test1vr2ha8jjvqvtnpzg6tn26mr3430teh730jh9cwqex0a6d4gj5gvrg", 0)).toThrow("no stake part");
  });
});

describe("the proxy address", () => {
  it("has the cold wallet's payment key and the hot wallet's stake key", () => {
    expect(proxyAddress(cold, stakeHolder(hot, 0), 0)).toBe(proxy);
  });

  it("is refused for the cold wallet's own stake key", () => {
    expect(() => proxyAddress(cold, stakeHolder(coldStake, 0), 0)).toThrow("own stake key");
  });
});

describe("a payment key, as an indexer takes it", () => {
  it("is bech32 under addr_vkh", () => {
    expect(paymentCredential(coldPayment)).toBe("addr_vkh164lfu5nqrzucgjxju6kkcudvt67dl5tu4ewrsxfnlwnd2sedssn");
  });
});

describe("finding what a wallet has proxied", () => {
  const nft = "ab".repeat(28) + "4e4654";
  const utxo = (address: string, amount: { unit: string; quantity: string }[], index = 0) => ({
    input: { txHash: "f1".repeat(32), outputIndex: index },
    output: { address, amount },
  });
  const chainOf = (outputs: { address: string }[], at: Record<string, unknown[]>) =>
    ({
      network: "preprod",
      provider: {
        get: async (url: string) => {
          if (url.startsWith(`addresses/${paymentCredential(coldPayment)}/utxos`)) return outputs;
          throw JSON.stringify({ status: 404 });
        },
        fetchAddressUTxOs: async (address: string) => at[address] ?? [],
      },
    }) as never;

  const held = {
    [proxy]: [
      utxo(proxy, [{ unit: "lovelace", quantity: "1500000" }, { unit: nft, quantity: "1" }]),
      utxo(proxy, [{ unit: "lovelace", quantity: "1200000" }, { unit: nft, quantity: "2" }], 1),
    ],
  };
  /** An indexer that does not look outputs up by payment key, and says so with `status`. */
  const without = (status: number, at: Record<string, unknown[]>) =>
    ({
      network: "preprod",
      provider: {
        get: async () => {
          throw JSON.stringify({ status, message: "Invalid address for this network or malformed address format." });
        },
        fetchAddressUTxOs: async (address: string) => at[address] ?? [],
      },
    }) as never;

  it("lists the outputs under its payment key whose stake key is another wallet's", async () => {
    const found = await findProxied(chainOf([{ address: cold }, { address: proxy }, { address: proxy }], held), cold, [cold], 0);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ address: proxy, holder: stakeHolder(hot, 0), assets: { [nft]: 3n }, lovelace: 2_700_000n });
    expect(found[0]!.utxos).toHaveLength(2);
  });

  it("finds nothing for a wallet with no proxy, or a key nothing was sent to", async () => {
    expect(await findProxied(chainOf([{ address: cold }], {}), cold, [cold], 0)).toEqual([]);
    expect(await findProxied(chainOf([], {}), hot, [hot], 0)).toEqual([]);
  });

  it("takes a proxy address the wallet lists as one, not as an address of the wallet's own", async () => {
    // A wallet that follows its payment key lists the proxied outputs among its own.
    for (const chain of [chainOf([{ address: cold }, { address: proxy }], held), without(400, held)]) {
      const found = await findProxied(chain, cold, [cold, proxy], 0);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ address: proxy, holder: stakeHolder(hot, 0), assets: { [nft]: 3n } });
    }
  });

  it("is not stopped by an indexer that does not look outputs up by payment key", async () => {
    // Whether it answers 400, 404 or 500, what is known another way is still found.
    for (const status of [400, 404, 500]) {
      expect(await findProxied(without(status, held), cold, [cold], 0)).toEqual([]);
      const found = await findProxied(without(status, held), cold, [cold], 0, [stakeHolder(hot, 0)]);
      expect(found.map((p) => p.address)).toEqual([proxy]);
    }
    // A hot wallet nothing is delegated to any more is left out, and so is the wallet's own stake key.
    expect(await findProxied(without(400, {}), cold, [cold], 0, [stakeHolder(hot, 0), stakeHolder(cold, 0)])).toEqual([]);
  });

  it("tells a proxy address from the wallet's own by its stake key", () => {
    expect(hasForeignStake(cold, proxy)).toBe(true);
    expect(hasForeignStake(cold, cold)).toBe(false);
    // An address with no stake key is the wallet's own.
    expect(hasForeignStake(cold, "addr_test1vr2ha8jjvqvtnpzg6tn26mr3430teh730jh9cwqex0a6d4gj5gvrg")).toBe(false);
    expect(hasForeignStake(cold, "not an address")).toBe(false);
  });
});

describe("finding what has been delegated to a wallet", () => {
  const nft = "ab".repeat(28) + "4e4654";
  const hotStake = stakeHolder(hot, 0).stakeAddress;
  const utxo = (address: string, amount: { unit: string; quantity: string }[], index = 0) => ({
    input: { txHash: "f2".repeat(32), outputIndex: index },
    output: { address, amount },
  });
  const tokens = [{ unit: "lovelace", quantity: "1500000" }, { unit: nft, quantity: "1" }];
  // An exchange's order: paid to a script, under the hot wallet's stake key.
  const order = "addr_test1zqk0x0lzwlmzk9lyp3aw5w05r2yrdsx0jtxzaa4mxhuw7fpjcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwqnhahpm";
  const chainOf = (rows: unknown, at: Record<string, unknown[]>) =>
    ({
      network: "preprod",
      provider: {
        get: async (url: string) => {
          if (!url.startsWith(`accounts/${hotStake}/addresses`)) throw new Error(`not asked for: ${url}`);
          if (rows instanceof Error || typeof rows === "string") throw rows;
          return rows;
        },
        fetchAddressUTxOs: async (address: string) => at[address] ?? [],
      },
    }) as never;

  it("lists what sits under the wallet's stake key and another wallet's payment key", async () => {
    const found = await findReceived(chainOf([{ address: hot }, { address: proxy }], { [proxy]: [utxo(proxy, tokens)], [hot]: [utxo(hot, tokens, 1)] }), hot, [hot], 0);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ address: proxy, from: coldPayment, assets: { [nft]: 1n }, lovelace: 1_500_000n });
    // The cold wallet is shown by its payment key alone, as an address.
    expect(found[0]!.fromAddress).toBe("addr_test1vr2ha8jjvqvtnpzg6tn26mr3430teh730jh9cwqex0a6d4gj5gvrg");
  });

  it("leaves out the wallet's own addresses, a contract's, and an address with no tokens", async () => {
    // What the wallet lists is its own, whatever the indexer says of it.
    expect(await findReceived(chainOf([{ address: proxy }], { [proxy]: [utxo(proxy, tokens)] }), hot, [hot, proxy], 0)).toEqual([]);
    expect(await findReceived(chainOf([{ address: order }], { [order]: [utxo(order, tokens)] }), hot, [hot], 0)).toEqual([]);
    expect(await findReceived(chainOf([{ address: proxy }], { [proxy]: [utxo(proxy, [{ unit: "lovelace", quantity: "5000000" }])] }), hot, [hot], 0)).toEqual([]);
    expect(await findReceived(chainOf([{ address: proxy }], {}), hot, [hot], 0)).toEqual([]);
  });

  it("finds nothing under a stake key the chain has never seen, and says when the indexer cannot be asked", async () => {
    expect(await findReceived(chainOf(JSON.stringify({ status: 404 }), {}), hot, [hot], 0)).toEqual([]);
    await expect(findReceived(chainOf(new Error("the indexer is down"), {}), hot, [hot], 0)).rejects.toThrow("the indexer is down");
    // A wallet with no stake key has nothing delegated to it.
    expect(await findReceived(chainOf([], {}), "addr_test1vr2ha8jjvqvtnpzg6tn26mr3430teh730jh9cwqex0a6d4gj5gvrg", [], 0)).toEqual([]);
  });
});

describe("what is refused before a transaction is built", () => {
  const chain = { network: "preprod", provider: {} } as never;
  it("an empty choice, too many assets, and ADA", async () => {
    await expect(proxyAssets(chain, {} as never, proxy, {})).rejects.toThrow("at least one asset");
    await expect(proxyAssets(chain, {} as never, proxy, { lovelace: 5n })).rejects.toThrow("ADA is not delegated here");
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`${"ab".repeat(28)}${i.toString(16).padStart(2, "0")}`, 1n]));
    await expect(proxyAssets(chain, {} as never, proxy, many)).rejects.toThrow("at most 20");
    await expect(returnAssets(chain, {} as never, [])).rejects.toThrow("nothing to bring back");
  });
});

describe("the two transactions", () => {
  const nft = "ab".repeat(28) + "4e4654";
  const chain = {
    network: "preprod",
    provider: {
      fetchProtocolParameters: async () => DEFAULT_PROTOCOL_PARAMETERS,
      fetchUTxOs: async () => [],
      get: async () => ({ time: 1_700_000_000, slot: 100 }),
    },
  } as never;
  const utxo = (address: string, index: number, amount: { unit: string; quantity: string }[]) => ({
    input: { txHash: "f1".repeat(32), outputIndex: index },
    output: { address, amount },
  });
  type Out = { address: string; value: Record<string, bigint>; change?: boolean };
  const outputsOf = (built: unknown) => (built as { outputs: Out[] }).outputs;

  it("proxying sends the chosen assets to the proxy address with the least ADA they need", async () => {
    const payer = { changeAddress: cold, utxos: [utxo(cold, 0, [{ unit: "lovelace", quantity: "50000000" }, { unit: nft, quantity: "3" }])] };
    const built = await proxyAssets(chain, payer as never, proxy, { [nft]: 2n });
    const [sent, change] = outputsOf(built);
    expect(sent!.address).toBe(proxy);
    expect(sent!.value[nft]).toBe(2n);
    expect(sent!.value.lovelace).toBeGreaterThan(900_000n);
    expect(sent!.value.lovelace).toBeLessThan(2_000_000n);
    // What was not chosen stays with the cold wallet.
    expect(change).toMatchObject({ address: cold, change: true });
    expect(change!.value[nft]).toBe(1n);
  });

  it("bringing back sends everything to the cold wallet, on the cold wallet's signature alone", async () => {
    const payer = { changeAddress: cold, utxos: [utxo(cold, 5, [{ unit: "lovelace", quantity: "10000000" }])] };
    const held = utxo(proxy, 1, [{ unit: "lovelace", quantity: "1300000" }, { unit: nft, quantity: "2" }]);
    const built = await returnAssets(chain, payer as never, [held] as never);
    const outputs = outputsOf(built);
    expect(outputs).toHaveLength(1);
    expect(outputs[0]).toMatchObject({ address: cold, change: true });
    expect(outputs[0]!.value[nft]).toBe(2n);
    expect(built.missing.map((k) => k.keyHash)).toEqual([coldPayment]);
    // The transaction itself names the key (its required signers), so a wallet
    // that does not list the output as its own still signs for it.
    expect(built.missing[0]!.roles).toContain("guard");
    expect(built.tx).toContain(`0ed9010281581c${coldPayment}`);
  });

  it("minting test NFTs gives the payer one of each, under a policy of their own, with their metadata", async () => {
    const payer = { changeAddress: cold, utxos: [utxo(cold, 0, [{ unit: "lovelace", quantity: "50000000" }])] };
    const { built, units } = await mintTestNfts(chain, payer as never, 3);
    expect(new Set(units).size).toBe(3);
    expect(testNftPolicy()).not.toBe(demoToken().policyId);
    const [change] = outputsOf(built);
    expect(change).toMatchObject({ address: cold, change: true });
    for (const unit of units) {
      expect(unit.startsWith(testNftPolicy())).toBe(true);
      // The name reads "TestNFT-" and six hex digits.
      expect(Buffer.from(unit.slice(56), "hex").toString()).toMatch(/^TestNFT-[0-9A-F]{6}$/);
      expect(change!.value[unit]).toBe(1n);
    }
    // Nobody's signature is needed but the payer's own.
    expect(built.missing.map((k) => k.keyHash)).toEqual([coldPayment]);
  });

  it("mints between one and ten at a time", async () => {
    await expect(mintTestNfts(chain, {} as never, 0)).rejects.toThrow("between 1 and 10");
    await expect(mintTestNfts(chain, {} as never, MAX_TEST_NFTS + 1)).rejects.toThrow("between 1 and 10");
  });
});

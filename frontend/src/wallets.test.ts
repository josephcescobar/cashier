import { describe, expect, it } from "vitest";

import { keepAccount } from "./wallets";

// A wallet extension with several accounts: a connection made while one is
// selected fails with "account changed" once another is, and goes on failing
// after its owner switches back.

type Api = { getChangeAddress: () => Promise<string>; signTx: (tx: string) => Promise<string>; experimental?: object };

/** A connection for `account`, which works only while `selected()` is that account. */
const connection = (account: string, selected: () => string): Api => ({
  getChangeAddress: async () => {
    if (selected() !== account) throw { code: -4, info: "account changed" };
    return account;
  },
  signTx: async (tx) => {
    if (selected() !== account) throw { code: -4, info: "account changed" };
    return `${tx} signed by ${account}`;
  },
});

describe("a wallet's connection", () => {
  it("is renewed when its owner has switched accounts and back", async () => {
    let selected = "A";
    let renewed = 0;
    const wallet = keepAccount(connection("A", () => selected), async () => {
      renewed++;
      return connection(selected, () => selected);
    });
    expect(await wallet.getChangeAddress()).toBe("A");
    expect(renewed).toBe(0);
    // The first connection is dead from here on, even with A selected again.
    const stale = connection("A", () => "B");
    const again = keepAccount(stale, async () => {
      renewed++;
      return connection("A", () => selected);
    });
    expect(await again.signTx("tx")).toBe("tx signed by A");
    expect(await again.getChangeAddress()).toBe("A");
    expect(renewed).toBe(1);
  });

  it("asks the wallet once when several calls fail together", async () => {
    let renewed = 0;
    const wallet = keepAccount(connection("A", () => "B"), async () => {
      renewed++;
      return connection("A", () => "A");
    });
    expect(await Promise.all([wallet.getChangeAddress(), wallet.signTx("tx")])).toEqual(["A", "tx signed by A"]);
    expect(renewed).toBe(1);
  });

  it("says so when the wallet is on another account", async () => {
    const wallet = keepAccount(connection("A", () => "B"), async () => {
      throw new Error("Eternl is now on another account");
    });
    await expect(wallet.getChangeAddress()).rejects.toThrow("another account");
  });

  it("passes every other failure through, and is told apart by code or by words", async () => {
    const refused = { code: 2, info: "user declined" };
    let renewed = 0;
    const renew = async () => {
      renewed++;
      return connection("A", () => "A");
    };
    const declining = keepAccount<Api>({ ...connection("A", () => "A"), signTx: async () => Promise.reject(refused) }, renew);
    await expect(declining.signTx("tx")).rejects.toBe(refused);
    expect(renewed).toBe(0);
    // A wallet that only says it in words.
    const wordy = keepAccount<Api>(
      { ...connection("A", () => "A"), getChangeAddress: async () => Promise.reject(new Error("Account changed")) },
      renew,
    );
    expect(await wordy.getChangeAddress()).toBe("A");
    expect(renewed).toBe(1);
  });

  it("looks like the connection it stands for", () => {
    const api = { ...connection("A", () => "A"), experimental: {} };
    const wallet = keepAccount(api, async () => api);
    expect("getChangeAddress" in wallet).toBe(true);
    expect("getUtxos" in wallet).toBe(false);
    expect(wallet.experimental).toBe(api.experimental);
  });
});

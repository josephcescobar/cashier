import { describe, expect, it } from "vitest";

import { paymentKeyHash } from "cashier-off-chain";

import { listedOn, listedWitness, VETTED, type Witness, witnessRefusal } from "./witnesses";

// The list of vetted witnesses is what a taker relies on: a witness decides
// whether a trade settles, so one nobody vetted could be the other party.

const PREPROD = "addr_test1qr2ha8jjvqvtnpzg6tn26mr3430teh730jh9cwqex0a6d40ksknpvvzn2patw6hekf73pr08evsy47k6gsfhqekrcq8qq9e58g";
const MAINNET = "addr1q9u5vlrf4xkxv2qpwngf6cjhtw542ayty80v8dyr49rf5ewvxwdrt70qlcpeeagscasafhffqsxy36t90ldv06wqrk2qld6xc3";
const vetted: Witness[] = [
  { name: "Test Witness", address: PREPROD, about: "Reviews test trades" },
  { name: "Main Witness", address: MAINNET, about: "Reviews trades" },
];

describe("the vetted witnesses", () => {
  it("each have a name, a line about them, and an address a key signs for", () => {
    for (const w of VETTED) {
      expect(w.name.trim(), w.address).not.toBe("");
      expect(w.about.trim(), w.name).not.toBe("");
      // Throws for an address that is mistyped, or whose payment part is a script.
      expect(paymentKeyHash(w.address), w.name).toMatch(/^[0-9a-f]{56}$/);
    }
    // One address is one witness.
    expect(new Set(VETTED.map((w) => w.address)).size).toBe(VETTED.length);
  });

  it("list Joe and Larry on preprod, and nobody on mainnet yet", () => {
    expect(listedOn("preprod").map((w) => w.name)).toEqual(["Joe", "Larry"]);
    expect(listedOn("mainnet")).toEqual([]);
  });
});

describe("the witness list", () => {
  it("is the vetted witnesses of the network", () => {
    expect(listedOn("preprod", vetted).map((w) => w.name)).toEqual(["Test Witness"]);
    expect(listedOn("preview", vetted).map((w) => w.name)).toEqual(["Test Witness"]);
    expect(listedOn("mainnet", vetted).map((w) => w.name)).toEqual(["Main Witness"]);
  });

  it("knows a witness by their exact address", () => {
    const listed = listedOn("preprod", vetted);
    expect(listedWitness(PREPROD, listed)?.name).toBe("Test Witness");
    expect(listedWitness(MAINNET, listed)).toBeUndefined();
  });

  it("with real funds, refuses a trade whose witness is not listed", () => {
    const listed = listedOn("mainnet", vetted);
    expect(witnessRefusal(MAINNET, false, listed)).toBeNull();
    expect(witnessRefusal(PREPROD, false, listed)).toBe("its witness is not on the platform's list");
    expect(witnessRefusal(PREPROD, false, [])).toBe("its witness is not on the platform's list");
  });

  it("on a test network, lets any witness be tried", () => {
    expect(witnessRefusal(MAINNET, true, [])).toBeNull();
  });
});

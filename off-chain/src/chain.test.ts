import { describe, expect, it } from "vitest";

import { paymentKeyHash } from "./cashier.js";
import { newApiKey, openApiKey } from "./chain.js";

describe("API keys", () => {
  it("are one string that always opens the same wallet", async () => {
    const apiKey = newApiKey();
    expect(apiKey).toMatch(/^xprv1[0-9a-z]+$/);

    const first = await openApiKey({ apiKey, networkId: 0 });
    const again = await openApiKey({ apiKey: `  ${apiKey}\n`, networkId: 0 });
    const address = await first.getChangeAddress();
    expect(await again.getChangeAddress()).toBe(address);
    expect(address.startsWith("addr_test1")).toBe(true);
    expect(paymentKeyHash(address)).toMatch(/^[0-9a-f]{56}$/);
  });

  it("differ every time one is made", async () => {
    const a = await openApiKey({ apiKey: newApiKey(), networkId: 0 });
    const b = await openApiKey({ apiKey: newApiKey(), networkId: 0 });
    expect(await a.getChangeAddress()).not.toBe(await b.getChangeAddress());
  });

  it("refuse anything that is not an API key", async () => {
    await expect(openApiKey({ apiKey: "abandon abandon abandon", networkId: 0 })).rejects.toThrow("not a Cashier API key");
    await expect(openApiKey({ apiKey: "", networkId: 0 })).rejects.toThrow("not a Cashier API key");
  });
});

import { describe, expect, it } from "vitest";

import { steady } from "./steady";

const key = (s: string) => s;
const none = new Set<string>();

describe("steady", () => {
  it("shows a first reading as it comes", () => {
    expect(steady(undefined, ["a", "b"], none, key)).toEqual({ list: ["a", "b"], held: none });
  });

  it("keeps what was on screen through one reading that leaves it out", () => {
    // The reading came back empty: a server that is behind, or a 404.
    const once = steady(["a", "b"], [], none, key);
    expect(once).toEqual({ list: ["a", "b"], held: new Set(["a", "b"]) });
    // The next reading is whole again: nothing ever left the screen.
    expect(steady(once.list, ["a", "b"], once.held, key)).toEqual({ list: ["a", "b"], held: none });
  });

  it("drops what two readings in a row leave out", () => {
    const once = steady(["a", "b"], ["a"], none, key);
    expect(once).toEqual({ list: ["a", "b"], held: new Set(["b"]) });
    expect(steady(once.list, ["a"], once.held, key)).toEqual({ list: ["a"], held: none });
  });

  it("counts readings in a row, not in all", () => {
    const out = steady(["a"], [], none, key); // out once
    const back = steady(out.list, ["a"], out.held, key); // back
    // Out once again, not twice.
    expect(steady(back.list, [], back.held, key)).toEqual({ list: ["a"], held: new Set(["a"]) });
  });

  it("shows a new entry at once", () => {
    expect(steady(["a"], ["a", "c"], none, key)).toEqual({ list: ["a", "c"], held: none });
  });
});

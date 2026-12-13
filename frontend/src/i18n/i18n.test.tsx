import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ar } from "./ar";
import { bn } from "./bn";
import { de } from "./de";
import { en, type Key, type Messages } from "./en";
import { inPageWords } from "./errors";
import { es } from "./es";
import { fr } from "./fr";
import { hi } from "./hi";
import { id } from "./id";
import { type Lang, languageFor, LANGUAGES, pickLanguage } from "./languages";
import { pt } from "./pt";
import { ru } from "./ru";
import { fill, richText } from "./text";
import { ur } from "./ur";
import { zh } from "./zh";

const MESSAGES: Record<Lang, Messages> = { en, zh, hi, es, ar, fr, bn, pt, ru, id, ur, de };
const keys = Object.keys(en) as Key[];
/** What a translation must keep as it is: the words that are filled in, and the marks around words. */
const words = (line: string) => (line.match(/\{=?\w+\}|<\/?\w+>/g) ?? []).sort();

describe("the languages", () => {
  it("are twelve, each with its words", () => {
    expect(LANGUAGES).toHaveLength(12);
    expect(Object.keys(MESSAGES).sort()).toEqual(LANGUAGES.map((l) => l.code).sort());
  });

  it("read from right to left only where the script does", () => {
    expect(LANGUAGES.filter((l) => l.dir === "rtl").map((l) => l.code)).toEqual(["ar", "ur"]);
  });

  for (const { code } of LANGUAGES) {
    it(`${code} has every line, and no line of its own`, () => {
      expect(Object.keys(MESSAGES[code]).sort()).toEqual([...keys].sort());
      for (const key of keys) expect(MESSAGES[code][key].trim(), key).not.toBe("");
    });

    it(`${code} keeps the words that are filled in`, () => {
      for (const key of keys) expect(words(MESSAGES[code][key]), key).toEqual(words(en[key]));
    });

    it(`${code} keeps the names that are not translated`, () => {
      for (const key of keys) {
        for (const name of ["tADA", "OTC", "Cardano", "XP"]) {
          if (en[key].includes(name)) expect(MESSAGES[code][key], key).toContain(name);
        }
      }
    });
  }

  it("name another line only where there is one, and it names none itself", () => {
    for (const key of keys) {
      for (const [, name] of en[key].matchAll(/\{=(\w+)\}/g)) {
        expect(keys, `${key} names ${name}`).toContain(name);
        expect(en[name as Key], `${key} names ${name}`).not.toMatch(/\{=/);
      }
    }
  });

  it("are translated: hardly a line is left as the English", () => {
    for (const { code } of LANGUAGES.filter((l) => l.code !== "en")) {
      // A few words are spelled the same in another language ("Sections", "Points" and "Solution" in French,
      // "Status" and "Problem" in German): no more than one line in fifty.
      const same = keys.filter((key) => MESSAGES[code][key] === en[key]);
      expect(same.length, `${code}: ${same.join(", ")}`).toBeLessThanOrEqual(Math.ceil(keys.length / 50));
    }
  });
});

describe("filling a line", () => {
  it("puts the word in", () => {
    expect(fill("Live on {network}", { network: "preprod" })).toBe("Live on preprod");
    expect(fill(es.liveOn, { network: "preprod" })).toBe("Activo en preprod");
    expect(fill("{count} test NFTs minted", { count: 3 })).toBe("3 test NFTs minted");
  });

  it("leaves a word nothing was given for", () => {
    expect(fill("Live on {network}")).toBe("Live on {network}");
  });
});

describe("a line that holds more than text", () => {
  const html = (line: string, parts?: Parameters<typeof richText>[1]) => renderToStaticMarkup(richText(line, parts));

  it("sets what is between <b> and </b> in bold, and fills a word inside it", () => {
    expect(html("set to <b>{network}</b>.", { network: "preprod" })).toBe("set to <strong>preprod</strong>.");
  });

  it("hands the words of a mark to the part of that name", () => {
    expect(html("into the <a>faucet</a>.", { a: (inner) => <a href="/f">{inner}</a> })).toBe('into the <a href="/f">faucet</a>.');
  });

  it("takes anything that can be drawn for a word", () => {
    expect(html("Maker {who}", { who: <code>addr1</code> })).toBe("Maker <code>addr1</code>");
  });

  it("leaves what it was given nothing for as written", () => {
    expect(html("a <x>b</x> {c}")).toBe("a &lt;x&gt;b&lt;/x&gt; {c}");
  });
});

describe("the language a tag names", () => {
  it("goes by the language, not the country or the script", () => {
    expect(languageFor("es-MX")).toBe("es");
    expect(languageFor("pt-BR")).toBe("pt");
    expect(languageFor("zh-Hant-TW")).toBe("zh");
    expect(languageFor("EN_us")).toBe("en");
  });

  it("knows the old code for Indonesian", () => {
    expect(languageFor("in")).toBe("id");
  });

  it("is none for a language the page does not have", () => {
    expect(languageFor("ja")).toBeNull();
    expect(languageFor("")).toBeNull();
  });
});

describe("the language the page opens in", () => {
  it("is the one chosen here before, whatever the browser asks for", () => {
    expect(pickLanguage("ar", ["fr-FR", "en"])).toBe("ar");
  });

  it("is the first the browser asks for that the page has", () => {
    expect(pickLanguage(null, ["ja-JP", "ko", "de-AT", "en"])).toBe("de");
    expect(pickLanguage(null, ["hi-IN"])).toBe("hi");
  });

  it("is English when the page has none of them", () => {
    expect(pickLanguage(null, ["ja", "ko"])).toBe("en");
    expect(pickLanguage(null, [])).toBe("en");
  });

  it("follows the browser when what was kept is not a language of the page", () => {
    expect(pickLanguage("xx", ["ru"])).toBe("ru");
  });
});

describe("what went wrong, in the page's language", () => {
  const inSpanish = (message: string) => inPageWords(message, (key, words) => fill(es[key], words));

  it("says a message it knows in the page's language", () => {
    expect(inSpanish("The vault is paused")).toBe(es.erVaultPaused);
    expect(inSpanish("That is this wallet's own stake key. Enter the hot wallet's")).toBe(es.erOwnStake);
    // A line that names a tab is known with the tab's English name in it.
    expect(inSpanish("This API key does not name its vault. Rotate it on the My Vaults page to get one that does.")).toBe(es.erKeyNoVault);
  });

  it("carries the message's figures over", () => {
    expect(inSpanish("The claim is over the limit: 120 asked, 98 allowed right now")).toBe(fill(es.erOverLimit, { asked: "120", allowed: "98" }));
    expect(inSpanish("Choose at most 20 assets at a time")).toBe(fill(es.erChooseMost, { count: "20" }));
  });

  it("keeps the part that says where a message came from", () => {
    expect(inSpanish("reading the payer wallet failed: The wallet holds no UTxOs")).toBe(`reading the payer wallet failed: ${es.erNoUtxos}`);
  });

  it("leaves a message it does not know as it came", () => {
    expect(inSpanish("getChangeAddress: account changed")).toBe("getChangeAddress: account changed");
    expect(inSpanish("")).toBe("");
  });
});

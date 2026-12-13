import { describe, expect, it } from "vitest";

import { en, type Key } from "./en";
import { fill, MESSAGES, translate } from "./index";
import { languageFor, LANGUAGES, pickLanguage } from "./languages";

const keys = Object.keys(en) as Key[];
const words = (line: string) => (line.match(/\{\w+\}/g) ?? []).sort();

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

  it("are translated: no line but a name is left as the English", () => {
    for (const { code } of LANGUAGES.filter((l) => l.code !== "en")) {
      const same = keys.filter((key) => MESSAGES[code][key] === en[key]);
      // French writes "Sections" as English does.
      expect(same.filter((key) => !(code === "fr" && key === "sections")), code).toEqual([]);
    }
  });
});

describe("filling a line", () => {
  it("puts the word in", () => {
    expect(fill("Live on {network}", { network: "preprod" })).toBe("Live on preprod");
    expect(translate("es", "liveOn", { network: "preprod" })).toBe("Activo en preprod");
  });

  it("leaves a word nothing was given for", () => {
    expect(fill("Live on {network}")).toBe("Live on {network}");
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

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { dateTime as englishDateTime, duration as englishDuration, errorText } from "../format";
import { loadLanguage, saveLanguage } from "../storage";
import { en, type Key, type Messages } from "./en";
import { inPageWords } from "./errors";
import { type Lang, languageOf, pickLanguage } from "./languages";
import { fill, type Part, richText } from "./text";

// The language the page is read in. It opens in the visitor's own: the one
// they chose here before, or else the first their browser asks for that the
// page has. Nothing about where they are is looked up. See `languages.ts`.
//
// English is part of the page. Every other language is a file of its own that
// the browser fetches only when the page is read in it.

const LOADERS: Record<Exclude<Lang, "en">, () => Promise<Messages>> = {
  zh: () => import("./zh").then((m) => m.zh),
  hi: () => import("./hi").then((m) => m.hi),
  es: () => import("./es").then((m) => m.es),
  ar: () => import("./ar").then((m) => m.ar),
  fr: () => import("./fr").then((m) => m.fr),
  bn: () => import("./bn").then((m) => m.bn),
  pt: () => import("./pt").then((m) => m.pt),
  ru: () => import("./ru").then((m) => m.ru),
  id: () => import("./id").then((m) => m.id),
  ur: () => import("./ur").then((m) => m.ur),
  de: () => import("./de").then((m) => m.de),
};

const loaded: Partial<Record<Lang, Messages>> = { en };

/** Fetch a language's words, once. If they cannot be fetched the page stays readable, in English. */
export async function loadMessages(lang: Lang): Promise<void> {
  if (loaded[lang]) return;
  try {
    loaded[lang] = await LOADERS[lang as Exclude<Lang, "en">]();
  } catch {
    // Left unloaded: every line falls back to English, and the next change of language tries again.
  }
}

/** The languages the browser asks for, in the visitor's order. */
const asked = (): readonly string[] =>
  typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];

/** The language the page opens in, with its words fetched, before anything is drawn. */
export async function openingLanguage(): Promise<Lang> {
  const lang = pickLanguage(loadLanguage(), asked());
  await loadMessages(lang);
  return lang;
}

export type Translate = (key: Key, words?: Record<string, string | number>) => string;

export type I18n = {
  lang: Lang;
  dir: "ltr" | "rtl";
  setLang: (lang: Lang) => void;
  /** A line of the page, with its `{words}` filled in. */
  t: Translate;
  /** A line that holds more than text: `{name}` takes anything that can be drawn, and `<name>…</name>` is wrapped by the function of that name (`<b>` is bold by itself). */
  rich: (key: Key, parts?: Record<string, Part>) => ReactNode;
  /** A formula or a figure that reads from left to right in every language ("1 ADA = 0.5 USDM"), kept whole inside a line that reads the other way. */
  ltr: (text: string) => string;
  /** Several things in a row, with the page's language between them: "a, b, c". */
  list: (items: string[]) => string;
  /** A length of time, in the page's language: "3 hours". */
  duration: (ms: number) => string;
  /** A count of days, hours or minutes, in the page's language: "24 hours". */
  span: (count: number, unit: "day" | "hour" | "minute") => string;
  /** A date and a time, in the page's language. */
  dateTime: (ms: number) => string;
  /** A time of day, in the page's language. */
  clock: (ms: number) => string;
  /** A day and a time without the year or the seconds, for a narrow column. */
  shortDate: (ms: number) => string;
  /** What went wrong, in the page's language where the page has words for it. */
  problem: (error: unknown) => string;
};

// Figures are written with the digits 0 to 9 in every language, as amounts are.
const tagOf = (lang: Lang) => `${lang}-u-nu-latn`;

const UNITS: [number, string][] = [
  [24 * 60 * 60 * 1000, "day"],
  [60 * 60 * 1000, "hour"],
  [60 * 1000, "minute"],
  [1000, "second"],
];

function make(lang: Lang, setLang: (lang: Lang) => void): I18n {
  const words = loaded[lang] ?? en;
  const own = (key: Key) => words[key] || en[key];
  // `{=name}` stands for another line, whole: a guide names a button by the
  // words the button itself has, in whatever language the page is in.
  const line = (key: Key) => own(key).replace(/\{=(\w+)\}/g, (whole, name: string) => (name in en ? own(name as Key) : whole));
  const t: Translate = (key, given) => fill(line(key), given);
  return {
    lang,
    dir: languageOf(lang).dir,
    setLang,
    t,
    rich: (key, parts) => richText(line(key), parts),
    // U+2066 and U+2069 open and close a left-to-right run of its own.
    ltr: (text) => (languageOf(lang).dir === "rtl" ? `\u2066${text}\u2069` : text),
    list: (items) => (lang === "en" ? items.join(", ") : new Intl.ListFormat(tagOf(lang), { style: "short", type: "unit" }).format(items)),
    // English keeps the wording it always had; the others get theirs from the browser, plurals included.
    duration: (ms) => {
      if (lang === "en") return englishDuration(ms);
      for (const [size, unit] of UNITS) {
        if (ms >= size) {
          return new Intl.NumberFormat(tagOf(lang), { style: "unit", unit, unitDisplay: "long" }).format(Math.round(ms / size));
        }
      }
      return t("noTime");
    },
    span: (count, unit) => new Intl.NumberFormat(tagOf(lang), { style: "unit", unit, unitDisplay: "long" }).format(count),
    dateTime: (ms) =>
      lang === "en" ? englishDateTime(ms) : new Date(ms).toLocaleString(tagOf(lang), { dateStyle: "medium", timeStyle: "medium" }),
    clock: (ms) => new Date(ms).toLocaleTimeString(lang === "en" ? undefined : tagOf(lang)),
    shortDate: (ms) =>
      new Date(ms).toLocaleString(lang === "en" ? undefined : tagOf(lang), { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
    // English is what the message came in.
    problem: (error) => (lang === "en" ? errorText(error) : inPageWords(errorText(error), t)),
  };
}

const ENGLISH_PAGE = make("en", () => {});
const Context = createContext<I18n>(ENGLISH_PAGE);

export const useI18n = () => useContext(Context);

export function LanguageProvider({ opening, children }: { opening: Lang; children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(opening);
  const dir = languageOf(lang).dir;

  // The document says which language it is in and which way it reads, for
  // the browser, for screen readers and for the styles.
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
  }, [lang, dir]);

  // Only a choice made with the button is kept: a language the page picked by
  // itself is picked again on the next visit, so it follows the browser's.
  const setLang = useCallback((next: Lang) => {
    saveLanguage(next);
    void loadMessages(next).then(() => setLangState(next));
  }, []);

  const value = useMemo(() => make(lang, setLang), [lang, setLang]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/**
 * A part of the page that is not translated yet. Everything inside it is in
 * English, the shared pieces too, and is marked as English, so a browser
 * reads it left to right and a screen reader pronounces it as English
 * whatever language the page is in. Take it off a part once its words are in
 * every language's file.
 */
export function English({ children }: { children: ReactNode }) {
  const { setLang } = useI18n();
  const value = useMemo(() => ({ ...ENGLISH_PAGE, setLang }), [setLang]);
  return (
    <Context.Provider value={value}>
      <div className="still-english" lang="en" dir="ltr">
        {children}
      </div>
    </Context.Provider>
  );
}

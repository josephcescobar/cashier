import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { loadLanguage, saveLanguage } from "../storage";
import { ar } from "./ar";
import { bn } from "./bn";
import { de } from "./de";
import { en, type Key, type Messages } from "./en";
import { es } from "./es";
import { fr } from "./fr";
import { hi } from "./hi";
import { id } from "./id";
import { type Lang, languageOf, pickLanguage } from "./languages";
import { pt } from "./pt";
import { ru } from "./ru";
import { ur } from "./ur";
import { zh } from "./zh";

// The language the page is read in. It opens in the visitor's own: the one
// they chose here before, or else the first their browser asks for that the
// page has. Nothing about where they are is looked up. See `languages.ts`.

export const MESSAGES: Record<Lang, Messages> = { en, zh, hi, es, ar, fr, bn, pt, ru, id, ur, de };

/** A line with its `{words}` filled in. A word nothing was given for is left as written. */
export const fill = (line: string, words?: Record<string, string>): string =>
  line.replace(/\{(\w+)\}/g, (whole, name: string) => words?.[name] ?? whole);

/** A line of the page in one language, or in English where that language lacks it. */
export const translate = (lang: Lang, key: Key, words?: Record<string, string>): string =>
  fill(MESSAGES[lang][key] || en[key], words);

export type Translate = (key: Key, words?: Record<string, string>) => string;

type I18n = {
  lang: Lang;
  dir: "ltr" | "rtl";
  setLang: (lang: Lang) => void;
  t: Translate;
};

const Context = createContext<I18n>({ lang: "en", dir: "ltr", setLang: () => {}, t: (key, words) => translate("en", key, words) });

export const useI18n = () => useContext(Context);

/** The languages the browser asks for, in the visitor's order. */
const asked = (): readonly string[] =>
  typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => pickLanguage(loadLanguage(), asked()));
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
    setLangState(next);
  }, []);

  const value = useMemo<I18n>(() => ({ lang, dir, setLang, t: (key, words) => translate(lang, key, words) }), [lang, dir, setLang]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/**
 * What marks a part of the page that is still written in English, so that a
 * browser reads it left to right and a screen reader pronounces it as English
 * whatever language the page is in.
 */
export const ENGLISH = { lang: "en", dir: "ltr" } as const;

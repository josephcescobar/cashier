// The languages the page can be read in: the twelve most spoken in the world,
// counting everyone who speaks each one. English is the page's own language:
// it is what a part not yet translated is shown in, and what the others are
// translated from.

export type Lang = "en" | "zh" | "hi" | "es" | "ar" | "fr" | "bn" | "pt" | "ru" | "id" | "ur" | "de";

export type Language = {
  code: Lang;
  /** The language's name in the language itself, as the list shows it. */
  name: string;
  /** Which way its writing runs. */
  dir: "ltr" | "rtl";
};

/** In the order the list shows them: by how many people speak each. */
export const LANGUAGES: Language[] = [
  { code: "en", name: "English", dir: "ltr" },
  { code: "zh", name: "中文", dir: "ltr" },
  { code: "hi", name: "हिन्दी", dir: "ltr" },
  { code: "es", name: "Español", dir: "ltr" },
  { code: "ar", name: "العربية", dir: "rtl" },
  { code: "fr", name: "Français", dir: "ltr" },
  { code: "bn", name: "বাংলা", dir: "ltr" },
  { code: "pt", name: "Português", dir: "ltr" },
  { code: "ru", name: "Русский", dir: "ltr" },
  { code: "id", name: "Bahasa Indonesia", dir: "ltr" },
  { code: "ur", name: "اردو", dir: "rtl" },
  { code: "de", name: "Deutsch", dir: "ltr" },
];

export const DEFAULT_LANGUAGE: Lang = "en";

export const languageOf = (code: Lang): Language => LANGUAGES.find((l) => l.code === code)!;

/** Codes a browser may still report for a language under an older name. */
const OLD_CODES: Record<string, Lang> = { in: "id", cmn: "zh" };

/**
 * The language a tag names, if it is one of ours. Only the language itself
 * counts, not the country or the script after it: "es-MX" and "es" are both
 * Spanish, "zh-TW" and "zh-Hans-CN" both Chinese, "pt-BR" Portuguese.
 */
export function languageFor(tag: string): Lang | null {
  const primary = tag.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  const code = OLD_CODES[primary] ?? primary;
  return LANGUAGES.some((l) => l.code === code) ? (code as Lang) : null;
}

/**
 * The language to open the page in. A choice the visitor made here before
 * comes first. Without one it is the first of the languages their browser
 * asks for, in the browser's order, that the page has: the browser's order is
 * the visitor's own, set on their device. Failing both, English.
 */
export function pickLanguage(chosen: string | null, preferred: readonly string[]): Lang {
  const kept = chosen === null ? null : languageFor(chosen);
  if (kept) return kept;
  for (const tag of preferred) {
    const lang = languageFor(tag);
    if (lang) return lang;
  }
  return DEFAULT_LANGUAGE;
}

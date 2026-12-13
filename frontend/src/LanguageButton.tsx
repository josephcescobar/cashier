import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

import { useI18n } from "./i18n";
import { LANGUAGES } from "./i18n/languages";

/**
 * The language button in the header: it shows the language the page is in and
 * opens the list of the twelve to choose from. Each is named in its own
 * language, so a visitor finds theirs whatever the page is in now.
 */
export function LanguageButton() {
  const { lang, setLang, t } = useI18n();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const menuId = useId();
  const current = LANGUAGES.find((l) => l.code === lang)!;

  const items = () => Array.from(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);

  // Opening puts the keyboard on the language in use. A press or a focus
  // anywhere else closes the list.
  useEffect(() => {
    if (!open) return;
    (items().find((b) => b.getAttribute("aria-checked") === "true") ?? items()[0])?.focus();
    const outside = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  const onKeys = (e: KeyboardEvent) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key];
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (to !== undefined) {
      e.preventDefault();
      all[(to + all.length) % all.length]?.focus();
    }
  };

  return (
    <div className="lang" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="lang-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`${t("language")}: ${current.name}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <svg className="lang-globe" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5" />
          <ellipse cx="10" cy="10" rx="3.2" ry="7.5" />
          <path d="M2.5 10h15M3.6 6.2h12.8M3.6 13.8h12.8" />
        </svg>
        <span className="lang-name">{current.name}</span>
        <span className="lang-code">{current.code.toUpperCase()}</span>
        <svg className="lang-caret" viewBox="0 0 10 6" width="10" height="6" aria-hidden="true">
          <path d="M1 1l4 4 4-4" />
        </svg>
      </button>
      {open && (
        <ul className="lang-list" id={menuId} ref={list} role="menu" aria-label={t("language")} onKeyDown={onKeys}>
          {LANGUAGES.map((l) => (
            <li key={l.code} role="none">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={l.code === lang}
                lang={l.code}
                onClick={() => {
                  setLang(l.code);
                  close();
                }}
              >
                <span>{l.name}</span>
                <svg className="lang-tick" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">
                  <path d="M2.5 7.5l3 3 6-7" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useApp } from "../app";
import { config, isDevnet } from "../env";
import { short } from "../format";
import { useI18n } from "../i18n";

// Small pieces every view uses.

export function Copy({ text, label }: { text: string; label?: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="link"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? t("copied") : (label ?? t("copy"))}
    </button>
  );
}

/** A long identifier, shortened, with the whole of it one click away. */
export function Ident({ value, keep = 8 }: { value: string; keep?: number }) {
  return (
    <span className="ident" title={value}>
      <code>{short(value, keep)}</code> <Copy text={value} />
    </span>
  );
}

export function TxLink({ hash }: { hash: string }) {
  if (isDevnet) return <code title={hash}>{short(hash, 6)}</code>;
  return (
    <a href={`https://${config.network}.cardanoscan.io/transaction/${hash}`} target="_blank" rel="noreferrer">
      <code>{short(hash, 6)}</code>
    </a>
  );
}

/** A small "i" beside a heading; its text shows on hover and on keyboard focus. */
export function Tip({ text }: { text: string }) {
  const id = useId();
  return (
    <span className="tip" tabIndex={0} aria-describedby={id}>
      <span className="tip-mark" aria-hidden="true">i</span>
      <span className="tip-text" role="tooltip" id={id}>
        {text}
      </span>
    </span>
  );
}

export type Intake = "open" | "paused" | "closed";

/** Whether a vault takes new claims: once its closing period has ended it takes none. */
export const intakeOf = (paused: boolean, closingEnds: number | null, now: number): Intake =>
  closingEnds !== null && now >= closingEnds ? "closed" : paused ? "paused" : "open";

/** Whether a vault is taking new claims, as a coloured mark. */
export function IntakeStatus({ intake }: { intake: Intake }) {
  const { t } = useI18n();
  return (
    <span className={`status status-${{ open: "on", paused: "paused", closed: "off" }[intake]}`} role="status">
      <span className="status-dot" aria-hidden="true" />
      {t(({ open: "intakeOpen", paused: "intakePaused", closed: "intakeClosed" } as const)[intake])}
    </span>
  );
}

/**
 * A box over the page that asks for one thing. Escape, the Close button and a
 * click outside the box all dismiss it.
 */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { lang, dir, t } = useI18n();
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  // The page re-renders every second; the box is set up once, when it opens.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);
  // Drawn at the top of the page, so no section it was opened from can clip or hide it.
  return createPortal(
    <div
      className="modal-back"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* The box is drawn outside the section that opened it, so it says itself which language it is in. */}
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={box} lang={lang} dir={dir}>
        <header className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="link" onClick={onClose}>
            {t("close")}
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/**
 * The heading of a second section inside a card, under a rule: the wallet's
 * card carries the section that is about that wallet (its vaults, its orders,
 * its delegated assets) this way.
 */
export function Part({ title, tip, aside }: { title: string; tip?: string; aside?: ReactNode }) {
  return (
    <div className="card-head card-part">
      <div className="card-title">
        <h2>{title}</h2>
        {tip && <Tip text={tip} />}
      </div>
      {aside && <div className="card-aside">{aside}</div>}
    </div>
  );
}

/**
 * A section of a page. A collapsible one shows only its heading until it is
 * opened; what is inside stays as it was left when it is closed again.
 */
export function Card({
  title,
  tip,
  aside,
  collapsible = false,
  defaultOpen = false,
  children,
}: {
  title?: string;
  /** A short explanation shown beside the title. */
  tip?: string;
  aside?: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  if (!collapsible) {
    return (
      <section className="card">
        {(title || aside) && (
          <header className="card-head">
            {title && (
              <div className="card-title">
                <h2>{title}</h2>
                {tip && <Tip text={tip} />}
              </div>
            )}
            {aside && <div className="card-aside">{aside}</div>}
          </header>
        )}
        {children}
      </section>
    );
  }
  const toggle = () => setOpen((o) => !o);
  return (
    <section className={open ? "card" : "card closed"}>
      <header className="card-head">
        <div className="card-title">
          <h2>
            <button type="button" className="card-title-button" onClick={toggle}>
              {title}
            </button>
          </h2>
          {tip && <Tip text={tip} />}
        </div>
        <div className="card-aside">
          {aside}
          <button type="button" className="collapse" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
            {open ? t("close") : t("open")}
            <span className="collapse-mark" aria-hidden="true" />
          </button>
        </div>
      </header>
      <div className="card-body" id={bodyId} hidden={!open}>
        {children}
      </div>
    </section>
  );
}

export function Field({
  label,
  tip,
  hint,
  problem,
  children,
}: {
  /** What is wrong with what was typed. Shown in place of the hint, so it is seen. */
  problem?: string | null;
  label: string;
  /** A short explanation shown beside the label. */
  tip?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span className="field-label">
        {label}
        {tip && <Tip text={tip} />}
      </span>
      {children}
      {problem ? (
        <span className="field-hint field-problem" role="alert">
          {problem}
        </span>
      ) : (
        hint && <span className="field-hint">{hint}</span>
      )}
    </label>
  );
}

/** A button that is disabled while any action is in flight. */
export function Action({
  children,
  onClick,
  disabled,
  kind = "primary",
  why,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  kind?: "primary" | "plain" | "danger";
  /** Shown beside a disabled button: what is missing. */
  why?: string | null;
}) {
  const { busy } = useApp();
  return (
    <span className="action">
      <button type="button" className={`button ${kind}`} disabled={disabled || busy !== null || Boolean(why)} onClick={onClick}>
        {children}
      </button>
      {why && <span className="why">{why}</span>}
    </span>
  );
}

/**
 * A two-way switch with a word on each side: `off` on the left, `on` on the
 * right. With `why` it cannot be flipped and says what is missing; with
 * `waits` it also holds still while another action is running.
 */
export function Switch({
  checked,
  onClick,
  off,
  on,
  label,
  why,
  waits,
}: {
  checked: boolean;
  onClick: () => void;
  off: string;
  on: string;
  /** What the switch turns on, for screen readers. */
  label: string;
  why?: string | null;
  waits?: boolean;
}) {
  const { busy } = useApp();
  return (
    <span className="action">
      <button
        type="button"
        className="switch"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={Boolean(why) || (waits === true && busy !== null)}
        onClick={onClick}
      >
        <span>{off}</span>
        <span className="switch-track" aria-hidden="true" />
        <span>{on}</span>
      </button>
      {why && <span className="why">{why}</span>}
    </span>
  );
}

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {note && <div className="stat-note">{note}</div>}
    </div>
  );
}

/** Whole, non-negative numbers only; anything else reads as null. */
export function whole(text: string): bigint | null {
  return /^\d+$/.test(text.trim()) ? BigInt(text.trim()) : null;
}

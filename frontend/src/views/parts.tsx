import { type ReactNode, useState } from "react";

import { useApp } from "../app";
import { config, isDevnet } from "../env";
import { short } from "../format";

// Small pieces every view uses.

export function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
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
      {done ? "Copied" : label}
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

export function Card({ title, aside, children }: { title?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {(title || aside) && (
        <header className="card-head">
          {title && <h2>{title}</h2>}
          {aside && <div className="card-aside">{aside}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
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

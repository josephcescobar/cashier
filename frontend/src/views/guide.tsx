import type { ReactNode } from "react";

import { Copy } from "./parts";

// What the guides on the Learn tab are built from.

/** A block of code or configuration, with a way to copy it. */
export function Code({ children, label }: { children: string; label?: string }) {
  return (
    <div className="code">
      <div className="code-head">
        <span>{label}</span>
        <Copy text={children} />
      </div>
      <pre>
        <code>{children}</code>
      </pre>
    </div>
  );
}

/** A reference table: a name in code, its type where it has one, and what it means. */
export function Reference({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="doc-table">
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A name as it is written in code or on a key. */
export const c = (text: string) => <code>{text}</code>;

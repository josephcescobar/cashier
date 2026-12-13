import { Fragment, type ReactNode } from "react";

// How a line of the page is put together from its words.

/** A line with its `{words}` filled in. A word nothing was given for is left as written. */
export const fill = (line: string, words?: Record<string, string | number>): string =>
  line.replace(/\{(\w+)\}/g, (whole, name: string) => (words?.[name] === undefined ? whole : String(words[name])));

/** What fills a `{name}`, or what wraps the words between `<name>` and `</name>`. */
export type Part = ReactNode | ((inner: ReactNode) => ReactNode);

/** The marks every line may use without saying what they are. */
const MARKS: Record<string, (inner: ReactNode) => ReactNode> = {
  b: (inner) => <strong>{inner}</strong>,
  code: (inner) => <code>{inner}</code>,
};

/**
 * A line that holds more than text. `{name}` is replaced by `parts.name`,
 * which can be anything that can be drawn. The words between `<name>` and
 * `</name>` are handed to `parts.name`, a function, which draws them inside
 * whatever it likes: a link, bold. A mark nothing was given for is left as
 * written, so a mistake in a translation shows instead of vanishing.
 */
export function richText(line: string, parts: Record<string, Part> = {}): ReactNode {
  const stack: { name: string | null; kids: ReactNode[] }[] = [{ name: null, kids: [] }];
  let n = 0;
  for (const token of line.split(/(<\/?\w+>|\{\w+\})/)) {
    if (token === "") continue;
    const top = stack[stack.length - 1]!;
    const open = /^<(\w+)>$/.exec(token)?.[1];
    const close = /^<\/(\w+)>$/.exec(token)?.[1];
    const slot = /^\{(\w+)\}$/.exec(token)?.[1];
    const wrap = close === undefined ? undefined : (parts[close] ?? MARKS[close]);
    if (open !== undefined && (typeof parts[open] === "function" || MARKS[open])) {
      stack.push({ name: open, kids: [] });
    } else if (close !== undefined && stack.length > 1 && top.name === close && typeof wrap === "function") {
      stack.pop();
      stack[stack.length - 1]!.kids.push(<Fragment key={n++}>{wrap(<>{top.kids}</>)}</Fragment>);
    } else if (slot !== undefined && parts[slot] !== undefined && typeof parts[slot] !== "function") {
      top.kids.push(<Fragment key={n++}>{parts[slot] as ReactNode}</Fragment>);
    } else {
      top.kids.push(token);
    }
  }
  // A mark that was opened and never closed: its words are kept, unwrapped.
  return <>{stack.flatMap((level) => level.kids)}</>;
}

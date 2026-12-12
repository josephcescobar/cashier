import { useCallback, useEffect, useRef, useState } from "react";

import { POLL_MS, RECHECK_MS } from "./env";
import { errorText } from "./format";

/**
 * Keep a reading of the chain on screen.
 *
 * `read` is asked now, every POLL_MS while the page is visible, and whenever
 * `reload` is called. Only the latest reading is shown. Each one goes through
 * `settle`, which is where a list is kept steady (see ./steady): it is given
 * what is on screen, the new reading and the keys the last reading left out,
 * and says what to show and which keys it held on to. When it held any, the
 * chain is read again RECHECK_MS later, so a real removal shows within
 * seconds and a short reading heals.
 *
 * `reload(true)` is for a reading made right after one of the page's own
 * transactions confirmed: it is taken as it comes, so what it leaves out goes
 * at once. `read` must keep its identity between renders (useCallback); a new
 * one is another thing to read, and clears what the last one showed. A null
 * `read` reads nothing, and `paused` holds the timer.
 */
export function useReading<T>(
  read: (() => Promise<T>) | null,
  settle: (shown: T | null, reading: T, missed: ReadonlySet<string>) => { next: T; held: Set<string> },
  paused = false,
): { shown: T | null; problem: string | null; reload: (sure?: boolean) => Promise<void> } {
  const [shown, setShown] = useState<T | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const turn = useRef(0);
  const onScreen = useRef<T | null>(null);
  const missed = useRef(new Set<string>());
  const recheck = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The latest `settle`, so that it need not keep its identity.
  const settling = useRef(settle);
  settling.current = settle;

  const reload = useCallback(
    async (sure = false) => {
      if (read === null) return;
      const mine = ++turn.current;
      try {
        const reading = await read();
        if (mine !== turn.current) return;
        const { next, held } = settling.current(sure ? null : onScreen.current, reading, missed.current);
        missed.current = held;
        onScreen.current = next;
        setShown(next);
        setProblem(null);
        if (recheck.current !== null) clearTimeout(recheck.current);
        recheck.current = held.size > 0 ? setTimeout(() => void reload(), RECHECK_MS) : null;
      } catch (e) {
        if (mine === turn.current) setProblem(errorText(e));
      }
    },
    [read],
  );

  // Another thing to read: what the last one showed is not shown under its name.
  useEffect(() => {
    onScreen.current = null;
    missed.current = new Set();
    setShown(null);
  }, [read]);

  useEffect(() => {
    if (paused) return;
    void reload();
    const timer = setInterval(() => {
      if (!document.hidden) void reload();
    }, POLL_MS);
    return () => {
      clearInterval(timer);
      if (recheck.current !== null) clearTimeout(recheck.current);
      recheck.current = null;
    };
  }, [reload, paused]);

  return { shown, problem, reload };
}

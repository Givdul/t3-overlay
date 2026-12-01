import { useEffect, useState } from "react";

// T3's question card shows one question at a time. Picking an option on a single-select question
// moves on by itself a moment later, so the reader sees the choice land before the next question.

/** T3's delay between a single-select pick and the next question. */
const AUTO_ADVANCE_MS = 200;

export interface QuestionStep {
  /** The active question, kept inside the list when it shrinks. */
  index: number;
  /** Moves now and drops any pending auto-advance. */
  go(next: number): void;
  /** Moves after T3's auto-advance delay; a later `go` or unmount cancels it. */
  advanceSoon(next: number): void;
}

export function useQuestionStep(count: number): QuestionStep {
  const [active, setActive] = useState(0);
  const [queued, setQueued] = useState<number | null>(null);

  useEffect(() => {
    if (queued === null) return;

    const timer = window.setTimeout(() => {
      setQueued(null);
      setActive(queued);
    }, AUTO_ADVANCE_MS);

    return () => window.clearTimeout(timer);
  }, [queued]);

  return {
    index: Math.min(active, Math.max(count - 1, 0)),
    go(next) {
      setQueued(null);
      setActive(next);
    },
    advanceSoon: setQueued,
  };
}

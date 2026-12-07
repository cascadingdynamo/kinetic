/**
 * The order the kit's questions are shown in (`confirm.tsx`): one at a time, a second one waiting
 * for the first, except a question asked while a shown question's action runs. That one is shown
 * at once, over the busy question, never queued behind it: the busy question is waiting for its
 * action, so a question the action waits on (a setting guard's question inside Reset All) would
 * wait for ever, the dialog's buttons off and the window's close held (Task 21 review). Each
 * level of nesting is its own line (`depth`): 0 for the page's questions, 1 for one asked inside
 * an action of a depth-0 question, and so on; questions on one line still take turns. The depth
 * comes from the asking question's own (its action says it runs at its depth), not from how many
 * actions run: two at one depth (a question's action and an earlier one still settling) put the
 * next question one over them, not two.
 *
 * Plain logic with no DOM, so it is unit-tested; the dialog's host for each depth is
 * `confirm.tsx`'s.
 */
export interface QuestionQueue {
  /** Runs `show` (shows one question and resolves once it has closed) in its turn, at the depth
      the current actions put it: one over the deepest question whose action is running. */
  enqueue<T>(show: (depth: number) => Promise<T>): Promise<T>;
  /** Runs the action of the question shown at `depth`: questions asked until it settles are shown
      over it, at `depth + 1`. */
  duringAction<T>(depth: number, action: () => Promise<T>): Promise<T>;
}

export function createQuestionQueue(): QuestionQueue {
  /** Per depth, how many actions of questions shown there are running now. */
  const running: number[] = [];
  /** Per depth, the end of the last question queued on it. */
  const lines: Promise<unknown>[] = [];
  /** One over the deepest question whose action runs; 0 when none does. */
  const nextDepth = (): number => {
    for (let d = running.length - 1; d >= 0; d--) if ((running[d] ?? 0) > 0) return d + 1;
    return 0;
  };
  return {
    enqueue(show) {
      const depth = nextDepth();
      const mine = (lines[depth] ?? Promise.resolve()).then(() => show(depth));
      lines[depth] = mine.catch(() => {});
      return mine;
    },
    async duringAction(depth, action) {
      running[depth] = (running[depth] ?? 0) + 1;
      try {
        return await action();
      } finally {
        running[depth] = (running[depth] ?? 1) - 1;
      }
    },
  };
}

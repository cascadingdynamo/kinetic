/**
 * The order the kit's questions are shown in (`confirm.tsx`): one at a time, a second one waiting
 * for the first, except a question asked while a shown question's action runs. That one is shown
 * at once, over the busy question, never queued behind it: the busy question is waiting for its
 * action, so a question the action waits on (a setting guard's question inside Reset All) would
 * wait for ever, the dialog's buttons off and the window's close held (Task 21 review). Each
 * level of nesting is its own line (`depth`): 0 for the page's questions, 1 for one asked inside
 * an action of a depth-0 question, and so on; questions on one line still take turns.
 *
 * Plain logic with no DOM, so it is unit-tested; the dialog's host for each depth is
 * `confirm.tsx`'s.
 */
export interface QuestionQueue {
  /** Runs `show` (shows one question and resolves once it has closed) in its turn, at the depth
      the current actions put it. */
  enqueue<T>(show: (depth: number) => Promise<T>): Promise<T>;
  /** Runs a shown question's action: questions asked until it settles are shown over it. */
  duringAction<T>(action: () => Promise<T>): Promise<T>;
}

export function createQuestionQueue(): QuestionQueue {
  /** How many shown questions' actions are running now. */
  let running = 0;
  /** Per depth, the end of the last question queued on it. */
  const lines: Promise<unknown>[] = [];
  return {
    enqueue(show) {
      const depth = running;
      const mine = (lines[depth] ?? Promise.resolve()).then(() => show(depth));
      lines[depth] = mine.catch(() => {});
      return mine;
    },
    async duringAction(action) {
      running++;
      try {
        return await action();
      } finally {
        running--;
      }
    },
  };
}

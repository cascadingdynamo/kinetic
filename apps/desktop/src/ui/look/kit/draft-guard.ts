/**
 * A typed field's draft against a newer value (#663). The field remembers the value it showed when
 * its draft began (`begin`, on the first keystroke). At a commit that would write, `mayWrite`
 * compares it with the value now: when someone else changed it meanwhile, nothing is written, the
 * field keeps the draft and `watch.stale` gets the newer value's text for the row's mark; that value
 * becomes the base, so the next commit (Enter again) writes the person's value knowingly. `end`
 * (the draft was written or dropped: Esc takes the newer value) clears the mark.
 *
 * Opt-in: a field without a `watch` never holds (the Preview's frame readout, whose value moves
 * while it plays). The Inspector's typed fields all pass one (a guard test,
 * `draft-guard.test.ts`). A person is never refused: this only makes an overwrite a seen one.
 */
import { useRef } from "react";

/** What a field tells its row about a draft. */
export interface DraftWatch {
  /** A draft began (the row may note when, to say who changed the value since). */
  began?(): void;
  /** The value changed since the draft began: its text, for the row's mark; null: the mark goes. */
  stale(newer: string | null): void;
}

export interface DraftGuard<V> {
  /** A keystroke: the first of a draft remembers `shown`. */
  begin(shown: V): void;
  /** A commit that would write: true to write; false holds it (`newer` is told to the watch). */
  mayWrite(now: V, newer: () => string): boolean;
  /** The draft was written or dropped. */
  end(): void;
}

export function draftGuard<V>(watch: () => DraftWatch | undefined): DraftGuard<V> {
  let base: { v: V } | null = null;
  let marked = false;
  return {
    begin(shown) {
      if (base !== null || watch() === undefined) return;
      base = { v: shown };
      watch()?.began?.();
    },
    mayWrite(now, newer) {
      const w = watch();
      if (w === undefined || base === null || Object.is(base.v, now)) return true;
      base = { v: now };
      marked = true;
      w.stale(newer());
      return false;
    },
    end() {
      base = null;
      if (!marked) return;
      marked = false;
      watch()?.stale(null);
    },
  };
}

/** `draftGuard` made once per field, calling the field's latest `watch`. */
export function useDraftGuard<V>(watch: DraftWatch | undefined): DraftGuard<V> {
  const latest = useRef(watch);
  latest.current = watch;
  const guard = useRef<DraftGuard<V> | null>(null);
  guard.current ??= draftGuard<V>(() => latest.current);
  return guard.current;
}

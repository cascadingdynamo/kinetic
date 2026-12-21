/**
 * A typed field's draft against a write made meanwhile (#663). The field notes when its draft
 * began (`begin`, on the first keystroke). At a commit that would write, `mayWrite` asks the row's
 * watch whether someone wrote this value since: when so, nothing is written, the field keeps the
 * draft and `watch.stale` gets the newer value's text for the row's mark; the hold restarts the
 * count, so Enter again writes the person's value knowingly. Once marked, leaving the field (a
 * blur, Tab, a click away) writes nothing: the draft stays held until Enter, Esc or a selection
 * change. `end` (the draft was
 * written or dropped: Esc takes the newer value) clears the mark. Staleness is a write to the value,
 * never a change of what the field shows: an animated value moves with the playhead, and a commit
 * then keys it at the playhead as before.
 *
 * A held draft belongs to what the field edited: when the field edits other clips (`retarget`,
 * the selection changed) and has no focus, the draft and its mark go.
 *
 * Opt-in: a field without a `watch` never holds (the Preview's frame readout). The Inspector's
 * typed fields all pass one (a guard test, `draft-guard.test.ts`). A person is never refused: this
 * only makes an overwrite a seen one.
 */
import { type RefObject, useEffect, useRef } from "react";

/** What a field tells its row about a draft, and asks it. */
export interface DraftWatch {
  /** What the field edits (the row's clips and value), as one string; a change drops a held draft. */
  target?: string;
  /** A draft began, or a held one was shown: the row notes when, for `written`. */
  began?(): void;
  /** Someone wrote this value since `began`. */
  written(): boolean;
  /** Someone wrote it: the newer value's text, for the row's mark; null: the mark goes. */
  stale(newer: string | null): void;
}

export interface DraftGuard {
  /** A keystroke: the first of a draft notes the start. */
  begin(): void;
  /** A commit that would write: true to write; false holds it (`newer` is told to the watch).
      `leaving` (a blur, Tab, click away): once held and marked, only an explicit commit (Enter)
      writes, so leaving keeps the draft held. */
  mayWrite(newer: () => string, leaving?: boolean): boolean;
  /** The draft was written or dropped. */
  end(): void;
  /** The field now edits `target`: true when its held draft must go (it has no focus). */
  retarget(target: string | undefined, focused: boolean): boolean;
}

export function draftGuard(watch: () => DraftWatch | undefined): DraftGuard {
  let started = false;
  let marked = false;
  let target = watch()?.target;
  const end = () => {
    started = false;
    if (!marked) return;
    marked = false;
    watch()?.stale(null);
  };
  return {
    begin() {
      if (started || watch() === undefined) return;
      started = true;
      watch()?.began?.();
    },
    mayWrite(newer, leaving = false) {
      const w = watch();
      if (w === undefined || !started) return true;
      if (!w.written()) return !(leaving && marked);
      marked = true;
      w.stale(newer());
      w.began?.();
      return false;
    },
    end,
    retarget(next, focused) {
      if (next === target) return false;
      target = next;
      if (focused || !started) return false;
      end();
      return true;
    },
  };
}

/**
 * `draftGuard` made once per field, calling the field's latest `watch`. When the watch's target
 * changes while `el` (the field's input or row) has no focus, the held draft goes: `drop` clears
 * the field's own draft state.
 */
export function useDraftGuard(
  watch: DraftWatch | undefined,
  drop: () => void,
  el: RefObject<HTMLElement | null>,
): DraftGuard {
  const latest = useRef(watch);
  latest.current = watch;
  const guard = useRef<DraftGuard | null>(null);
  guard.current ??= draftGuard(() => latest.current);
  const target = watch?.target;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when what the field edits changes
  useEffect(() => {
    const e = el.current;
    const active = e?.ownerDocument.activeElement ?? null;
    if (guard.current?.retarget(target, active !== null && e?.contains(active) === true)) drop();
  }, [target]);
  return guard.current;
}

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
 * A draft belongs to what the field edited when it was typed. Many surfaces (the Timeline, its
 * ruler, the Preview's handles, buttons that keep Space for playback) cancel their press, so the
 * browser never takes the focus off the field and no blur commits. So while a draft is open a press
 * anywhere outside the field takes the focus off first, before the surface hears the press: the
 * field's own blur commits to the clips and at the frame it was typed for. A selection changed
 * without a press (a command) does the same first (`leaveDrafts`, `ui/selection.ts`). What is
 * left when the field edits other clips (`retarget`: a held draft, or its clip is gone) is dropped,
 * unless the person is typing and only some of the clips went (`DraftWatch.keeps`). A held draft
 * that a selection change drops is told to the watch (`dropped`), so the person hears of it.
 *
 * Opt-in: a field without a `watch` never holds (the Preview's frame readout). The Inspector's
 * typed fields all pass one (a guard test, `draft-guard.test.ts`). A person is never refused: this
 * only makes an overwrite a seen one.
 */
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";

/** What a field tells its row about a draft, and asks it. */
export interface DraftWatch {
  /** What the field edits (the row's clips and value), as one string; a change drops a held draft. */
  target?: string;
  /** A draft typed for `target` may go on in this field: it edits no clip the draft wasn't for. */
  keeps?(target: string): boolean;
  /** A draft began, or a held one was shown: the row notes when, for `written`. */
  began?(): void;
  /** Someone wrote this value since `began`. */
  written(): boolean;
  /** Someone wrote it: the newer value's text, for the row's mark; null: the mark goes. */
  stale(newer: string | null): void;
  /** Other clips are being selected, so the held draft goes unwritten: its text, and the value's. */
  dropped?(typed: string, newer: string): void;
}

export interface DraftGuard {
  /** A keystroke: the first of a draft notes the start. */
  begin(): void;
  /** A commit that would write: true to write; false holds it (`newer` is told to the watch).
      `leaving` (a blur, Tab, click away): once held and marked, only an explicit commit (Enter)
      writes, so leaving keeps the draft held. */
  mayWrite(newer: () => string, leaving?: boolean): boolean;
  /** The draft is held over a newer value (`mayWrite` refused it). */
  held(): boolean;
  /** The draft was written or dropped. */
  end(): void;
  /** The field now edits `target`: true when its draft must go (always without the focus). */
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
    held: () => marked,
    end,
    retarget(next, focused) {
      if (next === target) return false;
      const was = target;
      target = next;
      if (!started) return false;
      if (focused && was !== undefined && watch()?.keeps?.(was)) return false;
      end();
      return true;
    },
  };
}

/** The fields with an open draft: each leaves its field, and says when its draft stays held. */
const open = new Set<() => void>();

/** Commits every open draft, as leaving its field does: before the selection changes, which drops
    what stays held. */
export function leaveDrafts(): void {
  for (const leave of [...open]) leave();
}

/** `draftGuard` for the field in `el`, which a press outside it leaves while a draft is open. */
function fieldGuard(
  watch: () => DraftWatch | undefined,
  el: RefObject<HTMLElement | null>,
  texts: () => readonly [typed: string, newer: string],
): DraftGuard {
  const guard = draftGuard(watch);
  let stop: (() => void) | undefined;
  const leave = () => {
    const active = el.current?.ownerDocument.activeElement;
    if (active && el.current?.contains(active)) (active as HTMLElement).blur();
  };
  const leaveForGood = () => {
    leave();
    if (guard.held()) watch()?.dropped?.(...texts());
  };
  return {
    ...guard,
    begin() {
      guard.begin();
      const doc = el.current?.ownerDocument;
      if (stop || !doc || watch() === undefined) return;
      const press = (e: Event) => {
        if (el.current?.contains(e.target as Node)) return;
        leave();
        // drawn now: the surface pressed reads the document and handlers of its last render
        flushSync(() => {});
      };
      doc.addEventListener("pointerdown", press, true);
      open.add(leaveForGood);
      stop = () => {
        doc.removeEventListener("pointerdown", press, true);
        open.delete(leaveForGood);
        stop = undefined;
      };
    },
    end() {
      guard.end();
      stop?.();
    },
  };
}

/**
 * `draftGuard` made once per field, calling the field's latest `watch`. `el` is the field with its
 * own controls: a press inside it never ends typing. When the watch's target changes, a draft that
 * wasn't typed for it goes: `drop` clears the field's own draft state. `texts` gives the draft and
 * the value it would replace, as the field shows them now.
 */
export function useDraftGuard(
  watch: DraftWatch | undefined,
  drop: () => void,
  el: RefObject<HTMLElement | null>,
  texts: () => readonly [typed: string, newer: string],
): DraftGuard {
  const latest = useRef(watch);
  latest.current = watch;
  const latestTexts = useRef(texts);
  latestTexts.current = texts;
  const guard = useRef<DraftGuard | null>(null);
  guard.current ??= fieldGuard(
    () => latest.current,
    el,
    () => latestTexts.current(),
  );
  const target = watch?.target;
  // before the next input event: no key or blur may reach the new target with the old draft
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when what the field edits changes
  useLayoutEffect(() => {
    const e = el.current;
    const active = e?.ownerDocument.activeElement ?? null;
    if (!guard.current?.retarget(target, active !== null && e?.contains(active) === true)) return;
    guard.current.end();
    drop();
  }, [target]);
  useEffect(() => () => guard.current?.end(), []);
  return guard.current;
}

/**
 * InlineNumber: a number edited in place, in one of two forms.
 *
 * The readout (no `name`): a number that reads as plain text and turns into an editor in place.
 * At rest it is the number alone (no box, no border), in tabular figures inside a box held for
 * the widest value, so the text beside it never moves. Its tooltip says how to edit; a single
 * click shows that tooltip at once and changes nothing else. It is a button: double-click, Enter
 * or Space with keyboard focus, a screen reader's click, or `edit()` through `ref` (a command's
 * shortcut) open the editor: the same box, baseline and right edge, the ring drawn outside it,
 * the number selected. `edit({ cue: true })` (a command opened it, so the eye may be elsewhere)
 * fades the ring in once, opacity only, over `--k-dur`; with reduced motion that is 0 and the
 * ring simply appears. A click or key on the field never cues. Enter commits (parsed and clamped
 * by `parse`); text that is not a value is shown in place (a red ring and an error tip,
 * announced) and the editor stays open. Esc or a click away restores the value. An entry longer than the box grows to the left as an overlay.
 * Closing gives the focus back to where it was when the editor opened, reached as it was then
 * (mouse or keyboard). A mouse press never takes the focus, so Space after a click still goes to
 * the app. Use it for a value that is mostly read and sometimes typed (the Preview's frame
 * number).
 *
 * The field (with `name`, look page option D): the Inspector's number field. The name before a
 * quiet value box (no border at rest, a border on hover, the accent border while typing) and a
 * unit slot of fixed width. With `scrub`, dragging the name changes the value (ew-resize cursor),
 * and so does dragging the box once the pointer has moved BOX_SCRUB_PX; a click on the box that
 * does not move starts typing. Shift scrubs and steps ten times as fast, Ctrl a tenth (not Alt,
 * which Linux desktops take for moving the window). A scrub is one gesture (`onGestureStart`,
 * live `onCommit`s, `onGestureEnd(true)` on release); Esc, a lost pointer or the field going away
 * cancel it: the start value is committed again and it ends with `onGestureEnd(false)`. The box is a spin button (named by
 * the name shown): Tab focuses it with the value selected, so typing replaces it; arrows step;
 * Enter keeps what was typed, Esc puts the value back; a click away keeps a valid entry. After
 * a click opened it, Enter and Esc give the focus back to where it was. `mixed` shows a dash
 * (several values): typing sets them all; an arrow or a scrub moves each by the same amount
 * (`onCommit`'s `by`), and the dash stays while it scrubs. `disabled` dims it and takes it out of the Tab order.
 *
 * Both forms hold their width for `chars` characters (default: the widest of min and max at the
 * field's decimals), so no value moves anything. For a settings-style form field, use
 * NumberField.
 */

import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  type RefObject,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { t } from "../../../shared/strings/index.js";
import { cueEnd, cueMs } from "./cue.js";
import { type DraftWatch, useDraftGuard } from "./draft-guard.js";
import { errorTip } from "./error-tip.js";
import { focusModality, giveFocusBack, type Modality } from "./focus-modality.js";
import { hostDocument, isHTMLElement } from "./host-window.js";
import { idList } from "./ids.js";
import { endHeldKeystrokes } from "./keystroke.js";
import { MIXED_MARK } from "./mixed.js";
import { clampNumber, parseNumber } from "./NumberField.js";
import {
  BOX_SCRUB_PX,
  decimalsOf,
  distanceScrub,
  fieldKeyStep,
  fieldKeyValue,
  formatNumber,
  reservedChars,
  roundTo,
  startScrub,
  wireScrub,
} from "./number-scrub.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";
import { useIsCut } from "./use-is-cut.js";

/** How a value was entered: typed, a key step or a scrub's move (`onCommit`). */
export type CommitVia = "typed" | "step" | "scrub";

export interface InlineNumberHandle {
  /** Opens the editor (as a double-click would); open already, selects all again. `cue`: the
      ring fades in once, for an editor a command opened. */
  edit(opts?: { cue?: boolean }): void;
}

interface SharedProps {
  value: number;
  min?: number | undefined;
  max?: number | undefined;
  /** Reads typed text; undefined means "not a value". Default: a number. Clamped to min..max
      and rounded to `decimals` after. */
  parse?: (text: string) => number | undefined;
  /** A new value was entered (only called when it differs; a mixed field always calls it), and
      how: typed (Enter, a click away), a key step (arrows, Page Up/Down, Home, End) or a scrub's
      move. An owner that merges a run of steps into one change tells them apart by `via`. On a
      mixed field an arrow step or a scrub also gives `by`, how far it moved them: the step or the
      scrub's distance, unclamped and measured from none of the values (a dash has no one value
      to step from), so the owner moves each of its values by that much and keeps each in
      min..max itself; `value` is then the first value moved, for show only. */
  onCommit: (value: number, via: CommitVia, by?: number) => void;
  /** The editor opened (or closed): a player pauses here, a layout can make room. */
  onEditingChange?: (editing: boolean) => void;
  /** Shown when the typed text is not a value: what is wrong, and what to type. */
  error: { what: Text<"errorWhat">; fix: Text<"errorFix"> };
  /** Characters to hold room for; default: the widest of min and max at `decimals`. */
  chars?: number;
  /** Places after the point, shown (and kept, unless `keep` says otherwise). Default: the
      readout shows the value as it is; a field uses the decimals of `step`. */
  decimals?: number;
  /** Placement only. */
  className?: string;
  ref?: Ref<InlineNumberHandle>;
}

/** The readout form: the number alone, a button that opens an editor. */
export interface InlineNumberReadoutProps extends SharedProps {
  name?: undefined;
  /** The readout's accessible name, holding the number as shown ("Frame 124"). */
  valueLabel: Text<"aria">;
  /** The editor's accessible name ("Go to Frame"). */
  label: Text<"aria">;
  /** The tooltip: how to edit ("Double-click to edit"). */
  hint: Text<"tooltip">;
  /** The shortcut that opens the editor, shown in the tooltip ("G", "Ctrl+G") and given to
   * assistive tech as aria-keyshortcuts. */
  shortcut?: string | undefined;
  /** How the value is written, at rest and as the editor's starting text. Default: the number
      (at `decimals`, when given). The widest of `format(min)` and `format(max)` is the room held. */
  format?: (value: number) => string;
}

/** The field form: a name, a quiet value box and a unit (an Inspector row). */
interface FieldBaseProps extends SharedProps {
  /** The name shown before the box, and the field's accessible name; the scrub handle. Cut with
      an ellipsis at its fixed width, its whole words then its tooltip. */
  name: Text<"label">;
  /** Shown after the value in a slot of fixed width ("px", "%", "°"), cut with an ellipsis (its
      words then its tooltip); read after the value. */
  unit?: Text<"label"> | undefined;
  /** No name column: the name is only the accessible name (a number inside another control,
      such as a colour field's alpha). Scrub then starts from the box. */
  compact?: boolean;
  /** What an arrow press or SCRUB_PX_PER_STEP pixels of scrub add. Default 1. */
  step?: number;
  /** Dimmed, out of the Tab order, no scrub. */
  disabled?: boolean;
  /** Places a typed value keeps (default `decimals`): a field that shows whole numbers can
      still take 12.5, which it then shows as typed (display rounding only). */
  keep?: number;
  /** What the value is (a prop's description): the name's tooltip, and the box's description. */
  description?: Text<"tooltip">;
  /** How the value is written at rest and as typing's starting text (a time in the user's
      format, as the readout's `format`); also its accessible value. `parse` reads it back. */
  format?: (value: number) => string;
  /** Pending input, or null whenever the field goes back to showing its value. */
  onDraftChange?: (text: string | null) => void;
  /** A typed entry over a value someone else changed while it was typed is held, not written
      (`draft-guard.ts`): Enter again writes it, Esc takes the newer value. None: never held. */
  watch?: DraftWatch;
  /** Reserve the target at press instead of first movement. A click then ends the gesture with false. */
  gestureStart?: "press" | "move";
  /** One gesture through `onGestureEnd`. The owner can cancel it before another edit. */
  onGestureStart?: (cancel: () => void) => void;
}

/** How a scrub ends: kept (true), or cancelled (false: Esc, a lost pointer, the field going
    away). On false an owner that keeps history drops the gesture; the field has already
    committed the start value again, unless it was mixed (see the mixed variant). */
type GestureEnd = (committed: boolean) => void;

/** A field that scrubs and may show several values: it must hear how a scrub ended. */
interface MixedScrubProps extends FieldBaseProps {
  scrub: boolean;
  /** Several values (a multi-selection): shows the mixed mark; typing sets them all. */
  mixed: boolean;
  /** Required here: on a mixed field, `false` means the caller must put every clip's own value
      back itself (the field can't: it committed one value to all of them while scrubbing). */
  onGestureEnd: GestureEnd;
}
/** A field that scrubs but is never mixed. */
interface ScrubProps extends FieldBaseProps {
  /** Drag the name (or the box, once moved) to change the value. */
  scrub?: boolean;
  mixed?: false;
  onGestureEnd?: GestureEnd;
}
/** A field that never scrubs, mixed or not. */
interface NoScrubProps extends FieldBaseProps {
  scrub?: false;
  mixed?: boolean;
  onGestureEnd?: GestureEnd;
}

export type InlineNumberFieldProps = MixedScrubProps | ScrubProps | NoScrubProps;

export type InlineNumberProps = InlineNumberReadoutProps | InlineNumberFieldProps;

/** The mark a field shows for several different values (a symbol, not words). */
/** The room a field with an open range holds: -1234.56. */
const FIELD_OPEN_CHARS = 8;

/** What `text` means as a value in min..max: read by `parse` (default: a number), then clamped
 * and, given `decimals`, rounded; undefined when it is not a value. */
export function readEntry(
  text: string,
  min: number,
  max: number,
  parse?: (text: string) => number | undefined,
  decimals?: number,
): number | undefined {
  const read = parse ? parse(text) : parseNumber(text);
  if (read === undefined) return undefined;
  const n = clampNumber(read, min, max);
  return decimals === undefined ? n : clampNumber(roundTo(n, decimals), min, max);
}

/**
 * The field's one way to `onCommit`, saying how the value came (`via`) and, on a mixed field's
 * step or scrub, how far it moved them (`by`). A typed value or a key
 * step commits only when it differs from the value (a mixed field always: it sets them all); a
 * scrub's move always (the scrub reports only changes, and a cancel puts the start value back
 * through it). `now` reads the field's props at each call. A typed value that would write asks
 * `hold` first (the draft guard): true holds it, and `typed` answers false.
 */
export function fieldCommits(
  now: () => {
    value: number;
    mixed: boolean;
    onCommit: (value: number, via: CommitVia, by?: number) => void;
  },
  hold: () => boolean = () => false,
): {
  typed: (n: number) => boolean;
  step: (n: number, by?: number) => void;
  scrub: (n: number, by?: number) => void;
} {
  const keyed = (via: CommitVia, n: number, by?: number) => {
    const f = now();
    if (n !== f.value || f.mixed) f.onCommit(n, via, ...(by === undefined ? [] : [by]));
  };
  return {
    typed: (n) => {
      const f = now();
      if ((n !== f.value || f.mixed) && hold()) return false;
      keyed("typed", n);
      return true;
    },
    step: (n, by) => keyed("step", n, by),
    scrub: (n, by) => now().onCommit(n, "scrub", ...(by === undefined ? [] : [by])),
  };
}

/** Where the focus goes back to once typing ends (Enter, Esc), or null: it stays in the field. */
type TypingBack = { el: Element | null; how: Modality | undefined } | null;

/**
 * Where typing that `edit()` (a command) opens gives the focus back: where the focus was, noted
 * only when it came from somewhere else. Already in the field (`active` is the field's input),
 * what was noted before stays (`was`: a click's origin, or null when the keyboard put it there,
 * so it stays in the field); noting the input itself would make Enter blur it.
 */
export function typingBack(was: TypingBack, active: Element | null, field: Element | null) {
  return active !== null && active === field ? was : { el: active, how: focusModality(active) };
}

/** Calls `onEditingChange(false)` if the editor is still open when the component goes away (the
    panel closed): the owner still hears that editing ended. */
function useEndOnUnmount(open: RefObject<boolean>, onEditingChange?: (editing: boolean) => void) {
  const latest = useRef(onEditingChange);
  latest.current = onEditingChange;
  useEffect(
    () => () => {
      if (open.current) latest.current?.(false);
    },
    [open],
  );
}

export function InlineNumber(props: InlineNumberProps) {
  return props.name === undefined ? (
    <InlineNumberReadout {...props} />
  ) : (
    <InlineNumberField {...props} />
  );
}

function InlineNumberReadout({
  value,
  min = -Infinity,
  max = Infinity,
  parse,
  format,
  onCommit,
  onEditingChange,
  valueLabel,
  label,
  hint,
  shortcut,
  error,
  chars,
  decimals,
  className,
  ref,
}: InlineNumberReadoutProps) {
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /** Where the focus was when the editor opened; it goes back there on close. */
  const back = useRef<{ el: Element | null; how: Modality | undefined }>({
    el: null,
    how: undefined,
  });
  const refocus = useRef<{ el: Element | null; how: Modality | undefined } | null>(null);
  const open = useRef(false);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  const shown = format ? format(value) : formatNumber(value, decimals);
  const [cue, setCue] = useState(false);
  const cueCancel = useRef<(() => void) | undefined>(undefined);

  const stopCue = () => {
    cueCancel.current?.();
    cueCancel.current = undefined;
    setCue(false);
  };
  const begin = ({ cue: cued = false }: { cue?: boolean } = {}) => {
    if (open.current) {
      input.current?.focus();
      input.current?.select();
      return;
    }
    open.current = true;
    // The key that opened it (G, Enter) ends here: a held one's repeats type nothing into it.
    endHeldKeystrokes();
    // The cue lasts one fade of the ring (the box's ::after) and ends with it (`cueEnd`). Under
    // reduced motion the fade is 0: no cue.
    if (cued && cueMs() > 0 && box.current) {
      setCue(true);
      cueCancel.current = cueEnd(box.current, cueMs(), stopCue);
    }
    // And how it got there: a control reached with the mouse gets it back as such (Space plays).
    const active = hostDocument(box.current).activeElement;
    back.current = { el: active, how: focusModality(active) };
    setText(shown);
    setInvalid(false);
    setEditing(true);
    onEditingChange?.(true);
  };
  const end = (giveBack: boolean) => {
    if (!open.current) return;
    open.current = false;
    stopCue();
    setEditing(false);
    setInvalid(false);
    onEditingChange?.(false);
    const to = back.current;
    back.current = { el: null, how: undefined };
    // After the editor is gone and the readout shows again (see the effect below).
    refocus.current = giveBack ? to : null;
    if (giveBack && !(isHTMLElement(to.el) && to.el !== to.el.ownerDocument.body))
      input.current?.blur();
  };
  const commit = () => {
    if (text.trim() === "") return end(true);
    const n = readEntry(text, min, max, parse, decimals);
    if (n === undefined) {
      stopCue();
      return setInvalid(true);
    }
    if (n !== value) onCommit(n, "typed");
    end(true);
  };

  useImperativeHandle(ref, () => ({ edit: (opts) => begin(opts) }));

  useLayoutEffect(() => {
    if (!editing) {
      const to = refocus.current;
      refocus.current = null;
      if (to) giveFocusBack(to.el, to.how);
      return;
    }
    input.current?.focus();
    input.current?.select();
  }, [editing]);

  useEndOnUnmount(open, onEditingChange);

  useEffect(() => () => cueCancel.current?.(), []);

  const reserve = chars ?? reservedChars(min, max, value, decimals, undefined, format);
  const style = {
    "--k-inline-num-ch": reserve,
    "--k-inline-num-len": Math.max(reserve, text.length + 1),
  } as CSSProperties;

  return (
    <span
      ref={box}
      className={`k-inline-num${editing ? " k-inline-num--editing" : ""}${editing && cue ? " k-inline-num--cue" : ""}${className ? ` ${className}` : ""}`}
      style={style}
    >
      <Tooltip title={hint} shortcut={shortcut} showOnClick disabled={editing}>
        <button
          type="button"
          className="k-inline-num-value"
          tabIndex={editing ? -1 : 0}
          aria-label={valueLabel}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            // Enter, Space or a screen reader's click (detail 0) opens it; a mouse click only shows the tip.
            if (e.detail === 0) begin();
          }}
          onDoubleClick={() => begin()}
          onKeyDown={(e) => {
            // Enter opens it on the press itself, as Enter in the editor commits on the press. A
            // held key's repeats do nothing, so holding Enter never opens and then commits.
            if (e.key === "Enter" && !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)) {
              e.preventDefault();
              if (!e.repeat) begin();
            }
          }}
        >
          {shown}
        </button>
      </Tooltip>
      {editing && (
        <input
          ref={input}
          className="k-inline-num-input"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          aria-label={label}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={invalid ? `${id}-error` : undefined}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setInvalid(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (!e.repeat) commit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              end(true);
            }
          }}
          onBlur={() => end(false)}
        />
      )}
      {errorTip(`${id}-error`, box, editing && invalid ? error : null)}
    </span>
  );
}

/** Keys that move the caret once something is typed, and step or jump the value before. */
const CARET_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

function InlineNumberField(props: InlineNumberFieldProps) {
  const {
    value,
    min = -Infinity,
    max = Infinity,
    parse,
    onCommit,
    onEditingChange,
    error,
    chars,
    decimals: decimalsProp,
    className,
    ref,
    name,
    unit,
    step = 1,
    scrub = false,
    disabled = false,
    compact = false,
    mixed = false,
    onDraftChange,
    watch,
    gestureStart = "move",
    onGestureStart,
    onGestureEnd,
    keep: keepProp,
    description,
    format,
  } = props;
  const id = useId();
  const nameId = `${id}-name`;
  const errorId = `${id}-error`;
  const descId = `${id}-desc`;
  const decimals = decimalsProp ?? decimalsOf(step);
  const keep = keepProp ?? decimals;
  const root = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const nameEl = useRef<HTMLSpanElement>(null);
  const unitEl = useRef<HTMLSpanElement>(null);
  /** Typing is open (the input has the focus). */
  const open = useRef(false);
  /** Where the focus was when a click opened typing; Enter and Esc give it back there. Null when
      the keyboard put the focus here (it stays, as in any field). */
  const back = useRef<TypingBack>(null);
  /** Select the whole text after this render (after a step or Enter, the value is replaced). */
  const reselect = useRef(false);
  /** Cancels a running scrub (the field unmounting mid-scrub). */
  const abortScrub = useRef<(() => void) | null>(null);
  /** The scrub's value while it runs: shown at once, whatever the owner does with onCommit. */
  const [live, setLive] = useState<number | undefined>(undefined);
  const [scrubbing, setScrubbing] = useState(false);
  const [focused, setFocused] = useState(false);
  /** The typed text; null while the input shows the value. */
  const [draft, setDraftState] = useState<string | null>(null);
  /** The same, at once: a blur that Enter or Esc causes must see the draft already cleared. */
  const draftNow = useRef<string | null>(null);
  const guard = useDraftGuard(
    watch,
    () => {
      setDraft(null);
      setInvalid(false);
    },
    root,
    () => [draftNow.current ?? "", formatted],
  );
  const setDraft = (next: string | null) => {
    if (next === draftNow.current) return;
    if (next === null) guard.end();
    else if (draftNow.current === null) guard.begin();
    draftNow.current = next;
    setDraftState(next);
    onDraftChange?.(next);
  };
  const [invalid, setInvalid] = useState(false);

  const showsMixed = mixed && live === undefined;
  const current = live ?? value;
  const formatted = format ? format(current) : formatNumber(current, decimals);
  const text = draft ?? (showsMixed ? (focused ? "" : MIXED_MARK) : formatted);
  const range = { step, decimals, min, max };

  // Selects the value again after a render that asked for it; only while the field has the
  // focus: select() focuses, so an owed one run after a blur would take the focus back.
  useLayoutEffect(() => {
    if (!reselect.current) return;
    reselect.current = false;
    if (input.current && input.current.ownerDocument.activeElement === input.current)
      input.current.select();
  });

  const openTyping = () => {
    if (disabled) return;
    // The key that opened it (a command's) ends here: a held one's repeats type nothing into it.
    endHeldKeystrokes();
    back.current = typingBack(back.current, hostDocument(box.current).activeElement, input.current);
    input.current?.focus();
    input.current?.select();
  };
  useImperativeHandle(ref, () => ({ edit: openTyping }));

  /** Ends a typing session a click opened: the focus goes back to where it was. */
  const giveBack = () => {
    const to = back.current;
    back.current = null;
    if (to && isHTMLElement(to.el) && to.el !== to.el.ownerDocument.body && to.el !== input.current)
      giveFocusBack(to.el, to.how);
    else input.current?.blur();
  };
  /** The field's props as they are now, for its commits. */
  const now = useRef({ value, mixed, onCommit, formatted });
  now.current = { value, mixed, onCommit, formatted };
  /** True when a typed value must wait: someone else wrote the value since typing began. */
  /** The typed value is committed by leaving the field (a blur, a press that scrubs). */
  const leaving = useRef(false);
  const held = () => !guard.mayWrite(() => now.current.formatted, leaving.current);
  const commits = useRef<ReturnType<typeof fieldCommits> | null>(null);
  commits.current ??= fieldCommits(() => now.current, held);
  const commit = commits.current;
  /** Commits typed text; false when it is not a value (the error tip shows, unless `quiet`),
      "held" when the value changed since typing began (the draft stays, the row marks it). */
  const commitText = (typed: string, quiet = false): number | false | undefined | "held" => {
    if (typed.trim() === "") return undefined;
    const n = readEntry(typed, min, max, parse, keep);
    if (n === undefined) {
      if (!quiet) setInvalid(true);
      return false;
    }
    leaving.current = quiet;
    const kept = commit.typed(n);
    leaving.current = false;
    return kept ? n : "held";
  };

  // --- the scrub -------------------------------------------------------------------------------
  const beginScrub = (
    e: ReactPointerEvent<HTMLElement>,
    threshold: number,
    from: number,
    onClick?: () => void,
    /** A typed entry was just kept: every value is `from` now, so the scrub is not mixed. */
    typedFirst = false,
  ) => {
    const startedMixed = mixed && !typedFirst;
    // several values: the scrub counts its distance, unclamped (each value is kept in min..max
    // by the owner), and the dash stays (review R1)
    const start = startedMixed ? distanceScrub(range) : { ...range, value: from };
    const begin = () => {
      if (abortScrub.current) onGestureStart?.(abortScrub.current);
    };
    const g = startScrub(
      { ...start, threshold, x: e.clientX, restoreOnCancel: !startedMixed },
      {
        onStart: () => {
          setScrubbing(true);
          if (gestureStart === "move") begin();
        },
        onValue: (n) => {
          if (startedMixed) commit.scrub(clampNumber(from + n, min, max), n);
          else {
            setLive(n);
            commit.scrub(n);
          }
        },
        onEnd: (committed) => {
          setScrubbing(false);
          setLive(undefined);
          onGestureEnd?.(committed);
        },
      },
    );
    abortScrub.current = wireScrub({
      target: e.currentTarget,
      scrub: g,
      onClick,
      onFinish: () => {
        abortScrub.current = null;
        if (gestureStart === "press" && !g.started) onGestureEnd?.(false);
      },
      pointerId: e.pointerId,
    });
    if (gestureStart === "press") begin();
  };
  // Unmounted mid-scrub (the panel closed): the gesture is cancelled, nothing written.
  useEffect(() => () => abortScrub.current?.(), []);
  useEndOnUnmount(open, () => {
    if (draftNow.current !== null) onDraftChange?.(null);
    onEditingChange?.(false);
  });

  const nameCut = useIsCut(nameEl, [name]);
  const unitCut = useIsCut(unitEl, [unit]);
  const scrubs = scrub && !disabled;
  const reserve = chars ?? reservedChars(min, max, value, decimals, FIELD_OPEN_CHARS);
  const len = Math.max(reserve, text.length + (focused ? 1 : 0));
  // A longer value or entry grows the box to the left, over the name: nothing beside it moves.
  const style = {
    "--k-inline-num-ch": reserve,
    // while typing, one more character of room for the caret, so the first one is never cut
    "--k-inline-num-len": len,
  } as CSSProperties;
  const cls =
    "k-inline-num k-inline-num--field" +
    // raised over the name only while it is wider than its room (an overlay), not always
    (len > reserve ? " k-inline-num--over" : "") +
    (scrubs ? " k-inline-num--scrub" : "") +
    (scrubbing ? " k-inline-num--scrubbing" : "") +
    (compact ? " k-inline-num--compact" : "") +
    (disabled ? " k-inline-num--disabled" : "") +
    (className ? ` ${className}` : "");

  const label = (
    // biome-ignore lint/a11y/noStaticElementInteractions: the pointer's scrub handle; the keyboard steps with the arrows in the spin button it names
    <span
      ref={nameEl}
      id={nameId}
      className={compact ? "k-inline-num-name k-visually-hidden" : "k-inline-num-name"}
      onMouseDown={scrubs ? (e) => e.preventDefault() : undefined}
      onPointerDown={
        scrubs
          ? (e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              if (abortScrub.current) return;
              // Typing is open: a valid entry is kept and the scrub starts from it; anything
              // else is dropped quietly (no error flashes on the way to a drag).
              let from = current;
              let typedFirst = false;
              if (open.current) {
                const typed = draftNow.current;
                const kept = typed === null ? undefined : commitText(typed, true);
                if (typeof kept === "number") {
                  from = kept;
                  typedFirst = true;
                }
                setDraft(null);
                setInvalid(false);
              }
              beginScrub(e, 0, from, undefined, typedFirst);
            }
          : undefined
      }
    >
      {name}
    </span>
  );
  const unitSlot = (
    <span ref={unitEl} className="k-inline-num-unit" aria-hidden="true">
      {unit}
    </span>
  );

  return (
    <span ref={root} className={cls} style={style}>
      {(nameCut || description !== undefined) && !compact ? (
        <Tooltip title={description ?? name} describe={false} disabled={scrubbing}>
          {label}
        </Tooltip>
      ) : (
        label
      )}
      {description !== undefined && (
        <span id={descId} hidden>
          {description}
        </span>
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer's way in (scrub, or a click anywhere on the box to type); the keyboard's is the spin button inside */}
      <span
        ref={box}
        className="k-inline-num-box"
        onMouseDown={(e) => {
          // Typing places the caret and selects text where pressed; otherwise a press never
          // takes the focus (it may become a scrub, and a click opens typing on release).
          if (!open.current) e.preventDefault();
        }}
        onPointerDown={(e) => {
          if (disabled || e.button !== 0 || open.current) return;
          e.preventDefault();
          if (abortScrub.current) return;
          if (scrub) beginScrub(e, BOX_SCRUB_PX, current, openTyping);
          else openTyping();
        }}
      >
        <input
          ref={input}
          className="k-inline-num-field"
          type="text"
          role="spinbutton"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          tabIndex={disabled ? undefined : 0}
          aria-labelledby={nameId}
          aria-valuenow={showsMixed ? undefined : current}
          aria-valuemin={Number.isFinite(min) ? min : undefined}
          aria-valuemax={Number.isFinite(max) ? max : undefined}
          aria-valuetext={
            showsMixed
              ? t("kit.mixed")
              : unit
                ? t("kit.inlineNumber.valueText", { value: formatted, unit })
                : format
                  ? formatted
                  : undefined
          }
          aria-invalid={invalid ? true : undefined}
          aria-describedby={idList(invalid && errorId, description !== undefined && descId)}
          value={text}
          onFocus={(e) => {
            open.current = true;
            setFocused(true);
            onEditingChange?.(true);
            e.currentTarget.select();
            // a mixed field empties on focus: select again once it has
            if (mixed) reselect.current = true;
          }}
          onBlur={() => {
            // a click away keeps a valid entry, and a held one stays to be seen; anything else
            // goes back to the value
            const kept = draftNow.current === null ? undefined : commitText(draftNow.current, true);
            open.current = false;
            back.current = null;
            reselect.current = false;
            if (kept !== "held") setDraft(null);
            setInvalid(false);
            setFocused(false);
            onEditingChange?.(false);
          }}
          onChange={(e) => {
            setDraft(e.target.value);
            setInvalid(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (e.repeat) return;
              if (draft !== null) {
                const kept = commitText(draft);
                if (kept === false || kept === "held") return;
              }
              setDraft(null);
              if (back.current) giveBack();
              else reselect.current = true;
              return;
            }
            if (e.key === "Escape") {
              if (draft === null && !back.current && !invalid) return; // not ours: a dialog's
              e.preventDefault();
              e.stopPropagation();
              setDraft(null);
              setInvalid(false);
              if (back.current) giveBack();
              else reselect.current = true;
              return;
            }
            // Alt and Meta keys are not the field's (Ctrl is the fine step).
            if (e.altKey || e.metaKey) return;
            // Once something is typed, Left, Right, Home and End move the caret.
            if (draft !== null && CARET_KEYS.has(e.key)) return;
            const typed = draft === null ? undefined : readEntry(draft, min, max, parse, keep);
            // a step on several values moves each by the step, measured from none of them
            // (review R1); Home and End go to an end, for all
            const by = mixed && typed === undefined ? fieldKeyStep(e.key, e, range) : undefined;
            const n =
              by !== undefined
                ? clampNumber(value + by, min, max)
                : fieldKeyValue(e.key, e, typed ?? value, range);
            if (n === undefined) return;
            e.preventDefault();
            if (abortScrub.current) return; // A step must never start from the pointer's preview.
            // a step from typed text is a typed value too
            if (typed !== undefined && n !== value && held()) return;
            setDraft(null);
            setInvalid(false);
            reselect.current = true;
            commit.step(n, by);
          }}
        />
        {unitCut && unit ? (
          <Tooltip title={unit} describe={false}>
            {unitSlot}
          </Tooltip>
        ) : (
          unitSlot
        )}
      </span>
      {errorTip(errorId, box, invalid ? error : null)}
    </span>
  );
}

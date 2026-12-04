/**
 * InlineNumber: a number that reads as plain text and turns into an editor in place. At rest it
 * is the number alone (no box, no border), in tabular figures inside a box held for the widest
 * value, so the text beside it never moves. Its tooltip says how to edit; a single click shows
 * that tooltip at once and changes nothing else (plain clicks stay free for later uses, such as
 * drag to scrub). It is a button: double-click, Enter or Space with keyboard focus, a screen
 * reader's click, or
 * `edit()` through `ref` (a command's shortcut) open the editor: the same box, baseline and right
 * edge, the ring drawn outside it, the number selected. `edit({ cue: true })` (a command opened
 * it, so the eye may be elsewhere) fades the ring in once, opacity only, over `--k-dur`; with
 * reduced motion that is 0 and the ring simply appears. A click or key on the field never cues.
 * Enter commits (parsed and clamped by `parse`); text that is not a value is shown in place (a
 * red ring and an error tip, announced) and the editor stays open. Esc or a click away restores the value. An entry longer than the box
 * grows to the left as an overlay. Closing gives the focus back to where it was when the editor
 * opened, reached as it was then (mouse or keyboard). A mouse press never takes the focus, so Space after a click still goes to the app.
 *
 * Use it for a value that is mostly read and sometimes typed (the Preview's frame number; later
 * the Timeline and Inspector). For a value that is a form field, use NumberField.
 */
import {
  type CSSProperties,
  type Ref,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { ErrorIcon } from "../icons.js";
import { motionMs } from "../motion.js";
import { focusModality, giveFocusBack, type Modality } from "./focus-modality.js";
import { endHeldKeystrokes } from "./keystroke.js";
import { clampNumber, parseNumber } from "./NumberField.js";
import { placeTip, Tooltip, tipLayer } from "./Tooltip.js";
import type { Text } from "./text.js";

/** Fallback if the cue's fade never reports its end (animationend). */
const CUE_GRACE_MS = 60;

export interface InlineNumberHandle {
  /** Opens the editor (as a double-click would); open already, selects all again. `cue`: the
      ring fades in once, for an editor a command opened. */
  edit(opts?: { cue?: boolean }): void;
}

export interface InlineNumberProps {
  value: number;
  min?: number;
  max?: number;
  /** Reads typed text; undefined means "not a value". Default: a number. Clamped to min..max after. */
  parse?: (text: string) => number | undefined;
  /** How the value is written, at rest and as the editor's starting text. Default: the number. */
  format?: (value: number) => string;
  /** A new value was entered (only called when it differs). */
  onCommit: (value: number) => void;
  /** The editor opened (or closed): a player pauses here, a layout can make room. */
  onEditingChange?: (editing: boolean) => void;
  /** The readout's accessible name, holding the number as shown ("Frame 124"). */
  valueLabel: Text<"aria">;
  /** The editor's accessible name ("Go to Frame"). */
  label: Text<"aria">;
  /** The tooltip: how to edit ("Double-click to edit"). */
  hint: Text<"tooltip">;
  /** The shortcut that opens the editor, shown in the tooltip ("G", "Ctrl+G") and given to
   * assistive tech as aria-keyshortcuts. */
  shortcut?: string | undefined;
  /** Shown when the typed text is not a value: what is wrong, and what to type. */
  error: { what: Text<"errorWhat">; fix: Text<"errorFix"> };
  /** Figures to hold room for; default: the widest of min and max, as `format` writes them. */
  digits?: number;
  /** Placement only. */
  className?: string;
  ref?: Ref<InlineNumberHandle>;
}

/** How many figures the widest value in min..max needs (a minus sign counts as one); with a
 * `format`, the longer of the formatted ends ("0042" for 0..500 padded to four). */
export function reservedDigits(
  min: number,
  max: number,
  value: number,
  format?: (value: number) => string,
): number {
  const width = format
    ? (n: number) => format(n).length
    : (n: number) => String(Math.trunc(n)).length;
  const ends = [min, max].filter(Number.isFinite);
  return Math.max(1, ...(ends.length === 2 ? ends : [...ends, value]).map(width));
}

/** What `text` means as a value in min..max: read by `parse` (default: a number), then clamped;
 * undefined when it is not a value. */
export function readEntry(
  text: string,
  min: number,
  max: number,
  parse?: (text: string) => number | undefined,
): number | undefined {
  const read = parse ? parse(text) : parseNumber(text);
  return read === undefined ? undefined : clampNumber(read, min, max);
}

export function InlineNumber({
  value,
  min = -Infinity,
  max = Infinity,
  parse,
  format = String,
  onCommit,
  onEditingChange,
  valueLabel,
  label,
  hint,
  shortcut,
  error,
  digits,
  className,
  ref,
}: InlineNumberProps) {
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const readout = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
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
  const [cue, setCue] = useState(false);
  const cueTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [bubbleAt, setBubbleAt] = useState<{ left: number; top: number } | null>(null);

  const stopCue = () => {
    clearTimeout(cueTimer.current);
    cueTimer.current = undefined;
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
    // The cue lasts one fade of the ring and ends with it (animationend, below); the timer is
    // only a fallback for an end that never comes. Under reduced motion the fade is 0: no cue.
    if (cued && motionMs("--k-dur") > 0) {
      setCue(true);
      cueTimer.current = setTimeout(stopCue, motionMs("--k-dur") + CUE_GRACE_MS);
    }
    // And how it got there: a control reached with the mouse gets it back as such (Space plays).
    back.current = { el: document.activeElement, how: focusModality(document.activeElement) };
    setText(format(value));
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
    setBubbleAt(null);
    onEditingChange?.(false);
    const to = back.current;
    back.current = { el: null, how: undefined };
    // After the editor is gone and the readout shows again (see the effect below).
    refocus.current = giveBack ? to : null;
    if (giveBack && !(to.el instanceof HTMLElement && to.el !== document.body))
      input.current?.blur();
  };
  const commit = () => {
    if (text.trim() === "") return end(true);
    const n = readEntry(text, min, max, parse);
    if (n === undefined) {
      stopCue();
      return setInvalid(true);
    }
    if (n !== value) onCommit(n);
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

  useLayoutEffect(() => {
    if (!invalid || !box.current || !bubble.current) return;
    setBubbleAt(
      placeTip(box.current.getBoundingClientRect(), bubble.current.getBoundingClientRect()),
    );
  }, [invalid]);

  // Unmounted while open (the panel closed): the owner still hears that editing ended.
  const editingChange = useRef(onEditingChange);
  editingChange.current = onEditingChange;
  useEffect(
    () => () => {
      clearTimeout(cueTimer.current);
      if (open.current) editingChange.current?.(false);
    },
    [],
  );

  const reserve = digits ?? reservedDigits(min, max, value, format);
  const style = {
    "--k-inline-num-ch": reserve,
    "--k-inline-num-len": Math.max(reserve, text.length + 1),
  } as CSSProperties;

  return (
    <span
      ref={box}
      className={`k-inline-num${editing ? " k-inline-num--editing" : ""}${editing && cue ? " k-inline-num--cue" : ""}${className ? ` ${className}` : ""}`}
      style={style}
      onAnimationEnd={(e) => {
        // The cue's own fade (drawn by ::after on this box) ended: the ring is the input's again.
        if (e.target === e.currentTarget && e.pseudoElement === "::after") stopCue();
      }}
    >
      <Tooltip title={hint} shortcut={shortcut} showOnClick disabled={editing}>
        <button
          ref={readout}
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
          {format(value)}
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
            setBubbleAt(null);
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
      {editing &&
        invalid &&
        // A portal, as the tooltip's (Tooltip.tsx): a transformed or clipping ancestor (a sliding
        // dock group, the timecode's clip) must neither move nor clip it. The input's
        // aria-describedby still reaches it by id.
        createPortal(
          <span
            ref={bubble}
            id={`${id}-error`}
            role="alert"
            className="k-tip k-inline-num-error"
            style={bubbleAt ?? { left: 0, top: 0, visibility: "hidden" }}
          >
            <span className="k-inline-num-error-icon">
              <ErrorIcon size="sm" />
            </span>
            <span className="k-inline-num-error-text">
              <span>{error.what}</span>
              <span>{error.fix}</span>
            </span>
          </span>,
          tipLayer(box.current),
        )}
    </span>
  );
}

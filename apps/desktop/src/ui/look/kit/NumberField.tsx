/**
 * NumberField: a number with a label and an optional unit ("px", "%", "fps"). Typing is free;
 * the value commits on Enter or when focus leaves, clamped to min..max. Text that is not a number
 * goes back to the last value. Up/Down step by `step` (Shift: ten steps), each step a commit;
 * with `stepsCommit={false}` (a change that asks first: one question per edit, not per step) a
 * step only changes the text, committed with the rest of the edit on Enter or when focus leaves.
 * `labelledBy` names it by an element outside it (a settings row's label): no label of its own.
 */
import { useEffect, useId, useRef, useState } from "react";
import { idList } from "./ids.js";
import type { Text } from "./text.js";

export interface NumberFieldProps {
  label: Text<"label">;
  value: number;
  /** Commits a value. It may answer whether the value was taken: a promise of `false` (a
      question declined, a failed save) shows the value the field was given again. */
  onChange: (value: number) => unknown;
  min?: number;
  max?: number;
  step?: number;
  unit?: Text<"label">;
  hint?: Text<"description">;
  disabled?: boolean;
  /** The id of the element that names it (a settings row's label column); its own label and
      hint are not shown then. */
  labelledBy?: string | undefined;
  /** Ids of elements that describe it (a hint, an error). */
  describedBy?: string | undefined;
  /** Whether each Up/Down step commits (default); false: the edit commits on Enter or blur. */
  stepsCommit?: boolean;
}

/** `n` kept inside min..max. */
export function clampNumber(n: number, min = -Infinity, max = Infinity): number {
  return Math.min(max, Math.max(min, n));
}

/** Parses `text` and clamps it; returns undefined when it is not a number. */
export function parseNumber(text: string, min = -Infinity, max = Infinity): number | undefined {
  const n = Number(text.trim().replace(",", "."));
  if (text.trim() === "" || !Number.isFinite(n)) return undefined;
  return clampNumber(n, min, max);
}

/** What a commit needs from the field as it is now (its props, read at each use). */
export interface NumberFieldNow {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => unknown;
}

/**
 * The field's commits, as plain logic (unit-tested with no DOM): `commit` takes the text typed
 * (on Enter, a blur or a step) and shows what it became; `newEdit` starts an edit (the focus came
 * back, the value changed). A number this edit already sent is not sent again: the blur that
 * follows an Enter (a question opening takes the focus) commits nothing. An answer of `false`
 * (declined) shows the value again, unless the user went on editing or committed again since.
 */
export function createNumberCommits(o: {
  now: () => NumberFieldNow;
  /** The text shown now. */
  text: () => string;
  show: (text: string) => void;
}): { commit(raw: string): void; newEdit(): void } {
  /** The number this edit last sent, until a new edit. */
  let sent: number | undefined;
  /** Counts commits: an answer about an older one changes nothing. */
  let commits = 0;
  return {
    newEdit() {
      sent = undefined;
    },
    commit(raw) {
      const { value, min, max, onChange } = o.now();
      const n = parseNumber(raw, min, max);
      if (n === undefined) {
        o.show(String(value));
        return;
      }
      o.show(String(n));
      if (n === value || n === sent) return;
      sent = n;
      const mine = ++commits;
      const answer = onChange(n);
      if (!(answer instanceof Promise)) return;
      void answer.then((taken: unknown) => {
        // not taken: the field shows the value again (unless the user went on editing), so
        // leaving it later commits nothing
        if (taken !== false || commits !== mine || o.text() !== String(n)) return;
        if (sent === n) sent = undefined;
        o.show(String(o.now().value));
      });
    },
  };
}

export function NumberField({
  label,
  value,
  onChange,
  min = -Infinity,
  max = Infinity,
  step = 1,
  unit,
  hint,
  disabled,
  labelledBy,
  describedBy,
  stepsCommit = true,
}: NumberFieldProps) {
  const id = useId();
  const [text, setText] = useState(String(value));
  /** The props and text as they are now, for the commits (and answers that come later). */
  const now = useRef<NumberFieldNow>({ value, min, max, onChange });
  now.current = { value, min, max, onChange };
  const shown = useRef(text);
  shown.current = text;
  const commits = useRef<ReturnType<typeof createNumberCommits> | null>(null);
  commits.current ??= createNumberCommits({
    now: () => now.current,
    text: () => shown.current,
    show: setText,
  });
  const { commit, newEdit } = commits.current;
  useEffect(() => {
    newEdit();
    setText(String(value));
  }, [value, newEdit]);

  return (
    <div className="k-field">
      {labelledBy === undefined && (
        <label className="k-field-label" htmlFor={id}>
          {label}
        </label>
      )}
      <div className={unit ? "k-number k-number--unit" : "k-number"}>
        <input
          id={id}
          className="k-input"
          type="text"
          inputMode="decimal"
          spellCheck={false}
          value={text}
          disabled={disabled}
          aria-labelledby={labelledBy}
          aria-describedby={idList(hint && labelledBy === undefined && `${id}-hint`, describedBy)}
          onChange={(e) => setText(e.target.value)}
          onFocus={newEdit}
          onBlur={() => commit(text)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              // a cancelled keydown sends no keypress: the Enter that commits acts once
              e.preventDefault();
              commit(text);
            } else if (e.key === "Escape" && text !== String(value)) {
              // the Escape is the edit's: it puts the value back and goes no further (a window
              // or dialog that closes on Escape waits for the next one; review M1)
              e.preventDefault();
              setText(String(value));
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const base = parseNumber(text) ?? value;
              const d = (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
              const stepped = Math.round((base + d) * 1e6) / 1e6;
              if (stepsCommit) commit(String(stepped));
              else setText(String(clampNumber(stepped, min, max)));
            }
          }}
        />
        {unit && <span className="k-number-unit">{unit}</span>}
      </div>
      {hint && labelledBy === undefined && (
        <span id={`${id}-hint`} className="k-field-hint">
          {hint}
        </span>
      )}
    </div>
  );
}

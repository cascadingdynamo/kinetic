/**
 * ColorField: a colour edited three ways at once, in one row: a swatch that opens the system
 * picker (RGB), the hex code typed in a box, and the alpha as a percent (a compact InlineNumber).
 * The value is the engine's colour text: `#rrggbb` when alpha is 100%, else `#rrggbbaa`
 * (`parseColor` reads what is typed, `formatColor` writes what is kept). The swatch shows the
 * alpha over a checker, so a see-through colour reads as see-through.
 *
 * A typed code is kept on Enter or when the box loses focus; until then it is a draft and the
 * box shows it as typed. Esc puts back the last kept colour. A code that is not a colour keeps
 * the draft, marks the box invalid and says what is wrong and what to type in the one error
 * line under the row. That line always holds its height (`--k-field-error-h`), so an error
 * appearing or clearing moves nothing. A change of `value` from outside (undo) drops the draft.
 * `name` names the group (the colour's own name: "Fill").
 * One drag in the system picker is one gesture: `onGestureStart` on its first change,
 * `onGestureEnd(true)` when the picker closes with a colour or the swatch loses focus (the
 * picker's own cancel is not reported, so none is promised). The alpha's scrub uses the same two.
 * `onChange` gets every live value in between.
 */
import { useEffect, useId, useRef, useState } from "react";
import { t } from "../../../shared/strings/index.js";
import { ErrorIcon } from "../icons.js";
import {
  alphaPercent,
  escapeHex,
  formatHex,
  HEX_IDLE,
  type HexState,
  pickerSession,
  readColor,
  settleHex,
  typeHex,
  withAlphaPercent,
  withPicked,
} from "./color-field-logic.js";
import { InlineNumber } from "./InlineNumber.js";
import type { Text } from "./text.js";

export interface ColorFieldProps {
  /** `#rrggbb` or `#rrggbbaa`. */
  value: string;
  /** A new colour, in the same form. */
  onChange: (value: string) => void;
  /** The colour's name ("Fill"): names the group. */
  name: Text<"aria">;
  disabled?: boolean;
  onGestureStart?: () => void;
  onGestureEnd?: (committed: boolean) => void;
  /** Placement only. */
  className?: string;
}

export function ColorField({
  value,
  onChange,
  name,
  disabled,
  onGestureStart,
  onGestureEnd,
  className,
}: ColorFieldProps) {
  const id = useId();
  const color = readColor(value);
  const [hex, setHex] = useState<HexState>(HEX_IDLE);
  const shown = hex.draft ?? formatHex(color);

  // A new value from outside (an undo): what was being typed no longer applies.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the value changes
  useEffect(() => setHex(HEX_IDLE), [value]);

  const settle = () => {
    const r = settleHex(hex, value);
    setHex(r.state);
    if (r.commit !== undefined) onChange(r.commit);
  };

  // The picker's session; the callbacks it calls are always the latest.
  const latest = useRef({ onGestureStart, onGestureEnd });
  latest.current = { onGestureStart, onGestureEnd };
  const [session] = useState(() =>
    pickerSession({
      start: () => latest.current.onGestureStart?.(),
      end: (kept) => latest.current.onGestureEnd?.(kept),
    }),
  );
  const pick = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = pick.current;
    // React's onChange is the native `input` (every live colour); the native `change` is the
    // picker closing with one
    el?.addEventListener("change", session.end);
    return () => {
      el?.removeEventListener("change", session.end);
      session.end();
    };
  }, [session]);

  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of three controls, named once
    <div
      role="group"
      aria-label={name}
      className={`k-colorfield${className ? ` ${className}` : ""}`}
    >
      <span className="k-colorfield-swatch">
        <span
          className="k-colorfield-fill"
          style={{ "--k-colorfield": formatHex(color) } as never}
        />
        <input
          ref={pick}
          type="color"
          className="k-colorfield-pick"
          aria-label={t("kit.colorField.pick")}
          disabled={disabled}
          value={formatHex([color[0], color[1], color[2], 255])}
          onChange={(e) => {
            const next = withPicked(color, e.target.value);
            if (next === undefined) return;
            session.input();
            onChange(next);
          }}
          onBlur={session.end}
        />
      </span>
      <input
        className="k-input k-colorfield-hex"
        type="text"
        spellCheck={false}
        aria-label={t("kit.colorField.hex")}
        aria-invalid={hex.invalid || undefined}
        aria-describedby={hex.invalid ? `${id}-error` : undefined}
        disabled={disabled}
        value={shown}
        onChange={(e) => setHex(typeHex(e.target.value))}
        onBlur={settle}
        onKeyDown={(e) => {
          if (e.key === "Enter") settle();
          else if (e.key === "Escape") {
            const r = escapeHex(hex);
            if (!r.handled) return; // not ours: a dialog's
            e.preventDefault();
            e.stopPropagation();
            setHex(r.state);
          }
        }}
      />
      <InlineNumber
        name={t("kit.colorField.alpha")}
        unit={t("kit.colorField.alphaUnit")}
        value={alphaPercent(color[3])}
        min={0}
        max={100}
        decimals={0}
        disabled={disabled ?? false}
        compact
        scrub
        onCommit={(pct) => onChange(withAlphaPercent(color, pct))}
        {...(onGestureStart ? { onGestureStart } : {})}
        {...(onGestureEnd ? { onGestureEnd } : {})}
        error={{ what: t("kit.colorField.alphaWhat"), fix: t("kit.colorField.alphaFix") }}
      />
      <span id={`${id}-error`} className="k-field-error k-field-error--line k-colorfield-error">
        {hex.invalid && (
          <>
            <ErrorIcon size="sm" />
            <span className="k-field-error-text">
              {t("kit.colorField.hexWhat")} {t("kit.colorField.hexFix")}
            </span>
          </>
        )}
      </span>
    </div>
  );
}

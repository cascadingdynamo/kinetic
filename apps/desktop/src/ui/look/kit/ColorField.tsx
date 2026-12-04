/**
 * ColorField: a colour edited three ways at once, in one row: a swatch that opens the system
 * picker (RGB), the hex code typed in a box, and the alpha as a percent (an InlineNumber field).
 * The value is the engine's colour text: `#rrggbb` when alpha is 100%, else `#rrggbbaa`
 * (`parseColor` reads what is typed, `formatColor` writes what is kept). The swatch shows the
 * alpha over a checker, so a see-through colour reads as see-through.
 *
 * A typed code is kept on Enter or when the box loses focus; until then it is a draft and the
 * box shows it as typed. A code that is not a colour keeps the draft, marks the box invalid and
 * says what is wrong and what to type in the error line under the row. That line always holds
 * its height (`--k-field-error-h`), so an error appearing or clearing moves nothing. `name`
 * names the group (the colour's own name: "Fill"); the swatch and the box are named from it.
 * `onGestureStart` / `onGestureEnd` pass through to the alpha's scrub (see InlineNumber).
 */
import { formatColor, parseColor, type Rgba } from "@kinetic/engine";
import { useId, useState } from "react";
import { t } from "../../../shared/strings/index.js";
import { ErrorIcon } from "../icons.js";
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

/** What an unreadable value shows as: the engine never hands one over. */
const UNREADABLE: Rgba = [0, 0, 0, 255];
const alphaPercent = (a: number) => Math.round((a / 255) * 100);
const alphaByte = (pct: number) => Math.round((pct / 100) * 255);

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
  const color = parseColor(value) ?? UNREADABLE;
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const shown = draft ?? formatColor(color);

  const settle = () => {
    if (draft === null) return;
    const read = parseColor(draft.trim());
    if (!read) return setInvalid(true);
    setDraft(null);
    setInvalid(false);
    const next = formatColor(read);
    if (next !== formatColor(color)) onChange(next);
  };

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
          style={{ "--k-colorfield": formatColor(color) } as never}
        />
        <input
          type="color"
          className="k-colorfield-pick"
          aria-label={t("kit.colorField.pick")}
          disabled={disabled}
          value={formatColor([color[0], color[1], color[2], 255])}
          onChange={(e) => {
            const rgb = parseColor(e.target.value);
            if (rgb) onChange(formatColor([rgb[0], rgb[1], rgb[2], color[3]]));
          }}
        />
      </span>
      <input
        className="k-input k-colorfield-hex"
        type="text"
        spellCheck={false}
        aria-label={t("kit.colorField.hex")}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
        disabled={disabled}
        value={shown}
        onChange={(e) => {
          setDraft(e.target.value);
          setInvalid(false);
        }}
        onBlur={settle}
        onKeyDown={(e) => {
          if (e.key === "Enter") settle();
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
        scrub
        onCommit={(pct) => onChange(formatColor([color[0], color[1], color[2], alphaByte(pct)]))}
        {...(onGestureStart ? { onGestureStart } : {})}
        {...(onGestureEnd ? { onGestureEnd } : {})}
        error={{ what: t("kit.colorField.alphaWhat"), fix: t("kit.colorField.alphaFix") }}
      />
      <span id={`${id}-error`} className="k-field-error k-field-error--line k-colorfield-error">
        {invalid && (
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

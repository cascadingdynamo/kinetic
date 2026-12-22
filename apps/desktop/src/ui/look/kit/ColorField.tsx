/**
 * ColorField: a colour edited in InlineNumber's field vocabulary (look page option C): the name
 * in the same `--k-num-name-w` column, then in one row a swatch that opens the system picker
 * (RGB), the hex code typed in a quiet box, and the alpha as a percent (a compact InlineNumber).
 * Every part is `--k-num-field-h` high, so a colour row is as tall as a number row. The value is
 * the engine's colour text: `#rrggbb` when alpha is 100%, else `#rrggbbaa` (`parseColor` reads
 * what is typed, `formatColor` writes what is kept). The swatch shows the alpha over a checker.
 *
 * The hex box shows and takes `#rrggbb` only (a missing `#` is added); alpha is the % field's,
 * and typing a code keeps the current alpha. A typed code is kept on Enter or when the box loses
 * focus; until then it is a draft. Esc puts back the last kept colour. A code that is not a
 * colour, on Enter, keeps the draft, rings the box and shows InlineNumber's floating error tip
 * (what is wrong, what to type), so nothing moves; leaving the box with one drops the draft
 * quietly, as InlineNumber's blur does. A code typed over a colour someone else changed meanwhile
 * is held, not written (`watch`, `draft-guard.ts`): Enter again writes it, Esc takes the newer
 * colour; the alpha's typed entry does the same. `mixed` (several clips, different RGB) shows a
 * split swatch and an empty box with a dash; `alphaMixed` (different alphas) a dash in the alpha box. Every change says which part it
 * is (`onChange(value, part)`): a typed code or a pick is the RGB, the % field the alpha, so the
 * caller sets that part alone on each clip and keeps the other its own; a step or scrub of mixed
 * alphas also gives how far it moved (`alphaBy`).
 * `name` is the visible name, cut with an ellipsis at its fixed width (its tooltip then).
 * One drag in the system picker is one gesture: `onGestureStart` on its first change,
 * `onGestureEnd(true)` when the picker closes with a colour or the swatch loses focus (the
 * picker's own cancel is not reported, so none is promised); `onChange` gets every live value
 * in between, as InlineNumber's `onCommit` does. The alpha's scrub uses the same two.
 */
import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { t } from "../../../shared/strings/index.js";
import {
  alphaPercent,
  blurHex,
  escapeHex,
  HEX_IDLE,
  type HexState,
  pickerSession,
  readColor,
  rgbHex,
  settleHex,
  typeHex,
  withAlphaPercent,
  withPicked,
} from "./color-field-logic.js";
import { type DraftWatch, useDraftGuard } from "./draft-guard.js";
import { errorTip, type FieldError } from "./error-tip.js";
import { InlineNumber } from "./InlineNumber.js";
import { idList } from "./ids.js";
import { MIXED_MARK } from "./mixed.js";
import { mixedNote, mixedNoteId } from "./mixed-note.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";
import { useIsCut } from "./use-is-cut.js";

/** The part of a colour an edit changed. */
export type ColorPart = "rgb" | "alpha";

export interface ColorFieldProps {
  /** `#rrggbb` or `#rrggbbaa`. */
  value: string;
  /** A new colour, in the same form (live, inside a gesture), and the part that changed; on
      mixed alphas a step or scrub also gives how far it moved them (percent). */
  onChange: (value: string, part: ColorPart, alphaBy?: number) => void;
  /** The colour's visible name ("Fill"): also names the group. */
  name: Text<"label">;
  /** Several clips with different colours (RGB). */
  mixed?: boolean;
  /** Several clips with different alphas. */
  alphaMixed?: boolean;
  /** Holds the error ring and tip with the caller's words, as a bad typed code does (a rule of
      the caller's refused the colour; the showcase's held tip). */
  error?: FieldError;
  disabled?: boolean;
  onGestureStart?: () => void;
  onGestureEnd?: (committed: boolean) => void;
  /** Told when a typed colour is held over a newer one (InlineNumber's `watch`); none: never held. */
  watch?: DraftWatch;
  /** Placement only. */
  className?: string;
}

export function ColorField({
  value,
  onChange,
  name,
  mixed = false,
  alphaMixed = false,
  error,
  disabled,
  onGestureStart,
  onGestureEnd,
  watch,
  className,
}: ColorFieldProps) {
  const id = useId();
  const nameId = `${id}-name`;
  const errorId = `${id}-error`;
  const color = readColor(value);
  const [hex, setHex] = useState<HexState>(HEX_IDLE);
  const bad = hex.invalid || error !== undefined;
  const shown = hex.draft ?? (mixed ? "" : rgbHex(color));
  const hexEl = useRef<HTMLInputElement>(null);
  const nameEl = useRef<HTMLSpanElement>(null);
  const nameCut = useIsCut(nameEl, [name]);

  const guard = useDraftGuard(
    watch,
    () => setHex(HEX_IDLE),
    hexEl,
    () => [hex.draft ?? "", rgbHex(color)],
  );
  const toHex = (next: HexState) => {
    if (next.draft === null) guard.end();
    else if (hex.draft === null) guard.begin();
    setHex(next);
  };
  const settle = (leaving: boolean) => {
    const r = (leaving ? blurHex : settleHex)(hex, value, mixed, () =>
      guard.mayWrite(() => rgbHex(color), leaving),
    );
    toHex(r.state);
    if (r.commit !== undefined) onChange(r.commit, "rgb");
  };
  // the alpha's mark names the whole colour, as the row shows it
  const alphaWatch: DraftWatch | undefined = watch && {
    ...watch,
    stale: (newer) => watch.stale(newer === null ? null : value),
    dropped: (typed) => watch.dropped?.(`${typed}${t("kit.colorField.alphaUnit")}`, value),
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

  const label = (
    <span ref={nameEl} id={nameId} className="k-inline-num-name">
      {name}
    </span>
  );

  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of three controls, named by its visible name
    <div
      role="group"
      aria-labelledby={nameId}
      className={`k-colorfield${disabled ? " k-colorfield--disabled" : ""}${className ? ` ${className}` : ""}`}
    >
      {nameCut ? (
        <Tooltip title={name} describe={false}>
          {label}
        </Tooltip>
      ) : (
        label
      )}
      <span className="k-colorfield-parts">
        <span className="k-colorfield-swatch" data-mixed={mixed || undefined}>
          <span
            className="k-colorfield-fill"
            style={{ "--k-colorfield": mixed ? "transparent" : value } as CSSProperties}
          />
          <input
            ref={pick}
            type="color"
            className="k-colorfield-pick"
            aria-label={t("kit.colorField.pick")}
            disabled={disabled}
            value={rgbHex(color)}
            onChange={(e) => {
              const next = withPicked(color, e.target.value);
              if (next === undefined) return;
              session.input();
              onChange(next, "rgb");
            }}
            onBlur={session.end}
          />
        </span>
        <input
          ref={hexEl}
          className="k-colorfield-hex"
          type="text"
          spellCheck={false}
          maxLength={7}
          placeholder={mixed ? MIXED_MARK : undefined}
          aria-label={t("kit.colorField.hex")}
          aria-invalid={bad || undefined}
          aria-describedby={idList(bad && errorId, mixed && mixedNoteId(nameId))}
          disabled={disabled}
          value={shown}
          onChange={(e) => toHex(typeHex(e.target.value))}
          onBlur={() => settle(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter") settle(false);
            else if (e.key === "Escape") {
              const r = escapeHex(hex);
              if (!r.handled) return; // not ours: a dialog's
              e.preventDefault();
              e.stopPropagation();
              toHex(r.state);
            }
          }}
        />
        {mixedNote(nameId, mixed)}
        <InlineNumber
          name={t("kit.colorField.alpha")}
          unit={t("kit.colorField.alphaUnit")}
          value={alphaPercent(color[3])}
          mixed={alphaMixed}
          min={0}
          max={100}
          decimals={0}
          disabled={disabled ?? false}
          compact
          scrub
          onCommit={(pct, _via, by) => onChange(withAlphaPercent(color, pct), "alpha", by)}
          {...(onGestureStart ? { onGestureStart } : {})}
          onGestureEnd={(kept) => onGestureEnd?.(kept)}
          error={{ what: t("kit.colorField.alphaWhat"), fix: t("kit.colorField.alphaFix") }}
          {...(alphaWatch ? { watch: alphaWatch } : {})}
        />
      </span>
      {errorTip(
        errorId,
        hexEl,
        hex.invalid
          ? { what: t("kit.colorField.hexWhat"), fix: t("kit.colorField.hexFix") }
          : (error ?? null),
      )}
    </div>
  );
}

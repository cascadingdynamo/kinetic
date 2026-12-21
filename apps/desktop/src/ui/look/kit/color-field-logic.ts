/**
 * ColorField's rules without the markup: how typed hex text becomes a colour (and what Esc,
 * Enter and an outside change do to it), the alpha's percent and byte, and the picker's session
 * (a drag in the system picker is one gesture). Pure, so the unit tests can pin them.
 */
import { formatColor, parseColor, type Rgba } from "@kinetic/engine";

/** What an unreadable value shows as: the engine never hands one over. */
const UNREADABLE: Rgba = [0, 0, 0, 255];

/** The colour a value holds. */
export const readColor = (value: string): Rgba => parseColor(value) ?? UNREADABLE;
/** A colour as the engine writes it (lowercase `#rrggbb`, `#rrggbbaa` below full alpha). */
export const formatHex = (color: Rgba): string => formatColor(color);
/** The colour's RGB alone, `#rrggbb`: what the hex box shows (alpha is the % field's). */
export const rgbHex = (color: Rgba): string => formatColor([color[0], color[1], color[2], 255]);
export const alphaPercent = (a: number): number => Math.round((a / 255) * 100);
export const alphaByte = (pct: number): number => Math.round((pct / 100) * 255);

/** `color` with its alpha set to `pct` percent, as colour text. */
export const withAlphaPercent = (color: Rgba, pct: number): string =>
  formatColor([color[0], color[1], color[2], alphaByte(pct)]);

/** `color` with the picker's `#rrggbb`, keeping its alpha; undefined if the picker said nothing readable. */
export function withPicked(color: Rgba, picked: string): string | undefined {
  const rgb = parseColor(picked);
  return rgb ? formatColor([rgb[0], rgb[1], rgb[2], color[3]]) : undefined;
}

/** The hex box: the text being typed (null: showing the value), and whether it is not a colour. */
export interface HexState {
  draft: string | null;
  invalid: boolean;
}
export const HEX_IDLE: HexState = { draft: null, invalid: false };

/** Typing: the text is a draft again, and not yet wrong. */
export const typeHex = (text: string): HexState => ({ draft: text, invalid: false });

/**
 * Enter or leaving the box: a colour is kept (`commit` is its text, undefined when it is the value
 * already) and the box shows the value again; anything else keeps the draft and marks it invalid.
 * The box takes `#rrggbb`; a missing `#` is added; the value's alpha is kept (it is the % field's).
 * A change is written only when `mayWrite` agrees (the draft guard); else nothing is committed and
 * the draft stays as it is.
 */
export function settleHex(
  state: HexState,
  value: string,
  /** Several colours: `value` is only the first's, so its own code is still a change. */
  mixed = false,
  mayWrite: () => boolean = () => true,
): { state: HexState; commit: string | undefined } {
  if (state.draft === null) return { state, commit: undefined };
  const typed = state.draft.trim();
  const code = typed.startsWith("#") ? typed : `#${typed}`;
  const read = code.length === 7 ? parseColor(code) : null;
  if (!read) return { state: { draft: state.draft, invalid: true }, commit: undefined };
  const alpha = readColor(value)[3];
  const next = formatColor([read[0], read[1], read[2], alpha]);
  const same = !mixed && next === formatColor(readColor(value));
  if (!same && !mayWrite()) return { state, commit: undefined };
  return { state: HEX_IDLE, commit: same ? undefined : next };
}

/**
 * Leaving the box, as InlineNumber's blur: a good code is kept, a bad one is dropped quietly (the
 * box shows the value again, no flag, no tip). The tip is for Enter while the box has the focus.
 */
export function blurHex(
  state: HexState,
  value: string,
  mixed = false,
  mayWrite: () => boolean = () => true,
): { state: HexState; commit: string | undefined } {
  const r = settleHex(state, value, mixed, mayWrite);
  return r.state.invalid ? { state: HEX_IDLE, commit: undefined } : r;
}

/** Esc: back to the last kept colour. `handled` is false when there was nothing to undo (Esc is
    then a dialog's). */
export function escapeHex(state: HexState): { state: HexState; handled: boolean } {
  return { state: HEX_IDLE, handled: state.draft !== null || state.invalid };
}

/**
 * The system picker's session: from its first `input` to its `change` (the picker closed with a
 * colour) or the swatch losing focus. The first input starts the gesture, the end ends it as
 * kept (the picker's own cancel is not reported to the page, so a cancel is never promised).
 */
export function pickerSession(on: { start?: () => void; end?: (kept: boolean) => void }) {
  let open = false;
  return {
    input(): void {
      if (open) return;
      open = true;
      on.start?.();
    },
    end(): void {
      if (!open) return;
      open = false;
      on.end?.(true);
    },
  };
}

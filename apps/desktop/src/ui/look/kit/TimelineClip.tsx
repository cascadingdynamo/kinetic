/**
 * TimelineClip: one clip on a Timeline lane (look picks T1 A and T2 A, 2026-12-06). The clip's
 * name in a fixed-width label with an ellipsis over a row of diamonds, one per frame that has
 * keys, the one at `now` (the playhead, given only to a clip with a key there) filled. Memoised:
 * a clip draws again only when its own props change, so playing redraws the clips the playhead
 * meets, not all of them. Selected: an accent ring inside the box (one rule for one
 * clip or many; the clip's own body and its diamonds stay readable). A colour label (`tint`, one of
 * the `--k-label-*` hues) is a quiet tint of the whole body, never a stripe or a border. Off
 * (`enabled` false, owner pick B): its tint kept whole, a strong hatch over it and a dimmer name.
 * Grouped (owner pick B): a link badge after the name, in a slot every clip keeps (nothing moves
 * when a clip joins a group); the pointer on a grouped clip rings its group's other clips
 * (`mate`, the caller's: `onHover` says which clip the pointer is on), hover only.
 *
 * Its place is the caller's numbers, in pixels: `x` and `w` along the lane, `y` its lane's top
 * (the Timeline's scene, `panels/timeline/scene.ts`); they reach the CSS as custom properties,
 * never as lengths in a style. Every state is drawn inside the same box: nothing moves when the
 * selection, the playhead or the name changes.
 *
 * Pointer presses are the lanes' (they hit-test what is under the pointer: a diamond, an edge, the
 * body); a press never takes the focus, so Space after a click still plays. The keyboard reaches
 * the clip as a toggle button: Enter or Space selects it (`onSelect`, with Shift adding to the
 * selection and Ctrl toggling it, as a click does). The full name is in the tooltip and the
 * accessible name.
 */
import { type CSSProperties, memo } from "react";
import { listText, t } from "../../../shared/strings/index.js";
import { KeyframeIcon, type KeyframeShape, LinkIcon } from "../icons.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";
import { KEY_ROW_HEIGHT } from "./timeline-geometry.js";

export interface TimelineClipKey {
  readonly id: string;
  readonly shape: KeyframeShape;
  readonly selected: boolean;
  readonly frame: number;
  /** From the clip's left edge, in pixels. */
  readonly x: number;
}

export interface TimelineClipProps {
  /** The clip's id: `data-clip`, for the lanes' hit-test and for tests. */
  id: string;
  /** What the label shows: the clip's name (the user's words). */
  name: Text<"tooltip">;
  /** Its accessible name: the caller's words for the clip, such as its name, track, start and
      end, and its state (the Timeline's `clipLabel`). */
  label: Text<"aria">;
  x: number;
  w: number;
  y: number;
  /** How far right of the clip's left edge the name sits (0: at its start), in pixels: a clip
      that starts left of the view keeps its name in view. */
  nameX?: number;
  selected: boolean;
  enabled: boolean;
  /** In a group of two or more: the link badge shows in its slot. */
  grouped?: boolean;
  /** Another clip of the pointed-at clip's group: ringed while the pointer is there. */
  mate?: boolean;
  /** The pointer came onto this clip (its id) or left it (null). Keep it the same function
      between renders, or every clip draws again. */
  onHover?: (id: string | null) => void;
  /** An audio clip's waveform (Task 39): one height per column, 0 to 1, across the clip, drawn
      under the name around a centre line (all 0: a flat line, a file with no sound to show).
      None while it is being made. */
  wave?: { heights: readonly number[]; span: number } | undefined;
  /** A colour label's hue name (`--k-label-<tint>`): the body is tinted with it. */
  tint?: string | undefined;
  keys: readonly TimelineClipKey[];
  /** The value rows under an open clip and their names: null where this clip leaves its track's
      row empty. */
  keyRowNames?: readonly Text<"tooltip">[] | undefined;
  keyRows?: readonly (readonly TimelineClipKey[] | null)[];
  /** The frame of the key the playhead is on, if it is on one (its diamond is filled). */
  now?: number | null;
  /** The keyboard chose it (Enter or Space on the focused clip): its id and the keys held. Keep
      it the same function between renders, or every clip draws again. */
  onSelect: (id: string, keys: { shift: boolean; ctrl: boolean }) => void;
}

export const TimelineClip = memo(function TimelineClip({
  id,
  name,
  label,
  x,
  w,
  y,
  nameX = 0,
  selected,
  enabled,
  tint,
  keys,
  keyRows,
  keyRowNames,
  now = null,
  onSelect,
  grouped = false,
  mate = false,
  onHover,
  wave,
}: TimelineClipProps) {
  const cls = `k-tlclip${selected ? " k-tlclip--selected" : ""}${enabled ? "" : " k-tlclip--off"}${tint ? ` k-tlclip--tint-${tint}` : ""}${mate ? " k-tlclip--mate" : ""}`;
  return (
    <div
      className={cls}
      data-clip={id}
      data-focus-scope={`clip:${id}`}
      onPointerEnter={onHover ? () => onHover(id) : undefined}
      onPointerLeave={onHover ? () => onHover(null) : undefined}
      style={
        {
          "--k-tlclip-x": x,
          "--k-tlclip-w": w,
          "--k-tlclip-y": y,
          "--k-tlclip-name-x": nameX,
        } as CSSProperties
      }
    >
      <Tooltip title={name}>
        <button
          type="button"
          className="k-tlclip-body"
          aria-label={label}
          aria-pressed={selected}
          aria-description={
            keys.length || keyRows?.some(Boolean)
              ? listText([
                  t("timeline.key.step"),
                  ...(keyRowNames ?? []).filter((_, i) => keyRows?.[i]),
                ])
              : undefined
          }
          aria-keyshortcuts={keys.length ? "ArrowUp ArrowDown Shift+F10" : undefined}
          onClick={(e) => {
            // a press is the lanes' (it hit-tests); only the keyboard's click (no pointer) is ours
            if (e.detail === 0) onSelect(id, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
          }}
        >
          <span className="k-tlclip-title">
            <span className="k-tlclip-name">{name}</span>
            <span className="k-tlclip-group" aria-hidden="true">
              {grouped && <LinkIcon size="xs" />}
            </span>
          </span>
          {wave && <Wave heights={wave.heights} span={wave.span} />}
          {keys.length > 0 && (
            <span className="k-tlclip-keys" aria-hidden="true">
              <Marks keys={keys} now={now} />
            </span>
          )}
        </button>
      </Tooltip>
      {keyRows && keyRows.length > 0 && (
        <div
          className="k-tlclip-rows"
          aria-hidden="true"
          style={{ "--k-tlclip-row-height": KEY_ROW_HEIGHT } as CSSProperties}
        >
          {keyRows.map((row, i) =>
            row ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: the lane slot itself is its row number
              <Tooltip key={i} title={keyRowNames?.[i] ?? name}>
                <span className="k-tlclip-row" data-key-row={i}>
                  <Marks keys={row} now={now} />
                </span>
              </Tooltip>
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: the lane slot itself is its row number
              <span key={i} className="k-tlclip-row k-tlclip-row--none" />
            ),
          )}
        </div>
      )}
    </div>
  );
});

function Marks({ keys, now }: { keys: readonly TimelineClipKey[]; now: number | null }) {
  return keys.map((k) => (
    <span
      key={k.id}
      data-key={k.id}
      className={`k-tlclip-key${k.frame === now ? " k-tlclip-key--now" : ""}${k.selected ? " k-tlclip-key--selected" : ""}`}
      style={{ "--k-tlclip-key-x": k.x } as CSSProperties}
    >
      <KeyframeIcon size="xs" shape={k.shape} mark={k.frame === now ? "on-key" : "off"} />
    </span>
  ));
}

const n = (v: number) => String(Math.round(v * 1000) / 1000);

/** A waveform: tops left to right, bottoms back, around a centre line; a viewBox one unit a
    column and two high. The span crops the last partial column without shifting the rest. */
export function Wave({
  heights,
  span,
  fill = false,
}: {
  heights: readonly number[];
  span: number;
  /** It fills the box it is in; else it stands in a clip's body. */
  fill?: boolean;
}) {
  const cols = heights.length;
  const tops = heights.map((h, i) => `${n(i + 0.5)} ${n(1 - h)}`);
  const bottoms = heights.map((h, i) => `${n(i + 0.5)} ${n(1 + h)}`).reverse();
  const d = cols > 0 ? `M${[...tops, ...bottoms].join("L")}Z` : "";
  return (
    <svg
      className={fill ? "k-tlclip-wave-fill" : "k-tlclip-wave"}
      aria-hidden="true"
      focusable="false"
      viewBox={`0 0 ${Math.max(1, span)} 2`}
      preserveAspectRatio="none"
    >
      <path className="k-tlclip-wave-mid" d={`M0 1H${Math.max(1, cols)}`} />
      {heights.some((h) => h > 0) && <path className="k-tlclip-wave-shape" d={d} />}
    </svg>
  );
}

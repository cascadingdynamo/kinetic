/* Drop regions of the docking compass: pure geometry, ported from the docking spike.
   The whole hovered panel is the target, split into square rings around its centre:
   inner = stack as a tab, middle = new column/row beside this panel, outer = the spanning one. */
import type { Scope, Side } from "./tree.js";

export type Rect = { x: number; y: number; w: number; h: number };
export type ChoiceKey = "stack" | Side | `${Side}-span`;
/** One compass button: one complete choice (where + how wide). dx/dy place its icon. */
export type Choice = {
  k: ChoiceKey;
  dx: -2 | -1 | 0 | 1 | 2;
  dy: -2 | -1 | 0 | 1 | 2;
  side?: Side;
  scope?: Scope;
  outer?: boolean;
};
export type Button = Choice & { x: number; y: number };
export type Compass = { cx: number; cy: number; box: Rect; buttons: Button[] };

export const COMPASS_CHOICES: readonly Choice[] = [
  { k: "stack", dx: 0, dy: 0 },
  { k: "left", dx: -1, dy: 0, side: "left", scope: "panel" },
  { k: "right", dx: 1, dy: 0, side: "right", scope: "panel" },
  { k: "top", dx: 0, dy: -1, side: "top", scope: "panel" },
  { k: "bottom", dx: 0, dy: 1, side: "bottom", scope: "panel" },
  { k: "left-span", dx: -2, dy: 0, side: "left", scope: "span", outer: true },
  { k: "right-span", dx: 2, dy: 0, side: "right", scope: "span", outer: true },
  { k: "top-span", dx: 0, dy: -2, side: "top", scope: "span", outer: true },
  { k: "bottom-span", dx: 0, dy: 2, side: "bottom", scope: "span", outer: true },
];

const INNER_RING = 0.28;
const OUTER_RING = 0.72;
const NEAR_ICON = 0.5;
const FAR_ICON = 0.84;

/** The largest part of `box` outside `home` (the moved panel's own spot), or `box` itself. */
function clipAway(box: Rect, home: Rect | null): Rect {
  if (!home) return box;
  const bx1 = box.x + box.w;
  const by1 = box.y + box.h;
  const hx1 = home.x + home.w;
  const hy1 = home.y + home.h;
  if (!(home.x < bx1 && hx1 > box.x && home.y < by1 && hy1 > box.y)) return box;
  const parts: Rect[] = [
    { x: box.x, y: box.y, w: box.w, h: home.y - box.y },
    { x: box.x, y: hy1, w: box.w, h: by1 - hy1 },
    { x: box.x, y: box.y, w: home.x - box.x, h: box.h },
    { x: hx1, y: box.y, w: bx1 - hx1, h: box.h },
  ].filter((r) => r.w > 0 && r.h > 0);
  parts.sort((a, b) => b.w * b.h - a.w * a.h);
  return parts[0] ?? box;
}

/** Place the buttons: icons sit inside the region they stand for (centre, halfway, near the edge). */
export function buildCompass(box: Rect, home: Rect | null, choices: Choice[]): Compass {
  const b = clipAway(box, home);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const f = (d: number): number => Math.sign(d) * (Math.abs(d) === 1 ? NEAR_ICON : FAR_ICON);
  const buttons = choices.map((c) => ({
    ...c,
    x: cx + (f(c.dx) * b.w) / 2,
    y: cy + (f(c.dy) * b.h) / 2,
  }));
  return { cx, cy, box: b, buttons };
}

/** The choice under the pointer, with fallbacks when a region's own choice is hidden. */
export function pickRegion(compass: Compass, px: number, py: number): Choice | null {
  const by = (k: ChoiceKey): Button | undefined => compass.buttons.find((b) => b.k === k);
  const nx = (px - compass.cx) / (compass.box.w / 2);
  const ny = (py - compass.cy) / (compass.box.h / 2);
  const r = Math.max(Math.abs(nx), Math.abs(ny));
  const dir: Side =
    Math.abs(nx) >= Math.abs(ny) ? (nx < 0 ? "left" : "right") : ny < 0 ? "top" : "bottom";
  const span: ChoiceKey = `${dir}-span`;
  if (r < INNER_RING) return by("stack") ?? by(dir) ?? by(span) ?? null;
  if (r > OUTER_RING) return by(span) ?? by(dir) ?? null;
  return by(dir) ?? by(span) ?? null;
}

/** Keep only choices that change something, and only the first of any with the same result.
    `signature` describes the planned layout; null means the drop would change nothing. */
export function dedupeChoices(plans: { choice: Choice; signature: string | null }[]): Choice[] {
  const seen = new Set<string>();
  const out: Choice[] = [];
  for (const { choice, signature } of plans) {
    if (signature === null || seen.has(signature)) continue;
    seen.add(signature);
    out.push(choice);
  }
  return out;
}

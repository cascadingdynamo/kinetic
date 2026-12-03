/* Which tabs a narrow strip shows (#93). Pure: the strip measures, this decides. A tab is shown
   whole or not at all, and the group's shown tab always is. The tabs the strip showed before stay
   while they still fit (in strip order, so a narrower strip lets the later ones go first): a click
   on a shown tab never hides another one. Room left over is filled in strip order. Each pass
   stops at the first tab that does not fit, so no later, smaller tab slips into a gap. Once any
   tab is hidden, the tabs keep clear of the overflow button at the strip's end; a shown tab wider
   than that room alone is capped to it (its title ends in an ellipsis). In a strip so narrow
   that the shown tab could not keep even its close button beside the button (a group at its
   60 px minimum), the button steps aside and the tab takes the strip. */

/** Rounding slack, in px: measured widths are fractional, and a strip exactly as wide as its
    tabs must not flip between showing and hiding one. */
const SLACK = 0.5;

export interface FitInput {
  /** each tab's width, in strip order */
  widths: readonly number[];
  /** the shown tab's index, or -1 for none */
  active: number;
  /** the width the tabs may use when none is hidden */
  room: number;
  /** the overflow button's width, kept clear once any tab is hidden */
  more: number;
  /** which tabs the strip showed before (none: a fresh strip, filled from the start) */
  kept?: readonly boolean[];
  /** the shown tab's width with no title (its padding, badge slot and close button) */
  least?: number;
}

export interface Fit {
  /** for each tab, in strip order: is it in the strip? */
  shown: boolean[];
  /** the shown tab's width cap (px) when it alone is wider than its room */
  cap: number | null;
  /** the overflow button is shown (some tab is hidden and there is room for it) */
  button: boolean;
}

export function fitTabs({ widths, active, room, more, kept, least = 0 }: FitInput): Fit {
  const total = widths.reduce((a, w) => a + w, 0);
  if (total <= room + SLACK) return { shown: widths.map(() => true), cap: null, button: false };
  const budget = room - more + SLACK;
  const shown = widths.map((_, i) => i === active);
  const own = widths[active] ?? 0;
  if (own > budget) {
    if (room - more + SLACK >= least) {
      return { shown, cap: Math.max(0, Math.floor(room - more)), button: true };
    }
    return { shown, cap: own > room + SLACK ? Math.max(0, Math.floor(room)) : null, button: false };
  }
  let used = own;
  /** adds tab `i`; false when it does not fit (the pass stops there) */
  const add = (i: number): boolean => {
    if (shown[i]) return true;
    const w = widths[i] ?? 0;
    if (used + w > budget) return false;
    shown[i] = true;
    used += w;
    return true;
  };
  for (let i = 0; i < widths.length; i++) if (kept?.[i] && !add(i)) break;
  for (let i = 0; i < widths.length; i++) if (!add(i)) break;
  return { shown, cap: null, button: shown.some((s) => !s) };
}

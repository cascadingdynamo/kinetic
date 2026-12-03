/* Which tabs a narrow strip shows (#93). Pure: the strip measures, this decides. A tab is shown
   whole or not at all; the group's shown tab is always shown; the others fill from the strip's
   start, in strip order, up to the first one that does not fit (so the strip never has a gap
   that a later, smaller tab slipped into). Once any tab is hidden, the tabs keep clear of the
   overflow button at the strip's end. */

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
}

/** For each tab, in strip order: is it in the strip? */
export function fitTabs({ widths, active, room, more }: FitInput): boolean[] {
  const total = widths.reduce((a, w) => a + w, 0);
  if (total <= room + SLACK) return widths.map(() => true);
  const budget = room - more + SLACK;
  const shown = widths.map((_, i) => i === active);
  let used = widths[active] ?? 0;
  for (let i = 0; i < widths.length; i++) {
    if (i === active) continue;
    const w = widths[i] ?? 0;
    if (used + w > budget) break;
    shown[i] = true;
    used += w;
  }
  return shown;
}

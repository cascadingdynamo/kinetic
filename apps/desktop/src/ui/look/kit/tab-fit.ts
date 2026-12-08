/* Which tabs a narrow strip shows (#93): the dock's (layout/tab-overflow.ts) and the kit's
   FileTabs. Pure: the strip measures, this decides. A tab is shown
   whole or not at all, and the group's shown tab always is. The tabs the strip showed before stay
   while they still fit (in strip order, so a narrower strip lets the later ones go first): a click
   on a shown tab never hides another one. Room left over is filled in strip order, unless a kept
   tab had to go (a narrowing strip never brings a tab in). Each pass stops at the first tab that
   does not fit, so no later, smaller tab slips into a gap. Once any tab is hidden, the tabs keep
   clear of the overflow button at the strip's end; a shown tab wider than that room alone is
   capped to it (its title ends in an ellipsis); a group's only tab keeps no room for a button
   that never shows (nothing can be hidden). The button is the only way to the hidden tabs
   by keyboard and screen reader, so in a narrower strip it wins: first the shown tab gives up
   its close button (closing stays on Delete, the tab menu, the Window menu and the overflow
   list, which then lists it first: tab-overflow.ts), then the button its count (the chevron
   stays; its name still says how many). A bare tab is held at its bare width, so its title,
   already cut to nothing, does not come back in the room that frees. Only when not even the
   chevron fits does the button step aside, and the tab takes the strip. */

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
  /** the shown tab's width with no title (its padding and close button) */
  least?: number;
  /** the overflow button's width with the chevron alone (no count) */
  slim?: number;
  /** the shown tab's width with no title and no close button (its padding) */
  bare?: number;
}

export interface Fit {
  /** for each tab, in strip order: is it in the strip? */
  shown: boolean[];
  /** the shown tab's width cap (px) when it alone is wider than its room */
  cap: number | null;
  /** the overflow button is shown (some tab is hidden and there is room for it) */
  button: boolean;
  /** the button shows the chevron alone (no room for its count) */
  slim: boolean;
  /** the shown tab drops its close button (no room for it beside the button) */
  bare: boolean;
}

export function fitTabs({
  widths,
  active,
  room,
  more,
  kept,
  least = 0,
  slim = more,
  bare = least,
}: FitInput): Fit {
  const total = widths.reduce((a, w) => a + w, 0);
  const all = { slim: false, bare: false };
  if (total <= room + SLACK) {
    return { shown: widths.map(() => true), cap: null, button: false, ...all };
  }
  const budget = room - more + SLACK;
  const shown = widths.map((_, i) => i === active);
  const own = widths[active] ?? 0;
  if (own > budget) {
    /** the button `b` wide leaves the shown tab `need` */
    const fits = (b: number, need: number) => room - b + SLACK >= need;
    const cap = (b: number) => Math.max(0, Math.floor(room - b));
    // a group's only tab: nothing can be hidden, so there is no button and no room is kept for
    // one (v0.7.2 kept it, and a lone tab in a narrow column went bare for an invisible button)
    const alone = widths.length === 1;
    const whole = alone ? 0 : more;
    if (fits(whole, least)) return { shown, cap: cap(whole), button: !alone, ...all };
    // once bare, the tab stays at its bare width: the room its close button (then the button's
    // count) gives back does not bring the title back while the strip narrows (rounded down, so
    // the cap is the same at every width; at most the SLACK over the button, as `fits` allows)
    const held = Math.max(0, Math.floor(bare));
    if (fits(whole, bare)) return { shown, cap: held, button: !alone, slim: false, bare: true };
    if (!alone && fits(slim, bare))
      return { shown, cap: held, button: true, slim: true, bare: true };
    const over = own > room + SLACK ? Math.max(0, Math.floor(room)) : null;
    return { shown, cap: over, button: false, ...all };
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
  let dropped = false;
  for (let i = 0; i < widths.length && !dropped; i++) if (kept?.[i] && !add(i)) dropped = true;
  if (!dropped) for (let i = 0; i < widths.length; i++) if (!add(i)) break;
  return { shown, cap: null, button: shown.some((s) => !s), ...all };
}

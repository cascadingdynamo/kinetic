/**
 * How many Tab presses `tabInto` allows: one full cycle through the page's tabbable elements
 * (counted once, when it starts) and one more, so a target that exists is always reached and a
 * missing one fails after a cycle, not at a made-up number.
 */

/** The elements Tab can stop on, as a CSS selector (a `[tabindex="-1"]` or disabled one is out). */
export const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const tabLimit = (tabbable: number): number => tabbable + 1;

/** The message when Tab went round the whole page without reaching `selector`. */
export const tabFailure = (selector: string, presses: number, tabbable: number): string =>
  `Tab never reached ${selector} in ${presses} presses (${tabbable} tabbable elements on the page)`;

/**
 * A menu's type-ahead (WAI-ARIA menu pattern): typing a character moves to the next item whose
 * name starts with what was typed, case-blind; letters typed in quick succession (under
 * `TYPEAHEAD_MS` apart) build one prefix ("bl" finds Blur past Box). Pure, so it is tested
 * without a window; `Menu` keeps the typed prefix and its time.
 */

/** Letters further apart than this start a new prefix. */
export const TYPEAHEAD_MS = 500;

const startsWith = (name: string, prefix: string) =>
  name.length >= prefix.length &&
  name.slice(0, prefix.length).localeCompare(prefix, undefined, { sensitivity: "base" }) === 0;

/**
 * The index of the item to move to: from the one after `from` (from `from` itself while the prefix
 * grows, so "bl" stays on Blur), wrapping, the first enabled one whose name starts with `prefix`;
 * -1 when none does.
 */
export function typeAheadIndex(
  names: readonly { name: string; disabled?: boolean }[],
  from: number,
  prefix: string,
): number {
  const n = names.length;
  if (n === 0 || prefix === "") return -1;
  const start = prefix.length > 1 && from >= 0 ? from : from + 1;
  for (let k = 0; k < n; k++) {
    const i = (((start + k) % n) + n) % n;
    const item = names[i];
    if (item && !item.disabled && startsWith(item.name.trim(), prefix)) return i;
  }
  return -1;
}

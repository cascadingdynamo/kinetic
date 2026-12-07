/**
 * The one way a list crosses the extension boundary into the host (review of Task 30, C1): read
 * `length` once, then each index once, into a fresh host array. Never a method of the extension's
 * list (`map`, `every`, its iterator, a `Symbol.species` constructor), never a hold on the list
 * itself, so nothing the extension does after the call (or inside a getter or a Proxy) can change
 * what was checked.
 */
export type ListCopy =
  | { readonly list: unknown[] }
  | { readonly problem: "notList" }
  | { readonly problem: "tooLong"; readonly length: number };

/** A copy of `v` if it is a list of at most `max` items; a throw while reading is `notList`. */
export function copyList(v: unknown, max: number): ListCopy {
  try {
    if (!Array.isArray(v)) return { problem: "notList" };
    const n: unknown = v.length;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0) return { problem: "notList" };
    if (n > max) return { problem: "tooLong", length: n };
    const list: unknown[] = [];
    for (let i = 0; i < n; i++) list.push(v[i]);
    return { list };
  } catch {
    return { problem: "notList" };
  }
}

/**
 * Where a validation problem is, in a form a change elsewhere doesn't move (#259): each list
 * index whose item has an id is that id (`tracks.#main.clips.#cap3.from`), so removing an earlier
 * clip leaves the place of a later clip's error as it was. An item with no id (a hand-written
 * clip missing one) is its place among the list's items with no id (`clips.@0`), which removing an
 * item that has one doesn't move either. Two errors are the same error when their kind (code) and
 * this place match: main's write gate and an undo judged against its document from before
 * (`applyBatch`'s `judgedBy`) both count errors this way.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const idOf = (item: unknown): string | undefined =>
  isObj(item) && typeof item.id === "string" ? item.id : undefined;

/** A list item's place: `#id`, or `@n` for the n-th item with no id. */
function itemPlace(list: readonly unknown[], index: number): string {
  const id = idOf(list[index]);
  if (id !== undefined) return `#${id}`;
  if (index < 0 || index >= list.length) return String(index);
  return `@${list.slice(0, index).filter((i) => idOf(i) === undefined).length}`;
}

/** `path` in `doc` as stable places (above). */
export function stablePath(doc: unknown, path: readonly (string | number)[]): string {
  const out: string[] = [];
  let at: unknown = doc;
  for (const step of path) {
    out.push(Array.isArray(at) && typeof step === "number" ? itemPlace(at, step) : String(step));
    at = isObj(at) || Array.isArray(at) ? (at as Obj)[step] : undefined;
  }
  return out.join(".");
}

/** A problem of `doc` as its kind and stable place: equal keys are the same error. */
export function problemKey(
  doc: unknown,
  p: { code: string; path: readonly (string | number)[] },
): string {
  return `${p.code}\0${stablePath(doc, p.path)}`;
}

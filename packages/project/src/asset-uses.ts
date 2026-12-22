/**
 * The one walk for "which asset ids does this value hold": an asset prop's value, each key of a
 * keyed one, and every asset inside list items and object members, at any depth. Validation
 * (unknown or wrong-kind assets) and `clipsByAsset` (is the asset still used?) both read it, so
 * they can't disagree about where an asset id may sit.
 */
import { isKeyframed, type PropDef } from "@kinetic/engine";

type Path = (string | number)[];

/** One asset id a value holds: the id (any non-empty text), the asset prop it is for, and where. */
export interface AssetUse {
  id: string;
  def: PropDef;
  path: Path;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Every asset id `value` (at `path`) holds, given its definition. A value that doesn't fit its
 * definition holds none there (validation reports its shape on its own); an empty id is "none".
 * Iterative, so a deep value can't overflow the stack.
 */
export function assetUses(def: PropDef, value: unknown, path: Path): AssetUse[] {
  const out: AssetUse[] = [];
  const stack: [PropDef, unknown, Path, boolean][] = [[def, value, path, true]];
  while (stack.length > 0) {
    const [d, v, at, top] = stack.pop() as [PropDef, unknown, Path, boolean];
    // only a prop's own value can be keyed
    if (top && isKeyframed(v)) {
      const keys = (v as { keyframes: unknown[] }).keyframes;
      for (let i = keys.length - 1; i >= 0; i--) {
        const k = keys[i];
        if (isObj(k)) stack.push([d, k.value, [...at, "keyframes", i, "value"], false]);
      }
      continue;
    }
    if (d.kind === "asset") {
      if (typeof v === "string" && v !== "") out.push({ id: v, def: d, path: at });
    } else if (d.kind === "list" && d.item && Array.isArray(v)) {
      const item = d.item;
      for (let i = v.length - 1; i >= 0; i--) stack.push([item, v[i], [...at, i], false]);
    } else if (d.kind === "object" && d.shape && isObj(v)) {
      for (const [k, sd] of Object.entries(d.shape).reverse())
        if (Object.hasOwn(v, k)) stack.push([sd, v[k], [...at, k], false]);
    }
  }
  // pushed last to first, so they come out in the order the value holds them
  return out;
}

/**
 * Every text `value` holds anywhere inside it (a key's value, a list item, an object member at any
 * depth). For a prop whose definition Kinetic can't see: any of them may be an asset.
 */
export function textsIn(value: unknown): Set<string> {
  const out = new Set<string>();
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === "string") out.add(v);
    // never spread into arguments: a list may be longer than a call takes
    else if (typeof v === "object" && v !== null) for (const x of Object.values(v)) stack.push(x);
  }
  return out;
}

import { z } from "zod";
import { assetUses } from "../asset-uses.js";
import { assetsIn } from "./add-asset.js";
import { idField, isKeyed, isObj, type Place, tracksOf } from "./clips.js";
import type { OperationContext } from "./context.js";
import { documentResultProblem } from "./rules.js";
import type { Operation, ProjectDoc } from "./types.js";
import { defAtPlace } from "./values.js";

export interface RemoveAssetPayload {
  asset: string;
}

/** Every value a prop takes: its static value, or the value of each key. */
const valuesOf = (v: unknown): unknown[] => (isKeyed(v) ? v.keyframes.map((k) => k.value) : [v]);

/**
 * The first clip that uses the asset: an audio clip's sound, or a prop (or modifier prop) that
 * holds its id where its definition has an asset (the value itself, a key, a list item or an
 * object member, as validation finds them: `assetUses`). A prop whose definition Kinetic can't
 * see (a project component without a table) counts when it or one of its keys is the id: it may
 * be an asset prop.
 */
function userOf(doc: ProjectDoc, id: string, ctx: OperationContext): string | undefined {
  for (const t of tracksOf(doc))
    for (const c of t.clips) {
      if (!isObj(c)) continue;
      if (t.kind === "audio") {
        if (c.asset === id) return String(c.id);
        continue;
      }
      const uses = (props: unknown, place: (name: string) => Place) =>
        isObj(props) &&
        Object.entries(props).some(([name, v]) => {
          const def = defAtPlace(c, place(name), ctx);
          if (def === undefined) return valuesOf(v).includes(id);
          return assetUses(def, v, []).some((u) => u.id === id);
        });
      if (uses(c.props, (name) => ({ in: "props", name }))) return String(c.id);
      const mods = Array.isArray(c.modifiers) ? c.modifiers : [];
      if (
        mods.some(
          (m, index) => isObj(m) && uses(m.props, (name) => ({ in: "modifier", index, name })),
        )
      )
        return String(c.id);
    }
  return undefined;
}

/** Removes an asset no clip uses. The inverse adds it back as it was, at its place. */
export const removeAsset: Operation<RemoveAssetPayload> = {
  type: "removeAsset",
  schema: z.object({ asset: idField }) as z.ZodType<RemoveAssetPayload>,

  validate(doc, p, ctx) {
    if (!assetsIn(doc).some((a) => isObj(a) && a.id === p.asset))
      return `There is no asset "${p.asset}"`;
    const user = userOf(doc, p.asset, ctx);
    if (user !== undefined)
      return `Asset "${p.asset}" is used by clip "${user}". Change or remove that clip first.`;
    return null;
  },

  apply(doc, p) {
    return { ...doc, assets: assetsIn(doc).filter((a) => !(isObj(a) && a.id === p.asset)) };
  },

  check(before, _p, after, ctx) {
    return documentResultProblem(before, after, ctx);
  },

  invert(before, p) {
    const assets = assetsIn(before);
    const index = assets.findIndex((a) => isObj(a) && a.id === p.asset);
    return { type: "addAsset", payload: { asset: assets[index], index } };
  },
};

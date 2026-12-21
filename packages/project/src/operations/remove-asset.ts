import { quoted, say } from "@kinetic/engine";
import { z } from "zod";
import { assetUses, holdsText } from "../asset-uses.js";
import { assetsIn } from "./add-asset.js";
import { idField, isObj, type Place, tracksOf } from "./clips.js";
import type { OperationContext } from "./context.js";
import { neighboursAt } from "./neighbours.js";
import { notFound } from "./refusal.js";
import { outsideClipsResultProblem } from "./rules.js";
import type { Operation, ProjectDoc } from "./types.js";
import { defAtPlace } from "./values.js";

export interface RemoveAssetPayload {
  asset: string;
}

/**
 * The first clip that uses the asset: an audio clip's sound, or a prop (or modifier prop) that
 * holds its id where its definition has an asset (the value itself, a key, a list item or an
 * object member, as validation finds them: `assetUses`). A prop whose definition Kinetic can't
 * see (a project component without a table) counts when the id is anywhere inside it: any of its
 * values may be an asset.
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
          if (def === undefined) return holdsText(v, id);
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

/**
 * Removes an asset no clip uses (every asset with that id, when the file holds it twice). The
 * inverse (restoreAsset) puts each back as it was, at its place.
 */
export const removeAsset: Operation<RemoveAssetPayload> = {
  type: "removeAsset",
  about: {
    summary: "Removes an asset nothing uses (the file stays). Undo puts it back.",
    whenToUse:
      "To drop an asset no clip uses any more. If a clip still uses it, change or remove that clip first (setProp, removeClip).",
    verify: {
      kind: "read",
      why: "Nothing used it, so no frame changes: read the project back to check it is gone.",
    },
    fields: { asset: "The id of the asset." },
    example: { asset: "inter" },
    refusals: [
      { when: "a clip uses the asset", payload: { asset: "music" } },
      { when: "there is no such asset", payload: { asset: "nope" } },
    ],
  },
  schema: z.object({ asset: idField }) as z.ZodType<RemoveAssetPayload>,

  validate(doc, p, ctx) {
    if (!assetsIn(doc).some((a) => isObj(a) && a.id === p.asset))
      return notFound(
        "asset.notFound",
        say`asset`,
        p.asset,
        assetsIn(doc).flatMap((a) => (isObj(a) && typeof a.id === "string" ? [a.id] : [])),
        { field: "asset" },
      );
    const user = userOf(doc, p.asset, ctx);
    if (user !== undefined)
      return say`Asset ${quoted(p.asset)} is used by clip ${quoted(user)}. Change or remove that clip first.`;
    return null;
  },

  apply(doc, p) {
    return { ...doc, assets: assetsIn(doc).filter((a) => !(isObj(a) && a.id === p.asset)) };
  },

  check(before, _p, after, ctx) {
    return outsideClipsResultProblem(before, after, ctx);
  },

  invert(before, p) {
    const assets = assetsIn(before).flatMap((asset, index) =>
      isObj(asset) && asset.id === p.asset ? [{ asset, index }] : [],
    );
    // one asset goes back next to its neighbours; the same id twice (#259) by index alone
    const only = assets.length === 1 ? (assets[0] as { index: number }) : undefined;
    const place = only ? neighboursAt(assetsIn(before), only.index) : {};
    return { type: "restoreAsset", payload: { assets: assets.map((a) => ({ ...a, ...place })) } };
  },
};

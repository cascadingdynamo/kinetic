import { joined, quoted, say } from "@kinetic/engine";
import { z } from "zod";
import { assetsIn } from "./add-asset.js";
import { idField, isObj } from "./clips.js";
import { clipsByAsset } from "./clips-by-asset.js";
import { neighboursAt } from "./neighbours.js";
import { notFound } from "./refusal.js";
import { outsideClipsResultProblem } from "./rules.js";
import type { Operation } from "./types.js";

export interface RemoveAssetPayload {
  asset: string;
}

/** The most clips a refusal names. */
const MAX_NAMED = 5;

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
    const users = clipsByAsset(doc, ctx).get(p.asset) ?? [];
    if (users.length === 0) return null;
    if (users.length === 1)
      return say`Asset ${quoted(p.asset)} is used by clip ${quoted(users[0] ?? "")}. Change or remove that clip first.`;
    const named = joined(users.slice(0, MAX_NAMED).map(quoted), ", ");
    const more = users.length > MAX_NAMED ? say` and ${users.length - MAX_NAMED} more` : "";
    return say`Asset ${quoted(p.asset)} is used by ${users.length} clips: ${named}${more}. Change or remove them first.`;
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

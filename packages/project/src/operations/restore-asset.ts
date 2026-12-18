import { say } from "@kinetic/engine";
import { z } from "zod";
import { addAsset, assetsIn } from "./add-asset.js";
import { isObj, type Obj } from "./clips.js";
import { newIdsResultProblem } from "./rules.js";
import type { Operation } from "./types.js";
import { copyOf } from "./values.js";

export interface RestoreAssetPayload {
  /** Every asset removeAsset took, exactly as the file held it (its id included), each with its
      place in the assets once all are back, in the order of those places. More than one only
      when the file held the id twice (#259). */
  assets: { asset: Obj; index: number }[];
}

/**
 * Internal (the undo of removeAsset): puts assets back exactly as the file held them, at their
 * places. Unlike addAsset it may put back a path the shared asset path rule refuses for a new one
 * (`putsBackAssets`): a hand-written absolute path the user's file already had (#206), so such an
 * asset can be removed and the removal undone, also when the undo runs as operations (another
 * change kept after it, two-track undo). Internal, so agents and extensions still can't add a
 * path like that through it. The inverse removes them again.
 */
export const restoreAsset: Operation<RestoreAssetPayload> = {
  type: "restoreAsset",
  internal: true,
  putsBackAssets: true,
  schema: z.object({
    assets: z
      .array(z.object({ asset: z.record(z.string(), z.unknown()), index: z.number().int().min(0) }))
      .min(1),
  }) as z.ZodType<RestoreAssetPayload>,

  validate(doc, p, ctx) {
    const id = p.assets[0]?.asset.id;
    if (typeof id !== "string" || id === "") return say`An asset put back needs its id`;
    for (const [i, a] of p.assets.entries()) {
      if (a.asset.id !== id) return say`The assets put back must share one id`;
      const reason = addAsset.validate(doc, { asset: a.asset }, ctx);
      if (reason !== null) return reason;
      const prev = p.assets[i - 1];
      if (prev !== undefined && a.index <= prev.index)
        return say`The assets put back must come in the order of their places`;
      const n = assetsIn(doc).length + i;
      if (a.index > n) return say`index ${a.index} is past the end of the assets (${n} assets)`;
    }
    return null;
  },

  apply(doc, p) {
    const assets = [...assetsIn(doc)];
    for (const a of p.assets) assets.splice(a.index, 0, copyOf(a.asset));
    return { ...doc, assets };
  },

  check(before, _p, after, ctx) {
    return newIdsResultProblem(before, after, ctx);
  },

  invert(_before, p, after) {
    const put = assetsIn(after)[p.assets[0]?.index ?? 0];
    return { type: "removeAsset", payload: { asset: String(isObj(put) ? put.id : "") } };
  },
};

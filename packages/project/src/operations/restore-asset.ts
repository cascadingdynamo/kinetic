import { z } from "zod";
import { addAsset, assetsIn } from "./add-asset.js";
import { isObj, type Obj } from "./clips.js";
import { newIdsResultProblem } from "./rules.js";
import type { Operation } from "./types.js";

export interface RestoreAssetPayload {
  /** The asset exactly as the file held it, its id included. */
  asset: Obj;
  /** Its place in the assets. */
  index: number;
}

/**
 * Internal (the undo of removeAsset): puts an asset back exactly as the file held it, at its
 * place. Unlike addAsset it may put back a path the shared asset path rule refuses for a new one
 * (`putsBackAssets`): a hand-written absolute path the user's file already had (#206), so such an
 * asset can be removed and the removal undone. Internal, so agents and extensions still can't
 * add a path like that through it. The inverse removes it again.
 */
export const restoreAsset: Operation<RestoreAssetPayload> = {
  type: "restoreAsset",
  internal: true,
  putsBackAssets: true,
  schema: z.object({
    asset: z.record(z.string(), z.unknown()),
    index: z.number().int().min(0),
  }) as z.ZodType<RestoreAssetPayload>,

  validate(doc, p, ctx) {
    if (typeof p.asset.id !== "string" || p.asset.id === "")
      return "An asset put back needs its id";
    return addAsset.validate(doc, p, ctx);
  },

  apply(doc, p, ctx) {
    return addAsset.apply(doc, p, ctx);
  },

  check(before, _p, after, ctx) {
    return newIdsResultProblem(before, after, ctx);
  },

  invert(_before, p, after) {
    const put = assetsIn(after)[p.index];
    return { type: "removeAsset", payload: { asset: String(isObj(put) ? put.id : "") } };
  },
};

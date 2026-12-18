import { say } from "@kinetic/engine";
import { z } from "zod";
import { addAsset, assetsIn } from "./add-asset.js";
import { isObj, type Obj } from "./clips.js";
import { type Neighbours, neighbourFields, placeIn } from "./neighbours.js";
import { newIdsResultProblem } from "./rules.js";
import type { Operation } from "./types.js";
import { copyOf } from "./values.js";

export interface RestoreAssetPayload {
  /** Every asset removeAsset took, exactly as the file held it (its id included), each with its
      place in the assets once all are back, in the order of those places. More than one only
      when the file held the id twice (#259). With one asset, its neighbours too (`neighbours.ts`),
      which place it when one of them is there. */
  assets: ({ asset: Obj; index: number } & Neighbours)[];
}

/** Where `a` goes in `assets`: by its neighbours when it is the only one put back, else at its index. */
const placeAt = (
  assets: readonly unknown[],
  p: RestoreAssetPayload,
  { asset: _, index, ...n }: RestoreAssetPayload["assets"][0],
) => (p.assets.length === 1 ? placeIn(assets, n) : undefined) ?? index;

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
      .array(
        z.object({
          asset: z.record(z.string(), z.unknown()),
          index: z.number().int().min(0),
          ...neighbourFields,
        }),
      )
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
      const at = placeAt(assetsIn(doc), p, a);
      if (at > n) return say`index ${at} is past the end of the assets (${n} assets)`;
    }
    return null;
  },

  apply(doc, p) {
    const assets = [...assetsIn(doc)];
    for (const a of p.assets) assets.splice(placeAt(assets, p, a), 0, copyOf(a.asset));
    return { ...doc, assets };
  },

  check(before, _p, after, ctx) {
    return newIdsResultProblem(before, after, ctx);
  },

  invert(before, p, after) {
    const first = p.assets[0];
    const put = assetsIn(after)[first ? placeAt(assetsIn(before), p, first) : 0];
    return { type: "removeAsset", payload: { asset: String(isObj(put) ? put.id : "") } };
  },
};

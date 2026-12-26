import { z } from "zod";
import { idField } from "./clips.js";
import { applyMembers, restoreMembersCall, targetOf } from "./members.js";
import { isReason } from "./refusal.js";
import { outsideClipsResultProblem } from "./rules.js";
import type { Operation } from "./types.js";

export interface SetAssetPathPayload {
  asset: string;
  /** Its new file, relative to the project folder with "/" between folders. */
  path: string;
}

/**
 * Changes which file an asset stands for and nothing else, so every clip that uses it follows,
 * a locked track's too. A new path keeps addAsset's rule (`assetPathsProblem`). The inverse puts
 * the old one back exactly (`restoreMembers`), also one that rule refuses.
 */
export const setAssetPath: Operation<SetAssetPathPayload> = {
  type: "setAssetPath",
  about: {
    summary:
      "Changes which file an asset stands for: every clip that uses the asset shows or plays the new file. No file is moved or copied. Undo puts the old path back.",
    whenToUse:
      "To give an asset its file back when it is missing, moved or renamed, or to replace the file for every clip at once. The new file must be in the project folder already (`guide:import` says how to bring one in). To change the asset of one clip use setProp or setAudioClip.",
    verify: {
      kind: "frames",
      why: "Render the frames of the clips that use the asset. A sound isn't in the frames: call check, which says when its file is missing.",
    },
    fields: {
      asset: "The id of the asset.",
      path: 'Its new file, relative to the project folder with "/" between folders. A file of the asset\'s own type (image, font or audio).',
    },
    example: { asset: "logo", path: "images/logo-2.png" },
    refusals: [
      { when: "there is no such asset", payload: { asset: "nope", path: "images/logo-2.png" } },
      {
        when: "the path is not relative to the project folder",
        payload: { asset: "logo", path: "/home/me/logo-2.png" },
      },
      {
        when: 'two assets have the id (here a second "logo")',
        doc: (d) => ({
          ...d,
          assets: [...(d.assets as unknown[]), { id: "logo", type: "image", path: "images/b.png" }],
        }),
        payload: { asset: "logo", path: "images/logo-2.png" },
      },
    ],
  },
  schema: z.object({
    asset: idField,
    path: z.string({ error: "path must be text" }),
  }) as z.ZodType<SetAssetPathPayload>,

  validate(doc, p) {
    const t = targetOf(doc, { asset: p.asset });
    return isReason(t) ? t : null;
  },

  apply(doc, p) {
    return applyMembers(doc, [
      { target: { asset: p.asset }, changes: [{ name: "path", value: p.path }] },
    ]);
  },

  check(before, _p, after, ctx) {
    return outsideClipsResultProblem(before, after, ctx);
  },

  invert(before, p) {
    return restoreMembersCall(before, [{ target: { asset: p.asset }, names: ["path"] }]);
  },
};

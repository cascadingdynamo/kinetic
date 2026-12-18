import { quoted, say } from "@kinetic/engine";
import { z } from "zod";
import { isObj, type Obj, takenIds } from "./clips.js";
import { freshId } from "./context.js";
import { newIdsResultProblem } from "./rules.js";
import type { Operation, ProjectDoc } from "./types.js";
import { copyOf } from "./values.js";

export interface AddAssetPayload {
  /** The asset as it is written: `type` and `path` at least. Without an id it gets a new one. */
  asset: Obj;
  /** Its place in the assets. Default: last. */
  index?: number;
}

export const assetsIn = (doc: ProjectDoc): unknown[] =>
  Array.isArray(doc.assets) ? doc.assets : [];

const placeOf = (doc: ProjectDoc, p: AddAssetPayload): number => p.index ?? assetsIn(doc).length;

/** Adds an asset (an image, font or audio file in the project folder). The inverse removes it. */
export const addAsset: Operation<AddAssetPayload> = {
  type: "addAsset",
  about: {
    summary:
      "Adds an asset (an image, font or audio file in the project folder) for clips to use. Without an id it gets a new one. Undo removes it.",
    whenToUse:
      "To make a file in the project folder usable by clips (an image or font in a prop, a sound in an audio clip). Then use it with setProp or addClip.",
    verify: {
      kind: "read",
      why: "An asset draws nothing until a clip uses it: read the project back to check it is listed.",
    },
    fields: {
      asset:
        'The asset as project.json holds it: type ("image", "font" or "audio") and path, relative to the project folder with "/" between folders.',
      index: "Its place in the assets, from 0. Default: last.",
    },
    example: { asset: { type: "image", path: "images/photo.png" } },
    refusals: [
      {
        when: "the path is not relative to the project folder",
        payload: { asset: { type: "image", path: "/home/me/photo.png" } },
      },
      {
        when: "the type is not image, font or audio",
        payload: { asset: { type: "video", path: "clips/a.mp4" } },
      },
    ],
  },
  schema: z.object({
    asset: z.record(z.string(), z.unknown()),
    index: z.number().int().min(0).optional(),
  }) as z.ZodType<AddAssetPayload>,

  validate(doc, p) {
    if (!Array.isArray(doc.assets)) return say`assets in project.json is not a list`;
    const a = p.asset;
    if (a.type !== "image" && a.type !== "font" && a.type !== "audio")
      return say`An asset's type must be image, font or audio`;
    if (typeof a.path !== "string" || a.path === "") return say`An asset needs a path (text)`;
    if (a.id !== undefined) {
      if (typeof a.id !== "string" || a.id === "")
        return say`An asset id must be a non-empty string`;
      if (takenIds(doc).has(a.id))
        return say`The id ${quoted(a.id)} is already used in this project`;
    }
    const n = doc.assets.length;
    if (p.index !== undefined && p.index > n)
      return say`index ${p.index} is past the end of the assets (${n} assets)`;
    return null;
  },

  apply(doc, p, ctx) {
    let asset = copyOf(p.asset);
    if (asset.id === undefined) asset = { id: freshId(ctx, "a", takenIds(doc)), ...asset };
    const assets = [...assetsIn(doc)];
    assets.splice(placeOf(doc, p), 0, asset);
    return { ...doc, assets };
  },

  check(before, _p, after, ctx) {
    return newIdsResultProblem(before, after, ctx);
  },

  invert(before, p, after) {
    const added = assetsIn(after)[placeOf(before, p)];
    return { type: "removeAsset", payload: { asset: String(isObj(added) ? added.id : "") } };
  },
};

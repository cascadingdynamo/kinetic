import { createHash } from "node:crypto";
import { type Sentence, say, sentences } from "@kinetic/engine";
import type { LoadedProject } from "../project-folder.js";

/** One fixed-size record per find, shared by every page. Never keep the bundle or asset paths. */
export function inputsOf({ componentCode, assetStamp }: LoadedProject) {
  return {
    code: componentCode === null ? null : createHash("sha256").update(componentCode).digest("hex"),
    assets: assetStamp,
  };
}
export type InputEvidence = ReturnType<typeof inputsOf>;

/** These observations can invalidate a picture. Only project.json participates in edit conflicts. */
export function inputNote(before: InputEvidence | undefined, now: InputEvidence): Sentence {
  if (!before) return say`Kinetic can't compare component code or asset files with that read_id.`;
  return sentences([
    before.code === null || now.code === null
      ? say`Kinetic couldn't compare component code because a build failed.`
      : before.code !== now.code && say`Component code changed since that find.`,
    before.assets &&
      now.assets &&
      before.assets.hash !== now.assets.hash &&
      say`The asset list or file details changed since that find.`,
    (!before.assets || !now.assets || before.assets.incomplete || now.assets.incomplete) &&
      say`Kinetic couldn't compare all asset files.`,
  ]);
}

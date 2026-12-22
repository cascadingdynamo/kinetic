/**
 * The names of Kinetic's own checks (#15): what Live Checks calls a check in its Mute and Unmute
 * buttons and the Mute dialog, never its code. One per problem code: a new code doesn't build
 * until it has a name here. The project source gives them through `titleOf`, as an extension does.
 */
import type { ProblemCode } from "@kinetic/project";
import { t, type UiText } from "../../shared/strings/index.js";

const TITLES: Record<ProblemCode, () => UiText<"status">> = {
  "json-syntax": () => t("checks.title.jsonSyntax"),
  "json-too-deep": () => t("checks.title.jsonTooDeep"),
  schema: () => t("checks.title.schema"),
  "unsupported-version": () => t("checks.title.unsupportedVersion"),
  "newer-version": () => t("checks.title.newerVersion"),
  "duplicate-id": () => t("checks.title.duplicateId"),
  "clip-overlap": () => t("checks.title.clipOverlap"),
  "clip-out-of-range": () => t("checks.title.clipOutOfRange"),
  "odd-size": () => t("checks.title.oddSize"),
  "keyframes-unordered": () => t("checks.title.keyframesUnordered"),
  "unknown-component": () => t("checks.title.unknownComponent"),
  "invalid-prop": () => t("checks.title.invalidProp"),
  "unknown-prop": () => t("checks.title.unknownProp"),
  "unknown-asset": () => t("checks.title.unknownAsset"),
  "asset-kind-mismatch": () => t("checks.title.assetKindMismatch"),
  "asset-not-set": () => t("checks.title.assetNotSet"),
  "component-build": () => t("checks.title.componentBuild"),
  "shadows-builtin": () => t("checks.title.shadowsBuiltin"),
  crashed: () => t("checks.title.crashed"),
  "unreadable-asset-file": () => t("checks.title.unreadableAssetFile"),
  "missing-asset-file": () => t("checks.title.missingAssetFile"),
  "no-sound-output": () => t("checks.title.noSoundOutput"),
  "project-folder-gone": () => t("checks.title.projectFolderMissing"),
  "invalid-prefs": () => t("checks.title.invalidPrefs"),
  "unknown-modifier": () => t("checks.title.unknownModifier"),
  "group-single-clip": () => t("checks.title.groupSingleClip"),
  "muted-clip-gone": () => t("checks.title.mutedClipMissing"),
  "renamed-v1-key": () => t("checks.title.renamedKey"),
  "renamed-v2-key": () => t("checks.title.renamedKey"),
  "upgrade-mismatch": () => t("checks.title.upgradeMismatch"),
  "literal-in-draw": () => t("checks.title.literalInDraw"),
  "hidden-cuts": () => t("checks.title.hiddenCuts"),
};

/** The name of Kinetic's own check `code`, or undefined for a code that isn't one. */
export function projectCheckTitle(code: string): string | undefined {
  return Object.hasOwn(TITLES, code) ? TITLES[code as ProblemCode]() : undefined;
}

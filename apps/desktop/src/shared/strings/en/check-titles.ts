import type { StringEntry } from "../types.js";

/** English strings, area: the names of Kinetic's own checks (#15; ui/checks/check-titles.ts): what
    Live Checks calls a check in its Mute and Unmute buttons and the Mute dialog, never its code.
    Each is shown in quotes inside those, so it reads as a name: sentence case, no final period.
    Merged with the other areas in ./index.ts. */
export const checkTitles = {
  "checks.title.crashed": {
    text: "Rendering stopped",
    slot: "status",
    note: "Name of the Live Checks error after the process drawing a frame crashed.",
  },
  "checks.title.jsonSyntax": {
    text: "JSON syntax",
    slot: "status",
    note: "Name of the Live Checks check that finds project.json text that isn't valid JSON, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.jsonTooDeep": {
    text: "JSON nested too deep",
    slot: "status",
    note: "Name of the Live Checks check that finds project.json nested too deep to read, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.schema": {
    text: "Project format",
    slot: "status",
    note: "Name of the Live Checks check that finds project.json values the project format refuses, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.unsupportedVersion": {
    text: "Unsupported format version",
    slot: "status",
    note: "Name of the Live Checks check that finds a project.json format version Kinetic can't read, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.newerVersion": {
    text: "Newer format version",
    slot: "status",
    note: "Name of the Live Checks check that finds a project from a newer Kinetic (opened read-only), shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.duplicateId": {
    text: "Duplicate id",
    slot: "status",
    note: "Name of the Live Checks check that finds two clips, tracks or keyframes with one id, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.clipOverlap": {
    text: "Overlapping clips",
    slot: "status",
    note: "Name of the Live Checks check that finds clips that overlap on one track, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.clipOutOfRange": {
    text: "Clip past the project end",
    slot: "status",
    note: "Name of the Live Checks check that finds a clip that ends after the project's last frame, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.oddSize": {
    text: "Odd video size",
    slot: "status",
    note: "Name of the Live Checks check that finds a width or height export can't use, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.keyframesUnordered": {
    text: "Keyframes out of order",
    slot: "status",
    note: "Name of the Live Checks check that finds keyframes not in frame order, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.unknownComponent": {
    text: "Unknown component",
    slot: "status",
    note: "Name of the Live Checks check that finds a clip whose component isn't in the project, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.invalidProp": {
    text: "Invalid prop",
    slot: "status",
    note: "Name of the Live Checks check that finds a prop value its component refuses, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.unknownProp": {
    text: "Unknown key",
    slot: "status",
    note: "Name of the Live Checks check that finds a key no component or transform knows, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.unknownAsset": {
    text: "Unknown asset",
    slot: "status",
    note: "Name of the Live Checks check that finds a clip that names an asset not listed, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.assetKindMismatch": {
    text: "Wrong asset kind",
    slot: "status",
    note: "Name of the Live Checks check that finds an asset used as another kind (an image as a font), shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.assetNotSet": {
    text: "No font or image set",
    slot: "status",
    note: "Name of the Live Checks check that finds a clip whose font or image isn't set, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.componentBuild": {
    text: "Component build",
    slot: "status",
    note: "Name of the Live Checks check that finds a component file that doesn't build, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.shadowsBuiltin": {
    text: "Hides a built-in",
    slot: "status",
    note: "Name of the Live Checks warning that a project's own component has the same name as a built-in component (Rect, Text...), so the project's one is used instead, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.noSoundOutput": {
    text: "No sound output",
    slot: "status",
    note: "Name of the Live Checks check for a computer with nothing to play the Preview's sound on.",
  },
  "checks.title.unreadableAssetFile": {
    text: "Unreadable asset file",
    slot: "status",
    note: "Name of the Live Checks check for an asset Kinetic cannot read.",
  },
  "checks.title.missingAssetFile": {
    text: "Missing asset file",
    slot: "status",
    note: "Name of the Live Checks check that finds an asset whose file is missing or doesn't decode, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.projectFolderMissing": {
    text: "Missing project folder",
    slot: "status",
    note: "Name of the Live Checks check that finds an open project whose folder was moved or deleted, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.invalidPrefs": {
    text: "Invalid project settings",
    slot: "status",
    note: "Name of the Live Checks check that finds a project.json prefs member that isn't an object, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.unknownModifier": {
    text: "Unknown modifier",
    slot: "status",
    note: "Name of the Live Checks check that finds a clip effect Kinetic doesn't know, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.groupSingleClip": {
    text: "Group of one clip",
    slot: "status",
    note: "Name of the Live Checks check that finds a group that holds only one clip, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.mutedClipMissing": {
    text: "Muted checks for a missing clip",
    slot: "status",
    note: "Name of the Live Checks check that finds muted checks saved for a clip that is not in the project, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.renamedKey": {
    text: "Key renamed in upgrade",
    slot: "status",
    note: "Name of the Live Checks check that finds a key renamed when an older project.json was upgraded, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.upgradeMismatch": {
    text: "Upgrade not written",
    slot: "status",
    note: "Name of the Live Checks check that finds a project.json upgrade that couldn't be written, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.literalInDraw": {
    text: "Fixed values in code",
    slot: "status",
    note: "Name of the Live Checks check that finds fixed colors, texts and numbers in a component's code that could be props, shown in quotes in its Mute and Unmute buttons.",
  },
  "checks.title.hiddenCuts": {
    text: "Hidden cuts",
    slot: "status",
    note: "Name of the Live Checks check that finds a long clip with several shots in it (its values jump at the same frames), shown in quotes in its Mute and Unmute buttons. A cut: where one shot ends and the next begins.",
  },
} as const satisfies Record<string, StringEntry>;

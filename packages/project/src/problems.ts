import { joined, type Sentence, say } from "@kinetic/engine";

export type ProblemCode =
  | "json-syntax"
  | "json-too-deep"
  | "schema"
  | "unsupported-version"
  | "newer-version"
  | "duplicate-id"
  | "clip-overlap"
  | "clip-out-of-range"
  | "odd-size"
  | "keyframes-unordered"
  | "unknown-component"
  | "invalid-prop"
  | "unknown-prop"
  | "unknown-asset"
  | "asset-kind-mismatch"
  | "asset-not-set"
  | "component-build"
  | "shadows-builtin"
  | "crashed"
  | "unreadable-asset-file"
  | "missing-asset-file"
  | "no-sound-output"
  | "project-folder-gone"
  | "invalid-prefs"
  | "unknown-modifier"
  | "group-single-clip"
  | "muted-clip-gone"
  | "renamed-v1-key"
  | "renamed-v2-key"
  | "upgrade-mismatch"
  | "literal-in-draw"
  | "hidden-cuts";

export interface Problem {
  /** A suggestion is advice (the "make it a prop" hint): it never fails a command or a write. */
  severity: "error" | "warning" | "suggestion";
  code: ProblemCode;
  /** Kinetic's words: project text in it only `quoted`. */
  message: Sentence;
  path: (string | number)[];
  clipId?: string;
  /** The id of the asset whose file it is about. `path` has its place in the list, which changes. */
  asset?: string;
  file?: string;
  line?: number;
  column?: number;
  /** Fingerprint of the reported source line, for stale editor markers. */
  lineHash?: number;
  /** One suggestion stands for every place it is about in its file or clip, so a list never fills
      with them (#467): all of them, in order. The message counts them and names the first few. */
  places?: { what: string; line?: number; column?: number }[];
  /** Muted for its clip in project.json (`muteCheck`, #15), with the user's reason: agents see it
      marked, never hidden (`markMuted`). Never on an error. */
  muted?: { reason: string };
}

/** How many places a suggestion's message names. */
export const MAX_NAMED_PLACES = 3;

/** The first few of `places` in words, and how many more there are. */
export function firstPlaces(places: readonly Sentence[]): Sentence {
  const named = places.slice(0, MAX_NAMED_PLACES);
  const more = places.length - named.length;
  const last = more > 0 ? say`${more} more` : named.length > 1 ? named.pop() : undefined;
  return last === undefined ? joined(named, ", ") : say`${joined(named, ", ")} and ${last}`;
}

export function hasErrors(problems: Problem[]): boolean {
  return problems.some((x) => x.severity === "error");
}

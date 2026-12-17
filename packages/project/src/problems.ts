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
  | "unreadable-asset-file"
  | "missing-asset-file"
  | "project-folder-gone"
  | "invalid-prefs"
  | "unknown-modifier"
  | "group-single-clip"
  | "muted-clip-gone"
  | "renamed-v1-key"
  | "renamed-v2-key"
  | "upgrade-mismatch"
  | "literal-in-draw";

export interface Problem {
  /** A suggestion is advice (the "make it a prop" hint): it never fails a command or a write. */
  severity: "error" | "warning" | "suggestion";
  code: ProblemCode;
  message: string;
  path: (string | number)[];
  clipId?: string;
  file?: string;
  line?: number;
  column?: number;
  /** Fingerprint of the reported source line, for stale editor markers. */
  lineHash?: number;
  /** Muted for its clip in project.json (`muteCheck`, #15), with the user's reason: agents see it
      marked, never hidden (`markMuted`). Never on an error. */
  muted?: { reason: string };
}

export function hasErrors(problems: Problem[]): boolean {
  return problems.some((x) => x.severity === "error");
}

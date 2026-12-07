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
  | "component-build"
  | "missing-asset-file"
  | "project-folder-gone"
  | "invalid-prefs"
  | "unknown-modifier"
  | "group-single-clip"
  | "unknown-clip"
  | "renamed-v1-key"
  | "renamed-v2-key"
  | "upgrade-mismatch";

export interface Problem {
  severity: "error" | "warning";
  code: ProblemCode;
  message: string;
  path: (string | number)[];
  clipId?: string;
  file?: string;
  line?: number;
  column?: number;
}

export function hasErrors(problems: Problem[]): boolean {
  return problems.some((x) => x.severity === "error");
}

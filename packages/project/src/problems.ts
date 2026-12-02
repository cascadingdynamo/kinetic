export type ProblemCode =
  | "json-syntax"
  | "schema"
  | "unsupported-version"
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
  | "invalid-prefs";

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

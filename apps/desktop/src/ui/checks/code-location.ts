import type { ApiCheck } from "../extension-api/index.js";

interface CodeLocation {
  file: string;
  line: number;
  lineHash?: number;
}

// checkOf copies only the public API fields. Each built-in finding has its own
// open action, which survives that copy and lives exactly as long as the finding.
const locations = new WeakMap<NonNullable<ApiCheck["open"]>, CodeLocation>();

export function bindCodeLocation(check: ApiCheck, location: CodeLocation): ApiCheck {
  if (check.open) locations.set(check.open, location);
  return check;
}

export function codeLocation(check: ApiCheck): CodeLocation | undefined {
  return check.open && locations.get(check.open);
}

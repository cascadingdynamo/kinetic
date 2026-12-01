import type { Problem } from "./problems.js";
import { CURRENT_SCHEMA_VERSION } from "./schema.js";

export { CURRENT_SCHEMA_VERSION };

/** Upgrades older documents to the current version. Version 1 is the first, so nothing to do yet. */
export function migrate(
  json: unknown,
): { json: unknown; fromVersion: number } | { problem: Problem } {
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return { problem: bad("schema", "Project must be a JSON object", []) };
  }
  const v = (json as Record<string, unknown>).schemaVersion;
  if (typeof v !== "number" || !Number.isInteger(v)) {
    return { problem: bad("schema", 'Missing integer "schemaVersion"', ["schemaVersion"]) };
  }
  if (v !== CURRENT_SCHEMA_VERSION) {
    return {
      problem: bad(
        "unsupported-version",
        `schemaVersion ${v} is not supported (this app reads version ${CURRENT_SCHEMA_VERSION})`,
        ["schemaVersion"],
      ),
    };
  }
  return { json, fromVersion: v };
}

function bad(code: Problem["code"], message: string, path: Problem["path"]): Problem {
  return { severity: "error", code, message, path };
}

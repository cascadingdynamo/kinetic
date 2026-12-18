/**
 * FROZEN: `migrate()` as v0.8.0 shipped it (format v1 only). Never edit it: it stands for an old
 * app reading a newer file, so tests can prove that an old reader refuses v2 instead of opening
 * it and silently dropping what it does not know (a disabled clip, a hidden track).
 */
import type { Sentence } from "@kinetic/engine";
import type { Problem } from "../../src/problems.js";

const CURRENT_SCHEMA_VERSION = 1;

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
  // a frozen copy of an old migration: its words were plain text then
  return { severity: "error", code, message: message as Sentence, path };
}

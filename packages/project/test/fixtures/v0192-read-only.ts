/**
 * FROZEN: how Kinetic v0.19.2 (the last release on format 2) decides that a project is from a
 * newer Kinetic, copied from that release: `migrate`'s version checks
 * (packages/project/src/migrate.ts; its v1 step is left out, as a v3 file never reaches it) and
 * the app's `readOnlyOf` (apps/desktop/src/main/project-upgrade.ts), which makes the project
 * read-only: the preview's notice, the status badge, and every change refused. Never edit it: it
 * stands for the shipped app reading a format 3 file (review M5), as v080-migrate.ts stands for
 * v0.8.0 reading format 2.
 */
import type { Sentence } from "@kinetic/engine";
import type { Problem } from "../../src/problems.js";

const CURRENT_SCHEMA_VERSION = 2;

const versionOf = (json: unknown): unknown =>
  typeof json === "object" && json !== null
    ? (json as { schemaVersion?: unknown }).schemaVersion
    : undefined;

/** "newer-version" when the content is from a newer Kinetic (the project is read-only), else undefined. */
export function readOnlyOf(json: unknown): "newer-version" | undefined {
  const v = versionOf(json);
  return typeof v === "number" && Number.isInteger(v) && v > CURRENT_SCHEMA_VERSION
    ? "newer-version"
    : undefined;
}

export function migrate(
  json: unknown,
): { json: unknown; fromVersion: number; problems: Problem[] } | { problem: Problem } {
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return { problem: bad("schema", "Project must be a JSON object", []) };
  }
  const v = (json as Record<string, unknown>).schemaVersion;
  if (typeof v !== "number" || !Number.isInteger(v)) {
    return { problem: bad("schema", 'Missing integer "schemaVersion"', ["schemaVersion"]) };
  }
  if (v > CURRENT_SCHEMA_VERSION) {
    return {
      problem: bad(
        "newer-version",
        `schemaVersion ${v} is newer than this app reads (version ${CURRENT_SCHEMA_VERSION}). Update Kinetic to edit this project.`,
        ["schemaVersion"],
      ),
    };
  }
  if (v < 1) {
    return {
      problem: bad(
        "unsupported-version",
        `schemaVersion ${v} is not supported (this app reads versions 1 to ${CURRENT_SCHEMA_VERSION})`,
        ["schemaVersion"],
      ),
    };
  }
  if (v === 1) throw new Error("frozen: the v1 step of v0.19.2 is not kept here");
  return { json, fromVersion: v, problems: [] };
}

function bad(code: Problem["code"], message: string, path: Problem["path"]): Problem {
  // a frozen copy of an old migration: its words were plain text then
  return { severity: "error", code, message: message as Sentence, path };
}

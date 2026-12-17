/**
 * The project format as text, and the committed snapshot of it (format-surface.snap.txt): a change
 * of the schema is either a new `schemaVersion` with a migration, or an addition whose reason for
 * needing none is written in the snapshot (`noBump`; ADR 0009 for `prefs` is the model).
 *
 * It sees what the schema says, frame marks included. What only the rules pass checks
 * (validate.ts: `prefs`, the values inside `props`) isn't in it and stays with review.
 *
 * CLI: `npm run format:snapshot` rewrites the snapshot after a new `schemaVersion`;
 * `npm run format:snapshot -- --no-bump "<member>: <why>"` after an addition that needs none.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { z } from "zod";
import { isMain } from "../../../scripts/is-main.mjs";
import { FRAME_MARKS } from "../src/frame-marks.js";
import { CURRENT_SCHEMA_VERSION, projectSchema } from "../src/schema.js";

export const SNAPSHOT_PATH = join(import.meta.dirname, "format-surface.snap.txt");

/** A JSON Schema node, as far as the checks read it; `kind` is the frame mark's. */
export interface SchemaNode {
  type?: string;
  kind?: string;
  properties?: Record<string, SchemaNode>;
  additionalProperties?: SchemaNode;
  items?: SchemaNode;
  anyOf?: SchemaNode[];
  oneOf?: SchemaNode[];
}

/** `schema` as JSON Schema, each member that holds frames carrying its mark. */
export const formatSchema = (schema: z.ZodType = projectSchema): SchemaNode =>
  z.toJSONSchema(schema, {
    unrepresentable: "any",
    // the registry's marks are plain objects, which zod copies into each member's node
    metadata: FRAME_MARKS as unknown as typeof z.globalRegistry,
  }) as SchemaNode;

export interface FormatSnapshot {
  schemaVersion: number;
  /** Changes made without a new version since this one, each with the reason it needs none. */
  noBump: string[];
  schema: SchemaNode;
}

export const FORMAT_RULE =
  "The project format changed, and apps already installed read these files. " +
  "Raise CURRENT_SCHEMA_VERSION (packages/project/src/schema.ts) with a migration and its test " +
  "(migrate.ts), then run npm run format:snapshot. Only an optional addition that older versions " +
  'keep untouched needs no new version (ADR 0009): npm run format:snapshot -- --no-bump "<member>: <why>".';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The snapshot to write for `schema` at `version`; throws when the change is not accounted for. */
export function nextSnapshot(
  was: FormatSnapshot | undefined,
  version: number,
  schema: SchemaNode,
  noBump?: string,
): FormatSnapshot {
  if (!was || version > was.schemaVersion) return { schemaVersion: version, noBump: [], schema };
  if (version === was.schemaVersion && same(was.schema, schema)) return was;
  if (version < was.schemaVersion || !noBump?.trim()) throw new Error(FORMAT_RULE);
  return { ...was, noBump: [...was.noBump, noBump.trim()], schema };
}

export const readSnapshot = (): FormatSnapshot | undefined =>
  existsSync(SNAPSHOT_PATH) ? JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) : undefined;

if (isMain(import.meta.url) && process.argv.includes("--write")) {
  const at = process.argv.indexOf("--no-bump");
  try {
    const next = nextSnapshot(
      readSnapshot(),
      CURRENT_SCHEMA_VERSION,
      formatSchema(),
      at === -1 ? undefined : process.argv[at + 1],
    );
    writeFileSync(SNAPSHOT_PATH, `${JSON.stringify(next, null, 2)}\n`);
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}

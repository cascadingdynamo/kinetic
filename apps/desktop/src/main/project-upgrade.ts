/**
 * Old and newer project files, as main reads them (plan Task 6; spec §4.4).
 *
 * A project in an older format (1 or 2) is upgraded in memory when it is read
 * (`upgradeForReading`) and written in the current format only on its first change
 * (`project-write.ts`, after a backup). Until then every read of a version 1 file would mint new
 * keyframe ids, so an id the page holds would not survive the write: `keyframeIdsFor` gives the
 * same ids for the same content at every read and to the writer.
 *
 * A project newer than this app (`readOnlyOf`) opens read-only: the writer refuses every change.
 */
import { createHash } from "node:crypto";
import {
  CURRENT_SCHEMA_VERSION,
  migrate,
  newKeyframeId,
  type Problem,
  versionProblem,
} from "@kinetic/project";

/** How many version 1 contents keep their ids (the newest first; one open project needs one). */
const KEEP = 16;
const idsByContent = new Map<string, string[]>();

/**
 * The keyframe ids for a version 1 project's parsed content, as a `newId` for `migrate` or
 * `migrateText`: each call gives the next id; the same content replays the same ids, in the same
 * order, at every read, and the writer's upgrade uses them too. New ones are minted (and kept)
 * past the end.
 */
export function keyframeIdsFor(json: unknown): () => string {
  const key = createHash("sha256")
    .update(JSON.stringify(json) ?? "")
    .digest("hex");
  const ids = idsByContent.get(key) ?? [];
  idsByContent.delete(key);
  idsByContent.set(key, ids); // newest last
  while (idsByContent.size > KEEP) {
    const oldest = idsByContent.keys().next().value;
    if (oldest === undefined) break;
    idsByContent.delete(oldest);
  }
  let next = 0;
  return () => {
    let id = ids[next];
    if (id === undefined) {
      id = newKeyframeId();
      ids.push(id);
    }
    next++;
    return id;
  };
}

const versionOf = (json: unknown): unknown =>
  typeof json === "object" && json !== null && !Array.isArray(json)
    ? (json as { schemaVersion?: unknown }).schemaVersion
    : undefined;

/** Whether parsed project content is in an older format (1 or 2), one the writer upgrades. */
export function isOlderVersion(json: unknown): boolean {
  const v = versionOf(json);
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v < CURRENT_SCHEMA_VERSION;
}

/** "newer-version" when the content is from a newer Kinetic (the project is read-only), else undefined. */
export function readOnlyOf(json: unknown): "newer-version" | undefined {
  return versionProblem(json)?.code === "newer-version" ? "newer-version" : undefined;
}

/** The only field we can interpret in a newer project. Keep its version so validation
    still explains why this Kinetic can't read it. */
export function newerProjectHeader(json: unknown): { schemaVersion: number } | undefined {
  const v = versionOf(json);
  return typeof v === "number" && readOnlyOf(json) ? { schemaVersion: v } : undefined;
}

/**
 * An older project's content brought to the current version in memory, with the ids of
 * `keyframeIdsFor` and the upgrade's warnings (`renamed-v1-key`, `renamed-v2-key`); anything else
 * as it is, with no problems (validation reports what is wrong with it). The file is not touched.
 */
export function upgradeForReading(json: unknown): { json: unknown; problems: Problem[] } {
  if (!isOlderVersion(json)) return { json, problems: [] };
  const m = migrate(json, keyframeIdsFor(json));
  if ("problem" in m) return { json, problems: [] };
  return { json: m.json, problems: m.problems };
}

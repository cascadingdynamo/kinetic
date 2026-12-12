/**
 * A snapshot restore, Undo or Redo is one main-process transaction. The caller
 * queues it behind both kinds of write. The project lock also covers the code
 * changes, whose inverse operations are kept until the document commits.
 */
import { join } from "node:path";
import type { ProjectDoc, Touched } from "@kinetic/project";
import { type CodeChange, codeFileRefusal, newCodeFileRefusal } from "../shared/code-files.js";
import { type FileIo, ioOf, replaceIfUnchanged, TargetChanged } from "./atomic-file.js";
import { applyCodeChange, codeVacancy, hashOf, textOf } from "./code-files.js";
import { reasonOf } from "./keyed-file.js";
import {
  backupBeforeUpgrade,
  planSnapshotDocument,
  type WriteWatch,
  whileNoWrite,
} from "./project-write.js";
import { snapshotDigest } from "./snapshot-digest.js";
import type { ProjectSnapshots } from "./snapshots.js";
import { withWriteLock } from "./write-lock.js";

type Files = Map<string, Buffer>;
const PROJECT = "project.json";
interface RestoreOptions {
  dir: string;
  snapshots: ProjectSnapshots;
  /** A member of this project or the bytes main kept for the opposite step. */
  target: string | Files;
  current: () => boolean;
  /** Digest at preview time or immediately after the step being undone. */
  expected?: string;
  recovery?: boolean;
  watch?: WriteWatch;
  io?: Partial<FileIo>;
}

type Failed = {
  ok: false;
  code: "changed" | "invalid" | "backup" | "write" | "rollback";
  reason: string;
};
export type RestoreResult =
  | Failed
  | {
      ok: true;
      changed: boolean;
      before: Files;
      digest: string;
      doc: ProjectDoc;
      touched: Touched[];
      changes: CodeChange[];
      write?: number;
    };
const failed = (code: Failed["code"], reason: string): Failed => ({ ok: false, code, reason });
const changed = () =>
  failed("changed", "The project changed during restore. Open the snapshot again.");

export { snapshotDigest } from "./snapshot-digest.js";

/** Both directions must be legal. In particular, deleting a file must be undoable by create. */
function codePlan(before: Files, target: Files): CodeChange[] | Failed {
  const changes: CodeChange[] = [];
  const names = new Set([...before.keys(), ...target.keys()]);
  // A delete leaves parent directories behind. A file in either direction
  // cannot double as a directory in the other, including on a case-folding volume.
  const folders = new Set<string>();
  for (const name of names) {
    for (let i = name.indexOf("/"); i !== -1; i = name.indexOf("/", i + 1))
      folders.add(name.slice(0, i).toLowerCase());
  }
  for (const file of names) {
    if (file === PROJECT) continue;
    const was = before.get(file);
    const next = target.get(file);
    if (was && next && was.equals(next)) continue;
    if ((!was || !next) && folders.has(file.toLowerCase()))
      return failed("invalid", `"${file}" would have to be both a file and a folder.`);
    const bad = was && next ? codeFileRefusal(file) : newCodeFileRefusal(file);
    if (bad) return failed("invalid", bad.message);
    if (was) {
      const previous = textOf(was, file);
      if (typeof previous !== "string") return failed("invalid", previous.refusal.message);
    }
    if (next) {
      const text = textOf(next, file);
      if (typeof text !== "string") return failed("invalid", text.refusal.message);
      changes.push(
        was ? { kind: "write", file, text, expect: hashOf(was) } : { kind: "create", file, text },
      );
    } else if (was) changes.push({ kind: "delete", file, expect: hashOf(was) });
  }
  return changes;
}

export async function restoreSnapshot(o: RestoreOptions): Promise<RestoreResult> {
  const io = ioOf(o.io);
  try {
    return await whileNoWrite(o.dir, io, () =>
      withWriteLock(o.dir, () => restoreLocked(o, io), { io }),
    );
  } catch (e) {
    return failed("write", reasonOf(e));
  }
}

async function restoreLocked(o: RestoreOptions, io: FileIo): Promise<RestoreResult> {
  const { dir, snapshots, current, watch } = o;
  if (!current()) return changed();
  // Keep the chosen bytes in memory while making the backup.
  const target = typeof o.target === "string" ? await snapshots.read(o.target) : o.target;
  const before = await snapshots.current();
  const previous = before.get(PROJECT);
  const next = target.get(PROJECT);
  if (!previous || !next) return failed("invalid", "Missing project.json");
  const expected = snapshotDigest(before);
  if (o.expected !== undefined && o.expected !== expected) return changed();
  if ((await watch?.read(previous))?.length || !current()) return changed();
  const plan = planSnapshotDocument(previous, next, o.recovery === true);
  if ("problem" in plan) return failed("invalid", plan.reason);
  const changes = codePlan(before, target);
  if (!Array.isArray(changes)) return changes;
  // Binary files and empty directories are absent from the text snapshot.
  for (const c of changes) {
    if (c.kind !== "create") continue;
    const occupied = await codeVacancy(dir, c.file, io);
    if (occupied) return failed("invalid", occupied.refusal.message);
  }
  if (!current()) return changed();
  const digest = snapshotDigest(target);
  const touched = [...plan.touched, ...changes.map(({ file }) => ({ file }))];
  const result = {
    ok: true as const,
    changed: digest !== expected,
    before,
    digest,
    doc: plan.doc,
    touched,
    changes,
  };
  if (!result.changed) return result;

  const file = join(dir, PROJECT);
  let backup: string;
  try {
    const copy = await snapshots.take("restore", previous);
    if (!copy.ok) return failed("backup", copy.reason);
    backup = copy.name;
    if (snapshotDigest(await snapshots.read(backup)) !== expected) return changed();
    if (plan.upgrade && !previous.equals(next)) await backupBeforeUpgrade(file, io, previous);
  } catch (e) {
    return failed("backup", reasonOf(e));
  }

  const inverses: CodeChange[] = [];
  async function rollback(problem: Failed): Promise<Failed> {
    const failures: string[] = [];
    for (const undo of inverses.reverse()) {
      const r = await applyCodeChange(dir, undo, io);
      if ("refusal" in r) failures.push(r.refusal.message);
    }
    if (!failures.length) return problem;
    return failed("rollback", `${problem.reason}. Incomplete rollback: ${failures.join("; ")}`);
  }

  try {
    for (const c of changes) {
      if (!current()) return rollback(changed());
      const r = await applyCodeChange(dir, c, io);
      if ("refusal" in r)
        return rollback(
          failed(r.refusal.code === "code.changed" ? "changed" : "write", r.refusal.message),
        );
      inverses.push(r.undo);
    }
    // A component may have changed after its own write, or while the
    // backup ran. Never overwrite such an edit in either direction.
    const pending = new Map(target).set(PROJECT, previous);
    if (snapshotDigest(await snapshots.current()) !== snapshotDigest(pending) || !current())
      return rollback(changed());
    if (!previous.equals(next)) {
      const guarded = {
        ...io,
        rename: async (from: string, to: string) => {
          if (!current()) throw new TargetChanged();
          await io.rename(from, to);
        },
      };
      const written = await replaceIfUnchanged(file, previous, next, guarded, (_step, e) =>
        failed("write", reasonOf(e)),
      );
      if (written !== "written") return rollback(written === "changed" ? changed() : written);
    }
  } catch (e) {
    return rollback(failed("write", reasonOf(e)));
  }
  const committed =
    watch && !previous.equals(next) ? { ...result, write: watch.wrote(next) } : result;
  await snapshots.finishRestore(backup);
  return committed;
}

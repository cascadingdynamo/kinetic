/**
 * `kinetic apply` (plan Task 22): the first writer agents use. A batch file is a JSON list of
 * operation calls; `readBatch` checks each call before anything is read from the project (a known
 * type, a public one, a payload of the right shape, a project setting's value), and `applyCalls`
 * writes the batch through the app's own write path (`applyProjectBatch`: the per-file lock, the
 * upgrade of an older format and its backup, the disk-error mapping), all or nothing.
 *
 * Every refusal (`ApplyRefusal`) says which call (`index`, from 0, and `type`), where in the batch
 * file (`at`, like `[2].payload.from`), why (`reason`, one plain sentence, no stack), and, when the
 * call's shape was wrong, what would be accepted (`example`, the operation's documented example).
 * Nothing is written then. A project open in the app sees the write as another program's save:
 * one entry in its history, which Undo takes back.
 *
 * Every write is undoable without the app too (hard rule 3): before it, `applyCalls` takes a
 * snapshot of the project as it was (`ProjectSnapshots`, as the app's writes do), from its own
 * read and before the write lock, which then covers only the write's read, compare and rename;
 * when that read finds another program's save since, the snapshot of it is taken then. With no
 * 10-minute spacing: none is added when the newest one on disk (by its number) already holds
 * these files, so a run of batches costs one copy per change. The result names it, so an agent
 * can say where to restore from; a snapshot that can't be taken never stops the write (its reason
 * is reported instead).
 */

import { join } from "node:path";
import {
  getOperation,
  type OperationCall,
  type OperationContext,
  publicOperationTypes,
  type Touched,
} from "@kinetic/project";
import { agentBy, DEFAULT_AGENT } from "../shared/change-by.js";
import { noteAgentWrite } from "./agent-write.js";
import { ioOf } from "./atomic-file.js";
import type { FileIo } from "./keyed-file.js";
import { LOCAL_DIR, ProjectLocalPrefs } from "./project-local.js";
import { applyProjectBatch, plannedWrite } from "./project-write.js";
import { projectPrefProblem } from "./settings.js";
import {
  ProjectSnapshots,
  SNAPSHOTS_DIR,
  type SnapshotResult,
  snapshotsKeptOf,
} from "./snapshots.js";

export interface ApplyRefusal {
  /** The refused call's place in the batch, from 0; null when the batch or the file is at fault. */
  index: number | null;
  type: string | null;
  /** Where in the batch file: `[1]`, `[1].payload.from`; empty when it is not one call's fault. */
  at: string;
  reason: string;
  /** What would be accepted: the operation's example call, or a whole batch. */
  example?: OperationCall | OperationCall[];
  /** The system's error code when the disk refused the write (ENOSPC, EACCES, …). */
  code?: string;
  /** What to do, for a refusal that is not one call's fault (the file, the disk, a lock). */
  fix?: string;
}

/** What to do about a write refused for the file or the disk, by its problem. */
function fixFor(key: string, dir: string): string | undefined {
  switch (key) {
    case "project.write.hasErrors":
    case "project.write.unreadable":
    case "project.write.prefsNotObject":
    case "project.write.upgradeFailed":
      return `Run \`kinetic validate ${dir}\` to see what is wrong with project.json, fix it, then apply again.`;
    case "project.readOnly.newer":
      return "The project is from a newer Kinetic: update Kinetic to change it.";
    case "project.write.locked":
      return "Apply again once the other Kinetic has finished writing.";
    case "project.write.changedOutside":
      return "Another program kept changing project.json: apply again once it has stopped.";
    case "project.write.diskFull":
      return "Free some disk space, then apply again.";
    case "project.write.readOnly":
    case "project.write.readOnlyDisk":
    case "project.write.backupFailed":
      return "Make the project folder and project.json writable, then apply again.";
    case "project.write.busy":
      return "Close the program that holds project.json, then apply again.";
    case "project.write.gone":
      return "Check that the project folder is there, then apply again.";
    case "project.write.ioFailed":
    case "project.write.failed":
      return "Fix what the system reported, then apply again.";
    default:
      return undefined;
  }
}

/** The snapshot taken just before a write: its folder in the project (`.kinetic/snapshots/<name>`),
    or why none could be taken. Absent when nothing was written. */
export type ApplySnapshot = { path: string } | { notTaken: string };

export type ApplyResult =
  | { ok: true; written: boolean; changed: Touched[]; snapshot?: ApplySnapshot }
  | { ok: false; refusal: ApplyRefusal };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The example call of the operation `type` (documented in its `about`). */
function exampleOf(type: string): OperationCall | undefined {
  const about = getOperation(type)?.about;
  return about ? { type, payload: about.example } : undefined;
}

/** A batch that would be accepted, for a batch file of the wrong shape. */
const BATCH_EXAMPLE = (): OperationCall[] => [exampleOf("moveClip") as OperationCall];

const pathText = (path: readonly PropertyKey[]) =>
  path.map((k) => (typeof k === "number" ? `[${k}]` : `.${String(k)}`)).join("");

const whole = (reason: string): { refusal: ApplyRefusal; total: number } => ({
  refusal: { index: null, type: null, at: "", reason, example: BATCH_EXAMPLE() },
  total: 0,
});

/**
 * The calls of a batch file's text, or the refusal of the first call that can't run: an unknown
 * or internal type, a payload of the wrong shape (named at its member), a project setting's bad
 * value, with how many calls the batch has (`total`, 0 when it is no list). The calls are checked
 * against the document later, by `applyCalls`.
 */
export function readBatch(
  text: string,
): { calls: OperationCall[] } | { refusal: ApplyRefusal; total: number } {
  let data: unknown;
  try {
    data = JSON.parse(text.startsWith("﻿") ? text.slice(1) : text);
  } catch (e) {
    return whole(`The batch file is not valid JSON: ${(e as Error).message}`);
  }
  if (!Array.isArray(data))
    return whole(
      'The batch file must be a JSON list of calls, each { "type": <operation>, "payload": { … } }',
    );
  if (data.length === 0) return whole("The batch file has no calls: nothing to apply");
  const pub = publicOperationTypes();
  const calls: OperationCall[] = [];
  for (const [index, item] of data.entries()) {
    const type = isObject(item) && typeof item.type === "string" ? item.type : null;
    const refuse = (at: string, reason: string, example = type ? exampleOf(type) : undefined) => ({
      refusal: { index, type, at: `[${index}]${at}`, reason, ...(example ? { example } : {}) },
      total: data.length,
    });
    if (!isObject(item) || type === null)
      return refuse(
        ".type",
        'Each call is an object with a "type" (the operation) and a "payload"',
        BATCH_EXAMPLE()[0],
      );
    const op = getOperation(type);
    if (!op)
      return refuse(
        ".type",
        `There is no operation "${type}". Use one of: ${pub.join(", ")} (docs/generated/operations.md)`,
        BATCH_EXAMPLE()[0],
      );
    if (op.internal === true)
      return refuse(
        ".type",
        `"${type}" is internal to Kinetic (its own undo steps and outside edits): kinetic apply can't run it. Use the public operations: ${pub.join(", ")}`,
      );
    if (!isObject(item.payload))
      return refuse(".payload", `The call has no payload object: give "payload": { … }`);
    const parsed = op.schema.safeParse(item.payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return refuse(
        `.payload${pathText(issue?.path ?? [])}`,
        issue?.message ?? `The payload is not a ${type} payload`,
      );
    }
    const call = { type, payload: item.payload };
    const pref = projectPrefProblem(call);
    if (pref !== null) return refuse(".payload", pref);
    calls.push(call);
  }
  return { calls };
}

/**
 * Writes `calls` to `<dir>/project.json` as one batch through the app's write path, with the
 * app's checks on each undo (a project setting's value). `ctx`: the component table (from the
 * render host) and new ids. All or nothing: a refusal writes nothing.
 */
export async function applyCalls(
  dir: string,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  io: Partial<FileIo> = {},
  /** Ends a wait for another Kinetic's write (Ctrl+C): rejects with its reason, writing nothing. */
  signal?: AbortSignal,
  /** Who writes (`--as`, default `DEFAULT_AGENT`) and the batch's label: noted beside the write
      (agent-write.ts), so a project open in the app records it as that agent's change. */
  o: { agent?: string; label?: string } = {},
): Promise<ApplyResult> {
  const by = agentBy(o.agent ?? DEFAULT_AGENT) ?? `agent:${DEFAULT_AGENT}`;
  const { prefs } = await ProjectLocalPrefs.load(dir, io);
  const snapshots = new ProjectSnapshots(dir, { io, kept: () => snapshotsKeptOf(prefs.values()) });
  // every write, not every 10 minutes: the CLI has no history to undo with. The snapshot is taken
  // first, from this run's own read, outside the write lock (a copy of the components can take a
  // while, and the lock holds other Kinetic windows' writes): only when the batch would write
  let taken: SnapshotResult | undefined;
  let snapped: Buffer | undefined;
  const ioAll = ioOf(io);
  const read = await ioAll.readFile(join(dir, "project.json")).catch(() => undefined);
  const plan = read === undefined ? null : plannedWrite(read, calls, ctx, projectPrefProblem);
  if (read !== undefined && plan !== null) {
    taken = await snapshots.take(plan.upgrade ? "upgrade" : "edit", read);
    snapped = read;
  }
  const r = await applyProjectBatch(dir, calls, io, projectPrefProblem, undefined, ctx, undefined, {
    // the write's own read, under the lock: another program saved in between, so the snapshot
    // taken is not the project just before this write; take that one now
    beforeWrite: async (w) => {
      // the note first: it must be there before the rename, and a failure only loses the name
      await noteAgentWrite(dir, w.next, by, o.label, io).catch(() => {});
      if (snapped !== undefined && w.bytes.equals(snapped)) return;
      taken = await snapshots.take(w.upgrade ? "upgrade" : "edit", w.bytes);
    },
    ...(signal ? { lock: { signal } } : {}),
  });
  if (!("problem" in r)) {
    const written = r.exact !== undefined;
    const snapshot: ApplySnapshot | undefined =
      !written || taken === undefined
        ? undefined
        : taken.ok
          ? { path: [LOCAL_DIR, SNAPSHOTS_DIR, taken.name].join("/") }
          : { notTaken: taken.reason };
    return { ok: true, written, changed: r.touched, ...(snapshot ? { snapshot } : {}) };
  }
  // which call: the batch names it; a batch of one is that call, unless the file is at fault
  const callFault = r.at !== undefined || (calls.length === 1 && isCallProblem(r.problem.key));
  const index = r.at?.index ?? (callFault ? 0 : null);
  return {
    ok: false,
    refusal: {
      index,
      type: index === null ? null : (calls[index]?.type ?? null),
      at: index === null ? "" : `[${index}]`,
      reason: r.at?.reason ?? r.reason,
      ...(r.code ? { code: r.code } : {}),
      ...(() => {
        const fix = index === null ? fixFor(r.problem.key, dir) : undefined;
        return fix ? { fix } : {};
      })(),
    },
  };
}

/** Problems that are a call's own fault (refused or not undoable), not the file's or the disk's. */
const isCallProblem = (key: string) =>
  key === "project.write.refused" || key === "project.write.undoImpossible";

/** A refusal as text (stderr): the call and where, why, what would be accepted, nothing written. */
export function formatRefusal(r: ApplyRefusal, total: number): string {
  const call = r.index === null ? "" : `Change ${r.index + 1} of ${total} (${r.type})`;
  const where = call === "" ? "" : `${call}${r.at.includes(".") ? ` at ${r.at}` : ""}: `;
  const lines = [`${where}${r.reason}${r.code ? ` (${r.code})` : ""}`];
  if (r.example) lines.push(`Accepted, for example: ${JSON.stringify(r.example)}`);
  if (r.fix) lines.push(r.fix);
  lines.push("Nothing was written.");
  return lines.join("\n");
}

/** A batch applied, as text (stdout). */
export function formatApplied(
  file: string,
  total: number,
  r: Extract<ApplyResult, { ok: true }>,
): string {
  if (!r.written) return `Nothing to change: ${file} already is as the batch asks.`;
  const applied = `Applied ${total} change${total === 1 ? "" : "s"} to ${file}.`;
  if (!r.snapshot) return applied;
  return "path" in r.snapshot
    ? `${applied}\nThe project as it was is in ${r.snapshot.path}.`
    : `${applied}\nSnapshot not taken: ${r.snapshot.notTaken}`;
}

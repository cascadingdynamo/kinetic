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
  type ChangeResult,
  changeResult,
  createOperationContext,
  getOperation,
  type OperationCall,
  type OperationContext,
  type ProjectDoc,
  publicOperationTypes,
  type Refusal,
  schemaRefusal,
  type Touched,
  type Verify,
} from "@kinetic/project";
import { agentBy, DEFAULT_AGENT } from "../shared/change-by.js";
import { refusesChange } from "../shared/project-write.js";
import { MAX_LABEL, noteAgentWrite } from "./agent-write.js";
import { ioOf } from "./atomic-file.js";
import type { FileIo } from "./keyed-file.js";
import { LOCAL_DIR, ProjectLocalPrefs } from "./project-local.js";
import {
  applyProjectBatch,
  type ChangeDocs,
  type ProjectWriteRefusal,
  planWrite,
} from "./project-write.js";
import { projectPrefProblem } from "./settings.js";
import {
  ProjectSnapshots,
  SNAPSHOTS_DIR,
  type SnapshotResult,
  snapshotsKeptOf,
} from "./snapshots.js";

/**
 * A refusal of `kinetic apply`: the shared `Refusal` (`code`, `message`, `field`, `accepted`: the
 * operation's example call, a whole batch, the candidates, the nearest free frame), and where it
 * is in the batch.
 */
export interface ApplyRefusal extends Refusal {
  /** The refused call's place in the batch, from 0; null when the batch or the file is at fault. */
  index: number | null;
  type: string | null;
  /** Where in the batch file: `[1]`, `[1].payload.from`; empty when it is not one call's fault. */
  at: string;
  /** The system's error code when the disk refused the write (ENOSPC, EACCES, …). */
  errno?: string;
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
    case "project.write.undoImpossible":
      return "Fix the value the message names in project.json by hand, then apply again.";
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
  | {
      ok: true;
      /** False when the batch changed nothing, and always in a dry run. */
      written: boolean;
      /** What the batch changed and made, and how to check it (the shared `ChangeResult`). */
      result: ChangeResult;
      snapshot?: ApplySnapshot;
      /** `--dry-run`: worked out, nothing written; `wouldWrite`: whether the write would change
          project.json. */
      dryRun?: true;
      wouldWrite?: boolean;
    }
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

const whole = (
  code: string,
  message: string,
  at = "",
): { refusal: ApplyRefusal; total: number } => ({
  refusal: { index: null, type: null, at, code, message, accepted: BATCH_EXAMPLE() },
  total: 0,
});

/**
 * The calls of a batch file's text, or the refusal of the first call that can't run: an unknown
 * or internal type, a payload of the wrong shape (named at its member, every issue), a project
 * setting's bad value, with how many calls the batch has (`total`, 0 when it is no list). The
 * file is a list of calls, or a labelled envelope `{ "label": <text>, "calls": [ … ] }` (the label
 * names the change in the app's History). The calls are checked against the document later, by
 * `applyCalls`.
 */
export function readBatch(
  text: string,
): { calls: OperationCall[]; label?: string } | { refusal: ApplyRefusal; total: number } {
  let data: unknown;
  try {
    data = JSON.parse(text.startsWith("\uFEFF") ? text.slice(1) : text);
  } catch (e) {
    return whole("batch.notJson", `The batch file is not valid JSON: ${(e as Error).message}`);
  }
  let label: string | undefined;
  let base = "";
  if (isObject(data)) {
    if (data.label !== undefined && typeof data.label !== "string")
      return whole("batch.badLabel", "The batch's label must be text", ".label");
    if (typeof data.label === "string" && data.label.trim() !== "")
      label = data.label.trim().slice(0, MAX_LABEL);
    if (!Array.isArray(data.calls))
      return whole(
        "batch.notList",
        'The batch file\'s "calls" must be a JSON list of calls, each { "type": <operation>, "payload": { … } }',
        ".calls",
      );
    data = data.calls;
    base = ".calls";
  }
  if (!Array.isArray(data))
    return whole(
      "batch.notList",
      'The batch file must be a JSON list of calls, each { "type": <operation>, "payload": { … } }, or { "label": <text>, "calls": [ … ] }',
    );
  if (data.length === 0)
    return whole("batch.empty", "The batch file has no calls: nothing to apply");
  const list = data;
  const pub = publicOperationTypes();
  const calls: OperationCall[] = [];
  for (const [index, item] of list.entries()) {
    const type = isObject(item) && typeof item.type === "string" ? item.type : null;
    const refuse = (
      at: string,
      r: Refusal,
      accepted: unknown = type ? exampleOf(type) : undefined,
    ) => ({
      refusal: {
        index,
        type,
        at: `${base}[${index}]${at}`,
        ...r,
        ...(r.accepted === undefined && accepted !== undefined ? { accepted } : {}),
      },
      total: list.length,
    });
    if (!isObject(item) || type === null)
      return refuse(
        ".type",
        {
          code: "batch.notCall",
          message: 'Each call is an object with a "type" (the operation) and a "payload"',
        },
        BATCH_EXAMPLE()[0],
      );
    const op = getOperation(type);
    if (!op)
      return refuse(
        ".type",
        {
          code: "operation.unknown",
          message: `There is no operation "${type}". Use one of: ${pub.join(", ")} (docs/generated/operations.md)`,
        },
        BATCH_EXAMPLE()[0],
      );
    if (op.internal === true)
      return refuse(".type", {
        code: "operation.internal",
        message: `"${type}" is internal to Kinetic (its own undo steps and outside edits): kinetic apply can't run it. Use the public operations: ${pub.join(", ")}`,
      });
    if (!isObject(item.payload))
      return refuse(".payload", {
        code: "batch.noPayload",
        message: 'The call has no payload object: give "payload": { … }',
        field: "payload",
      });
    const parsed = op.schema.safeParse(item.payload);
    if (!parsed.success) {
      const r = schemaRefusal(type, parsed.error);
      // the place is said by `at`: the message lists the issues only
      const message = r.message.replace(`Bad ${type} payload: `, "");
      return refuse(`.payload${pathText(parsed.error.issues[0]?.path ?? [])}`, { ...r, message });
    }
    const call = { type, payload: item.payload };
    const pref = projectPrefProblem(call);
    if (pref !== null) return refuse(".payload", { code: `${type}.refused`, message: pref });
    calls.push(call);
  }
  return label ? { label, calls } : { calls };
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
      (agent-write.ts), so a project open in the app records it as that agent's change.
      `dryRun`: work the change out as the write would, and write nothing. */
  o: { agent?: string; label?: string; dryRun?: boolean; base?: ProjectDoc | null } = {},
): Promise<ApplyResult> {
  const by = agentBy(o.agent ?? DEFAULT_AGENT) ?? `agent:${DEFAULT_AGENT}`;
  if (o.dryRun) return dryRun(dir, calls, ctx, io, o.base);
  const { prefs } = await ProjectLocalPrefs.load(dir, io);
  const snapshots = new ProjectSnapshots(dir, { io, kept: () => snapshotsKeptOf(prefs.values()) });
  // every write, not every 10 minutes: the CLI has no history to undo with. The snapshot is taken
  // first, from this run's own read, outside the write lock (a copy of the components can take a
  // while, and the lock holds other Kinetic windows' writes): only when the batch would write
  let taken: SnapshotResult | undefined;
  let snapped: Buffer | undefined;
  const ioAll = ioOf(io);
  const read = await ioAll.readFile(join(dir, "project.json")).catch(() => undefined);
  // A preflight must not consume the ids allocated for the actual write.
  const plan =
    read &&
    planWrite(
      read,
      calls,
      { ...ctx, newId: createOperationContext().newId },
      projectPrefProblem,
      o.base,
    );
  if (plan && "problem" in plan) return { ok: false, refusal: refusalOf(plan, calls, dir) };
  const seen = o.base === undefined ? (plan?.docs.before ?? null) : o.base;
  if (read && plan?.touched.length) {
    taken = await snapshots.take(plan.upgrade ? "upgrade" : "edit", read);
    snapped = read;
  }
  const r = await applyProjectBatch(dir, calls, io, projectPrefProblem, undefined, ctx, undefined, {
    seen,
    // the write's own read, under the lock: another program saved in between, so the snapshot
    // taken is not the project just before this write; take that one now
    beforeWrite: async (w) => {
      // the note first: it must be there before the rename, and a failure only loses the name
      await noteAgentWrite(dir, { before: w.bytes, next: w.next }, by, o.label, io).catch(() => {});
      if (snapped !== undefined && w.bytes.equals(snapped)) return;
      taken = await snapshots.take(w.upgrade ? "upgrade" : "edit", w.bytes);
    },
    ...(signal ? { lock: { signal } } : {}),
  });
  if ("problem" in r) return { ok: false, refusal: refusalOf(r, calls, dir) };
  const written = r.exact !== undefined;
  const snapshot: ApplySnapshot | undefined =
    !written || taken === undefined
      ? undefined
      : taken.ok
        ? { path: [LOCAL_DIR, SNAPSHOTS_DIR, taken.name].join("/") }
        : { notTaken: taken.reason };
  return {
    ok: true,
    written,
    result: resultOf(calls, ctx, r.touched, r.docs),
    ...(snapshot ? { snapshot } : {}),
  };
}

/** The ChangeResult of a write or a plan (no documents: a change that changed nothing). */
function resultOf(
  calls: readonly OperationCall[],
  ctx: OperationContext,
  touched: readonly Touched[],
  docs: ChangeDocs | undefined,
): ChangeResult {
  return docs
    ? changeResult(docs.before, docs.after, calls, ctx, touched)
    : { applied: calls.length, changed: [], created: [], verify: { kind: "none" }, warnings: [] };
}

/**
 * `--dry-run`: the change worked out on project.json as it is now, through the write's own plan
 * (`planWrite`: the same checks, the same undo check), without the lock, a snapshot, a note or a
 * write. A refusal is the one the write would give.
 */
async function dryRun(
  dir: string,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  io: Partial<FileIo>,
  base?: ProjectDoc | null,
): Promise<ApplyResult> {
  let bytes: Buffer;
  try {
    bytes = await ioOf(io).readFile(join(dir, "project.json"));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return {
      ok: false,
      refusal: refusalOf(
        {
          problem: { key: code === "ENOENT" ? "project.write.gone" : "project.write.ioFailed" },
          reason: `Couldn't read project.json: ${(e as Error).message}`,
          ...(typeof code === "string" ? { code } : {}),
        },
        calls,
        dir,
      ),
    };
  }
  const plan = planWrite(bytes, calls, ctx, projectPrefProblem, base);
  if ("problem" in plan) return { ok: false, refusal: refusalOf(plan, calls, dir) };
  return {
    ok: true,
    written: false,
    dryRun: true,
    wouldWrite: plan.touched.length > 0,
    result: resultOf(calls, ctx, plan.touched, plan.docs),
  };
}

/**
 * A write's refusal as `kinetic apply` gives it: the refused call's own `Refusal` (and which call)
 * when the change was refused; else the problem's key as the code, the reason, the system's
 * error code and what to do.
 */
function refusalOf(
  r: ProjectWriteRefusal,
  calls: readonly OperationCall[],
  dir: string,
): ApplyRefusal {
  if (r.refusal?.code === "conflict.userChanged")
    return { index: null, type: null, at: "", ...r.refusal };
  // which call: the batch names it; a batch of one is that call, unless the file is at fault
  const callFault = r.at !== undefined || (calls.length === 1 && refusesChange(r.problem));
  const index = r.at?.index ?? (callFault ? 0 : null);
  const where = {
    index,
    type: index === null ? null : (calls[index]?.type ?? null),
    at: index === null ? "" : `[${index}]`,
  };
  const fix = fixFor(r.problem.key, dir);
  if (index !== null && r.refusal) return { ...where, ...r.refusal, ...(fix ? { fix } : {}) };
  return {
    ...where,
    code: r.problem.key,
    message: r.at?.reason ?? r.reason,
    ...(r.code ? { errno: r.code } : {}),
    ...(fix ? { fix } : {}),
  };
}

/** A refusal as text (stderr): the call and where, why, what would be accepted, nothing written. */
export function formatRefusal(r: ApplyRefusal, total: number): string {
  const call = r.index === null ? "" : `Change ${r.index + 1} of ${total} (${r.type})`;
  const where = call === "" ? "" : `${call}${r.at.includes(".") ? ` at ${r.at}` : ""}: `;
  const lines = [`${where}${r.message}${r.errno ? ` (${r.errno})` : ""}`];
  // an example call or batch; candidates are already named in the message
  if (isObject(r.accepted) || (Array.isArray(r.accepted) && r.accepted.some(isObject)))
    lines.push(`Accepted, for example: ${JSON.stringify(r.accepted)}`);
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
  const changes = `${total} change${total === 1 ? "" : "s"}`;
  if (!r.written && !r.dryRun) return `Nothing to change: ${file} already is as the batch asks.`;
  const lines = [
    r.dryRun
      ? !r.wouldWrite
        ? `Dry run: nothing to change: ${file} already is as the batch asks.`
        : `Dry run: ${changes} would apply to ${file}; nothing was written.`
      : `Applied ${changes} to ${file}.`,
  ];
  if (r.snapshot)
    lines.push(
      "path" in r.snapshot
        ? `The project as it was is in ${r.snapshot.path}.`
        : `Snapshot not taken: ${r.snapshot.notTaken}`,
    );
  const check = checkText(r.result.verify);
  if (check) lines.push(check);
  for (const w of r.result.warnings) lines.push(`Warning: ${w}`);
  return lines.join("\n");
}

/** How to check a change, as a line of the text output (none when nothing needs checking). */
function checkText(v: Verify): string | null {
  switch (v.kind) {
    case "frames": {
      const each = v.ranges.map((x) => (x.from === x.to ? `${x.from}` : `${x.from}-${x.to}`));
      const list =
        each.length > 1 ? `${each.slice(0, -1).join(", ")} and ${each.at(-1)}` : (each[0] ?? "");
      return `To check it, render frames ${list} (kinetic render-frame).`;
    }
    case "project":
      return "To check it, render frames across the project (kinetic render-frame).";
    case "read":
      return "To check it, read the project back (kinetic inspect).";
    default:
      return null;
  }
}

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
  baseUnknownRefusal,
  type ChangeResult,
  changedSince,
  changeResult,
  conflictRefusal,
  createOperationContext,
  followMoves,
  getOperation,
  nextOwn,
  type OperationCall,
  type OperationContext,
  type ProjectDoc,
  publicOperationTypes,
  type Refusal,
  schemaRefusal,
  shiftsOf,
  type Touched,
  touchedValues,
  type Verify,
} from "@kinetic/project";
import { agentBy, DEFAULT_AGENT } from "../shared/change-by.js";
import { refusesChange } from "../shared/project-write.js";
import { type RequestLedger, readRequest, recordRequest } from "./agent-requests.js";
import { MAX_LABEL, noteAgentWrite } from "./agent-write.js";
import { ioOf } from "./atomic-file.js";
import type { FileIo } from "./keyed-file.js";
import { LOCAL_DIR, ProjectLocalPrefs } from "./project-local.js";
import {
  applyProjectBatch,
  type ChangeDocs,
  type ProjectWriteRefusal,
  plannedWrite,
  planWrite,
  type WriteGuard,
  writeDocumentOf,
} from "./project-write.js";
import { keepRevision, readRevision, revisionOf } from "./revisions.js";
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
    case "project.write.legacyLock":
      return "Stop all other Kinetic writes, move .kinetic/write.lock aside, then apply again.";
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
      /** The revision of project.json after it (the one read when nothing was written): the
          `--base` of a next write that builds on this one. */
      revision: string;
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
      `dryRun`: work the change out as the write would, and write nothing. `base`: the revision
      the agent read (`--base`): refused where it would overwrite a value changed since.
      `request`: the agent's request this write is one step of (`--request`): checked against the
      request's base, its own earlier writes left out (`agent-requests.ts`). */
  o: { agent?: string; label?: string; dryRun?: boolean; base?: string; request?: string } = {},
): Promise<ApplyResult> {
  const agent = o.agent ?? DEFAULT_AGENT;
  const by = agentBy(agent) ?? `agent:${DEFAULT_AGENT}`;
  // what the guard saw on the bytes the write read: the calls run (a followed move) and why
  let seen: Seen | undefined;
  // the request's ledger, read and written under the lock: what a try starts from, and the
  // revision this run recorded as its last (a try whose rename then failed wrote nothing)
  let step: Step | undefined;
  let from: RequestLedger | null = null;
  let wrote: string | undefined;
  const guard: WriteGuard = async (w) => {
    let g: Awaited<ReturnType<WriteGuard>>;
    if (o.request === undefined)
      g = o.base === undefined ? null : await checkBase(dir, o.base, calls, ctx, w, io);
    else {
      const read = await readRequest(dir, agent, o.request, io);
      from = wrote !== undefined && read?.last === wrote ? from : read;
      ({ step, check: g } = await checkStep(dir, o.request, from, o.base, calls, ctx, w, io));
      // a refusal is kept in the ledger: a --base equal to its revision then is a read again
      if (read !== null && g !== null && "refusal" in g && !o.dryRun)
        await recordRequest(
          dir,
          agent,
          o.request,
          { ...read, refusedAt: revisionOf(w.bytes) },
          io,
        ).catch(() => {}); // lost, a read again is refused once more: the safe direction
    }
    seen = { bytes: w.bytes, ...g };
    return g;
  };
  // after a write's checks, before its rename: the request's ledger now. A rename that then fails
  // leaves a ledger naming a write that never landed: its values count as changed since, so later
  // steps are only refused more (the safe direction)
  const recordStep = async (w: { bytes: Buffer; next: Buffer }) => {
    wrote = undefined; // a retry that fails to record has recorded nothing
    const after = writeDocumentOf(w.next);
    if (o.request === undefined || step === undefined || after === null) return;
    // the revisions it names are kept under the lock too, for the next step to find; the base
    // kept again each step, so the newest revisions of a long request never prune it
    const base =
      step.base === revisionOf(w.bytes) ? w.bytes : await readRevision(dir, step.base, io);
    if (base !== null) await keepRevision(dir, base, io);
    const last = await keepRevision(dir, w.next, io);
    const planned = touchedValues(step.now, after, Number.POSITIVE_INFINITY);
    const own = nextOwn(step.own, step.last, step.now, planned);
    await recordRequest(dir, agent, o.request, { base: step.base, last, own }, io);
    wrote = last;
  };
  if (o.dryRun) return dryRun(dir, calls, ctx, io, guard, () => seen, o.base);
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
  let next: Buffer | undefined;
  const r = await applyProjectBatch(dir, calls, io, projectPrefProblem, undefined, ctx, undefined, {
    guard,
    // the write's own read, under the lock: another program saved in between, so the snapshot
    // taken is not the project just before this write; take that one now
    beforeWrite: async (w) => {
      next = w.next;
      // the note first: it must be there before the rename, and a failure only loses the name
      await noteAgentWrite(
        dir,
        { before: w.bytes, next: w.next },
        by,
        { label: o.label, request: o.request },
        io,
      ).catch(() => {});
      // a ledger that can't be kept only loses the request: its next step without --base is refused
      await recordStep(w).catch(() => {});
      if (snapped !== undefined && w.bytes.equals(snapped)) return;
      taken = await snapshots.take(w.upgrade ? "upgrade" : "edit", w.bytes);
    },
    ...(signal ? { lock: { signal } } : {}),
  });
  // a conflict is not one call's fault: the guard's refusal as it gave it
  const conflict = seen?.refusal;
  if ("problem" in r)
    return {
      ok: false,
      refusal: conflict
        ? { index: null, type: null, at: "", ...conflict }
        : refusalOf(r, seen?.calls ?? calls, dir),
    };
  const written = r.exact !== undefined;
  const run = seen?.calls ?? calls;
  const revision =
    written && wrote !== undefined
      ? wrote
      : await revisionKept(dir, written ? next : seen?.bytes, o.base, io, written);
  const snapshot: ApplySnapshot | undefined =
    !written || taken === undefined
      ? undefined
      : taken.ok
        ? { path: [LOCAL_DIR, SNAPSHOTS_DIR, taken.name].join("/") }
        : { notTaken: taken.reason };
  return {
    ok: true,
    written,
    result: withWarnings(resultOf(run, ctx, r.touched, r.docs), seen?.warnings),
    ...(snapshot ? { snapshot } : {}),
    revision,
  };
}

/** What the guard saw on the bytes a write read: the calls run (a followed move) and why, or
    its refusal. */
interface Seen {
  bytes: Buffer;
  refusal?: Refusal;
  calls?: OperationCall[];
  warnings?: string[];
}

/** A request's step as its guard saw it: the base it is checked against, and its own values up to
    its last write (`last`) on the bytes the write read (`now`). */
interface Step {
  base: string;
  own: Touched[];
  last: ProjectDoc;
  now: ProjectDoc;
}

/**
 * The check of one step of a request (`--request`), from its ledger (`ledger`, null: none yet):
 * a `--base` other than the ledger's, or the revision its last refusal was at (a read again),
 * starts the request over from it; otherwise the ledger's base is used, its own values left out,
 * so a step repeating its first `--base` after the user took its steps back exactly is refused;
 * with neither a `--base` nor a ledger it is refused `conflict.baseUnknown` (a lost ledger never
 * lets a later step through unchecked).
 */
async function checkStep(
  dir: string,
  id: string,
  ledger: RequestLedger | null,
  base: string | undefined,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  now: { bytes: Buffer; doc: ProjectDoc },
  io: Partial<FileIo>,
): Promise<{ step: Step; check: Awaited<ReturnType<WriteGuard>> }> {
  const fresh = { own: [], last: now.doc, now: now.doc };
  const revision = revisionOf(now.bytes);
  // a read again after a refusal may be the base's own bytes (the user took the steps back): the
  // refusal's revision tells it from a repeat of the first --base
  const again = base !== undefined && (base !== ledger?.base || base === ledger.refusedAt);
  if (ledger === null || again) {
    if (base === undefined) {
      const refusal = baseUnknownRefusal("", revision, id);
      return { step: { base: revision, ...fresh }, check: { refusal } };
    }
    return { step: { base, ...fresh }, check: await checkBase(dir, base, calls, ctx, now, io) };
  }
  const kept = await readRevision(dir, ledger.last, io);
  const last = kept === null ? null : writeDocumentOf(kept);
  const step = { base: ledger.base, own: ledger.own, last: last ?? now.doc, now: now.doc };
  if (last === null) return { step, check: { refusal: baseUnknownRefusal("", revision, id) } };
  const own = { touched: ledger.own, last };
  return { step, check: await checkBase(dir, ledger.base, calls, ctx, now, io, own) };
}

/**
 * The revision of `bytes` (what a write wrote, or read when it wrote nothing), kept when a next
 * write may give it as its base: one that wrote, or one given a base. Keeping it never fails the
 * write (a later `--base` with it is refused `conflict.baseUnknown`, never let through).
 */
async function revisionKept(
  dir: string,
  bytes: Buffer | undefined,
  base: string | undefined,
  io: Partial<FileIo>,
  written: boolean,
): Promise<string> {
  // the bytes are always seen by an ok write (the guard runs on every document it changes)
  const b = bytes ?? Buffer.alloc(0);
  if (!written && base === undefined) return revisionOf(b);
  return keepRevision(dir, b, io).catch(() => revisionOf(b));
}

const withWarnings = (r: ChangeResult, warnings: readonly string[] = []): ChangeResult =>
  warnings.length === 0 ? r : { ...r, warnings: [...warnings, ...r.warnings] };

/**
 * The check of a write based on revision `base` (`kinetic apply --base`, #248), on the bytes the
 * write read (`now`), with the conflict rule (`conflicts.ts`): null when nothing changed since
 * (the same revision); a refusal when `base` is not kept or the batch would overwrite a value
 * changed since; else the calls to run, following each whole-clip move since, with a warning.
 */
async function checkBase(
  dir: string,
  base: string,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  now: { bytes: Buffer; doc: ProjectDoc },
  io: Partial<FileIo>,
  /** A request's own values up to its last write: not changes since (`changedSince`). */
  own?: { touched: readonly Touched[]; last: ProjectDoc },
): Promise<{ refusal: Refusal } | { calls: OperationCall[]; warnings: string[] } | null> {
  const revision = revisionOf(now.bytes);
  // a request's own: the same bytes as base may be its step taken back, a change after it
  if (revision === base && own === undefined) return null;
  const kept = await readRevision(dir, base, io);
  const was = kept === null ? null : writeDocumentOf(kept);
  if (was === null) return { refusal: baseUnknownRefusal(base, revision) };
  const changed = changedSince(was, now.doc, own);
  const followed = followMoves(calls, changed);
  if (followed === null) {
    // a call that can't follow a move of a clip it names writes over that move: name those clips
    const moved = [...shiftsOf(changed).keys()]
      .filter((clip) => {
        const ofClip = changed.filter((t) => "clip" in t && t.clip === clip);
        return followMoves(calls, ofClip) === null;
      })
      .map((clip) => ({ clip, path: ["from"] }));
    const refusal = conflictRefusal(changed, moved, now.doc, revision);
    if (refusal) return { refusal };
  }
  const run = followed?.calls ?? [...calls];
  // with ids of its own, as `plannedWrite`: the write's are left for the write
  const plan = planWrite(
    now.bytes,
    run,
    { ...ctx, newId: createOperationContext().newId },
    projectPrefProblem,
  );
  // a batch refused anyway is refused by the write, as without a base
  if ("problem" in plan) return { calls: run, warnings: [] };
  const refusal = conflictRefusal(changed, plan.touched, now.doc, revision);
  if (refusal) return { refusal };
  const warnings = [...(followed?.moved ?? [])].map(
    ([clip, d]) =>
      `Clip "${clip}" moved ${Math.abs(d)} frames ${d > 0 ? "later" : "earlier"} since your read; your changes to it followed it.`,
  );
  return { calls: run, warnings };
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
  guard: WriteGuard,
  seen: () => Seen | undefined,
  base?: string,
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
  // the write's own check, on the bytes read
  const doc = writeDocumentOf(bytes);
  if (doc !== null) await guard({ bytes, doc });
  const g = seen();
  if (g?.refusal) return { ok: false, refusal: { index: null, type: null, at: "", ...g.refusal } };
  const run = g?.calls ?? calls;
  const plan = planWrite(bytes, run, ctx, projectPrefProblem);
  if ("problem" in plan) return { ok: false, refusal: refusalOf(plan, run, dir) };
  return {
    ok: true,
    written: false,
    dryRun: true,
    wouldWrite: plan.touched.length > 0,
    result: withWarnings(resultOf(run, ctx, plan.touched, plan.docs), g?.warnings),
    revision: await revisionKept(dir, bytes, base, io, false),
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
  // each value changed since the agent's read, and the revision to read again from
  for (const c of r.conflicts ?? []) lines.push(`  ${conflictText(c)}`);
  if (r.revision) lines.push(`Revision now: ${r.revision}`);
  // an example call or batch; candidates are already named in the message
  if (isObject(r.accepted) || (Array.isArray(r.accepted) && r.accepted.some(isObject)))
    lines.push(`Accepted, for example: ${JSON.stringify(r.accepted)}`);
  if (r.fix) lines.push(r.fix);
  lines.push("Nothing was written.");
  return lines.join("\n");
}

/** A value changed since the agent's read, as a line: `clip "title" props.text, now "User"`. */
function conflictText(c: NonNullable<Refusal["conflicts"]>[number]): string {
  const path = c.path.join(".");
  const what = c.clip === undefined ? path || "the whole project" : `clip "${c.clip}" ${path}`;
  if (!("now" in c)) return what.trimEnd();
  const now = c.now === undefined ? "gone" : (JSON.stringify(c.now) ?? String(c.now));
  return `${what.trimEnd()}, now ${now.length > 80 ? `${now.slice(0, 79)}…` : now}`;
}

/** A batch applied, as text (stdout); `revision` is optional for a result made by hand. */
export function formatApplied(
  file: string,
  total: number,
  r: Omit<Extract<ApplyResult, { ok: true }>, "revision"> & { revision?: string },
): string {
  const changes = `${total} change${total === 1 ? "" : "s"}`;
  if (!r.written && !r.dryRun) {
    const nothing = `Nothing to change: ${file} already is as the batch asks.`;
    return r.revision ? `${nothing}\nRevision: ${r.revision}` : nothing;
  }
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
  if (r.revision) lines.push(`Revision: ${r.revision}`);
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

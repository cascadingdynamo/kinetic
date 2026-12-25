/**
 * `kinetic apply` (plan Task 22): the first writer agents use. A batch file is a JSON list of
 * operation calls; `readBatch` checks each call before anything is read from the project (a known
 * type, a public one, a payload of the right shape with no member the operation doesn't have, a
 * project setting an agent may set and its value), and `applyCalls`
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
  fileNamed,
  joined,
  jsonOf,
  named,
  oneLine,
  pathText,
  type Quoted,
  quoted,
  type Sentence,
  say,
  sliced,
} from "@kinetic/engine";
import {
  baseOlderRefusal,
  baseUnknownRefusal,
  type ChangeResult,
  type Conflict,
  changedSince,
  changeResult,
  conflictRefusal,
  createOperationContext,
  type FrameRange,
  followMoves,
  getOperation,
  movedWarning,
  type OperationCall,
  type OperationContext,
  type ProjectDoc,
  prefCallOf,
  publicOperationTypes,
  type Refusal,
  schemaRefusal,
  staleCalls,
  type Touched,
  touchedValues,
  unfollowed,
  unknownMember,
  unseenConflicts,
  unseenWarning,
  type Verify,
  withFrameRate,
} from "@kinetic/project";
import { agentBy, DEFAULT_AGENT } from "../shared/change-by.js";
import { refusesChange } from "../shared/project-write.js";
import {
  type RequestLedger,
  readRequest,
  recordRequest,
  stageRequestStep,
} from "./agent-requests.js";
import { dropAgentNotes, MAX_LABEL, noteAgentWrite } from "./agent-write.js";
import { ioOf } from "./atomic-file.js";
import type { FileIo } from "./keyed-file.js";
import { LOCAL_DIR, ProjectLocalPrefs } from "./project-local.js";
import {
  applyProjectBatch,
  type ChangeDocs,
  type ProjectWriteRefusal,
  plannedWrite,
  planWrite,
  requestWriteFailed,
  type WriteGuard,
  writeDocumentOf,
} from "./project-write.js";
import { keepRevision, newReadId, parseBase, readRevision, revisionOf } from "./revisions.js";
import { prefRefusal } from "./setting-levels.js";
import { projectPrefProblem } from "./settings.js";
import {
  ProjectSnapshots,
  SNAPSHOTS_DIR,
  type SnapshotResult,
  snapshotsKeptOf,
} from "./snapshots.js";
import { withWriteLock } from "./write-lock.js";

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
  at: Sentence | "";
  /** The system's error code when the disk refused the write (ENOSPC, EACCES, …). */
  errno?: string;
  /** What to do, for a refusal that is not one call's fault (the file, the disk, a lock). */
  fix?: Sentence;
}

/** What to do about a write refused for the file or the disk, by its problem. */
function fixFor(key: string, dir: string): Sentence | undefined {
  switch (key) {
    case "project.write.hasErrors":
    case "project.write.unreadable":
    case "project.write.prefsNotObject":
    case "project.write.upgradeFailed":
      return say`Run \`kinetic validate ${quoted(dir)}\` to see what is wrong with project.json, fix it, then apply again.`;
    case "project.readOnly.newer":
      return say`The project is from a newer Kinetic: update Kinetic to change it.`;
    case "project.write.legacyLock":
      return say`Stop all other Kinetic writes, move .kinetic/write.lock aside, then apply again.`;
    case "project.write.locked":
      return say`Apply again once the other Kinetic has finished writing.`;
    case "project.write.changedOutside":
      return say`Another program kept changing project.json: apply again once it has stopped.`;
    case "project.write.diskFull":
      return say`Free some disk space, then apply again.`;
    case "project.write.readOnly":
    case "project.write.readOnlyDisk":
    case "project.write.backupFailed":
      return say`Make the project folder and project.json writable, then apply again.`;
    case "project.write.undoImpossible":
      return say`Fix the value the message names in project.json by hand, then apply again.`;
    case "project.write.busy":
      return say`Close the program that holds project.json, then apply again.`;
    case "project.write.gone":
      return say`Check that the project folder is there, then apply again.`;
    case "project.write.ioFailed":
    case "project.write.failed":
      return say`Fix what the system reported, then apply again.`;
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
      /** A read id (`newReadId`) of project.json after it (as read when nothing was written), when
          the agent has seen all of it: a base was checked and nobody else changed anything since.
          The `--base` of a next write that builds on this one; null otherwise. */
      revision: string | null;
    }
  | { ok: false; refusal: ApplyRefusal };

/** What an agent hasn't been shown: what others changed since, and what it never was. */
export interface Unseen {
  changed: Touched[];
  unshown: Touched[];
}

/** The check of a write by a record of what its agent was shown (the MCP server's, mcp/seen.ts), in
    place of a base and a request's ledger. */
export interface SeenCheck {
  /** What is unseen for the agent in the project the write read. */
  unseen(now: { bytes: Buffer; doc: ProjectDoc }): Unseen | Refusal;
  /** The refusal for the unseen values the write would replace; `refresh`: some of them may be as
      the agent last saw them. */
  refusal(conflicts: Conflict[], refresh: boolean): Refusal;
  /** Under the write lock, right before the rename. */
  writing(w: { bytes: Buffer; next: Buffer }): void;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The example call of the operation `type` (documented in its `about`). */
function exampleOf(type: string): OperationCall | undefined {
  const about = getOperation(type)?.about;
  return about ? { type, payload: about.example } : undefined;
}

/** A batch that would be accepted, for a batch file of the wrong shape. */
const BATCH_EXAMPLE = (): OperationCall[] => [exampleOf("moveClip") as OperationCall];

const batchPlace = (path: readonly PropertyKey[]): Sentence =>
  joined(
    path.map((k) => (typeof k === "number" ? say`[${k}]` : say`.${named(k)}`)),
    "",
  );

const whole = (
  code: string,
  message: Sentence,
  at: Sentence | "" = "",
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
    data = JSON.parse(text.startsWith("\uFEFF") ? text.slice(1) : text) as unknown;
  } catch (e) {
    return whole(
      "batch.notJson",
      say`The batch file is not valid JSON: ${quoted((e as Error).message)}`,
    );
  }
  let label: string | undefined;
  let base: Sentence | "" = "";
  if (isObject(data)) {
    if (data.label !== undefined && typeof data.label !== "string")
      return whole("batch.badLabel", say`The batch's label must be text`, say`.label`);
    if (typeof data.label === "string" && data.label.trim() !== "")
      label = data.label.trim().slice(0, MAX_LABEL);
    if (!Array.isArray(data.calls))
      return whole(
        "batch.notList",
        say`The batch file's "calls" must be a JSON list of calls, each { "type": <operation>, "payload": { … } }`,
        say`.calls`,
      );
    data = data.calls;
    base = say`.calls`;
  }
  if (!Array.isArray(data))
    return whole(
      "batch.notList",
      say`The batch file must be a JSON list of calls, each { "type": <operation>, "payload": { … } }, or { "label": <text>, "calls": [ … ] }`,
    );
  if (data.length === 0)
    return whole("batch.empty", say`The batch file has no calls: nothing to apply`);
  const read = readCalls(data, base);
  return label && "calls" in read ? { label, ...read } : read;
}

/** The calls of `list`, or the refusal of the first that can't run (`readBatch`), which is at `base`
    in what holds the list. */
export function readCalls(
  list: readonly unknown[],
  base: Sentence | "" = "",
): { calls: OperationCall[] } | { refusal: ApplyRefusal; total: number } {
  const pub = publicOperationTypes();
  const calls: OperationCall[] = [];
  for (const [index, item] of list.entries()) {
    const type = isObject(item) && typeof item.type === "string" ? item.type : null;
    const refuse = (
      at: Sentence,
      r: Refusal,
      accepted: unknown = type ? exampleOf(type) : undefined,
    ) => ({
      refusal: {
        index,
        type,
        at: say`${base}[${index}]${at}`,
        ...r,
        ...(r.accepted === undefined && accepted !== undefined ? { accepted } : {}),
      },
      total: list.length,
    });
    if (!isObject(item) || type === null)
      return refuse(
        say`.type`,
        {
          code: "batch.notCall",
          message: say`Each call is an object with a "type" (the operation) and a "payload"`,
        },
        BATCH_EXAMPLE()[0],
      );
    const op = getOperation(type);
    if (!op)
      return refuse(
        say`.type`,
        {
          code: "operation.unknown",
          message: say`There is no operation ${quoted(type)}. Use one of: ${joined(pub.map(named), ", ")}`,
        },
        BATCH_EXAMPLE()[0],
      );
    if (op.internal === true)
      return refuse(say`.type`, {
        code: "operation.internal",
        message: say`${quoted(type)} is internal to Kinetic (its own undo steps and outside edits): an agent can't run it. Use the public operations: ${joined(pub.map(named), ", ")}`,
      });
    if (!isObject(item.payload))
      return refuse(say`.payload`, {
        code: "batch.noPayload",
        message: say`The call has no payload object: give "payload": { … }`,
        field: "payload",
      });
    const parsed = op.schema.safeParse(item.payload);
    if (!parsed.success) {
      const r = schemaRefusal(type, parsed.error);
      // the place is said by `at`: the message lists the issues only
      const lead = say`Bad ${named(type)} payload: `;
      const message = r.message.startsWith(lead) ? sliced(r.message, lead.length) : r.message;
      return refuse(say`.payload${batchPlace(parsed.error.issues[0]?.path ?? [])}`, {
        ...r,
        message,
      });
    }
    const call = { type, payload: item.payload };
    const unknown = unknownMember(call);
    if (unknown)
      return refuse(
        unknown.field === undefined ? say`.payload` : say`.payload.${named(unknown.field)}`,
        unknown,
      );
    const pref = prefCallOf(call);
    const no = pref && prefRefusal(pref.id);
    // no example: none would be taken
    if (no)
      return {
        refusal: { index, type, at: say`${base}[${index}].payload`, ...no },
        total: list.length,
      };
    const bad = projectPrefProblem(call);
    if (bad !== null) return refuse(say`.payload`, { code: `${type}.refused`, message: bad });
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
      (agent-write.ts), so a project open in the app records it as that agent's change.
      `dryRun`: work the change out as the write would, and write nothing. `base`: the read id or
      bare revision of the agent's read (`--base`): refused where it would overwrite a value
      changed since.
      `request`: the agent's request this write is one step of (`--request`): checked against what
      others changed since the request's read (`agent-requests.ts`). `read`: project.json's bytes as
      the caller first read them for this write, null when that read failed (then any change is
      refused if there is a project.json to write; default: as read here). Without a
      `base` or `request` the write is checked from them: what the agent read before is unknown,
      but it can't have seen a value saved since. `allowed`: asked under the write lock, before
      each try, with the bytes that try read: a refusal writes nothing. No form may wait in it, as every other write waits too.
      `planned`: told what a dry run worked out, when it isn't refused. */
  o: {
    agent?: string;
    label?: string;
    dryRun?: boolean;
    base?: string;
    request?: string;
    read?: Buffer | null;
    allowed?: (bytes: Buffer) => Promise<Refusal | null>;
    planned?: (plan: Planned) => void;
    /** Then `base` and `read` count for nothing, and `request` only names the change. */
    seen?: SeenCheck;
  } = {},
): Promise<ApplyResult> {
  // the time in every id this run gives: no later than the bytes it names were read
  const began = Date.now();
  const agent = o.agent ?? DEFAULT_AGENT;
  const by = agentBy(agent) ?? `agent:${DEFAULT_AGENT}`;
  // what the guard saw on the bytes the write read: the calls run (a followed move) and why
  let seen: Seen | undefined;
  // the request's ledger as this run found it, what each try starts from even after a check
  // has updated it (`kept`). `at`: the ledger a step goes on from, started over when its
  // `--base` is a new read
  let from: RequestLedger | null = null;
  let at: RequestLedger | null = null;
  let kept = false;
  let wrote: string | undefined;
  const request = o.seen ? undefined : o.request;
  /** The request's ledger once a step left `bytes`; `theirs`: what others changed. */
  const leaving = async (bytes: Buffer, theirs: Touched[]): Promise<RequestLedger> => {
    const last = await keepRevision(dir, bytes, io);
    const known = new Set(at?.known);
    if (theirs.length === 0) known.add(newReadId(last, began)); // the result gives it
    return {
      last,
      theirs,
      known: [...known],
      ...(at?.time === undefined ? {} : { time: at.time }),
    };
  };
  /** The writer's unlocked preflight cannot keep a check or its revisions. An explicit
      dry run takes the lock to save its check only if nothing changed meanwhile (#398). */
  const keepCheck = async (
    id: string,
    step: Checked,
    bytes: Buffer,
    phase: "locked" | "dryRun",
  ) => {
    const l = await checkedLedger(step, bytes);
    if (l === null) return;
    kept = true;
    const write = () => {
      // A refusal repairs a missing or future time (clock reset or interrupted write). Only
      // date it under the lock, after any project write the dry run waited for (#427).
      const time = Date.now();
      const reset = l.refusedAt !== undefined && (l.time ?? Number.POSITIVE_INFINITY) > time;
      return recordRequest(dir, agent, id, reset ? { ...l, time } : l, io);
    };
    if (phase === "locked") return write();
    const save = async () => {
      const now = await readRequest(dir, agent, id, io);
      if (JSON.stringify(now) !== JSON.stringify(from)) return;
      if (!(await ioOf(io).readFile(join(dir, "project.json"))).equals(bytes)) return;
      await write();
    };
    await withWriteLock(dir, save, { io, ...(signal ? { signal } : {}) });
  };
  /** The ledger after a step's check, before any write: what it was refused at, the new read it
      starts over from, or others' changes it has seen. Null: none to keep (no ledger yet: only
      a write makes one), or as it was. */
  const checkedLedger = async (c: Checked, bytes: Buffer): Promise<RequestLedger | null> => {
    if (from === null) return null;
    // a new read id is a new read, though its step is refused (#402); a bare revision only may be
    if (c.refusal) {
      const isRead = o.base !== undefined && parseBase(o.base)?.read !== undefined;
      return { ...(isRead && at ? at : from), refusedAt: revisionOf(bytes) };
    }
    // a step with nothing to write, or whose read is in doubt, has seen them all the same
    if (c.changed.length > 0 && (c.nothing || c.unsure)) return leaving(bytes, c.changed);
    // the id the result gives when nothing is written: known from now on, so never a new read
    if (at && c.changed.length === 0) {
      const id = readIdOf(revisionOf(bytes), at.known, began);
      if (!at.known.includes(id)) at = { ...at, known: [...at.known, id] };
    }
    // A retry may need to put an earlier check right.
    if (at === null || at === from) return kept ? from : null;
    if (at.last === revisionOf(bytes)) await keepRevision(dir, bytes, io);
    return at;
  };
  const read = await ioOf(io)
    .readFile(join(dir, "project.json"))
    .catch(() => undefined);
  const first = o.read === undefined ? read : (o.read ?? undefined);
  const guard: WriteGuard = async (w) => {
    const no = await o.allowed?.(w.bytes);
    if (no) {
      seen = { bytes: w.bytes, refusal: no };
      return { refusal: no };
    }
    let c: Partial<Checked>;
    if (o.seen) {
      c = checkSeen(o.seen, calls, ctx, w);
    } else if (request === undefined && o.base === undefined) {
      // no `changed`: this run's own read is no base the agent gave, so the result gives none
      const { changed: _, ...checked } = checkRead(first, calls, ctx, w);
      c = checked;
    } else if (request === undefined) {
      c = await checkBase(dir, baseOf(o.base as string).revision, [], calls, ctx, w, io);
    } else {
      if (!kept) from = await readRequest(dir, agent, request, io);
      const older = isOlderRead(from, o.base);
      at = older ? from : startedOver(from, o.base);
      const step = older
        ? { changed: [], refusal: baseOlderRefusal(request) }
        : await checkStep(dir, request, at, at === from, o.base, calls, ctx, w, io);
      c = step;
      try {
        if (w.phase !== "preflight") await keepCheck(request, step, w.bytes, w.phase);
      } catch (error) {
        // A fresh read cannot authorize another attempt until it has replaced the old
        // ledger. Preserve an existing refusal when only recording it failed.
        if (!step.refusal) c = { refusal: refusalOf(requestWriteFailed(error), calls, dir) };
      }
    }
    seen = { bytes: w.bytes, ...c };
    if (c.refusal) return { refusal: c.refusal };
    return c.calls ? { calls: c.calls, warnings: c.warnings ?? [] } : null;
  };
  const recordStep = async (id: string, next: Buffer) => {
    if (seen?.changed === undefined) throw new Error("The request check is missing.");
    const l = await leaving(next, seen.changed);
    const finish = await stageRequestStep(dir, agent, id, l, io);
    wrote = l.known.at(-1); // the id `leaving` made, when the agent has seen all of it
    return finish;
  };
  const given = () => at?.known ?? (o.base === undefined ? [] : [o.base]);
  if (o.dryRun) return dryRun(dir, calls, ctx, io, guard, () => seen, given, began, o.planned);
  const { prefs } = await ProjectLocalPrefs.load(dir, io);
  const snapshots = new ProjectSnapshots(dir, { io, kept: () => snapshotsKeptOf(prefs.values()) });
  // every write, not every 10 minutes: the CLI has no history to undo with. The snapshot is taken
  // first, from this run's own read, outside the write lock (a copy of the components can take a
  // while, and the lock holds other Kinetic windows' writes): only when the batch would write
  let taken: SnapshotResult | undefined;
  let snapped: Buffer | undefined;
  const plan = read === undefined ? null : plannedWrite(read, calls, ctx, projectPrefProblem);
  if (read !== undefined && plan !== null) {
    taken = await snapshots.take(plan.upgrade ? "upgrade" : "edit", read);
    snapped = read;
  }
  let next: Buffer | undefined;
  let note: string | undefined;
  const r = await applyProjectBatch(dir, calls, io, projectPrefProblem, undefined, ctx, undefined, {
    guard,
    trackWrite: async (bytes) => {
      const finish = request === undefined ? undefined : await recordStep(request, bytes);
      // Settle each try under its original lock, before a retry or another writer. Ctrl+C
      // cannot strand a failed note or make cleanup wait for the lock a second time (#428).
      note = undefined;
      return async (written) => {
        if (!written && note) await dropAgentNotes(dir, [note], io).catch(() => {});
        await finish?.(written);
      };
    },
    // the write's own read, under the lock: another program saved in between, so the snapshot
    // taken is not the project just before this write; take that one now
    beforeWrite: async (w) => {
      next = w.next;
      o.seen?.writing(w);
      // The note must be there before the rename. A failure only loses the name.
      note = await noteAgentWrite(
        dir,
        { before: w.bytes, next: w.next },
        by,
        { label: o.label, request: o.request },
        io,
      ).catch(() => undefined);
      if (snapped === undefined || !w.bytes.equals(snapped))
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
    written && wrote !== undefined && seen?.changed?.length === 0
      ? wrote
      : await revisionKept(dir, written ? next : seen?.bytes, seen, given(), began, io);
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

/** The refusal a write of `calls` on project.json as `bytes` would give, with every check of a
    write and nothing locked or written; null when it would pass. Ids are left for the write. */
export function refusalOn(
  bytes: Buffer,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  dir: string,
): ApplyRefusal | null {
  const own = { ...ctx, newId: createOperationContext().newId };
  const plan = planWrite(bytes, calls, own, projectPrefProblem);
  return "problem" in plan ? refusalOf(plan, calls, dir) : null;
}

/** What a dry run worked out: the bytes it read, the calls the write would run (a followed move)
    and the documents before and after them. */
export interface Planned {
  bytes: Buffer;
  calls: readonly OperationCall[];
  docs: ChangeDocs;
}

/** A base checked (`checkBase`) on the bytes a write read. */
interface Checked {
  /** What others changed since the agent's read (`changedSince`). */
  changed: Touched[];
  refusal?: Refusal;
  /** The calls to run (a followed move), when not as given. */
  calls?: OperationCall[];
  warnings?: Sentence[];
  /** The calls change nothing. */
  nothing?: boolean;
  /** The `--base` may be a repeat or a read again (`checkStep`). */
  unsure?: boolean;
}

/** What the guard saw on the bytes a write read; no `changed`: no base was given. */
type Seen = { bytes: Buffer } & Partial<Checked>;

/** `base` in its parts; a malformed one as a revision Kinetic never kept, so it is refused. */
const baseOf = (base: string): { revision: string; read?: number } =>
  parseBase(base) ?? { revision: base };

/** An id for the state `revision` that is no new read to who knows `known`: theirs, or a new one. */
const readIdOf = (revision: string, known: readonly string[], at: number) =>
  known.find((k) => k.startsWith(`${revision}-`)) ?? newReadId(revision, at);

/**
 * Whether `base` is a read id the request doesn't know that is no newer than its last write or the
 * newest read it started from (`time`): starting over from it would take the request's own writes,
 * and the user taking them back, for what that read saw. Refused, whatever it would write. A ledger
 * without a time, or with a later one (the clock was set back), refuses every such read once: that
 * refusal sets its time, so the next read is new. A read "later" than now is from before that too.
 * shortcut: once a clock that was set back catches up with a read from before, that one passes for
 * new (two Macs whose clocks differ, the same); keep a count in the project folder if it matters
 */
function isOlderRead(ledger: RequestLedger | null, base: string | undefined): boolean {
  const read = base === undefined ? undefined : baseOf(base).read;
  if (ledger === null || read === undefined || ledger.known.includes(base as string)) return false;
  return ledger.time === undefined || read <= ledger.time || read > Date.now();
}

/**
 * The ledger a step given `base` goes on from. A `--base` the request doesn't know is a read again
 * (`isOlderRead` refused a read id from before): the request starts over from it, however the step
 * ends. So is a bare revision its last refusal was at. Else it is `ledger` itself: without a
 * `--base`, or with one the request was given or gave before (repeating one says nothing of a read,
 * so it never writes over the user taking steps back).
 */
function startedOver(ledger: RequestLedger | null, base: string | undefined): RequestLedger | null {
  if (base === undefined) return ledger;
  const { revision, read } = baseOf(base);
  // A bare revision proves nothing about when an interrupted step was read.
  if (ledger?.last === null && read === undefined) return ledger;
  const goesOn =
    read !== undefined
      ? ledger?.known.includes(base)
      : revision !== ledger?.refusedAt &&
        ledger?.known.some((k) => baseOf(k).revision === revision);
  if (goesOn) return ledger;
  // just under its own, so the right id still counts after a mistyped one
  const time = read === undefined ? ledger?.time : read - 1;
  return {
    last: revision,
    theirs: [],
    known: [...new Set([...(ledger?.known ?? []), base])],
    ...(time === undefined ? {} : { time }),
  };
}

/**
 * The check of one step of a request (`--request`) from the ledger it goes on from (`startedOver`;
 * `goesOn`: not from a new read). With neither a `--base` nor a ledger it is refused
 * `conflict.baseUnknown` (a lost ledger never lets a later step through unchecked).
 */
async function checkStep(
  dir: string,
  id: string,
  ledger: RequestLedger | null,
  goesOn: boolean,
  base: string | undefined,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  now: { bytes: Buffer; doc: ProjectDoc },
  io: Partial<FileIo>,
): Promise<Checked> {
  if (ledger === null || ledger.last === null)
    return { changed: [], refusal: baseUnknownRefusal("", id) };
  // a base given again may come after a newer read the request wasn't given, so a move is refused,
  // not followed. shortcut: a bare revision of a state the request knew, read again, looks like a
  // repeat too. What others changed since the last step still counts, but not a value they put back,
  // after that read and before the step, to what the last step left: the step may then write over
  // that value, the request's own or one the user typed and the agent read earlier, or place frames
  // by a clip's older start. A read id tells the two apart (#399): drop bare revisions to close it.
  const unsure =
    base !== undefined && (baseOf(base).revision !== ledger.last || ledger.theirs.length > 0);
  return checkBase(dir, ledger.last, ledger.theirs, calls, ctx, now, io, {
    ...(goesOn ? { id } : {}),
    unsure,
  });
}

/**
 * A read id of `bytes` (what a write wrote, or read when it wrote nothing), kept for a next write
 * to give as its base (one of `known` when there is one, so a state already read is no new read);
 * null when the agent hasn't seen all of it (`ApplyResult.revision`).
 * Keeping it never fails the write (a later `--base` with it is refused `conflict.baseUnknown`,
 * never let through).
 */
async function revisionKept(
  dir: string,
  bytes: Buffer | undefined,
  seen: Seen | undefined,
  known: readonly string[],
  at: number,
  io: Partial<FileIo>,
): Promise<string | null> {
  if (bytes === undefined || seen?.changed?.length !== 0) return null;
  return readIdOf(await keepRevision(dir, bytes, io).catch(() => revisionOf(bytes)), known, at);
}

const withWarnings = (r: ChangeResult, warnings: readonly Sentence[] = []): ChangeResult =>
  warnings.length === 0 ? r : { ...r, warnings: [...warnings, ...r.warnings] };

/**
 * The check of a write based on revision `base` (`kinetic apply --base`, #248), on the bytes the
 * write read (`now`), with the conflict rule (`conflicts.ts`): refused when `base` is not kept or
 * the batch would overwrite a value others changed since (`theirs`: before `base` already, for a
 * step of the request `o.id`); else the calls to run, following each whole-clip move since, with a
 * warning of it and of what else others changed.
 */
async function checkBase(
  dir: string,
  base: string,
  theirs: readonly Touched[],
  calls: readonly OperationCall[],
  ctx: OperationContext,
  now: { bytes: Buffer; doc: ProjectDoc },
  io: Partial<FileIo>,
  /** `unsure`: a move is refused, not followed, as the frames may be read after it. */
  o: { id?: string; unsure?: boolean } = {},
): Promise<Checked> {
  if (revisionOf(now.bytes) === base && theirs.length === 0) return { changed: [] };
  const kept = await readRevision(dir, base, io);
  const was = kept === null ? null : writeDocumentOf(kept);
  if (was === null) return { changed: [], refusal: baseUnknownRefusal(base, o.id) };
  return checkSince(changedSince(was, now.doc, theirs), calls, ctx, now, o);
}

/**
 * The check of a write without a base, from this run's own first read of project.json (`first`),
 * with the same rule. A first read that gave no document (a save half done) has seen nothing, so
 * the whole project counts as changed.
 */
function checkRead(
  first: Buffer | undefined,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  now: { bytes: Buffer; doc: ProjectDoc },
): Checked {
  if (first?.equals(now.bytes)) return { changed: [] };
  const was = first === undefined ? null : writeDocumentOf(first);
  return checkSince(was === null ? [{ path: [] }] : changedSince(was, now.doc), calls, ctx, now);
}

/** A write worked out against what its agent hasn't been shown. */
export interface SeenPlan {
  /** The unseen values it would replace: every one, so that one read clears them all. */
  conflicts: Conflict[];
  /** Whether some of those are values never shown. */
  refresh: boolean;
  /** What it touches, with no limit. */
  planned: Touched[];
  /** The calls to run, following whole-clip moves, and those moves. */
  calls: OperationCall[];
  moved: ReadonlyMap<string, number>;
}

/** `calls` against `unseen`, by the conflict rule. */
export function planSeen(
  { changed, unshown }: Unseen,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  now: { bytes: Buffer; doc: ProjectDoc },
): SeenPlan {
  const unseen = [...changed, ...unshown];
  const followed = followMoves(calls, unseen);
  const run = followed?.calls ?? [...calls];
  const own = { ...ctx, newId: createOperationContext().newId };
  const plan = planWrite(now.bytes, run, own, projectPrefProblem);
  const docs = "problem" in plan ? undefined : plan.docs;
  const planned: Touched[] = followed ? [] : staleCalls(calls, unseen);
  // the plan's own list stops at 256 values
  if (docs)
    planned.push(
      ...withFrameRate(
        touchedValues(docs.before, docs.after, Number.POSITIVE_INFINITY),
        [docs.before, docs.after],
        ctx,
      ),
    );
  return {
    conflicts: unseenConflicts(unseen, planned, now.doc),
    refresh: unseenConflicts(unshown, planned, now.doc).length > 0,
    planned,
    calls: run,
    moved: followed?.moved ?? new Map(),
  };
}

/** The check of a write by the record of what its agent was shown. */
function checkSeen(
  seen: SeenCheck,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  now: { bytes: Buffer; doc: ProjectDoc },
): Partial<Checked> {
  const unseen = seen.unseen(now);
  if ("code" in unseen) return { refusal: unseen };
  const plan = planSeen(unseen, calls, ctx, now);
  if (plan.conflicts.length > 0) return { refusal: seen.refusal(plan.conflicts, plan.refresh) };
  const warnings = [
    movedWarning(plan.moved),
    unseenWarning(unseen.changed, say`find with \`changed_by_others\` shows it.`),
  ].filter((w) => w !== null);
  return { calls: plan.calls, warnings };
}

/** The check of `calls` against what others changed (`since`, of `changedSince`). */
function checkSince(
  since: Touched[],
  calls: readonly OperationCall[],
  ctx: OperationContext,
  now: { bytes: Buffer; doc: ProjectDoc },
  o: { unsure?: boolean } = {},
): Checked {
  const unsure = o.unsure === true;
  const changed = unsure ? unfollowed(since) : since;
  const followed = followMoves(calls, since);
  // a call decided from a start or length that changed, or that can't follow a clip's move
  const stale =
    followed === null
      ? staleCalls(calls, since)
      : unsure
        ? [...followed.moved.keys()].map((clip) => ({ clip, path: ["from"] }))
        : [];
  const late = conflictRefusal(since, stale, now.doc);
  if (late) return { changed, refusal: late };
  const run = followed?.calls ?? [...calls];
  // with ids of its own, as `plannedWrite`: the write's are left for the write
  const plan = planWrite(
    now.bytes,
    run,
    { ...ctx, newId: createOperationContext().newId },
    projectPrefProblem,
  );
  // a batch refused anyway is refused by the write, as without a base
  if ("problem" in plan) return { changed, calls: run, unsure };
  const docs = plan.docs ? [plan.docs.before, plan.docs.after] : [];
  const planned = withFrameRate(plan.touched, docs, ctx);
  const refusal = conflictRefusal(changed, planned, now.doc);
  if (refusal) return { changed, refusal };
  const warnings = [movedWarning(followed?.moved), unseenWarning(changed)].filter(
    (w) => w !== null,
  );
  return { changed, calls: run, warnings, nothing: plan.touched.length === 0, unsure };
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
 * write. A refusal is the one the write would give, and the guard keeps it in the request's ledger
 * as the write's, when there is one (under the lock): the read again it asks for must count.
 */
async function dryRun(
  dir: string,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  io: Partial<FileIo>,
  guard: WriteGuard,
  seen: () => Seen | undefined,
  known: () => readonly string[],
  began: number,
  planned?: (plan: Planned) => void,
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
          reason: say`Couldn't read project.json: ${quoted((e as Error).message)}`,
          ...(typeof code === "string" ? { code } : {}),
        },
        calls,
        dir,
      ),
    };
  }
  // the write's own check, on the bytes read
  const doc = writeDocumentOf(bytes);
  if (doc !== null) await guard({ bytes, doc, phase: "dryRun" });
  const g = seen();
  if (g?.refusal) return { ok: false, refusal: { index: null, type: null, at: "", ...g.refusal } };
  const run = g?.calls ?? calls;
  const plan = planWrite(bytes, run, ctx, projectPrefProblem);
  if ("problem" in plan) return { ok: false, refusal: refusalOf(plan, run, dir) };
  planned?.({ bytes, calls: run, docs: plan.docs });
  return {
    ok: true,
    written: false,
    dryRun: true,
    wouldWrite: plan.touched.length > 0,
    result: withWarnings(resultOf(run, ctx, plan.touched, plan.docs), g?.warnings),
    revision: await revisionKept(dir, bytes, g, known(), began, io),
  };
}

/**
 * A write's refusal as `kinetic apply` gives it: the refused call's own `Refusal` (and which call)
 * when the change was refused; else the problem's key as the code, the reason, the system's
 * error code and what to do.
 */
export function refusalOf(
  r: ProjectWriteRefusal,
  calls: readonly OperationCall[],
  dir: string,
): ApplyRefusal {
  // which call: the batch names it; a batch of one is that call, unless the file is at fault
  const callFault = r.at !== undefined || (calls.length === 1 && refusesChange(r.problem));
  const index = r.at?.index ?? (callFault ? 0 : null);
  const where: Pick<ApplyRefusal, "index" | "type" | "at"> = {
    index,
    type: index === null ? null : (calls[index]?.type ?? null),
    at: index === null ? "" : say`[${index}]`,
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
export function formatRefusal(
  r: ApplyRefusal,
  total: number,
  /** Its message says itself what was written. */
  saysAll = false,
): Sentence {
  const n = r.index === null ? null : say`Change ${r.index + 1} of ${total}`;
  const call = n === null ? "" : r.type === null ? n : say`${n} (${named(r.type)})`;
  const where = call === "" ? "" : say`${call}${r.at.includes(".") ? say` at ${r.at}` : ""}: `;
  const lines = [say`${where}${oneLine(r.message)}${r.errno ? say` (${named(r.errno)})` : ""}`];
  // each value changed since the agent's read
  for (const c of r.conflicts ?? []) lines.push(say`  ${oneLine(conflictText(c))}`);
  // an example call or batch; candidates are already named in the message
  if (isObject(r.accepted) || (Array.isArray(r.accepted) && r.accepted.some(isObject)))
    lines.push(say`Accepted, for example: ${quotedJson(r.accepted)}`);
  if (r.fix) lines.push(oneLine(r.fix));
  if (!saysAll) lines.push(say`Nothing was written.`);
  return joined(lines, "\n");
}

/** A value changed since the agent's read, as a line: `clip "title" props.text, now "User"`. */
function conflictText(c: NonNullable<Refusal["conflicts"]>[number]): Sentence {
  const path = pathText(c.path);
  const what =
    c.clip === undefined
      ? path || say`the whole project`
      : path
        ? say`clip ${quoted(c.clip)} ${path}`
        : say`clip ${quoted(c.clip)}`;
  if (!("now" in c)) return say`${what}`;
  const now = c.now === undefined ? say`gone` : quotedJson(c.now, 80);
  return say`${what}, now ${now}`;
}

/** A value as JSON in a sentence: quoted when it is text (its quotes stay its own), else as it is,
    at most `max` characters. */
function quotedJson(v: unknown, max = Infinity): Quoted {
  const json = jsonOf(v);
  return json.length > max ? quoted(`${json.slice(0, max - 1)}…`) : json;
}

/** A batch applied, as text (stdout); `revision` is optional for a result made by hand. */
export function formatApplied(
  file: string,
  total: number,
  r: Omit<Extract<ApplyResult, { ok: true }>, "revision"> & { revision?: string | null },
): Sentence {
  const name = fileNamed(file);
  const changes = say`${total} ${total === 1 ? "change" : "changes"}`;
  const revision = r.revision ? say`Revision: ${named(r.revision)}` : "";
  if (!r.written && !r.dryRun) {
    const nothing = say`Nothing to change: ${name} already is as the batch asks.`;
    return revision ? say`${nothing}\n${revision}` : nothing;
  }
  const lines = [
    r.dryRun
      ? !r.wouldWrite
        ? say`Dry run: nothing to change: ${name} already is as the batch asks.`
        : say`Dry run: ${changes} would apply to ${name}; nothing was written.`
      : say`Applied ${changes} to ${name}.`,
  ];
  if (r.snapshot)
    lines.push(
      "path" in r.snapshot
        ? say`The project as it was is in ${fileNamed(r.snapshot.path)}.`
        : say`Snapshot not taken: ${quoted(r.snapshot.notTaken)}`,
    );
  // after a dry run the frames are as they were
  const check = r.dryRun ? null : checkText(r.result.verify);
  if (check) lines.push(check);
  for (const w of r.result.warnings) lines.push(say`Warning: ${w}`);
  if (revision) lines.push(revision);
  return joined(lines, "\n");
}

/** How to check a change, as a line of the text output (none when nothing needs checking). */
function checkText(v: Verify): Sentence | null {
  const list = (ranges: readonly FrameRange[]) => {
    const each = ranges.map((x) => (x.from === x.to ? say`${x.from}` : say`${x.from}-${x.to}`));
    return each.length > 1
      ? say`${joined(each.slice(0, -1), ", ")} and ${each.at(-1) ?? ""}`
      : (each[0] ?? "");
  };
  switch (v.kind) {
    case "frames":
      return say`To check it, render frames ${list(v.ranges)} (kinetic render-frame).`;
    case "project":
      return say`To check it, render frames across the project${v.ranges ? say`, ${list(v.ranges)} among them` : ""} (kinetic render-frame).`;
    case "read":
      return say`To check it, read the project back (kinetic inspect).`;
    default:
      return null;
  }
}

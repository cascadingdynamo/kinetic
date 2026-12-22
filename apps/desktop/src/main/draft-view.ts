/** A proposal's author works on its recorded base. Review alone replays it on the latest project. */
import {
  applyBatch,
  changeResult,
  createOperationContext,
  draftObservations,
  isWritableJson,
  type OperationCall,
  type OperationContext,
  type OperationProblem,
  projectSchema,
  replayDraft,
  sameDocument,
  seededContext,
  stageDraft,
  type Touched,
} from "@kinetic/project";
import { clipsBefore, isObj, keyBefore, namesBefore } from "../shared/names-before.js";
import {
  DraftError,
  type DraftKey,
  readDraft,
  saveDraft,
  singleProject,
  validateDraftRecord,
} from "./agent-drafts.js";
import { type FileIo, ioOf } from "./atomic-file.js";
import { type ApplyRefusal, refusalOf, refusalOn } from "./cli-apply.js";
import { writeDocumentOf } from "./project-write.js";
import { hashOf } from "./revision-of.js";

type Step = Parameters<typeof replayDraft>[2][number];
type Choice = Step["choice"];
/** One touchedValues result per live edit, so a later key edit stays distinct from a move. */
type Observations = readonly (readonly Touched[])[];

async function load(dir: string, key: DraftKey, revision: string | null, io: FileIo) {
  const saved = await readDraft(dir, key, io);
  if (!saved && revision !== null) throw new DraftError("missing");
  if (saved && saved.revision !== revision) throw new DraftError("changed");
  const { file, ...source } = await singleProject(dir, io);
  const project = await io.readFile(file, source.entry.size);
  await source.check(file);
  const current = writeDocumentOf(project);
  if (!current || !isWritableJson(current) || !projectSchema.safeParse(current).success)
    throw new DraftError("badProject");
  return { saved, project, current, source, file };
}

/** Null starts a request only when it has no draft. The view pins both reads until the next edit. */
export async function readDraftView(
  dir: string,
  { agent, id }: DraftKey,
  revision: string | null,
  ctx: OperationContext,
  part: Partial<FileIo> = {},
) {
  const key = { agent, id };
  const io = ioOf(part);
  const { saved, project, current, source, file } = await load(dir, key, revision, io);
  if (saved?.interrupted) throw new DraftError("interrupted");
  const { base, steps, observed } = saved?.draft ?? { base: current, steps: [], observed: [] };
  const author = replayDraft(base, base, steps, ctx);
  if (
    "problem" in author ||
    author.changes.some((c) => c.status === "blocked") ||
    // one stored before a stage checked what a write checks
    !projectSchema.safeParse(author.doc).success
  )
    throw new DraftError("invalid");
  const bytes = Buffer.from(JSON.stringify(author.doc));

  return {
    revision,
    bytes,
    /** The project isn't as it was when the draft began. */
    projectChanged: !sameDocument(base, current),
    projectRevision: hashOf(project),
    doc: structuredClone(author.doc),
    async stage(
      calls: readonly OperationCall[],
      {
        allowed,
        dryRun,
        observed: since = [],
      }: {
        allowed(): Promise<boolean>;
        dryRun?: boolean;
        observed?: Observations;
      },
    ) {
      const batch = structuredClone({ calls, since });
      const check = async () => {
        if ((await allowed()) !== true) throw new DraftError("denied");
        try {
          await source.check(file);
          const now = await io.readFile(file, project.length);
          await source.check(file);
          if (!now.equals(project)) throw new DraftError("changed");
        } catch {
          throw new DraftError("changed");
        }
      };
      await check();
      const latest = await readDraft(dir, key, io);
      if ((latest?.revision ?? null) !== revision) throw new DraftError("changed");
      const refuse = (refusal: ApplyRefusal) => ({ problem: refusal.message, refusal });
      const notStaged = ({ problem, ...r }: OperationProblem) =>
        refuse(
          refusalOf(
            { problem: { key: "project.write.refused" }, reason: problem, ...r },
            batch.calls,
            dir,
          ),
        );
      // what a direct edit would be refused for, in its words
      const no = refusalOn(bytes, batch.calls, ctx, dir);
      if (no) return refuse(no);
      const result = stageDraft(author.doc, batch.calls, ctx);
      if ("problem" in result) return notStaged(result);
      const doc = structuredClone(result.doc);
      const told = {
        doc,
        result: changeResult(author.doc, doc, batch.calls, ctx),
        wouldWrite: result.steps.length > 0,
      };
      if (!result.steps.length) return { staged: false, revision, ...told } as const;
      const proposal = [...steps, ...result.steps];
      const full = replayDraft(base, base, proposal, ctx);
      // its place is one in the whole draft, not in these calls
      if ("problem" in full) return notStaged({ problem: full.problem, refusal: full.refusal });
      if (!sameDocument(full.doc, doc)) throw new DraftError("notStorable");
      const draft = {
        base,
        steps: proposal,
        observed: draftObservations(base, current, observed, batch.since),
      };
      if (dryRun) {
        await validateDraftRecord(dir, key, draft, revision, io);
        return { staged: false, revision, ...told } as const;
      }
      const next = await saveDraft(dir, key, draft, revision, io, check);
      return { staged: true, revision: next, ...told } as const;
    },
  };
}

/** What a read for `key` looks at (#401): its draft as the author sees it, once there is one; null
    for the project, where its draft would start. Throws `DraftError` as `readDraftView` does. */
export async function readViewOf(dir: string, key: DraftKey, part: Partial<FileIo> = {}) {
  const saved = await readDraft(dir, key, ioOf(part));
  if (!saved) return null;
  const ctx = createOperationContext();
  const { bytes, projectChanged } = await readDraftView(dir, key, saved.revision, ctx, part);
  return { revision: saved.revision, bytes, projectChanged };
}

/** shortcut: looking for what a blocked change needs stops after this long (and the replay it is
    in), so in a very long draft a change may name nothing; replay only from the change put back if
    that matters. */
const LOOK_MS = 200;

/** For each blocked change, the one left out before it (skipped, or a conflict that keeps the
    current value) that alone keeps it out: with that one in, replay takes it or offers it. One that
    needs several, that the project keeps out, or that time ran out for has none. Main's other work
    runs between two replays. */
async function neededChanges(
  proposed: readonly Step[],
  steps: readonly Step[],
  changes: ReturnType<typeof changesOf>,
  replayed: (steps: readonly Step[]) => ReturnType<typeof changesOf>,
  now: () => number,
): Promise<Map<number, number>> {
  const needs = new Map<number, number>();
  const blocked = changes.flatMap((c, i) => (c.status === "blocked" ? [i] : []));
  const until = now() + LOOK_MS;
  for (let at = changes.length - 1; at >= 0; at--) {
    const change = changes[at];
    if (change?.status !== "skipped" && change?.status !== "conflict") continue;
    const open = blocked.filter((i) => i > at && !needs.has(i));
    const last = open.at(-1);
    if (last === undefined) continue;
    if (now() >= until) break;
    await new Promise((next) => setImmediate(next));
    const back = change.status === "conflict" ? { choice: change.field } : {};
    const tried = steps.slice(0, last + 1);
    tried[at] = { ...(proposed[at] as Step), ...back };
    const after = replayed(tried);
    for (const i of open)
      if (["selected", "conflict"].includes(after[i]?.status ?? "")) needs.set(i, at);
  }
  return needs;
}

const changesOf = (r: ReturnType<typeof replayDraft>) => ("problem" in r ? [] : r.changes);

/** What `call` names in lists and values, besides its own clip and track. */
function named({ payload }: OperationCall): Touched[] {
  if (!isObj(payload)) return [];
  const { clip, clips, asset, value } = payload;
  const sound = isObj(clip) ? clip.asset : undefined;
  return [
    ...(Array.isArray(clips) ? clips.map((clip) => ({ clip: String(clip), path: [] })) : []),
    ...[asset, value, sound].flatMap((id) =>
      typeof id === "string" ? [{ path: ["assets", id] }] : [],
    ),
  ];
}

/** Choices belong to this review only. Keep the exact project bytes for the acceptance check.
    `needed` looks for what each blocked change needs: for the creator's eyes, never at Accept. */
export async function reviewDraft(
  dir: string,
  key: DraftKey,
  revision: string,
  ctx: OperationContext,
  options: {
    choices?: readonly Choice[];
    observed?: Observations;
    io?: Partial<FileIo>;
  } = {},
) {
  const { io, ...selection } = options;
  const { choices, observed: since = [] } = structuredClone(selection);
  const { saved, current, project } = await load(dir, key, revision, ioOf(io));
  if (!saved) throw new DraftError("missing");
  const { base, steps, observed } = saved.draft;
  const selected = steps.map((step, i) => {
    const choice = choices?.[i];
    return choice ? { ...step, choice } : step;
  });
  const seen = draftObservations(base, current, observed, since);
  const result = replayDraft(base, current, selected, ctx, seen);
  if ("problem" in result) throw new DraftError("invalid");
  const needed = (now = () => performance.now()) =>
    neededChanges(
      steps,
      selected,
      result.changes,
      (tried) => changesOf(replayDraft(base, current, tried, ctx, seen)),
      now,
    );
  const proposed = steps.map((s) => s.call);
  /** What each change refers to, as the draft had it before that change. For the creator's eyes. */
  const names = () => {
    let doc = base;
    return steps.map(({ call, ids = [] }) => {
      // the rate too: the frames of the call are at it
      const before = {
        ...Object(namesBefore(doc, [call], named(call))),
        settings: doc.settings,
        // what the call changes of a keyframe: its value, its easing or its place
        key: keyBefore(doc, call.payload),
        // how many go with a track
        clips: clipsBefore(doc, call.payload),
      };
      const next = applyBatch(doc, [call], seededContext(ctx, ids));
      if (!("problem" in next)) doc = next.doc;
      return before;
    });
  };
  return {
    ...result,
    steps: proposed,
    needed,
    names,
    revision,
    project,
    interrupted: saved.interrupted,
  };
}

/** A proposal's author works on its recorded base. Review alone replays it on the latest project. */
import { join } from "node:path";
import {
  createOperationContext,
  draftObservations,
  isWritableJson,
  type OperationCall,
  type OperationContext,
  projectSchema,
  replayDraft,
  sameDocument,
  stageDraft,
  type Touched,
} from "@kinetic/project";
import {
  DraftError,
  type DraftKey,
  readDraft,
  saveDraft,
  validateDraftRecord,
} from "./agent-drafts.js";
import { type FileIo, ioOf } from "./atomic-file.js";
import { writeDocumentOf } from "./project-write.js";
import { hashOf } from "./revision-of.js";
import { singleFile } from "./staged-file.js";

type Step = Parameters<typeof replayDraft>[2][number];
type Choice = Step["choice"];
/** One touchedValues result per live edit, so a later key edit stays distinct from a move. */
type Observations = readonly (readonly Touched[])[];

async function load(dir: string, key: DraftKey, revision: string | null, io: FileIo) {
  const saved = await readDraft(dir, key, io);
  if (!saved && revision !== null) throw new DraftError("missing");
  if (saved && saved.revision !== revision) throw new DraftError("changed");
  const file = join(dir, "project.json");
  const source = await singleFile(io, file);
  const project = await io.readFile(file, source.entry.size);
  await source.check(file);
  const current = writeDocumentOf(project);
  if (!current || !isWritableJson(current) || !projectSchema.safeParse(current).success)
    throw new DraftError("invalid");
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
  if ("problem" in author || author.changes.some((c) => c.status === "blocked"))
    throw new DraftError("invalid");

  return {
    revision,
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
          const bytes = await io.readFile(file, project.length);
          await source.check(file);
          if (!bytes.equals(project)) throw new DraftError("changed");
        } catch {
          throw new DraftError("changed");
        }
      };
      await check();
      const latest = await readDraft(dir, key, io);
      if ((latest?.revision ?? null) !== revision) throw new DraftError("changed");
      const result = stageDraft(author.doc, batch.calls, ctx);
      if ("problem" in result) return result;
      const doc = structuredClone(result.doc);
      if (!result.steps.length) return { staged: false, doc, revision } as const;
      const proposal = [...steps, ...result.steps];
      const full = replayDraft(base, base, proposal, ctx);
      if ("problem" in full) return full;
      if (!sameDocument(full.doc, doc)) throw new DraftError("invalid");
      const draft = {
        base,
        steps: proposal,
        observed: draftObservations(base, current, observed, batch.since),
      };
      if (dryRun) {
        await validateDraftRecord(dir, key, draft, revision, io);
        return { staged: false, doc, revision } as const;
      }
      const next = await saveDraft(dir, key, draft, revision, io, check);
      return { staged: true, doc, revision: next } as const;
    },
  };
}

/** What a read for `key` looks at (#401): its draft as the author sees it, once there is one; null
    for the project, where its draft would start. Throws `DraftError` as `readDraftView` does. */
export async function readViewOf(dir: string, key: DraftKey, part: Partial<FileIo> = {}) {
  const saved = await readDraft(dir, key, ioOf(part));
  if (!saved) return null;
  const { doc } = await readDraftView(dir, key, saved.revision, createOperationContext(), part);
  return { revision: saved.revision, bytes: Buffer.from(JSON.stringify(doc)) };
}

/** shortcut: only the nearest choices to skip are tried, so a review stays quick; raise it if a draft
    with more off names too little. */
const MAX_TRIED = 32;

/** For each blocked change, the skipped one before it that alone keeps it out: with that one back
    in, replay takes it or offers it. One that needs several, or that the project keeps out, has
    none. */
function neededSkips(
  proposed: readonly Step[],
  steps: readonly Step[],
  changes: readonly { status: string }[],
  replayed: (steps: readonly Step[]) => readonly { status: string }[],
): Map<number, number> {
  const needs = new Map<number, number>();
  const blocked = changes.flatMap((c, i) => (c.status === "blocked" ? [i] : []));
  const skipped = steps.flatMap((s, i) => (s.choice === "skip" ? [i] : []));
  for (const at of skipped.reverse().slice(0, MAX_TRIED)) {
    const open = blocked.filter((i) => i > at && !needs.has(i));
    if (!open.length) continue;
    const after = replayed(steps.map((s, i) => (i === at ? (proposed[i] ?? s) : s)));
    for (const i of open)
      if (["selected", "conflict"].includes(after[i]?.status ?? "")) needs.set(i, at);
  }
  return needs;
}

/** Choices belong to this review only. Keep the exact project bytes for the acceptance check. */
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
  const needs = neededSkips(steps, selected, result.changes, (tried) => {
    const r = replayDraft(base, current, tried, ctx, seen);
    return "problem" in r ? [] : r.changes;
  });
  const proposed = steps.map((s) => s.call);
  return { ...result, steps: proposed, needs, revision, project, interrupted: saved.interrupted };
}

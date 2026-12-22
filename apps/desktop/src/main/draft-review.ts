/**
 * The creator's review of an agent's draft (#401). Review replays the draft on the project as it is
 * now; accepting it is one project write (`applyProjectBatch` with these hooks, from History's
 * queue), checked again under the write lock on every attempt: the draft and project.json must
 * still be as reviewed, and the creator must not have blocked agent edits. Accepting or
 * discarding ends the request (`endDraft`), so the agent is told and never edits for it again.
 */

import { say } from "@kinetic/engine";
import type { OperationCall, OperationContext } from "@kinetic/project";
import { sameDocument } from "@kinetic/project";
import { z } from "zod";
import { agentAccess, type StoredSettings } from "../shared/agent-access.js";
import type {
  DraftAcceptance,
  DraftChoice,
  DraftPreview,
  DraftReview,
  DraftVersion,
} from "../shared/bridge.js";
import {
  DraftError,
  type DraftKey,
  discardDraft,
  draftRefusal,
  endDraft,
  readDraft,
  singleProject,
  stageDraftAcceptance,
} from "./agent-drafts.js";
import { validRequest } from "./agent-requests.js";
import { type FileIo, ioOf } from "./atomic-file.js";
import { reviewDraft } from "./draft-view.js";
import { buildEditorLoad } from "./load-payload.js";
import { loadProjectFolder } from "./project-folder.js";
import type { WriteGuard } from "./project-write.js";
import { hashOf } from "./revision-of.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const choice = z.union([z.null(), z.literal("skip"), z.record(z.string(), z.unknown())]);
const acceptance = z.strictObject({
  agent: z.string(),
  id: z.string(),
  revision: hash,
  project: hash,
  choices: z.array(choice).max(10_000),
  interrupted: z.literal(true).optional(),
});

/** The key of the page's `agent` and `id`; throws for anything that isn't one. */
export function draftKeyOf(agent: unknown, id: unknown): DraftKey {
  if (typeof agent !== "string" || typeof id !== "string" || !validRequest(agent, id))
    throw new Error("drafts: not an agent name and request id");
  return { agent, id };
}

/** `ProjectBatchMeta.draft` as the page sent it; undefined when it sent none. Throws otherwise. */
export function draftAcceptanceOf(v: unknown): DraftAcceptance | undefined {
  if (v === undefined) return undefined;
  const a = acceptance.parse(v) as DraftAcceptance;
  draftKeyOf(a.agent, a.id);
  return a;
}

/** The page's ask for a review: a draft's version and the creator's choices so far. */
export function reviewAskOf(revision: unknown, choices: unknown) {
  return z
    .object({ revision: hash, choices: acceptance.shape.choices })
    .parse({ revision, choices }) as {
    revision: string;
    choices: DraftChoice[];
  };
}

export const draftVersionOf = (v: unknown): DraftVersion => z.enum(["current", "draft"]).parse(v);

const choicesOf = (choices: readonly DraftChoice[]) =>
  choices.map((c) => c ?? undefined) as Parameters<typeof reviewDraft>[4] extends infer O
    ? O extends { choices?: infer C }
      ? NonNullable<C>
      : never
    : never;

/** `DraftReview.components` of each table; 0 is none. */
const tables = new WeakMap<object, number>();
let newest = 0;
function tableOf({ components }: OperationContext) {
  if (!components) return 0;
  const known = tables.get(components) ?? ++newest;
  tables.set(components, known);
  return known;
}

/** The draft of `key` at `revision` replayed on project.json with the creator's `choices`. */
export async function reviewForCreator(
  dir: string,
  key: DraftKey,
  revision: string,
  choices: readonly DraftChoice[],
  ctx: OperationContext,
  io?: Partial<FileIo>,
): Promise<DraftReview> {
  const r = await reviewDraft(dir, key, revision, ctx, {
    choices: choicesOf(choices),
    ...(io ? { io } : {}),
  });
  const needs = await r.needed();
  const names = r.names();
  return {
    revision,
    project: hashOf(r.project),
    components: tableOf(ctx),
    interrupted: r.interrupted !== undefined,
    applied: r.interrupted?.after === hashOf(r.project),
    maybeApplied:
      !!r.interrupted && ![r.interrupted.before, r.interrupted.after].includes(hashOf(r.project)),
    steps: r.steps.map((call, i) => ({
      call,
      names: names[i],
      change: {
        ...(r.changes[i] ?? { status: "unchanged" }),
        ...(needs.has(i) ? { needs: needs.get(i) } : {}),
      } as DraftReview["steps"][number]["change"],
    })),
    calls: r.calls,
    ids: [...r.ids],
  };
}

/** What the review's picture draws: project.json as reviewed, or the document that accepting the
    same review writes. Reads only. `drawing` gets the draft's document before its files are read.
    Null once `over` says between two steps that a newer ask took its place. */
export async function previewForCreator(
  dir: string,
  key: DraftKey,
  revision: string,
  choices: readonly DraftChoice[],
  ctx: OperationContext,
  version: DraftVersion,
  {
    io = {},
    drawing,
    over = () => false,
  }: { io?: Partial<FileIo>; drawing?: (doc: unknown) => void; over?: () => boolean } = {},
): Promise<DraftPreview | null> {
  if (over()) return null;
  const r = await reviewDraft(dir, key, revision, ctx, { choices: choicesOf(choices), io });
  const bytes = version === "current" ? r.project : Buffer.from(JSON.stringify(r.doc));
  if (over()) return null;
  if (version === "draft") drawing?.(r.doc);
  const loaded = await loadProjectFolder(dir, { bytes, io });
  if (over()) return null;
  const load = await buildEditorLoad(loaded, over);
  if (over()) return null;
  // a missing or unreadable asset draws a placeholder: it is the reason only when nothing else is
  const errors = loaded.problems.filter((p) => p.severity === "error");
  const stops = errors.find((p) => !p.code.endsWith("-asset-file")) ?? errors[0];
  const problem = load ? undefined : stops?.message;
  return {
    revision,
    project: hashOf(r.project),
    components: tableOf(ctx),
    load,
    ...(problem ? { problem } : {}),
  };
}

const reviewChanged = {
  code: "draft.reviewChanged",
  message: say`The project or the draft changed since the review: nothing was accepted.`,
  fix: say`Review the draft again.`,
};

/**
 * The write hooks that accept `a`: `calls` and `ids` are what the page reviewed and runs. Each
 * attempt reviews again on the bytes it read; anything else than what was reviewed is refused,
 * never written. The draft is marked before the rename and goes once project.json is written; a
 * failed write puts it back as it was, for another try.
 */
export function acceptanceHooks(
  dir: string,
  a: DraftAcceptance,
  calls: readonly OperationCall[],
  ids: readonly string[],
  ctx: OperationContext,
  stored: () => Promise<StoredSettings>,
  io?: Partial<FileIo>,
): {
  guard: WriteGuard;
  trackWrite: (next: Buffer) => Promise<(written: boolean) => Promise<void>>;
} {
  const key = draftKeyOf(a.agent, a.id);
  let reviewed: Buffer | undefined;
  const guard: WriteGuard = async ({ bytes }) => {
    reviewed = undefined;
    const access = agentAccess("editing", await stored());
    if (access.access === "blocked") return { refusal: access.refusal };
    if (hashOf(bytes) !== a.project) return { refusal: reviewChanged };
    let review: Awaited<ReturnType<typeof reviewDraft>>;
    try {
      review = await reviewDraft(dir, key, a.revision, ctx, {
        choices: choicesOf(a.choices),
        ...(io ? { io } : {}),
      });
    } catch (e) {
      if (e instanceof DraftError) return { refusal: draftRefusal(e.code) };
      throw e;
    }
    if (review.interrupted && !a.interrupted) return { refusal: draftRefusal("interrupted") };
    if (
      hashOf(review.project) !== a.project ||
      !sameDocument(review.calls, calls) ||
      !sameDocument(review.ids, ids)
    )
      return { refusal: reviewChanged };
    reviewed = bytes;
    return { calls: review.calls, warnings: [] };
  };
  const trackWrite = async (next: Buffer) => {
    const project = reviewed;
    if (!project) throw new DraftError("changed");
    await endDraft(dir, key, "accepted", io);
    let settle: (written: boolean) => Promise<void>;
    try {
      settle = await stageDraftAcceptance(
        dir,
        key,
        { revision: a.revision, project, ...(a.interrupted ? { reviewedInterruption: true } : {}) },
        next,
        io,
      );
    } catch (e) {
      await endDraft(dir, key, null, io).catch(() => {});
      throw e;
    }
    return async (written: boolean) => {
      await settle(written);
      if (!written) await endDraft(dir, key, null, io);
    };
  };
  return { guard, trackWrite };
}

/** How discarding an interrupted acceptance ends its request: "applied" when project.json is as
    that write left it (only the History entry is gone), "discarded" when it is as before, and
    "maybeApplied" when it changed since, so the agent is never told something untrue. */
async function landed(dir: string, key: DraftKey, revision: string, io?: Partial<FileIo>) {
  const saved = await readDraft(dir, key, io);
  if (saved?.revision !== revision || !saved.interrupted) return "discarded";
  const { file, entry } = await singleProject(dir, ioOf(io));
  const project = await ioOf(io).readFile(file, entry.size);
  const { before, after } = saved.interrupted;
  const now = hashOf(project);
  return now === after ? "applied" : now === before ? "discarded" : "maybeApplied";
}

/** Discards the draft of `key` the creator saw at `revision`: the project stays as it is. */
export async function discardForCreator(
  dir: string,
  key: DraftKey,
  revision: string,
  io?: Partial<FileIo>,
) {
  await endDraft(dir, key, await landed(dir, key, revision, io), io);
  try {
    await discardDraft(dir, key, revision, io);
  } catch (e) {
    await endDraft(dir, key, null, io).catch(() => {});
    throw e;
  }
}

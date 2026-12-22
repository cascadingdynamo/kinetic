import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  applyBatch,
  createOperationContext,
  exampleProject,
  type OperationCall,
  seededContext,
  touchedValues,
} from "@kinetic/project";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  listDrafts,
  MAX_DRAFT_BYTES,
  MAX_DRAFTS,
  readDraft,
  saveDraft,
  stageDraftAcceptance,
} from "../../src/main/agent-drafts.js";
import { type FileIo, REAL_IO } from "../../src/main/atomic-file.js";
import { readDraftView, reviewDraft } from "../../src/main/draft-view.js";
import { LOCAL_DIR } from "../../src/main/local-folder.js";
import { keyframeIdsFor } from "../../src/main/project-upgrade.js";
import { planWrite, writeDocumentOf } from "../../src/main/project-write.js";
import { hashOf } from "../../src/main/revision-of.js";
import { WRITE_LOCK, withWriteLock } from "../../src/main/write-lock.js";
import { EXAMPLE_SOURCE } from "../helpers/example.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const key = { agent: "Agent", id: "request" };
const access = { allowed: async () => true };
const ctx = createOperationContext();
const bytes = Buffer.from(JSON.stringify(exampleProject()));
const title = (value: string, clip = "title") => ({
  type: "setProp",
  payload: { clip, path: ["props", "text"], value },
});
const width = { type: "setProp", payload: { clip: "box", path: ["props", "w"], value: 340 } };
const edit = title("Proposal");
let dir: string;
let project: string;
beforeEach(() => {
  dir = realTempDir("kinetic-draft-view-");
  project = join(dir, "project.json");
  writeFileSync(project, bytes);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const view = (revision: string | null, io: Partial<FileIo> = {}) =>
  readDraftView(dir, key, revision, ctx, io);
async function append(revision: string | null, ...calls: OperationCall[]) {
  const result = await (await view(revision)).stage(calls, access);
  if ("problem" in result) throw new Error(result.problem);
  if (!result.staged || !result.revision) throw new Error("No draft staged");
  return result;
}

it("continues a split using the stored ids and offers one reversible batch", async () => {
  const first = await append(null, { type: "splitClip", payload: { clip: "title", at: 45 } });
  const kept = await readDraft(dir, key);
  const clip = kept?.draft.steps[0]?.ids?.at(-1);
  if (!clip?.startsWith("c_")) throw new Error("Missing second half");
  expect((await view(first.revision)).doc).toEqual(first.doc);
  const next = await append(first.revision, title("Second half", clip));
  expect(next.revision).not.toBe(first.revision);
  const review = await reviewDraft(dir, key, next.revision, ctx);
  expect(review.project).toEqual(bytes);
  expect(review.doc).toEqual(next.doc);
  expect(review.calls).toHaveLength(2);
  const plan = planWrite(bytes, review.calls, seededContext(ctx, review.ids));
  expect(plan).toMatchObject({ docs: { after: next.doc } });
  expect(applyBatch(review.doc, review.inverse, ctx)).toMatchObject({ doc: exampleProject() });
  expect(readFileSync(project)).toEqual(bytes);
  expect(readdirSync(join(dir, LOCAL_DIR)).sort()).toEqual([".gitignore", "drafts"]);
});

it("reviews on current values, keeps the author view and remembers an intervening edit", async () => {
  const first = await append(null, edit);
  const current = Buffer.from(bytes.toString().replace('"Hello"', '"Creator"'));
  writeFileSync(project, current);
  const author = await view(first.revision);
  expect(author.doc).toEqual(first.doc);
  expect(author.projectRevision).toBe(hashOf(current));
  const next = await append(first.revision, width);
  const review = await reviewDraft(dir, key, next.revision, ctx);
  expect(review.calls).toEqual([width]);
  const conflict = review.changes[0];
  if (conflict?.status !== "conflict") throw new Error("Missing conflict");
  expect(conflict.field).toMatchObject({ current: "Creator", proposed: "Proposal" });
  expect(planWrite(current, [width], ctx)).toMatchObject({ docs: { after: review.doc } });
  const choices = [conflict.field];
  const pending = reviewDraft(dir, key, next.revision, ctx, { choices });
  choices.length = 0;
  const selected = await pending;
  expect(selected.calls).toEqual([edit, width]);
  writeFileSync(project, bytes);
  const reverted = await reviewDraft(dir, key, next.revision, ctx, { choices: [conflict.field] });
  expect(reverted.calls).toEqual([width]);
  expect(reverted.changes[0]).toMatchObject({ status: "conflict", field: { current: "Hello" } });
});

it("does not save a dry run, refusal, blocked call or unchanged batch", async () => {
  const a = await view(null);
  expect(await a.stage([edit], { ...access, dryRun: true })).toMatchObject({
    staged: false,
    revision: null,
  });
  expect(await a.stage([edit, title("Hello")], access)).toMatchObject({
    staged: false,
    revision: null,
  });
  expect(await a.stage([edit, title("Missing", "gone")], access)).toHaveProperty("refusal");
  expect(
    await a.stage([{ type: "setProjectPref", payload: { id: "a.b", value: 1 } }], access),
  ).toHaveProperty("refusal");
  await expect(a.stage([edit], { allowed: async () => false })).rejects.toMatchObject({
    code: "denied",
  });
  expect(existsSync(join(dir, LOCAL_DIR))).toBe(false);
  const first = await append(null, edit);
  const b = await view(first.revision);
  for (const calls of [[], [edit], [width, title("Missing", "gone")]]) {
    await b.stage(calls, access);
    expect((await readDraft(dir, key))?.revision).toBe(first.revision);
  }
  expect(readFileSync(project)).toEqual(bytes);
});

it("previews an existing draft and no-ops at capacity but refuses a new draft", async () => {
  const draft = { base: exampleProject(), steps: [{ call: edit }], observed: [] };
  for (let i = 1; i < MAX_DRAFTS; i++) await saveDraft(dir, { ...key, id: String(i) }, draft, null);
  const last = await append(null, edit);
  const saved = await listDrafts(dir);
  expect(saved).toHaveLength(MAX_DRAFTS);
  const dry = { ...access, dryRun: true };
  expect(await (await view(last.revision)).stage([width], dry)).toMatchObject({
    staged: false,
    revision: last.revision,
  });
  const extra = await readDraftView(dir, { ...key, id: "extra" }, null, ctx);
  for (const dryRun of [false, true]) {
    const options = { ...access, dryRun };
    expect(await extra.stage([title("Hello")], options)).toMatchObject({ staged: false });
    await expect(extra.stage([edit], options)).rejects.toMatchObject({ code: "full" });
  }
  expect(await listDrafts(dir)).toEqual(saved);
});

const size = (frame: number, value = 100) => ({
  type: "setKeyframe",
  payload: { clip: "title", path: ["props", "size"], key: "k_out", frame, value },
});
function move(from: number, ...edits: OperationCall[]) {
  const change = { type: "moveClip", payload: { clip: "title", from } };
  const result = applyBatch(exampleProject(), [change, ...edits], ctx);
  if ("problem" in result) throw new Error(result.problem);
  writeFileSync(project, JSON.stringify(result.doc));
  return result.doc;
}

it.each([
  // the title was for the whole clip, not for the part a trim left
  { change: { type: "trimClip", payload: { clip: "title", edge: "end", frame: 80 } }, kept: [] },
  { change: size(25, 96), kept: [edit] },
])(
  "an unrelated append changes nothing about the title after move and $change.type",
  async ({ change, kept }) => {
    const first = await append(null, edit, size(10));
    move(10);
    const next = await append(first.revision, width);
    const current = move(10, change);
    const before = await reviewDraft(dir, key, next.revision, ctx);
    expect(before.changes.map((c) => c.status)).toEqual([
      kept.length ? "selected" : "blocked",
      "blocked",
      "selected",
    ]);
    const wider = { ...width, payload: { ...width.payload, value: 360 } };
    const last = await append(next.revision, wider);
    const after = await reviewDraft(dir, key, last.revision, ctx);
    expect(after.changes.slice(0, before.changes.length)).toEqual(before.changes);
    expect(after.calls).toEqual([...kept, width, wider]);
    expect(applyBatch(after.doc, after.inverse, ctx)).toMatchObject({ doc: current });
  },
);

it("remembers a hand-moved key put back after a clip move, through review and append", async () => {
  const first = await append(null, edit, size(10));
  const moved = move(10);
  const manual = move(10, size(25, 96));
  const current = move(10, size(20, 96));
  const observed = [
    touchedValues(exampleProject(), moved),
    touchedValues(moved, manual),
    touchedValues(manual, current),
  ];
  const before = await reviewDraft(dir, key, first.revision, ctx, { observed });
  expect(before.changes[1]?.status).toBe("blocked");
  expect(before.calls).toEqual([edit]);
  const next = await (await view(first.revision)).stage([width], { ...access, observed });
  if ("problem" in next || !next.revision) throw new Error("Expected draft");
  const after = await reviewDraft(dir, key, next.revision, ctx);
  expect(after.changes[1]?.status).toBe("blocked");
  expect(after.calls).toEqual([edit, width]);
  expect(applyBatch(after.doc, after.inverse, ctx)).toMatchObject({ doc: current });
});

it.each([20, 0])("follows a clip moved from 0 to 10 and then %i across an append", async (from) => {
  const first = await append(null, size(10), edit);
  const middle = move(10);
  const next = await append(first.revision, width);
  const current = move(from);
  const review = await reviewDraft(dir, key, next.revision, ctx);
  expect(review.calls).toEqual([size(10 + from), edit, width]);
  expect(applyBatch(review.doc, review.inverse, ctx)).toMatchObject({ doc: current });
  const tracked = await reviewDraft(dir, key, next.revision, ctx, {
    observed: [touchedValues(middle, current)],
  });
  expect(tracked.calls).toEqual(review.calls);
  const last = await (await view(next.revision)).stage([title("Again")], {
    ...access,
    observed: [touchedValues(middle, current)],
  });
  if ("problem" in last || !last.revision) throw new Error("Expected draft");
  const manual = await reviewDraft(dir, key, last.revision, ctx, {
    observed: [[{ clip: "title", path: ["props", "size", "keyframes", "k_out", "frame"] }]],
  });
  expect(manual.changes[0]?.status).toBe("blocked");
});

it("enforces the draft size limit even on a dry run without touching disk", async () => {
  writeFileSync(
    project,
    JSON.stringify({ ...exampleProject(), extra: "x".repeat(MAX_DRAFT_BYTES) }),
  );
  const a = await view(null);
  for (const dryRun of [false, true]) {
    await expect(a.stage([edit], { ...access, dryRun })).rejects.toMatchObject({
      code: "oversize",
    });
  }
  expect(existsSync(join(dir, LOCAL_DIR))).toBe(false);
});

it("refuses an ambiguous continuation and never loses a second writer's draft", async () => {
  const newView = await view(null);
  const first = await append(null, edit);
  await expect(view(null)).rejects.toMatchObject({ code: "changed" });
  await expect(newView.stage([width], access)).rejects.toMatchObject({ code: "changed" });
  const a = await view(first.revision);
  const next = await append(first.revision, width);
  for (const dryRun of [false, true]) {
    await expect(a.stage([edit], { ...access, dryRun })).rejects.toMatchObject({ code: "changed" });
  }
  await expect(reviewDraft(dir, key, first.revision, ctx)).rejects.toMatchObject({
    code: "changed",
  });
  expect((await readDraft(dir, key))?.revision).toBe(next.revision);
  await expect(
    readDraftView(dir, { ...key, id: "other" }, first.revision, ctx),
  ).rejects.toMatchObject({ code: "missing" });
});

const old = readFileSync(join(EXAMPLE_SOURCE, "project.json"));
it("upgrades the authored document in memory and binds the raw bytes", async () => {
  writeFileSync(project, old);
  const a = await view(null);
  expect(a.doc).toEqual(writeDocumentOf(old));
  expect(a.projectRevision).toBe(hashOf(old));
  writeFileSync(project, Buffer.concat([old, Buffer.from(" ")]));
  await expect(a.stage([edit], access)).rejects.toMatchObject({ code: "changed" });
  expect(await readDraft(dir, key)).toBeNull();
  writeFileSync(project, old);
  const result = await append(null, { type: "updateSettings", payload: { fps: 60 } });
  expect((await readDraft(dir, key))?.draft.base).toEqual(writeDocumentOf(old));
  expect(result.doc).not.toEqual(writeDocumentOf(old));
  expect(readFileSync(project)).toEqual(old);
  expect(readdirSync(dir).sort()).toEqual([LOCAL_DIR, "project.json"]);
});

it.each([
  {
    type: "setKeyframe",
    payload: {
      clip: "bg",
      path: ["props", "angle"],
      key: keyframeIdsFor(JSON.parse(old.toString()))(),
      frame: 0,
      value: 173,
    },
  },
  { type: "updateSettings", payload: { fps: 60 } },
  { type: "splitClip", payload: { clip: "bg", at: 45 } },
])(
  "reopens a v1 $type draft after restart, writes the reviewed result and undoes it",
  async (call) => {
    writeFileSync(project, old);
    const base = (await view(null)).doc;
    const staged = await append(null, call);
    vi.resetModules();
    const restarted = await import("../../src/main/draft-view.js");
    const review = await restarted.reviewDraft(dir, key, staged.revision, ctx);
    expect(review.changes.map((c) => c.status)).toEqual(["selected"]);
    expect(review.calls).toEqual([call]);
    expect(review.doc).toEqual(staged.doc);
    expect(readFileSync(project)).toEqual(old);
    const { applyProjectBatch } = await import("../../src/main/project-write.js");
    const saved = await applyProjectBatch(
      dir,
      review.calls,
      {},
      undefined,
      undefined,
      seededContext(ctx, review.ids),
    );
    if ("problem" in saved) throw new Error(saved.reason);
    expect(JSON.parse(readFileSync(project, "utf8"))).toEqual(staged.doc);
    expect(saved.inverse).toEqual(review.inverse);
    expect(await applyProjectBatch(dir, saved.inverse)).toHaveProperty("inverse");
    expect(JSON.parse(readFileSync(project, "utf8"))).toEqual(base);
  },
);

it.each([
  { version: 1, member: "name" },
  { version: 1, member: "modifiers" },
  { version: 2, member: "offset" },
])(
  "keeps unrelated changes when a clip whose $member a format $version upgrade moved aside goes",
  async ({ version, member }) => {
    const source = JSON.parse(
      JSON.stringify(version === 1 ? JSON.parse(old.toString()) : writeDocumentOf(old)),
    );
    source.schemaVersion = version;
    const { clips } = source.tracks.find((t: { id: string }) => t.id === "overlay");
    clips.find((c: { id: string }) => c.id === "cap4")[member] = "Mine";
    writeFileSync(project, JSON.stringify(source));
    const staged = await append(null, {
      type: "updateSettings",
      payload: { background: "#101828" },
    });
    const { applyProjectBatch } = await import("../../src/main/project-write.js");
    const remove = { type: "removeClip", payload: { clip: "cap4" } };
    expect(await applyProjectBatch(dir, [remove])).toHaveProperty("inverse");
    const review = await reviewDraft(dir, key, staged.revision, ctx);
    expect(review.changes.map((c) => c.status)).toEqual(["selected"]);
  },
);

it("preserves the sign of zero through append and review", async () => {
  const original = Buffer.from(bytes.toString().replace('"frame":0', '"frame":-0'));
  writeFileSync(project, original);
  const first = await append(null, edit);
  const next = await append(first.revision, width);
  expect((await readDraft(dir, key))?.draft.base).toEqual(writeDocumentOf(original));
  const review = await reviewDraft(dir, key, next.revision, ctx);
  expect(planWrite(original, review.calls, ctx)).toMatchObject({ docs: { after: review.doc } });
});

it("retains an interrupted proposal for review only", async () => {
  const first = await append(null, edit);
  await withWriteLock(dir, () =>
    stageDraftAcceptance(
      dir,
      key,
      { revision: first.revision, project: bytes },
      Buffer.from("next"),
    ),
  );
  const saved = await readDraft(dir, key);
  if (!saved?.interrupted) throw new Error("Missing interruption");
  await expect(view(saved.revision)).rejects.toMatchObject({ code: "interrupted" });
  expect(await reviewDraft(dir, key, saved.revision, ctx)).toMatchObject({
    interrupted: saved.interrupted,
    revision: saved.revision,
    project: bytes,
  });
  expect(await readDraft(dir, key)).toEqual(saved);
});

it("pins the request, calls and dry-run flag across asynchronous checks", async () => {
  const request = { ...key };
  const a = await readDraftView(dir, request, null, ctx);
  request.id = "later";
  const original = title("Original");
  const options = {
    dryRun: true,
    async allowed() {
      options.dryRun = false;
      original.payload.value = "Later";
      return true;
    },
  };
  const dry = await a.stage([original], options);
  const applied = applyBatch(exampleProject(), [title("Original")], ctx);
  if ("problem" in applied) throw new Error(applied.problem);
  expect(dry).toMatchObject({ staged: false, revision: null, doc: applied.doc });
  await a.stage([edit], access);
  expect(await readDraft(dir, request)).toBeNull();
  expect((await readDraft(dir, key))?.draft.steps).toEqual([{ call: edit }]);
});

it("rechecks authorization under the writer lock even on the very first stage", async () => {
  const a = await view(null);
  const lock = join(dir, LOCAL_DIR, WRITE_LOCK);
  await expect(a.stage([edit], { allowed: async () => !existsSync(lock) })).rejects.toMatchObject({
    code: "denied",
  });
  expect(await readDraft(dir, key)).toBeNull();
  expect(readFileSync(project)).toEqual(bytes);
});

it("rechecks authorization before the exclusive-create fallback", async () => {
  let allowed = true;
  const a = await view(null, {
    async link(from, to) {
      if (!to.endsWith(".json")) return REAL_IO.link(from, to);
      allowed = false;
      throw Object.assign(new Error("no links"), { code: "ENOTSUP" });
    },
  });
  await expect(a.stage([edit], { allowed: async () => allowed })).rejects.toMatchObject({
    code: "denied",
  });
  expect(await readDraft(dir, key)).toBeNull();
});

it("leaves the previous draft when the project changes during a busy rename", async () => {
  const first = await append(null, edit);
  const outside = Buffer.from(bytes.toString().replace("Hello", "Other"));
  let busy = false;
  const a = await view(first.revision, {
    async rename(from, to) {
      if (!to.endsWith(".json") || busy) return REAL_IO.rename(from, to);
      writeFileSync(project, outside);
      busy = true;
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    },
  });
  await expect(a.stage([width], access)).rejects.toMatchObject({ code: "changed" });
  expect(readFileSync(project)).toEqual(outside);
  expect((await readDraft(dir, key))?.revision).toBe(first.revision);
});

it("holds back an edit after an observed change that was put back", async () => {
  const a = await view(null);
  const observed = [{ clip: "title", path: ["props", "text"] }];
  const staged = await a.stage([edit, width], { ...access, observed: [observed] });
  if ("problem" in staged || !staged.revision) throw new Error("Expected draft");
  const next = await append(staged.revision, title("Again"));
  expect((await readDraft(dir, key))?.draft.observed).toEqual(observed);
  const review = await reviewDraft(dir, key, next.revision, ctx);
  expect(review.calls).toEqual([width]);
  expect(review.changes[0]?.status).toBe("conflict");
});

it("refuses a stored operation whose generated ids cannot be replayed", async () => {
  const revision = await saveDraft(
    dir,
    key,
    {
      base: exampleProject(),
      observed: [],
      steps: [{ call: { type: "splitClip", payload: { clip: "title", at: 45 } } }],
    },
    null,
  );
  await expect(view(revision)).rejects.toMatchObject({ code: "invalid" });
  await expect(reviewDraft(dir, key, revision, ctx)).rejects.toMatchObject({ code: "invalid" });
  expect((await readDraft(dir, key))?.revision).toBe(revision);
});

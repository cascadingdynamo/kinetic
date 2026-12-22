/** The creator's review of an agent's draft (#401): accepted as one batch through the project
    writer, or discarded; either ends the request for the agent. Replay and staging: draft-view.test.ts. */
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  createOperationContext,
  exampleProject,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  draftRefusal,
  endDraft,
  listDrafts,
  MAX_ENDED,
  readDraft,
} from "../../src/main/agent-drafts.js";
import { type FileIo, REAL_IO } from "../../src/main/atomic-file.js";
import {
  acceptanceHooks,
  discardForCreator,
  draftAcceptanceOf,
  reviewForCreator,
} from "../../src/main/draft-review.js";
import { readDraftView, reviewDraft } from "../../src/main/draft-view.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import type { StoredSettings } from "../../src/shared/agent-access.js";
import type { DraftChoice } from "../../src/shared/bridge.js";
import { changeName } from "../../src/ui/drafts/change-names.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const replays = vi.hoisted(() => vi.fn());
vi.mock("@kinetic/project", async (original) => {
  const real = await original<typeof import("@kinetic/project")>();
  replays.mockImplementation(real.replayDraft);
  return { ...real, replayDraft: replays };
});

const key = { agent: "Agent", id: "request" };
const ctx = createOperationContext();
const bytes = Buffer.from(JSON.stringify(exampleProject()));
const title = (value: string) => ({
  type: "setProp",
  payload: { clip: "title", path: ["props", "text"], value },
});
const width = { type: "setProp", payload: { clip: "box", path: ["props", "w"], value: 340 } };
const allowed = async (): Promise<StoredSettings> => ({ values: {} }) as StoredSettings;
let dir: string;
let project: string;
beforeEach(() => {
  dir = realTempDir("kinetic-draft-review-");
  project = join(dir, "project.json");
  writeFileSync(project, bytes);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const doc = () => JSON.parse(readFileSync(project, "utf8"));
type Clip = { id: string; props: Record<string, unknown> };
const clip = (d: { tracks: { clips: Clip[] }[] }, id: string) =>
  d.tracks.flatMap((t) => t.clips).find((c) => c.id === id) as Clip;
const textOf = (d = doc()) => clip(d, "title").props.text as string;
const widthOf = (d = doc()) => clip(d, "box").props.w as number;

async function stage(revision: string | null, ...calls: OperationCall[]) {
  const view = await readDraftView(dir, key, revision, ctx);
  const r = await view.stage(calls, { allowed: async () => true });
  if ("problem" in r || !r.revision) throw new Error("not staged");
  return r.revision;
}

/** What the page does: review, then send the reviewed calls with the acceptance. */
async function accept(
  revision: string,
  choices: DraftChoice[] = [],
  o: { stored?: () => Promise<StoredSettings>; io?: Partial<FileIo>; between?: () => void } = {},
) {
  const review = await reviewForCreator(dir, key, revision, choices, ctx);
  o.between?.();
  const acceptance = { ...key, revision, project: review.project, choices };
  return applyProjectBatch(
    dir,
    review.calls,
    o.io ?? {},
    undefined,
    undefined,
    seededContext(ctx, review.ids),
    undefined,
    acceptanceHooks(dir, acceptance, review.calls, review.ids, ctx, o.stored ?? allowed, o.io),
  );
}

it("accepts the reviewed draft as one batch, ends the request and undoes whole", async () => {
  const revision = await stage(await stage(null, title("Proposal")), width);
  const r = await accept(revision);
  if ("problem" in r) throw new Error(r.reason);
  expect([textOf(), widthOf()]).toEqual(["Proposal", 340]);
  expect(await listDrafts(dir)).toEqual([]);
  await expect(readDraft(dir, key)).rejects.toMatchObject({ code: "accepted" });
  await expect(readDraftView(dir, key, null, ctx)).rejects.toMatchObject({ code: "accepted" });
  expect(await applyProjectBatch(dir, r.inverse)).toHaveProperty("inverse");
  expect(readFileSync(project)).toEqual(bytes);
});

it("keeps the creator's title and accepts the size alone, also through Undo", async () => {
  const revision = await stage(await stage(null, title("Proposal")), width);
  writeFileSync(project, Buffer.from(bytes.toString().replace('"Hello"', '"Creator"')));
  const review = await reviewForCreator(dir, key, revision, [], ctx);
  expect(review.steps.map((s) => s.change.status)).toEqual(["conflict", "selected"]);
  expect(review.steps[0]?.call).toEqual(title("Proposal"));
  const r = await accept(revision);
  if ("problem" in r) throw new Error(r.reason);
  expect([textOf(), widthOf()]).toEqual(["Creator", 340]);
  await applyProjectBatch(dir, r.inverse);
  expect(textOf()).toBe("Creator");
  expect(widthOf()).toBe(widthOf(exampleProject()));
});

it("takes the proposed value of a conflict only when the creator chose it", async () => {
  const revision = await stage(null, title("Proposal"));
  writeFileSync(project, Buffer.from(bytes.toString().replace('"Hello"', '"Creator"')));
  const review = await reviewForCreator(dir, key, revision, [], ctx);
  const change = review.steps[0]?.change;
  if (change?.status !== "conflict") throw new Error("no conflict");
  const r = await accept(revision, [change.field]);
  if ("problem" in r) throw new Error(r.reason);
  expect(textOf()).toBe("Proposal");
});

it("leaves out a change the creator skipped", async () => {
  const revision = await stage(await stage(null, title("Proposal")), width);
  const r = await accept(revision, ["skip"]);
  if ("problem" in r) throw new Error(r.reason);
  expect([textOf(), widthOf()]).toEqual(["Hello", 340]);
});

it("refuses after the project changed since the review, and keeps the draft", async () => {
  const revision = await stage(null, width);
  const later = Buffer.from(bytes.toString().replace('"Hello"', '"Later"'));
  const r = await accept(revision, [], { between: () => writeFileSync(project, later) });
  expect(r).toMatchObject({ problem: {}, refusal: { code: "draft.reviewChanged" } });
  expect(readFileSync(project)).toEqual(later);
  expect(await readDraft(dir, key)).toMatchObject({ revision });
});

it("refuses a draft that changed since the review", async () => {
  const first = await stage(null, title("Proposal"));
  const review = await reviewForCreator(dir, key, first, [], ctx);
  await stage(first, width);
  const acceptance = { ...key, revision: first, project: review.project, choices: [] };
  const r = await applyProjectBatch(dir, review.calls, {}, undefined, undefined, ctx, undefined, {
    ...acceptanceHooks(dir, acceptance, review.calls, review.ids, ctx, allowed),
  });
  expect(r).toMatchObject({ refusal: { code: "draft.changed" } });
  expect(readFileSync(project)).toEqual(bytes);
});

it("refuses while the creator blocks agent edits", async () => {
  const revision = await stage(null, width);
  const stored = async () =>
    ({ values: { "kinetic.agents.editing": "blocked" } }) as StoredSettings;
  const r = await accept(revision, [], { stored });
  expect(r).toMatchObject({ refusal: { code: "agentAccess.blocked" } });
  expect(readFileSync(project)).toEqual(bytes);
  expect(await readDraft(dir, key)).toMatchObject({ revision });
});

it("keeps the draft for another try when the save fails", async () => {
  const revision = await stage(null, width);
  const io: Partial<FileIo> = {
    ...REAL_IO,
    rename: async (from, to) => {
      if (to.endsWith("project.json")) throw Object.assign(new Error("held"), { code: "EACCES" });
      return REAL_IO.rename(from, to);
    },
  };
  const failed = await accept(revision, [], { io });
  expect(failed).toHaveProperty("problem");
  expect(readFileSync(project)).toEqual(bytes);
  expect(await readDraft(dir, key)).toMatchObject({ revision });
  expect((await readDraft(dir, key))?.interrupted).toBeUndefined();
  const r = await accept(revision);
  if ("problem" in r) throw new Error(r.reason);
  expect(widthOf()).toBe(340);
});

it("discards without touching the project, and the agent is told", async () => {
  const revision = await stage(null, width);
  await discardForCreator(dir, key, revision);
  expect(readFileSync(project)).toEqual(bytes);
  expect(await listDrafts(dir)).toEqual([]);
  await expect(readDraft(dir, key)).rejects.toMatchObject({ code: "discarded" });
});

it("keeps a discarded draft that changed since the review, for the agent too", async () => {
  const first = await stage(null, width);
  const next = await stage(first, title("Proposal"));
  await expect(discardForCreator(dir, key, first)).rejects.toMatchObject({ code: "changed" });
  expect(await readDraft(dir, key)).toMatchObject({ revision: next });
});

it("remembers at most MAX_ENDED ended requests", async () => {
  await stage(null, width);
  for (let i = 0; i <= MAX_ENDED; i++)
    await endDraft(dir, { agent: "Agent", id: `r${i}` }, "discarded");
  expect(await listDrafts(dir)).toHaveLength(1);
  const files = await REAL_IO.readdir(join(dir, ".kinetic", "drafts"));
  expect(files.filter((f) => f.endsWith(".discarded"))).toHaveLength(MAX_ENDED);
});

it("reads the acceptance the page sends, and nothing else", () => {
  const hash = "a".repeat(64);
  const good = { ...key, revision: hash, project: hash, choices: [null, "skip"] };
  expect(draftAcceptanceOf(good)).toEqual(good);
  expect(draftAcceptanceOf(undefined)).toBeUndefined();
  expect(() => draftAcceptanceOf({ ...good, revision: "x" })).toThrow();
  expect(() => draftAcceptanceOf({ ...good, agent: "../x" })).toThrow();
  expect(() => draftAcceptanceOf({ ...good, extra: 1 })).toThrow();
});

it("tells the review and the agent when the project was written but History was not", async () => {
  const revision = await stage(null, width);
  const io: Partial<FileIo> = {
    ...REAL_IO,
    rename: async (from, to) => {
      await REAL_IO.rename(from, to);
      // the crash: the project is written, the page never hears it and records no History entry
      if (to.endsWith("project.json")) throw new Error("not confirmed");
    },
  };
  expect(await accept(revision, [], { io })).toHaveProperty("problem");
  expect(widthOf()).toBe(340);
  const saved = await readDraft(dir, key);
  if (!saved?.interrupted) throw new Error("not interrupted");
  const review = await reviewForCreator(dir, key, saved.revision, [], ctx);
  expect(review).toMatchObject({ interrupted: true, applied: true });
  await discardForCreator(dir, key, saved.revision);
  expect(widthOf()).toBe(340);
  await expect(readDraft(dir, key)).rejects.toMatchObject({ code: "applied" });
  expect(draftRefusal("applied").code).toBe("draft.applied");
});

it("still says discarded when an interrupted acceptance never reached the project", async () => {
  const revision = await stage(null, width);
  const io: Partial<FileIo> = {
    ...REAL_IO,
    rename: async (from, to) => {
      if (to.endsWith("project.json")) throw new Error("not confirmed");
      return REAL_IO.rename(from, to);
    },
  };
  expect(await accept(revision, [], { io })).toHaveProperty("problem");
  const saved = await readDraft(dir, key);
  if (!saved) throw new Error("no draft");
  expect((await reviewForCreator(dir, key, saved.revision, [], ctx)).applied).toBe(false);
  await discardForCreator(dir, key, saved.revision);
  expect(readFileSync(project)).toEqual(bytes);
  await expect(readDraft(dir, key)).rejects.toMatchObject({ code: "discarded" });
});

it.skipIf(process.platform === "win32")(
  "takes, reviews and accepts a draft when project.json is a link inside the project folder",
  async () => {
    mkdirSync(join(dir, "files"));
    renameSync(project, join(dir, "files/film.json"));
    symlinkSync("files/film.json", project);
    const revision = await stage(await stage(null, title("Proposal")), width);
    const io: Partial<FileIo> = {
      ...REAL_IO,
      rename: async (from, to) => {
        if (to.endsWith("film.json")) throw new Error("not confirmed");
        return REAL_IO.rename(from, to);
      },
    };
    expect(await accept(revision, [], { io })).toHaveProperty("problem");
    const saved = await readDraft(dir, key);
    if (!saved) throw new Error("no draft");
    const r = await accept(saved.revision);
    if ("problem" in r) throw new Error(r.reason);
    expect([textOf(), widthOf()]).toEqual(["Proposal", 340]);
    expect(lstatSync(project).isSymbolicLink()).toBe(true);
    await expect(readDraft(dir, key)).rejects.toMatchObject({ code: "accepted" });
  },
);

it.skipIf(process.platform === "win32")(
  "discards an accept that was cut short when project.json is such a link",
  async () => {
    mkdirSync(join(dir, "files"));
    renameSync(project, join(dir, "files/film.json"));
    symlinkSync("files/film.json", project);
    const revision = await stage(null, width);
    const io: Partial<FileIo> = {
      ...REAL_IO,
      rename: async (from, to) => {
        await REAL_IO.rename(from, to);
        if (to.endsWith("film.json")) throw new Error("not confirmed");
      },
    };
    expect(await accept(revision, [], { io })).toHaveProperty("problem");
    const saved = await readDraft(dir, key);
    if (!saved?.interrupted) throw new Error("not interrupted");
    await discardForCreator(dir, key, saved.revision);
    await expect(readDraft(dir, key)).rejects.toMatchObject({ code: "applied" });
  },
);

it("says the change may be in the project when the creator edited it after the crash", async () => {
  const revision = await stage(null, width);
  const io: Partial<FileIo> = {
    ...REAL_IO,
    rename: async (from, to) => {
      await REAL_IO.rename(from, to);
      if (to.endsWith("project.json")) throw new Error("not confirmed");
    },
  };
  expect(await accept(revision, [], { io })).toHaveProperty("problem");
  writeFileSync(project, readFileSync(project, "utf8").replace('"Hello"', '"Creator"'));
  const saved = await readDraft(dir, key);
  if (!saved?.interrupted) throw new Error("not interrupted");
  const review = await reviewForCreator(dir, key, saved.revision, [], ctx);
  expect(review).toMatchObject({ interrupted: true, applied: false, maybeApplied: true });
  await discardForCreator(dir, key, saved.revision);
  expect([textOf(), widthOf()]).toEqual(["Creator", 340]);
  await expect(readDraft(dir, key)).rejects.toMatchObject({ code: "maybeApplied" });
  expect(draftRefusal("maybeApplied").code).toBe("draft.maybeApplied");
});

it("names the change turned off that alone keeps another out, never one it doesn't need", async () => {
  const revision = await stage(await stage(await stage(null, title("A")), width), title("B"));
  const needs = async (...choices: DraftChoice[]) =>
    (await reviewForCreator(dir, key, revision, choices, ctx)).steps.map((s) =>
      s.change.status === "blocked" ? (s.change.needs ?? null) : s.change.status,
    );
  expect(await needs("skip")).toEqual(["skipped", "selected", 0]);
  // the width is off too, and nearer, but B doesn't need it
  expect(await needs("skip", "skip")).toEqual(["skipped", "skipped", 0]);
  // the creator's own width, which they never turned off
  const mine = JSON.parse(bytes.toString());
  clip(mine, "box").props.w = 111;
  writeFileSync(project, JSON.stringify(mine));
  expect(await needs("skip")).toEqual(["skipped", "conflict", 0]);
  // with the creator's own title, turning A back on doesn't let B in: the project keeps it out
  clip(mine, "title").props.text = "Mine";
  writeFileSync(project, JSON.stringify(mine));
  expect(await needs("skip")).toEqual(["skipped", "conflict", null]);
});

it("names nothing when a change needs two that are off", async () => {
  const revision = await stage(await stage(await stage(null, title("A")), title("B")), title("C"));
  const review = await reviewForCreator(dir, key, revision, ["skip", "skip"], ctx);
  expect(review.steps[2]?.change).toEqual({
    status: "blocked",
    reason: "A required change was omitted.",
    held: {
      why: "written",
      at: { clip: "title", path: ["props", "text"] },
      leftOut: [0, 1],
      edited: false,
    },
  });
});

it("names a conflict left on Current that keeps a change out", async () => {
  const revision = await stage(await stage(null, title("A")), title("B"));
  writeFileSync(project, Buffer.from(bytes.toString().replace('"Hello"', '"Creator"')));
  const review = await reviewForCreator(dir, key, revision, [], ctx);
  expect(review.steps.map((s) => s.change)).toMatchObject([
    { status: "conflict" },
    { status: "blocked", needs: 0 },
  ]);
});

/** A title, `n` widths after it that are off, and a title that only needs the first. */
async function farApart(n: number) {
  const widths = Array.from({ length: n }, (_, i) => ({
    ...width,
    payload: { ...width.payload, value: 400 + i },
  }));
  const revision = await stage(null, title("A"), ...widths, title("B"), ...widths);
  const choices = ["skip", ...widths.map(() => "skip"), undefined, ...widths.map(() => "skip")];
  const r = await reviewDraft(dir, key, revision, ctx, { choices: choices as "skip"[] });
  return { ...r, blocked: n + 1 };
}

it("names what a change needs however many others are off", async () => {
  const { needed, blocked } = await farApart(40);
  expect([...(await needed(() => 0))]).toEqual([[blocked, 0]]);
});

it("stops looking for it when the time is up, and then names nothing", async () => {
  const { needed } = await farApart(3);
  let now = 0;
  expect((await needed(() => (now += 1000))).size).toBe(0);
  expect(now).toBeLessThanOrEqual(3000);
});

it("replays once at Accept, without looking for it under the write lock", async () => {
  const revision = await stage(await stage(await stage(null, title("A")), width), title("B"));
  const choices: DraftChoice[] = ["skip"];
  const { project: seen, calls, ids } = await reviewForCreator(dir, key, revision, choices, ctx);
  const acceptance = { ...key, revision, project: seen, choices };
  const { guard } = acceptanceHooks(dir, acceptance, calls, ids, ctx, allowed);
  replays.mockClear();
  const answer = await guard({ bytes: readFileSync(project) } as Parameters<typeof guard>[0]);
  expect(answer).toMatchObject({ calls: [width] });
  expect(replays).toHaveBeenCalledTimes(1);
});

it("lets main's other work run between two replays", async () => {
  const { needed } = await farApart(3);
  replays.mockClear();
  let before = -1;
  setTimeout(() => {
    before = replays.mock.calls.length;
  }, 0);
  setImmediate(() => {
    before = replays.mock.calls.length;
  });
  await needed(() => 0);
  expect(before).toBeGreaterThanOrEqual(0);
  expect(before).toBeLessThan(replays.mock.calls.length);
});

it.each([
  ["other choices", { choices: [null, null] }],
  ["another version of the project", { project: "0".repeat(64) }],
  ["another version of the draft", { revision: "0".repeat(64) }],
])("writes only what was reviewed: refuses %s", async (_, other) => {
  const revision = await stage(await stage(null, title("A")), width);
  const choices: DraftChoice[] = ["skip", null];
  const { project: seen, calls, ids } = await reviewForCreator(dir, key, revision, choices, ctx);
  const acceptance = { ...key, revision, project: seen, choices, ...other };
  const { guard } = acceptanceHooks(dir, acceptance, calls, ids, ctx, allowed);
  const answer = await guard({ bytes: readFileSync(project) } as Parameters<typeof guard>[0]);
  expect(answer).toMatchObject({
    refusal: { code: expect.stringMatching(/^draft\..*[cC]hanged$/) },
  });
});

it("blocks a later settings change once an earlier one is skipped: nothing to accept", async () => {
  // the size is one thing (`FREE`, draft-independence.ts), so Accept stays off
  const size = (payload: Record<string, number>) => ({ type: "updateSettings", payload });
  const revision = await stage(await stage(null, size({ width: 640 })), size({ height: 360 }));
  const review = await reviewForCreator(dir, key, revision, ["skip"], ctx);
  expect(review.steps.map((s) => s.change.status)).toEqual(["skipped", "blocked"]);
  expect(review.steps[1]?.change).toMatchObject({ needs: 0 });
  expect(review.calls).toEqual([]);
  const second = await reviewForCreator(dir, key, revision, [null, "skip"], ctx);
  expect(second.calls).toEqual([size({ width: 640 })]);
});

it("names what each change refers to as the draft had it, also a clip it added or took out", async () => {
  const add = {
    type: "addClip",
    payload: { track: "main", clip: { component: "Rect", from: 200, duration: 10, props: {} } },
  };
  const first = await stage(null, add);
  const { doc } = await readDraftView(dir, key, first, ctx);
  const tracks = doc.tracks as { clips: { id: string; from: number }[] }[];
  const id = tracks.flatMap((t) => t.clips).find((c) => c.from === 200)?.id;
  const rename = { type: "setClipMeta", payload: { clip: id, name: "Badge" } };
  const revision = await stage(first, rename, { type: "removeClip", payload: { clip: id } });
  const { steps } = await reviewForCreator(dir, key, revision, ["skip"], ctx);
  const names = steps.map((s) =>
    (s.names as { tracks: typeof tracks }).tracks.flatMap((t) => t.clips),
  );
  expect(names[1]).toMatchObject([{ id, component: "Rect" }]);
  expect(names[2]).toMatchObject([{ id, name: "Badge" }]);
  // and the frame rate its frames are at
  expect(steps[0]?.names).toMatchObject({ settings: { fps: 30 } });
});

it("names a sound's clip by its file, also one the draft adds with its asset", async () => {
  const asset = { id: "snd", type: "audio", path: "assets/audio/voice.wav" };
  const track = { id: "sounds", kind: "audio", name: "Sounds" };
  const clip = { asset: "snd", from: 0, duration: 10 };
  const revision = await stage(
    null,
    { type: "addAsset", payload: { asset } },
    { type: "addTrack", payload: { track } },
    { type: "addClip", payload: { track: "sounds", clip } },
  );
  const { steps } = await reviewForCreator(dir, key, revision, [], ctx);
  const { call, names: before } = steps.at(-1) as (typeof steps)[number];
  const names = { doc: doc(), earlier: [before] };
  expect(changeName(call, { names, fps: 30, format: "seconds" })).toBe(
    "Add voice.wav at 0.00s on Sounds",
  );
});

it("gives how many clips a track has as the draft had it", async () => {
  const add = {
    type: "addClip",
    payload: { track: "main", clip: { component: "Rect", from: 200, duration: 10, props: {} } },
  };
  const revision = await stage(null, add, { type: "removeTrack", payload: { track: "main" } });
  const { steps } = await reviewForCreator(dir, key, revision, [], ctx);
  expect(steps[1]?.names).toMatchObject({ clips: 3 });
});

it("gives the keyframe each change is about as the draft had it", async () => {
  const at = { clip: "title", path: ["props", "size"], key: "k_out", frame: 10 };
  const set = (value: number) => ({ type: "setKeyframe", payload: { ...at, value } });
  const revision = await stage(null, set(120), set(130));
  const { steps } = await reviewForCreator(dir, key, revision, [], ctx);
  expect(steps.map((s) => s.names)).toMatchObject([
    { key: { value: 96 } },
    { key: { value: 120 } },
  ]);
});

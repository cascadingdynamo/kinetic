/** Drawing an agent's draft for the creator (#401): the read-only call behind the review's picture
    draws exactly what Accept writes, checks its caller and input as drafts:review does, and keeps
    one render of each version. */
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createOperationContext, type OperationCall } from "@kinetic/project";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { previewForCreator } from "../../src/main/draft-review.js";
import { buildLoadPayload } from "../../src/main/load-payload.js";
import type { LoadedProject } from "../../src/main/project-folder.js";
import { RenderRecovery, recoveryFile } from "../../src/main/render-recovery.js";
import type {
  DraftChoice,
  DraftPreview,
  DraftReview,
  DraftVersion,
} from "../../src/shared/bridge.js";
import { acceptIn, draftApi, stage, title, width, writeProject } from "../helpers/drafts.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

type Handler = (e: unknown, ...args: unknown[]) => unknown;
const handlers = new Map<string, Handler>();
const listeners = new Map<string, Handler>();
const followed: unknown[] = [];
vi.mock("electron", () => ({
  app: undefined,
  ipcMain: {
    handle: (channel: string, fn: Handler) => handlers.set(channel, fn),
    removeHandler: (channel: string) => handlers.delete(channel),
    on: (channel: string, fn: Handler) => listeners.set(channel, fn),
    removeAllListeners: (channel: string) => listeners.delete(channel),
  },
  BrowserWindow: { fromWebContents: () => undefined },
  clipboard: { writeText: () => {} },
  dialog: {},
  shell: {},
}));
/** How many reads of a version's files began, run now and ran at most at once. */
const reads = { began: 0, now: 0, most: 0 };
vi.mock("../../src/main/load-payload.js", async (original) => {
  const real = await original<typeof import("../../src/main/load-payload.js")>();
  const buildEditorLoad: typeof real.buildEditorLoad = async (...args) => {
    reads.began++;
    reads.most = Math.max(reads.most, ++reads.now);
    try {
      return await real.buildEditorLoad(...args);
    } finally {
      reads.now--;
    }
  };
  return { ...real, buildEditorLoad };
});
vi.mock("../../src/main/project-session.js", () => {
  class FakeSession {
    constructor(readonly dir: string) {}
    static async open(dir: string, send: (p: unknown) => void) {
      send({ dir, name: "p", load: {}, problems: [], changed: [], reason: "open", writes: 0 });
      return new FakeSession(dir);
    }
    follow = (doc: unknown) => followed.push(doc);
    close() {}
    async whenRead() {}
  }
  return { ProjectSession: FakeSession };
});
const { registerBridgeHandlers } = await import("../../src/main/ipc.js");
const { SettingsService, SettingsStores } = await import("../../src/main/settings.js");

/** Main hands over an asset's bytes as they are; only the worker reads the picture in them. */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1]);
const ctx = createOperationContext();
const split: OperationCall = { type: "splitClip", payload: { clip: "title", at: 45 } };
let dir: string;
let home: string;
beforeEach(() => {
  dir = realTempDir("kinetic-draft-preview-");
  home = realTempDir("kinetic-draft-preview-home-");
  writeProject(dir);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

/** Every file of the project with its bytes and the time it was written: the draft and project.json. */
const files = () =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .sort()
    .filter((f) => statSync(join(dir, f)).isFile())
    .map((f) => [f, readFileSync(join(dir, f), "base64"), statSync(join(dir, f)).mtimeMs]);
const onDisk = () => JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
const reviewed = async (id: string, revision: string, choices: DraftChoice[]) => {
  const r = await draftApi(dir).reviewDraft("Agent", id, revision, choices);
  if ("refusal" in r) throw new Error(r.refusal.code);
  return r;
};
const drawn = async (
  id: string,
  revision: string,
  choices: DraftChoice[],
  version: DraftVersion,
) => {
  const p = await previewForCreator(dir, { agent: "Agent", id }, revision, choices, ctx, version);
  if (!p) throw new Error("overtaken");
  return p;
};

it.each([
  ["all rows", undefined, () => []],
  ["a skipped row", undefined, () => [null, "skip", null]],
  [
    "a conflict taken as Proposed",
    "Creator",
    (r: DraftReview) => {
      const { change } = r.steps[0] as DraftReview["steps"][number];
      if (change.status !== "conflict") throw new Error("no conflict");
      return [change.field];
    },
  ],
] as [string, string | undefined, (r: DraftReview) => DraftChoice[]][])(
  "draws what Accept writes, and writes nothing itself: %s",
  async (_, creators, choose) => {
    const revision = await stage(dir, "a", null, title("Proposal"), width(340), split);
    if (creators) writeProject(dir, creators);
    const choices = choose(await reviewed("a", revision, []));
    const review = await reviewed("a", revision, choices);
    const before = files();
    const now = onDisk();
    const draft = await drawn("a", revision, choices, "draft");
    const current = await drawn("a", revision, choices, "current");
    expect(files()).toEqual(before);
    expect(current.load?.project).toEqual(now);
    expect(draft).toMatchObject({ revision, project: review.project, components: 0 });

    const accepted = await acceptIn(dir, review.calls, review.ids, {
      agent: "Agent",
      id: "a",
      revision,
      project: review.project,
      choices,
    });
    if ("problem" in accepted) throw new Error(accepted.reason);
    expect(onDisk()).not.toEqual(now);
    expect(draft.load?.project).toEqual(onDisk());
  },
);

it("draws an asset the draft adds, with its bytes, and leaves it out of Current", async () => {
  mkdirSync(join(dir, "images"), { recursive: true });
  writeFileSync(join(dir, "images", "new.png"), PNG);
  const revision = await stage(
    dir,
    "a",
    null,
    { type: "addAsset", payload: { asset: { id: "new", type: "image", path: "images/new.png" } } },
    {
      type: "addClip",
      payload: {
        track: "main",
        clip: { id: "shot", component: "Image", from: 240, duration: 30, props: { asset: "new" } },
      },
    },
  );
  const before = files();
  const bytesOf = async (choices: DraftChoice[], version: DraftVersion) => {
    const { load, problem } = await drawn("a", revision, choices, version);
    expect(problem).toBeUndefined();
    const found = load?.assets.find((a) => a.id === "new");
    return found && Buffer.from(found.bytes).toString("base64");
  };
  expect(await bytesOf([], "draft")).toBe(PNG.toString("base64"));
  expect(await bytesOf([], "current")).toBeUndefined();
  // left out: the clip that uses it can't go in either
  expect(await bytesOf(["skip"], "draft")).toBeUndefined();
  expect(files()).toEqual(before);
  writeFileSync(join(dir, "images", "new.png"), "another");
  expect(await bytesOf([], "draft")).toBe(Buffer.from("another").toString("base64"));
});

it("says why a version can't be drawn", async () => {
  const revision = await stage(dir, "a", null, title("Proposal"));
  mkdirSync(join(dir, "components"), { recursive: true });
  writeFileSync(join(dir, "components", "Broken.ts"), "export default {");
  expect(await drawn("a", revision, [], "draft")).toMatchObject({
    load: null,
    problem: expect.stringMatching(/./),
  });
});

it("names what stops the drawing, not a missing file that doesn't", async () => {
  const revision = await stage(dir, "a", null, title("Proposal"));
  const doc = onDisk();
  doc.settings.durationFrames = "fit";
  Object.assign(doc.tracks[1].clips[1], { from: 1, duration: Number.MAX_SAFE_INTEGER });
  writeFileSync(join(dir, "project.json"), JSON.stringify(doc));
  const { load, problem } = await drawn("a", revision, [], "current");
  expect(load).toBeNull();
  expect(problem).toMatch(/./);
  expect(problem).not.toContain("not found");
});

it("stops between its steps, and between two assets, once a newer ask took its place", async () => {
  mkdirSync(join(dir, "images"), { recursive: true });
  writeFileSync(join(dir, "images", "logo.png"), PNG);
  const revision = await stage(dir, "a", null, title("Proposal"));
  const at = async (steps: number) => {
    Object.assign(reads, { began: 0 });
    let left = steps;
    const over = () => left-- <= 0;
    const key = { agent: "Agent", id: "a" };
    const p = await previewForCreator(dir, key, revision, [], ctx, "draft", { over });
    return [p === null, reads.began];
  };
  // before the review, the build of the components and the assets, before each asset, at the end
  expect(await at(0)).toEqual([true, 0]);
  expect(await at(1)).toEqual([true, 0]);
  expect(await at(2)).toEqual([true, 0]);
  expect(await at(3)).toEqual([true, 1]);
  expect(await at(99)).toEqual([false, 1]);
  const loaded = {
    json: { assets: ["one", "two"].map((id) => ({ id, type: "image", path: `${id}.png` })) },
    componentCode: "",
    assetFiles: new Map([
      ["one", join(dir, "images", "logo.png")],
      ["two", join(dir, "not-there.png")],
    ]),
  } as unknown as LoadedProject;
  let left = 1;
  expect(await buildLoadPayload(loaded, () => left-- <= 0)).toBeNull();
});

const mainFrame = {};
/** The channels main sent the page something on. */
const sent: string[] = [];
const wc = { mainFrame, isDestroyed: () => false, send: (channel: string) => sent.push(channel) };
const ui = { sender: wc, senderFrame: mainFrame };
async function bridge() {
  const h = registerBridgeHandlers({
    recovery: new RenderRecovery(home),
    settings: new SettingsService(await SettingsStores.load(home, {})),
    settingsNotices: [],
    getWindow: () => ({ isDestroyed: () => false, webContents: wc }) as never,
    restart: async () => undefined,
    diagnostics: { log: () => {}, recordOperation: () => {} } as never,
  });
  const from = (e: unknown, channel: string, ...args: unknown[]) =>
    Promise.resolve().then(() => (handlers.get(channel) as Handler)(e, ...args));
  const call = (channel: string, ...args: unknown[]) => from(ui, channel, ...args);
  return { h, from, call };
}

it("checks its caller and input as drafts:review does", async () => {
  const revision = await stage(dir, "a", null, title("Proposal"));
  const { h, from, call } = await bridge();
  try {
    const good = ["Agent", "a", revision, [], "draft"] as const;
    expect(await call("drafts:preview", ...good)).toHaveProperty("refusal");
    await call("project:open", dir);
    expect(await call("drafts:preview", ...good)).toMatchObject({ revision, load: {} });
    // a file only the draft uses is watched from here on, too
    expect(followed).toHaveLength(1);
    expect(JSON.stringify(followed)).toContain("Proposal");
    await call("drafts:preview", ...good.slice(0, 4), "current");
    expect(followed).toHaveLength(1);
    const subframe = { sender: wc, senderFrame: {} };
    await expect(from(subframe, "drafts:preview", ...good)).rejects.toThrow("only available");
    for (const [at, bad] of [
      [0, "../x/y"],
      [1, 7],
      [2, "short"],
      [3, Array(10_001).fill(null)],
      [3, ["other"]],
      [4, "other"],
    ] as const)
      await expect(
        call("drafts:preview", ...good.map((v, i) => (i === at ? bad : v))),
      ).rejects.toThrow();
    expect(await call("drafts:preview", "Agent", "a", "0".repeat(64), [], "draft")).toMatchObject({
      refusal: { code: "draft.changed" },
    });
  } finally {
    await h.finishSnapshots();
    h.dispose();
  }
});

it("stops watching the draft's files once the review closed, also for a read under way", async () => {
  const revision = await stage(dir, "a", null, title("Proposal"));
  const { h, call } = await bridge();
  const end = (e: unknown) => (listeners.get("drafts:endPreview") as Handler)(e);
  const ask = () => call("drafts:preview", "Agent", "a", revision, [], "draft");
  try {
    await call("project:open", dir);
    followed.length = 0;
    await ask();
    end({ sender: wc, senderFrame: {} });
    expect(followed).toHaveLength(1);
    end(ui);
    expect(followed.at(-1)).toBeNull();
    const late = ask();
    await Promise.resolve(); // main has it, and reads
    end(ui);
    expect(await late).toEqual({ superseded: true });
    expect(followed.at(-1)).toBeNull();
    // the page came anew, and its review is gone with it
    await ask();
    expect(followed.at(-1)).not.toBeNull();
    (listeners.get("project:listening") as Handler)(ui);
    expect(followed.at(-1)).toBeNull();
  } finally {
    await h.finishSnapshots();
    h.dispose();
  }
});

it("reads one version once at a time, and of the asks that wait only the newest", async () => {
  const revision = await stage(dir, "a", null, title("Proposal"));
  const { h, call } = await bridge();
  try {
    await call("project:open", dir);
    Object.assign(reads, { began: 0, most: 0 });
    const answers = (await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        call("drafts:preview", "Agent", "a", revision, i % 2 ? ["skip"] : [], "draft"),
      ),
    )) as (DraftPreview | { superseded: true })[];
    expect(answers.map((a) => "superseded" in a)).toEqual([...Array(9).fill(true), false]);
    expect(answers[9]).toMatchObject({ load: expect.any(Object) });
    expect(reads).toEqual({ began: 1, now: 0, most: 1 });
    // the other version doesn't wait for it
    await Promise.all(
      ["draft", "current"].map((v) => call("drafts:preview", "Agent", "a", revision, [], v)),
    );
    expect(reads.began).toBe(3);
    // a failed read lets the next one through
    await call("drafts:preview", "Agent", "a", "0".repeat(64), [], "draft");
    expect(await call("drafts:preview", "Agent", "a", revision, [], "draft")).toHaveProperty(
      "load",
    );
  } finally {
    await h.finishSnapshots();
    h.dispose();
  }
});

it("keeps the newest render of each version, and none once the project closed", async () => {
  const revision = await stage(dir, "a", null, title("Proposal"));
  const { h, call } = await bridge();
  const ask = (version: DraftVersion, choices: DraftChoice[] = []) =>
    call("drafts:preview", "Agent", "a", revision, choices, version) as Promise<DraftPreview>;
  const begin = (p: DraftPreview, frame: number) =>
    call("project:beginSnapshot", p.load?.previewId, frame);
  try {
    await call("project:open", dir);
    const first = await ask("draft");
    const current = await ask("current");
    expect(await begin(first, 3)).toBe(true);
    const older = ask("draft", ["skip"]);
    // asked for: the picture before it is over, even while this one is read
    await vi.waitFor(async () => expect(await begin(first, 3)).toBe(false));
    const newest = await ask("draft");
    expect(await older).toEqual({ superseded: true });
    expect([await begin(newest, 3), await begin(newest, 60), await begin(current, 9)]).toEqual([
      true,
      true,
      true,
    ]);
    // a lost renderer is laid to the draft alone: the Preview draws the same component as before
    const slow = { clipId: "title", component: "Text", frame: 31 };
    (listeners.get("project:slowDraw") as Handler)(ui, newest.load?.previewId, slow);
    await h.rendererGone(false);
    const file = recoveryFile(dir, newest.load?.componentCode ?? "");
    expect(new RenderRecovery(home).read(file)).toBeUndefined();
    expect(await ask("draft")).toMatchObject({ load: null, crashed: true });

    const last = await ask("draft", ["skip"]);
    const late = ask("current");
    await call("project:close");
    expect(await begin(last, 3)).toBe(false);
    // read before the project closed or not: it can't be drawn
    expect(await begin(await late, 9)).toBe(false);
  } finally {
    await h.finishSnapshots();
    h.dispose();
  }
});

it("tells the page to count the waiting drafts again when a project opens or closes, or one is discarded", async () => {
  const revision = await stage(dir, "a", null, title("Proposal"));
  const broken = `${"a".repeat(64)}.json`;
  writeFileSync(join(dir, ".kinetic", "drafts", broken), "{");
  const { h, from, call } = await bridge();
  const told = () =>
    sent.splice(0).filter((c) => c === "project:payload" || c === "drafts:changed");
  try {
    expect(await call("drafts:waiting")).toEqual([]);
    sent.length = 0;
    await call("project:open", dir);
    // after the project, so the page never counts the one before it
    expect(told()).toEqual(["project:payload", "drafts:changed"]);
    expect(await call("drafts:waiting")).toHaveLength(2);
    await expect(from({ sender: wc, senderFrame: {} }, "drafts:waiting")).rejects.toThrow(
      "only available",
    );
    await call("drafts:discard", "Agent", "a", revision);
    expect(told()).toEqual(["drafts:changed"]);
    expect(await call("drafts:waiting")).toEqual([broken]);
    await call("drafts:discardUnreadable", broken);
    expect(told()).toEqual(["drafts:changed"]);
    expect(await call("drafts:waiting")).toEqual([]);
    await call("project:close");
    expect(told()).toEqual(["drafts:changed"]);
  } finally {
    await h.finishSnapshots();
    h.dispose();
  }
});

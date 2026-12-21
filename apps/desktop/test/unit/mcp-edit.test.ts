/** `edit`, called as the server calls it: its place in the queue, the gate, the record of what the
    agent has seen, the write. The whole process: mcp-server.test.ts; beside the app: app-mcp.test.ts. */
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rename } from "node:fs/promises";
import { basename, join } from "node:path";
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import { createOperationContext, migrateText, type OperationCall } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadEvalTask } from "../../../../evals/mcp/load-task.js";
import { manyClips, writeManyClips } from "../../../../evals/mcp/many-clips.js";
import { readAgentNotes } from "../../src/main/agent-write.js";
import { applyCalls, readBatch } from "../../src/main/cli-apply.js";
import { MAX_ANSWER } from "../../src/main/mcp/budgets.js";
import { EditQueue } from "../../src/main/mcp/edit-queue.js";
import { powersOf, settingsReader } from "../../src/main/mcp/powers.js";
import { type CallContext, runTool } from "../../src/main/mcp/run-tool.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import type { Tool } from "../../src/main/mcp/tool.js";
import { rangeOf } from "../../src/main/mcp/tools/check.js";
import { edit } from "../../src/main/mcp/tools/edit.js";
import { find } from "../../src/main/mcp/tools/find.js";
import { input as lookInput } from "../../src/main/mcp/tools/look.js";
import { setSetting } from "../../src/main/mcp/tools/settings.js";
import { withWriteLock } from "../../src/main/write-lock.js";
import { type ComponentTable, tableAfterLoad } from "../../src/shared/component-table.js";
import { CORE_SETTINGS } from "../../src/shared/settings/core.js";
import { describeComponents } from "../../src/worker/describe-components.js";
import { sharedTempDir } from "../helpers/shared-temp-dir.js";

// every edit writes to disk, which is slow while the whole suite runs
vi.setConfig({ testTimeout: 30_000 });

/** What the disk does in place of the real one in the server's edits, and how long an edit takes to
    end once it gave the write lock back. */
const disk = vi.hoisted(() => ({ io: {}, endMs: 0 }));
vi.mock(import("../../src/main/cli-apply.js"), async (original) => {
  const all = await original();
  const applyCalls: typeof all.applyCalls = async (dir, calls, ctx, io, ...rest) => {
    const r = await all.applyCalls(dir, calls, ctx, { ...io, ...disk.io }, ...rest);
    if (disk.endMs > 0) await new Promise((resolve) => setTimeout(resolve, disk.endMs));
    return r;
  };
  return { ...all, applyCalls };
});

// Kinetic has no setting kept in project.json yet
vi.mock(import("../../src/shared/settings/core.js"), async (original) => {
  const all = await original();
  const { defineSetting } = await import("../../src/shared/settings/define.js");
  const made = (agent: "ask" | "blocked" | "allowed") =>
    defineSetting({
      id: `kinetic.test.${agent}`,
      section: "video",
      scope: "project",
      kind: { type: "number", min: 0, max: 10, step: 1 },
      default: 3,
      title: `Title of ${agent}`,
      agent,
      since: "0.0.0",
    });
  return {
    ...all,
    CORE_SETTINGS: [...all.CORE_SETTINGS, made("ask"), made("blocked"), made("allowed")],
  };
});

const COMPONENTS = {
  ...describeComponents(BUILTIN_COMPONENTS),
  Badge: {
    source: "project" as const,
    file: "components/Badge.ts",
    props: { size: { kind: "number", default: 10, animatable: true, unit: "pixels" } },
  },
};
const TABLE = tableAfterLoad([], COMPONENTS);

const freshDir = sharedTempDir("kinetic-mcp-edit-");
let base: string;
let dir: string;
let server: ReturnType<typeof serve>;
beforeEach(() => {
  base = freshDir();
  dir = join(base, "project");
  cpSync(join(import.meta.dirname, "..", "fixtures", "ok"), dir, { recursive: true });
  server = serve();
});
afterEach(() => {
  Object.assign(disk, { io: {}, endMs: 0 });
  rmSync(base, { recursive: true, force: true });
});

/** A server of its own, as far as a call goes through it (server.ts). */
function serve(
  gate: CallContext["gate"] = async () => ({ access: "allowed" }),
  inspect = async () => ({ problems: [], components: COMPONENTS }) as never,
  componentTable = () => TABLE as ComponentTable | null,
) {
  const seen = new SeenProjects();
  const queue = new EditQueue();
  const profile = { userDataDir: base, settings: CORE_SETTINGS };
  const powers = powersOf([dir], () => Promise.reject(new Error("no export here")), seen, profile);
  return async (tool: Tool, input: object, signal = new AbortController().signal) => {
    const turn = tool.access === "editing" ? queue.enter() : undefined;
    const answer = await runTool(tool, input, {
      project: async () => dir,
      isOutside: async () => false,
      reads: seen.hear(input, [dir]),
      settings: settingsReader(profile),
      agent: "agent:Test",
      signal,
      renderer: async () => ({
        inspect,
        renderFrame: () => Promise.reject(new Error("not here")),
        checkFrames: () => Promise.reject(new Error("not here")),
        strip: () => Promise.reject(new Error("not here")),
        componentTable,
      }),
      gate,
      powers: (asked) => powers("agent:Test", asked, turn),
      report: (e) => {
        throw e;
      },
    }).finally(() => turn?.end());
    const [first] = answer.content;
    const text = first?.type === "text" ? first.text : "";
    return { ok: answer.isError !== true, text, data: answer.structuredContent as never };
  };
}
const project = () => JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
const save = (change: (doc: ReturnType<typeof project>) => void) => {
  const doc = project();
  change(doc);
  writeFileSync(join(dir, "project.json"), JSON.stringify(doc));
};
const idOf = (r: { data: never }) => (r.data as { read_id: string }).read_id;
/** The read id of an agent that has seen all of it. */
const look = async () => idOf(await server(find, { response_format: "detailed" }));
const width = (value: number): OperationCall => ({
  type: "updateSettings",
  payload: { width: value },
});
const size = (value: number): OperationCall => ({
  type: "setProp",
  payload: { clip: "c1", path: ["props", "size"], value },
});
const ask = (read_id: string | undefined, calls: OperationCall[], more: object = {}) => ({
  ...(read_id === undefined ? {} : { read_id }),
  request_id: "r1",
  calls,
  ...more,
});

describe("an edit", () => {
  it("warns on every use of a read after the component or an asset changed (#417)", async () => {
    const badge = join(dir, "components", "Badge.ts");
    const asset = join(dir, "private.png");
    writeFileSync(asset, "first");
    save((d) => {
      d.assets = [{ id: "logo", type: "image", path: "private.png" }];
    });
    const id = await look();
    const before = project();
    writeFileSync(badge, readFileSync(badge, "utf8").replace("0.5 + 0.5", "0.4 + 0.6"));
    writeFileSync(asset, "a different size");
    for (const dry_run of [true, false, false]) {
      const r = await server(edit, ask(id, [width(640)], { dry_run }));
      expect(r.ok, r.text).toBe(true);
      expect(r.data).toMatchObject({
        warnings: [expect.stringMatching(/Component code changed.*[Aa]sset.*changed/)],
      });
      expect(r.text).not.toMatch(/private\.png|[0-9a-f]{64}/);
      if (dry_run) expect(project()).toEqual(before);
    }
    expect(project().settings.width).toBe(640);
    expect((await server(edit, ask(await look(), [width(660)]))).data).toMatchObject({
      warnings: [],
    });
  });

  it("reports incomplete input checks and still refuses a conflicting edit", async () => {
    save((d) => {
      d.assets = [{ id: "logo", type: "image", path: "missing.png" }];
    });
    const id = await look();
    writeFileSync(join(dir, "components", "Badge.ts"), "export default {");
    const r = await server(edit, ask(id, [width(640)]));
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/compare component code.*compare all asset files/);
    save((d) => {
      d.settings.width = 321;
    });
    expect((await server(edit, ask(id, [width(600)]))).text).toContain("conflict.changedSince");
    expect(project().settings.width).toBe(321);
  });

  it("a project setting checks project.json only", async () => {
    const r = await server(setSetting, {
      setting_id: "kinetic.test.allowed",
      value: 4,
      read_id: await look(),
      request_id: "one",
    });
    expect(r.ok, r.text).toBe(true);
    expect(r.data).toMatchObject({
      written: true,
      note: expect.stringMatching(/didn't check component code or asset files/),
    });
  });

  it("gives what `kinetic apply` gives", async () => {
    const copy = join(base, "copy");
    cpSync(dir, copy, { recursive: true });
    const calls = [size(77), width(200)];
    const applied = await applyCalls(copy, calls, createOperationContext(TABLE));
    const edited = await server(edit, ask(await look(), calls));
    expect(edited.ok, edited.text).toBe(true);
    if (!applied.ok || applied.result.verify.kind !== "project") throw new Error("not a project");
    // the frames are named as look takes them
    const { ranges = [], ...verify } = applied.result.verify;
    const named = ranges.map((r) => ({ from_frame: r.from, to_frame: r.to }));
    expect(named).toHaveLength(1);
    expect(edited.data).toEqual({
      saved: true,
      ...applied.result,
      verify: { ...verify, ranges: named },
    });
    expect(readFileSync(join(dir, "project.json"))).toEqual(
      readFileSync(join(copy, "project.json")),
    );
  });

  it("a dry run writes nothing and shows nothing", async () => {
    const id = await look();
    const before = project();
    const dry = await server(edit, ask(id, [size(77)], { dry_run: true }));
    expect(dry.data).toMatchObject({ saved: false, would_apply: 1, changed: [{ id: "c1" }] });
    expect(project()).toEqual(before);
    save((d) => {
      d.tracks[0].clips[0].props.size = 5;
    });
    expect((await server(edit, ask(id, [size(77)], { dry_run: true }))).ok).toBe(false);
    expect((await server(edit, ask(id, [size(77)]))).text).toContain("conflict.changedSince");
    expect(project().tracks[0].clips[0].props.size).toBe(5);
  });

  it("says first whether it was written, in text and data alike (#515)", async () => {
    const id = await look();
    const run = async (calls: OperationCall[], dry_run: boolean) => {
      const { ok, text, data } = await server(edit, ask(id, calls, { dry_run }));
      expect(ok, text).toBe(true);
      expect(JSON.parse(text)).toEqual(data);
      return { text, data };
    };
    const dry = await run([size(77)], true);
    expect(dry.text).toMatch(/^\{"saved":false,"note":"Nothing was written: this was a dry run\./);
    // what reads as done, or sends the agent to frames that are as they were
    for (const key of ["applied", "verify"]) expect(dry.data).not.toHaveProperty(key);
    const real = await run([size(77)], false);
    expect(real.text).toMatch(/^\{"saved":true,"applied":1,/);
    expect(real.data).toMatchObject({ verify: { kind: "frames" } });
    for (const key of ["note", "would_apply"]) expect(real.data).not.toHaveProperty(key);
    // it is 77 already
    const same = await run([size(77)], false);
    expect(same.text).toMatch(
      /^\{"saved":false,"note":"Nothing was written: the project already is as/,
    );
    expect(same.data).not.toHaveProperty("applied");
    const again = await run([size(77)], true);
    expect(again.text).toMatch(
      /^\{"saved":false,"note":"Nothing was written: this was a dry run, and the project already is as/,
    );
    expect(again.data).toMatchObject({ would_apply: 1 });
  });

  it("stays in the budget, and says what it left out", async () => {
    const doc = manyClips();
    const clips = doc.tracks[0]?.clips ?? [];
    for (const c of clips) Object.assign(c, { name: `${c.id} ${"long name ".repeat(8)}` });
    writeFileSync(join(dir, "project.json"), JSON.stringify(doc));
    const move = { type: "moveClips", payload: { clips: clips.map((c) => c.id), by: 45 } };
    const done = await server(edit, ask(await look(), [move]));
    expect(done.text.length).toBeLessThanOrEqual(MAX_ANSWER.concise);
    const { changed, left_out } = done.data as {
      changed: object[];
      left_out: { changed: number };
    };
    expect(changed.length).toBeGreaterThan(50);
    expect(changed.length + left_out.changed).toBe(100);
  });

  it("does the eval task, whose check knows a wrong result", async () => {
    writeManyClips(dir);
    const { check } = await loadEvalTask("bigger-title");
    const faults = async () => (await check({ projectDir: dir, answer: "" })).length;
    expect(await faults()).toBe(1);
    const at = { clip: "titles-137", path: ["props", "size"] };
    const key = { ...at, key: "k_t137_out", frame: 137 * 45 + 12, value: 160 };
    const found = await server(find, { query: "Black Friday", response_format: "detailed" });
    const done = await server(edit, ask(idOf(found), [{ type: "setKeyframe", payload: key }]));
    expect(done.ok, done.text).toBe(true);
    expect(await check({ projectDir: dir, answer: "" })).toEqual([]);
    await server(edit, ask(idOf(found), [width(1000)]));
    expect(await faults()).toBe(1);
  });
});

describe("the answer is true and complete", () => {
  type Result = {
    changed: { id: string }[];
    warnings: string[];
    left_out?: Record<string, number>;
    verify: { kind: string; ranges?: object[] };
  };
  const clip = (type: string, payload: object): OperationCall => ({ type, payload });
  /** `n` clips of 10 frames, one after another, in the current format. */
  const many = (n: number, gap = 0) => {
    const text = migrateText(readFileSync(join(dir, "project.json"), "utf8"));
    if ("problem" in text) throw new Error("no upgrade");
    const doc = JSON.parse(text.text);
    const [first] = doc.tracks[0].clips;
    doc.tracks[0].clips = Array.from({ length: n }, (_, i) => ({
      ...structuredClone(first),
      id: `c${i + 1}`,
      from: i * (10 + gap),
      duration: 10,
    }));
    doc.settings.durationFrames = n * (10 + gap) + 100;
    writeFileSync(join(dir, "project.json"), JSON.stringify(doc));
  };
  const run = async (calls: OperationCall[]) => {
    const r = await server(edit, ask(await look(), calls));
    expect(r.ok, r.text).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(MAX_ANSWER.concise);
    return r.data as Result;
  };
  const ids = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `c${i + from}`);

  it("counts every item changed, however many values that were", async () => {
    many(320);
    const moved = clip("moveClips", { clips: ids(319, 2), by: 5 });
    const { changed, left_out } = await run([clip("removeClip", { clip: "c1" }), moved]);
    expect(changed[0]?.id).toBe("c1");
    expect(changed.length + (left_out?.changed ?? 0)).toBe(320);
  });

  it("warns of a component nobody knows, once", async () => {
    many(1);
    const add = (from: number) =>
      clip("addClip", { track: "t1", clip: { component: "Titel", from, duration: 5, props: {} } });
    const guide = expect.stringContaining("guide:components");
    expect((await run([add(20)])).warnings).toEqual([guide, expect.stringContaining('"Titel"')]);
    expect((await run([add(40)])).warnings).toHaveLength(2);
    expect((await run([width(300)])).warnings).toEqual([]);
    // not known to be unknown while the components don't build
    server = serve(undefined, undefined, () => null);
    expect((await run([add(60)])).warnings).toEqual([]);
  });

  it("cuts warnings before what was changed, and counts both", async () => {
    many(200);
    const { changed, warnings, left_out } = await run([
      clip("updateSettings", { durationFrames: 1 }),
      clip("setClipMeta", { clip: "c1", name: "One" }),
    ]);
    expect(changed).toEqual([{ id: "c1", name: "One" }]);
    expect(left_out?.warnings).toBeGreaterThan(0);
    expect(warnings.length).toBeGreaterThan(10);
    expect(left_out).not.toHaveProperty("changed");
  });

  it("keeps the count of one list once another is cut too", async () => {
    many(250);
    save((d) => {
      for (const c of d.tracks[0].clips) c.name = `${c.id} ${"long name ".repeat(20)}`;
    });
    const { changed, warnings, left_out } = await run([
      clip("updateSettings", { durationFrames: 1 }),
      clip("moveClips", { clips: ids(250), by: 5 }),
    ]);
    // some stay: a long list of ids doesn't push them all out
    expect(warnings.length).toBeGreaterThan(5);
    expect(left_out?.warnings).toBeGreaterThan(100);
    expect(changed.length + (left_out?.changed ?? 0)).toBe(250);
  });

  it("takes 254 calls at once, all or none, as one Undo (#481)", async () => {
    many(254);
    const before = readFileSync(join(dir, "project.json"));
    const sizes = ids(254).map((id, i) =>
      clip("setProp", { clip: id, path: ["props", "size"], value: 1000 + i }),
    );
    const bad = [...sizes.slice(0, -1), clip("moveClip", { clip: "none", from: 5 })];
    const id = await look();
    for (const more of [{ dry_run: true }, {}]) {
      const r = await server(edit, ask(id, bad, more));
      expect(r.ok).toBe(false);
      expect(r.text).toContain("calls.253");
      expect(readFileSync(join(dir, "project.json"))).toEqual(before);
    }
    const dry = await server(edit, ask(id, sizes, { dry_run: true }));
    expect(dry.data, dry.text).toMatchObject({ saved: false, would_apply: 254 });
    expect(readFileSync(join(dir, "project.json"))).toEqual(before);
    const done = await server(edit, ask(id, sizes));
    expect(done.data, done.text).toMatchObject({ saved: true, applied: 254 });
    for (const { text } of [dry, done]) {
      expect(text.length).toBeLessThanOrEqual(MAX_ANSWER.concise);
      expect(text.indexOf('"warnings"')).toBeLessThan(text.indexOf('"changed"'));
    }
    const { changed, left_out } = done.data as Result;
    expect(changed.length + (left_out?.changed ?? 0)).toBe(254);
    const now = project().tracks[0].clips.map((c: { props: object }) => c.props);
    expect(now).toMatchObject(ids(254).map((_, i) => ({ size: 1000 + i })));
    // one write, so one entry in History
    expect(await readAgentNotes(dir)).toHaveLength(1);
  });

  it("names one range of frames in place of more than 50", async () => {
    many(60, 10);
    const sizes = (n: number) =>
      ids(n).map((id) => clip("setProp", { clip: id, path: ["props", "size"], value: 30 + n }));
    expect((await run(sizes(50))).verify.ranges).toHaveLength(50);
    many(60, 10);
    expect((await run(sizes(51))).verify).toEqual({
      kind: "frames",
      ranges: [{ from_frame: 0, to_frame: expect.any(Number) }],
    });
  });

  it("gives the frames it knows, as look takes them, and why to look at all of it (#471)", async () => {
    many(2);
    const { verify } = await run([
      clip("setProp", { clip: "c2", path: ["props", "size"], value: 31 }),
      clip("updateSettings", { width: 640 }),
    ]);
    expect(verify).toEqual({
      kind: "project",
      why: expect.stringContaining("across the project"),
      ranges: [{ from_frame: 10, to_frame: 19 }],
    });
    expect(lookInput.safeParse(verify.ranges?.[0]).success).toBe(true);
  });

  it.each([0, 100])(
    "names frame 0, which look and check take, once the last clip is gone from %i (#507)",
    async (from) => {
      many(1);
      save((d) => {
        for (const t of d.tracks.slice(1)) t.clips = [];
        d.tracks[0].clips[0].from = from;
        d.settings.durationFrames = "fit";
      });
      const { verify } = await run([clip("removeClip", { clip: "c1" })]);
      expect(verify).toEqual({ kind: "frames", ranges: [{ from_frame: 0, to_frame: 0 }] });
      const now = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
      expect(rangeOf(verify.ranges?.[0] ?? {}, now)).toEqual({ first: 0, last: 0 });
    },
  );
});

describe("a component that was swapped", () => {
  const swap = (to: string) =>
    save((d) => {
      d.tracks[0].clips[0].component = to;
    });
  it("stops an edit of a prop until it was seen (#432)", async () => {
    const id = await look();
    swap("Text");
    const key: OperationCall = {
      type: "setAnimated",
      payload: { clip: "c1", path: ["props", "size"], animated: true, frame: 0 },
    };
    for (const call of [size(71), key]) {
      const { text } = await server(edit, ask(id, [call]));
      expect(text).toContain("Refused (conflict.changedSince)");
      expect(text).toContain("component");
      expect(text).toContain("Fix: Call find with the arguments under Accepted");
      expect(text).toContain('Accepted:\n- {"kind":"clip","item":"c1"');
    }
    const others: OperationCall[] = [
      { type: "moveClip", payload: { clip: "c1", from: 3 } },
      { type: "setClipMeta", payload: { clip: "c1", name: "Mine" } },
      { type: "setProp", payload: { clip: "c1", path: ["transform", "x"], value: 9 } },
    ];
    for (const call of others) {
      const r = await server(edit, ask(id, [call]));
      expect(r.ok, r.text).toBe(true);
    }
    const shown = idOf(await server(find, { kind: "clip", item: "c1", read_id: id }));
    expect((await server(edit, ask(shown, [size(71)]))).text).not.toContain("conflict.");
  });
});

describe("a component check that hangs", () => {
  it("holds no edit behind it once its own was cancelled", async () => {
    let hang = false;
    const { promise: hangs, resolve: reached } = Promise.withResolvers<void>();
    server = serve(undefined, () => {
      if (!hang) return Promise.resolve({ problems: [], components: COMPONENTS } as never);
      reached();
      return new Promise(() => {});
    });
    const id = await look();
    const stop = new AbortController();
    hang = true;
    const first = server(edit, ask(id, [width(300)]), stop.signal);
    await hangs;
    hang = false;
    const second = server(edit, ask(id, [width(302)]));
    stop.abort();
    expect((await first).text).toContain("call.stopped");
    expect((await second).ok).toBe(true);
    expect(project().settings.width).toBe(302);
  });

  it("isn't waited for by an edit that was cancelled before it", async () => {
    const stop = new AbortController();
    const context = {
      signal: stop.signal,
      project: async () => {
        stop.abort(new Error("cancelled"));
        return dir;
      },
      renderer: async () => ({ inspect: () => new Promise(() => {}) }),
      can: { editing: () => {} },
    };
    const run = edit.run(ask("rd_x", [width(300)]) as never, context as never);
    await expect(run).rejects.toThrow("cancelled");
  });

  it("that fails leaves the built-in components' edits", async () => {
    server = serve(
      undefined,
      () => Promise.reject(new Error("doesn't build")),
      () => null,
    );
    const r = await server(edit, ask(await look(), [width(300)]));
    expect(r.ok, r.text).toBe(true);
    expect((await server(edit, ask(await look(), [size(3)]))).text).toContain("didn't compile");
  });

  it("is made for each edit, so a component changed since is known", async () => {
    const inspect = vi.fn(async () => ({ problems: [], components: COMPONENTS }) as never);
    server = serve(undefined, inspect);
    const id = await look();
    const before = inspect.mock.calls.length;
    await server(edit, ask(id, [size(3)]));
    expect(inspect.mock.calls.length).toBe(before + 1);
  });
});

describe("a request", () => {
  const requests = async () => (await readAgentNotes(dir)).map((n) => [n.by, n.label, n.request]);
  it("is one for all its edits, and another server's of the same name is not", async () => {
    const id = await look();
    const words = "Größe ändern: “bigger”, ".repeat(4);
    const more = { request_id: words, label: " Bigger " };
    for (const n of [1, 2]) expect((await server(edit, ask(id, [size(n)], more))).ok).toBe(true);
    server = serve();
    expect((await server(edit, ask(await look(), [size(3)], more))).ok).toBe(true);
    const [one, two, three] = await requests();
    expect(one?.slice(0, 2)).toEqual(["agent:Test", "Bigger"]);
    expect(one?.[2]).toBeTruthy();
    expect(two?.[2]).toBe(one?.[2]);
    expect(three?.[2]).toBeTruthy();
    expect(three?.[2]).not.toBe(one?.[2]);
  });
});

describe("edits sent together", () => {
  it("all land, in the order they came, whatever each had to wait for first", async () => {
    let n = 0;
    server = serve(async () => {
      // the first ones are answered last
      const wait = 8 - n++;
      for (let i = 0; i < wait; i++) await new Promise((resolve) => setImmediate(resolve));
      return { access: "allowed" };
    });
    const id = await look();
    const done = await Promise.all(
      Array.from({ length: 8 }, (_, i) => server(edit, ask(id, [width(100 + 2 * i)]))),
    );
    expect(done.filter((d) => !d.ok).map((d) => d.text)).toEqual([]);
    expect((await readAgentNotes(dir)).length).toBe(8);
    expect(project().settings.width).toBe(114);
  });

  it("go on after one that is refused, for its input too", async () => {
    const id = await look();
    const [bad, wrong, good] = await Promise.all([
      server(edit, ask(id, [{ type: "removeClip", payload: { clip: "none" } }])),
      server(edit, { nonsense: 1 }),
      server(edit, ask(id, [width(202)])),
    ]);
    expect([bad.ok, wrong.ok, good.ok]).toEqual([false, false, true]);
    expect(project().settings.width).toBe(202);
  });

  it("wait until one whose write failed has forgotten it, and don't repeat the user's same move", async () => {
    const from = () => project().tracks[0].clips[0].from;
    const start = from();
    const move = { type: "moveClips", payload: { clips: ["c1"], by: 10 } };
    const id = await look();
    let next: ReturnType<typeof server> | undefined;
    disk.endMs = 300;
    disk.io = {
      rename: async (file: string, to: string) => {
        if (next || basename(to) !== "project.json") return rename(file, to);
        next = server(edit, ask(id, [move]));
        // time to get as far as the write lock, if it doesn't wait for its turn
        await new Promise((resolve) => setTimeout(resolve, 100));
        // the user's own move, the same to the byte
        writeFileSync(to, readFileSync(file));
        throw Object.assign(new Error("no"), { code: "EIO" });
      },
    };
    expect((await server(edit, ask(id, [move]))).ok).toBe(false);
    expect((await next)?.text).toContain("conflict.changedSince");
    expect(from()).toBe(start + 10);
  });

  it("one that is stopped while it waits writes nothing, and the next still waits its turn", async () => {
    const id = await look();
    const stop = new AbortController();
    const order: string[] = [];
    let done: Promise<{ ok: boolean; text: string }[]> = Promise.resolve([]);
    await withWriteLock(dir, async () => {
      const said = (name: string) => (r: { ok: boolean; text: string }) => {
        order.push(name);
        return r;
      };
      const first = server(edit, ask(id, [width(202)])).then(said("first"));
      const second = server(edit, ask(id, [width(204)]), stop.signal).then(said("second"));
      const third = server(edit, ask(id, [width(206)])).then(said("third"));
      done = Promise.all([first, second, third]);
      stop.abort();
      expect((await second).text).toContain("call.stopped");
      expect(project().settings.width).not.toBe(204);
    });
    expect((await done).map((r) => r.ok)).toEqual([true, false, true]);
    expect(order).toEqual(["second", "first", "third"]);
    expect(project().settings.width).toBe(206);
  });
});

describe("the queue", () => {
  const never = new AbortController().signal;
  /** What a turn has come to, once everything that can settle has. */
  const state = async (waiting: Promise<void>) => {
    let now = "waiting";
    waiting.then(
      () => {
        now = "its turn";
      },
      () => {
        now = "stopped";
      },
    );
    await new Promise((resolve) => setImmediate(resolve));
    return now;
  };

  it("lets a stopped one go at once, and the next only after all before it", async () => {
    const queue = new EditQueue();
    const [first, second, third] = [queue.enter(), queue.enter(), queue.enter()];
    const stop = new AbortController();
    const waiting = second.wait(stop.signal);
    stop.abort();
    expect(await state(waiting)).toBe("stopped");
    second.end();
    const last = third.wait(never);
    expect(await state(last)).toBe("waiting");
    first.end();
    expect(await state(last)).toBe("its turn");
  });

  it("gives no turn to one that was stopped before it waits", async () => {
    const stop = new AbortController();
    stop.abort();
    expect(await state(new EditQueue().enter().wait(stop.signal))).toBe("stopped");
  });
});

describe("what others changed", () => {
  const userSets = (value: number) =>
    save((d) => {
      d.tracks[0].clips[0].props.size = value;
    });

  it("isn't replaced by an edit sent together with the find that shows it", async () => {
    const id = await look();
    userSets(5);
    const [, edited] = await Promise.all([
      server(find, { read_id: id, response_format: "detailed" }),
      server(edit, ask(id, [size(77)])),
    ]);
    expect(edited.text).toContain("conflict.changedSince");
    expect(project().tracks[0].clips[0].props.size).toBe(5);
  });

  it("isn't replaced when it lands while the edit waits for another write", async () => {
    const id = await look();
    let waiting: Promise<{ text: string }> | undefined;
    await withWriteLock(dir, async () => {
      waiting = server(edit, ask(id, [size(77)]));
      // long enough to be at the lock; the result is the same if it isn't
      for (let i = 0; i < 200; i++) await new Promise((resolve) => setImmediate(resolve));
      userSets(5);
    });
    expect((await waiting)?.text).toContain("conflict.changedSince");
    expect(project().tracks[0].clips[0].props.size).toBe(5);
  });

  it("is named with the find to call, and nothing is said of a revision or a base", async () => {
    const id = await look();
    userSets(5);
    const { text } = await server(edit, ask(id, [size(77)]));
    expect(text).toContain('Accepted:\n- {"kind":"clip","item":"c1"');
    expect(text).not.toMatch(/revision|\bbase\b/i);
    const again = /Accepted:\n- (\{.*\})/.exec(text)?.[1] ?? "";
    const next = idOf(await server(find, JSON.parse(again)));
    expect((await server(edit, ask(next, [size(77)]))).ok).toBe(true);
  });
});

describe("a refusal", () => {
  const COMMAND_LINE = /\bkinetic [a-z]|(^|[\s`])--[a-z]|\.md\b/;
  const call = (type: string, payload: object = {}) => [{ type, payload }];
  it.each<[string, string | undefined, OperationCall[] | "broken" | undefined, string?]>([
    ["no read id", "arguments.missing", undefined],
    ["an unknown read id", "read.expired", undefined, "rd_x"],
    ["an unknown operation", "operation.unknown", call("enlarge")],
    ["an internal one", "operation.internal", call("replaceDocument", { doc: {} })],
    ["a wrong payload", "moveClip.badPayload", call("moveClip", { clip: "c1", from: "soon" })],
    ["a clip that isn't there", undefined, call("removeClip", { clip: "none" })],
    ["no calls", "arguments.badValue", []],
    ["too many calls", "arguments.badValue", Array.from({ length: 501 }, () => size(1))],
    ["a broken project", "project.write.hasErrors", "broken"],
    [
      "a setting to ask for",
      "setting.askFirst",
      call("setProjectPref", { id: "kinetic.test.ask", value: 1 }),
    ],
    ["a blocked one", "setting.blocked", call("setProjectPref", { id: "kinetic.test.blocked" })],
    [
      "one that isn't Kinetic's",
      "setProjectPref.refused",
      call("setProjectPref", { id: "kinetic.no.such", value: 1 }),
    ],
  ])("%s: in this server's words", async (what, code, calls, id) => {
    const readId = what === "no read id" ? undefined : (id ?? (await look()));
    if (calls === "broken") writeFileSync(join(dir, "project.json"), "{");
    const before = readFileSync(join(dir, "project.json"));
    const given = Array.isArray(calls) ? [...calls] : [size(1)];
    const { ok, text } = await server(edit, ask(readId, given));
    expect(ok).toBe(false);
    if (code) expect(text).toContain(`Refused (${code})`);
    expect(text).not.toMatch(COMMAND_LINE);
    expect(text).toMatch(/^Fix: \S/m);
    expect(readFileSync(join(dir, "project.json"))).toEqual(before);
  });

  it.each([
    ["setProp", { clip: "c1", path: ["props", "size"], value: 5, frame: 2 }, "frame"],
    ["updateSettings", { width: 640, duration: 900 }, "duration"],
    [
      "addClip",
      { track: "t1", clip: { component: "Text", from: 40, duration: 5, props: {}, start: 9 } },
      "clip.start",
    ],
  ])("a member %s doesn't have is refused, with those it has", async (type, payload, at) => {
    const before = readFileSync(join(dir, "project.json"));
    const { text } = await server(edit, ask(await look(), call(type, payload)));
    expect(text).toContain(`Refused (${type}.badPayload)`);
    expect(text).toContain(`Argument: calls.0.payload.${at}`);
    expect(readFileSync(join(dir, "project.json"))).toEqual(before);
  });

  it("says where it is, also for a call's type or its whole payload", async () => {
    const id = await look();
    const argument = async (calls: object[]) =>
      /^Argument: (.*)$/m.exec((await server(edit, ask(id, calls as never))).text)?.[1];
    expect(await argument([size(1), ...call("enlarge")])).toBe("calls.1.type");
    expect(await argument([{ type: "removeClip", payload: {} }])).toBe("calls.0.payload.clip");
    // what no call is to blame for names an argument of the tool, or none
    save((d) => {
      d.tracks[0].clips[0].props.size = 5;
    });
    expect(await argument([size(1)])).toBeUndefined();
  });

  it("lists the props there are for a name that isn't one", async () => {
    const payload = { clip: "c1", path: ["props", "sise"], value: 3 };
    const { text } = await server(edit, ask(await look(), call("setProp", payload)));
    expect(text).toMatch(/has no prop "sise".*\bsize\b/);
  });

  it("sends to the guide when a clip's component isn't known or doesn't build", async () => {
    save((d) => {
      d.tracks[0].clips[0].component = "Titel";
    });
    const unknown = await server(edit, ask(await look(), [size(3)]));
    expect(unknown.text).toMatch(/doesn't know the component[\s\S]*Fix: .*guide:components/);
    server = serve(undefined, undefined, () => null);
    const broken = await server(edit, ask(await look(), [size(3)]));
    expect(broken.text).toMatch(/didn't compile[\s\S]*Fix: .*guide:components/);
  });

  it("shows a whole clip for one without props", async () => {
    const clip = { component: "Text", from: 60, duration: 5 };
    const payload = { track: "t1", clip };
    const { text } = await server(edit, ask(await look(), call("addClip", payload)));
    expect(text).toContain("Refused");
    expect(text).toContain('"type":"addClip"');
  });

  it("of more calls than one edit takes says how to go on", async () => {
    const calls = Array.from({ length: 501 }, () => size(1));
    const { text } = await server(edit, ask(await look(), calls));
    expect(text).toMatch(/at most 500.*same `?request_id.*applied on its own/is);
  });

  it("for a setting agents may not set says that first, whatever the value", async () => {
    const payload = { id: "kinetic.test.blocked", value: "nonsense" };
    const { text } = await server(edit, ask(await look(), call("setProjectPref", payload)));
    expect(text).toContain("Refused (setting.blocked)");
  });

  it("says which call is wrong, and shows one that works", async () => {
    const { text } = await server(
      edit,
      ask(await look(), [size(1), { type: "moveClip", payload: { clip: "c1", from: "soon" } }]),
    );
    expect(text).toContain("Argument: calls.1.payload.from");
    expect(text).toContain('{"type":"moveClip","payload":{"clip":"box","from":150}}');
  });
});

describe("a project setting (#406)", () => {
  const pref = (level: string, value?: number): OperationCall => ({
    type: "setProjectPref",
    payload: { id: `kinetic.test.${level}`, ...(value === undefined ? {} : { value }) },
  });
  it.each([
    ["ask", "setting.askFirst"],
    ["blocked", "setting.blocked"],
  ])("marked %s isn't written or removed, by `kinetic apply` either", async (level, code) => {
    save((d) => {
      d.prefs = { [`kinetic.test.${level}`]: 2 };
    });
    const before = readFileSync(join(dir, "project.json"));
    for (const value of [1, undefined])
      for (const dryRun of [false, true]) {
        const calls = [width(200), pref(level, value)];
        expect(readBatch(JSON.stringify(calls))).toMatchObject({
          refusal: { code, index: 1, type: "setProjectPref", at: "[1].payload" },
        });
        const r = await server(edit, ask(await look(), calls, { dry_run: dryRun }));
        expect(r.text).toContain(`Refused (${code})`);
      }
    expect(readFileSync(join(dir, "project.json"))).toEqual(before);
  });

  it("marked allowed is written", async () => {
    const done = await server(edit, ask(await look(), [pref("allowed", 4)]));
    expect(done.ok, done.text).toBe(true);
    expect(project().prefs).toEqual({ "kinetic.test.allowed": 4 });
  });
});

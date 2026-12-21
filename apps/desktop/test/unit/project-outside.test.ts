/**
 * Outside edits in main (plan Task 19, spec §4.3): a change to project.json that isn't one of the
 * app's own writes becomes one outside change (its undo `replaceDocument` with the document from
 * before, the values it touched, and a number among the app's writes); an invalid one becomes
 * none. Ours are told from others' by their bytes, under the writes' own lock: never by timing.
 * Runs on the session's seam (issue #129): fake time, a fake watch, a bundler of the test's own.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createOperationContext,
  migrateText,
  type OperationCall,
  rebaseCalls,
  shiftsOf,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_WRITE,
  dropAgentNotes,
  KEPT_NOTES,
  readAgentNotes,
  noteAgentWrite as startNote,
} from "../../src/main/agent-write.js";
import { type FileIo, RENAME_RETRY_MS } from "../../src/main/atomic-file.js";
import { applyCalls as startApply } from "../../src/main/cli-apply.js";
import type { BundleComponents } from "../../src/main/project-folder.js";
import { ProjectSession } from "../../src/main/project-session.js";
import {
  applyProjectBatch,
  forgetProjectBytes,
  type OutsideChange,
  outsideExact,
} from "../../src/main/project-write.js";
import { hashOf, revisionOf, keepRevision as startKeep } from "../../src/main/revisions.js";
import { withWriteLock } from "../../src/main/write-lock.js";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { type FakeTimeIo, fakeTimeIo } from "./helpers/fake-time-io.js";
import { type FakeWatch, fakeWatch } from "./helpers/fake-watch.js";

const fx = (name: string): string => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
const temps: string[] = [];
const sessions: ProjectSession[] = [];
let fw: FakeWatch;
let ft: FakeTimeIo;
/** The io the session and the writes use: `ft.io`, with a test's step run first (`before`). */
let before: Partial<Record<keyof FileIo, (path: string) => void>>;
let io: FileIo;

/**
 * `start`, run to its end on fake time. A write may wait on a timer (a busy file tried again, its
 * turn at the lock) that fires only while a test moves the clock, so a plain `await` of one can
 * hang (#455). Await the names made here; a `start…` is for a write that other work overlaps.
 */
const timed =
  <A extends unknown[], R>(start: (...args: A) => Promise<R>) =>
  (...args: A) =>
    ft.run(start(...args));
const applyCalls = timed(startApply);
const noteAgentWrite = timed(startNote);
const keepRevision = timed(startKeep);

const bundle = vi.fn<BundleComponents>(async () => ({ code: "", files: [], problems: [] }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  fw = fakeWatch();
  ft = fakeTimeIo();
  before = {};
  const hooked = <K extends keyof FileIo>(name: K): FileIo[K] =>
    (async (...args: unknown[]) => {
      before[name]?.(String(args[0]));
      return (ft.io[name] as (...a: unknown[]) => unknown)(...args);
    }) as FileIo[K];
  io = {
    ...ft.io,
    readFile: hooked("readFile"),
    writeFile: hooked("writeFile"),
    rename: hooked("rename"),
  };
  forgetProjectBytes();
});
afterEach(() => {
  for (const s of sessions.splice(0)) s.close();
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.useRealTimers();
});

async function openCopy(beforeOpen?: (dir: string) => Promise<void>) {
  const parent = mkdtempSync(join(tmpdir(), "kinetic-outside-"));
  temps.push(parent);
  const dir = join(parent, "proj");
  cpSync(fx("ok"), dir, { recursive: true });
  const file = join(dir, "project.json");
  // format 2, as the page has it: the document in the undo is the file's own
  const v2 = migrateText(readFileSync(file, "utf8"));
  if ("problem" in v2) throw new Error(v2.problem.message);
  writeFileSync(file, v2.text);
  await beforeOpen?.(dir);
  const got: ProjectPayload[] = [];
  const changes: OutsideChange[] = [];
  const s = await ProjectSession.open(dir, (p) => got.push(p), {
    io,
    watch: fw.watch,
    bundle,
    onOutside: (c) => changes.push(c),
  });
  sessions.push(s);
  return { dir, file, got, changes, s, original: readFileSync(file) };
}

/** Another program saves `text` as editors do (a temp file, then a rename); the watch hears it. */
function saveOutside(dir: string, text: string | Buffer): void {
  writeFileSync(join(dir, "project.json.tmp"), text);
  renameSync(join(dir, "project.json.tmp"), join(dir, "project.json"));
  fw.emit(dir, "project.json");
}

/** The fixture's text with its first clip's size set to `n`. */
const withSize = (text: string, n: number) => text.replace(/"size": \d+/, `"size": ${n}`);
const firstClip = (text: string) =>
  (JSON.parse(text) as { tracks: { clips: { id: string }[] }[] }).tracks[0]?.clips[0]?.id;

async function until(what: string, done: () => boolean, ms = 60_000) {
  if (!(await ft.advanceUntil(done, ms))) throw new Error(`still waiting for ${what}`);
}
const reloads = (got: ProjectPayload[]) => got.filter((p) => p.reason === "reload");
/** A pref write by the app, through main's writer and the session's watch of it. */
const pref = (n: number): OperationCall => ({
  type: "setProjectPref",
  payload: { id: "test.own.n", value: n },
});
const startWrite = (
  s: ProjectSession,
  calls: OperationCall[],
  exact?: { before: string; after: string },
) =>
  applyProjectBatch(s.dir, calls, io, undefined, exact, createOperationContext(), s.writeWatch());

const write = timed(startWrite);

/** An undo or redo through main's writer, as ipc.ts sends one. */
const flip = timed((s: ProjectSession, calls: OperationCall[]) =>
  applyProjectBatch(
    s.dir,
    calls,
    io,
    undefined,
    undefined,
    createOperationContext(),
    s.writeWatch(),
    {
      flip: true,
    },
  ),
);

describe("an undo that finds an outside save (Task 19 fix round 1)", () => {
  it("one that touched what the undo writes refuses it as changed outside, and is told first", async () => {
    const { dir, file, changes, s } = await openCopy();
    const r = await write(s, [pref(1)]);
    if ("problem" in r) throw new Error(r.reason);
    // another program sets the same pref before the page heard of it (no watch event yet)
    const doc = JSON.parse(readFileSync(file, "utf8"));
    doc.prefs["test.own.n"] = 5;
    writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
    const u = await flip(s, r.inverse);
    expect(u).toMatchObject({ problem: { key: "project.write.changedOutside" } });
    expect(changes).toHaveLength(1);
    expect(JSON.parse(readFileSync(file, "utf8")).prefs["test.own.n"]).toBe(5);
    void dir;
  });

  it("one that touched other values lets the undo run", async () => {
    const { file, changes, s, original } = await openCopy();
    const r = await write(s, [pref(1)]);
    if ("problem" in r) throw new Error(r.reason);
    const doc = JSON.parse(readFileSync(file, "utf8"));
    doc.tracks[0].clips[0].props.size = 77;
    writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
    const u = await flip(s, r.inverse);
    expect(u).toMatchObject({ write: expect.any(Number) });
    expect(changes).toHaveLength(1);
    expect(JSON.parse(readFileSync(file, "utf8")).prefs?.["test.own.n"]).toBeUndefined();
    void original;
  });
});

describe("an agent's write from another process (Task 47)", () => {
  it("kinetic apply's write is told as its agent's change, with the batch's label", async () => {
    const { dir, got, changes } = await openCopy();
    const r = await applyCalls(dir, [pref(3)], createOperationContext(), io, undefined, {
      agent: "Claude",
      label: "Make it pop",
    });
    expect(r).toMatchObject({ ok: true, written: true });
    fw.emit(dir, "project.json");
    await until("the reload", () => reloads(got).length === 1);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ by: "agent:Claude", label: "Make it pop" });
  });

  it("kinetic apply's write in a request carries the request to the page", async () => {
    const { dir, got, changes } = await openCopy();
    const r = await applyCalls(dir, [pref(3)], createOperationContext(), io, undefined, {
      agent: "Claude",
      request: "r-1",
      base: await keepRevision(dir, readFileSync(join(dir, "project.json")), io),
    });
    expect(r).toMatchObject({ ok: true, written: true });
    fw.emit(dir, "project.json");
    await until("the reload", () => reloads(got).length === 1);
    expect(changes[0]).toMatchObject({ by: "agent:Claude", request: "r-1" });
  });

  it("without a name it is told as kinetic apply's", async () => {
    const { dir, got, changes } = await openCopy();
    await applyCalls(dir, [pref(4)], createOperationContext(), io);
    fw.emit(dir, "project.json");
    await until("the reload", () => reloads(got).length === 1);
    expect(changes[0]).toMatchObject({ by: "agent:kinetic apply" });
    expect(changes[0]).not.toHaveProperty("label");
  });

  it("a later save by another program is not the agent's, though its note is still there", async () => {
    const { dir, got, changes, original } = await openCopy();
    await applyCalls(dir, [pref(5)], createOperationContext(), io, undefined, { agent: "Claude" });
    fw.emit(dir, "project.json");
    await until("the agent's reload", () => reloads(got).length === 1);
    saveOutside(dir, withSize(readFileSync(join(dir, "project.json"), "utf8"), 222));
    await until("the outside reload", () => reloads(got).length === 2);
    expect(changes.map((c) => c.by ?? "outside")).toEqual(["agent:Claude", "outside"]);
    void original;
  });

  it("the note's request reaches the page with the change; a malformed one is dropped", async () => {
    const { dir, got, changes, original } = await openCopy();
    const next = withSize(original.toString("utf8"), 113);
    await noteAgentWrite(
      dir,
      { before: original, next: Buffer.from(next) },
      "agent:Claude",
      { request: "r-1" },
      io,
    );
    saveOutside(dir, next);
    await until("the reload", () => reloads(got).length === 1);
    expect(changes[0]).toMatchObject({ by: "agent:Claude", request: "r-1" });
    const later = withSize(next, 114);
    await noteAgentWrite(
      dir,
      { before: Buffer.from(next), next: Buffer.from(later) },
      "agent:Claude",
      { request: "../x" },
      io,
    );
    saveOutside(dir, later);
    await until("the second reload", () => reloads(got).length === 2);
    expect(changes[1]).toMatchObject({ by: "agent:Claude" });
    expect(changes[1]).not.toHaveProperty("request");
  });

  it("a note for other bytes, or a broken note, names no agent", async () => {
    const { dir, got, changes, original } = await openCopy();
    await noteAgentWrite(
      dir,
      { before: original, next: Buffer.from("other bytes") },
      "agent:Claude",
      {},
      io,
    );
    saveOutside(dir, withSize(original.toString("utf8"), 111));
    await until("the reload", () => reloads(got).length === 1);
    writeFileSync(join(dir, ".kinetic", "agent-write.json"), "{ nope");
    saveOutside(dir, withSize(original.toString("utf8"), 112));
    await until("the second reload", () => reloads(got).length === 2);
    expect(changes.map((c) => c.by)).toEqual([undefined, undefined]);
  });
});

describe("an agent's write is undone value by value, and follows your later move (#282)", () => {
  const animate = (clip: string): OperationCall[] => [
    { type: "setAnimated", payload: { clip, path: ["transform", "x"], animated: true, frame: 0 } },
    { type: "setKeyframe", payload: { clip, path: ["transform", "x"], frame: 10, value: 9 } },
  ];
  type Doc = { tracks: { clips: { from: number; transform?: { x?: unknown } }[] }[] };
  const clipOf = (file: string) =>
    (JSON.parse(readFileSync(file, "utf8")) as Doc).tracks[0]?.clips[0];

  it("kinetic apply's write: its undo puts back each value, byte for byte while the file is as it left it", async () => {
    const { dir, file, got, changes, s, original } = await openCopy();
    const id = firstClip(original.toString("utf8")) as string;
    const a = await applyCalls(dir, animate(id), createOperationContext(), io, undefined, {
      agent: "Claude",
    });
    expect(a).toMatchObject({ ok: true, written: true });
    fw.emit(dir, "project.json");
    await until("the reload", () => reloads(got).length === 1);
    const c = changes[0] as OutsideChange;
    expect(c.by).toBe("agent:Claude");
    expect(c.inverse.map((x) => x.type)).toEqual(["restoreValues"]);
    const r = await write(s, c.inverse, outsideExact(c));
    expect(r).toMatchObject({ write: 2 });
    expect(readFileSync(file).equals(original)).toBe(true);
  });

  it("after your move, the page's rebased undo takes the animation away and leaves the clip moved", async () => {
    const { dir, file, got, changes, s, original } = await openCopy();
    const id = firstClip(original.toString("utf8")) as string;
    const x = clipOf(file)?.transform?.x;
    const a = await applyCalls(dir, animate(id), createOperationContext(), io, undefined, {
      agent: "Claude",
    });
    expect(a).toMatchObject({ ok: true, written: true });
    fw.emit(dir, "project.json");
    await until("the reload", () => reloads(got).length === 1);
    const c = changes[0] as OutsideChange;
    // you move the clip: the app's own write
    const m = await write(s, [{ type: "moveClip", payload: { clip: id, from: 5 } }]);
    if ("problem" in m) throw new Error(m.reason);
    expect(clipOf(file)?.transform?.x).toEqual({
      keyframes: [
        expect.objectContaining({ frame: 5 }),
        expect.objectContaining({ frame: 15, value: 9 }),
      ],
    });
    // the page's undo of the agent's entry: its calls follow the move (`rebaseCalls`)
    const calls = rebaseCalls(c.inverse, shiftsOf(m.touched));
    if (!calls) throw new Error("the undo can't follow the move");
    const u = await flip(s, calls);
    expect(u).toMatchObject({ write: expect.any(Number) });
    expect(clipOf(file)?.from).toBe(5);
    expect(clipOf(file)?.transform?.x).toEqual(x);
  });
});

describe("an agent's note names only the change it made (Task 47 fix round 1)", () => {
  it("another program's save the watch hadn't told, then the agent's write: all outside", async () => {
    const { dir, got, changes, original } = await openCopy();
    // E saves (no watch event yet), then the agent writes over E's save
    writeFileSync(join(dir, "project.json"), withSize(original.toString("utf8"), 333));
    await applyCalls(dir, [pref(6)], createOperationContext(), io, undefined, { agent: "B" });
    fw.emit(dir, "project.json");
    await until("the reload", () => reloads(got).length === 1);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.by).toBeUndefined();
  });

  it("a note written before the app opened names nothing: the state restored later is another program's", async () => {
    let w = Buffer.alloc(0);
    let x = Buffer.alloc(0);
    // the app is closed: an agent writes W to X
    const { dir, got, changes, s } = await openCopy(async (d) => {
      w = readFileSync(join(d, "project.json"));
      await applyCalls(d, [pref(10)], createOperationContext(), io, undefined, { agent: "A" });
      x = readFileSync(join(d, "project.json"));
    });
    // the app opened at X; the user goes back to W in the app (its own write: no outside change)
    const back = await write(
      s,
      [{ type: "replaceDocument", payload: { doc: JSON.parse(w.toString("utf8")) } }],
      { before: x.toString("utf8"), after: w.toString("utf8") },
    );
    expect(back).toMatchObject({ write: 1 });
    expect(readFileSync(join(dir, "project.json")).equals(w)).toBe(true);
    // then a checkout restores X
    saveOutside(dir, x);
    await until("the reload", () => changes.length === 1);
    expect(changes.map((c) => c.by)).toEqual([undefined]);
    void got;
  });

  it("a note is used once: the same state restored later is another program's", async () => {
    const { dir, got, changes, original } = await openCopy();
    await applyCalls(dir, [pref(9)], createOperationContext(), io, undefined, { agent: "A" });
    const agentBytes = readFileSync(join(dir, "project.json"));
    fw.emit(dir, "project.json");
    await until("the agent's reload", () => reloads(got).length === 1);
    // a checkout puts the file back as it was, then restores the agent's state
    saveOutside(dir, original);
    await until("the second reload", () => reloads(got).length === 2);
    saveOutside(dir, agentBytes);
    await until("the third reload", () => reloads(got).length === 3);
    expect(changes.map((c) => c.by)).toEqual(["agent:A", undefined, undefined]);
  });
});

describe("several agent writes before the app looks (#398)", () => {
  type Opened = Awaited<ReturnType<typeof openCopy>>;
  const agent = async (dir: string, n: number, name: string, request?: string) => {
    const at = join(dir, "project.json");
    const r = await applyCalls(dir, [pref(n)], createOperationContext(), io, undefined, {
      agent: name,
      ...(request ? { request, base: await keepRevision(dir, readFileSync(at), io) } : {}),
    });
    expect(r).toMatchObject({ ok: true, written: true });
    return readFileSync(at);
  };
  const look = async ({ dir, got }: Opened) => {
    const n = reloads(got).length;
    fw.emit(dir, "project.json");
    await until("the reload", () => reloads(got).length > n);
  };
  const whose = (o: Opened) => o.changes.map((c) => [c.by, c.request]);
  const prefOf = (bytes: Buffer) => JSON.parse(bytes.toString("utf8")).prefs?.["test.own.n"];

  it("each is its own change, with its agent and request, chained from the state known", async () => {
    const o = await openCopy();
    const one = await agent(o.dir, 1, "A", "r-1");
    const two = await agent(o.dir, 2, "A", "r-1");
    const three = await agent(o.dir, 3, "B", "r-2");
    await look(o);
    expect(whose(o)).toEqual([
      ["agent:A", "r-1"],
      ["agent:A", "r-1"],
      ["agent:B", "r-2"],
    ]);
    expect(o.changes.map((c) => c.write)).toEqual([1, 2, 3]);
    expect(reloads(o.got)[0]?.writes).toBe(3);
    expect(o.changes.map((c) => c.before)).toEqual([o.original, one, two]);
    expect(o.changes.map((c) => c.after)).toEqual([one, two, three]);
    // B's undone alone is A's last
    const last = o.changes[2] as OutsideChange;
    await write(o.s, last.inverse, outsideExact(last));
    expect(readFileSync(o.file)).toEqual(two);
  });

  it("found by a write of the app's own: told first, and an undo over any of them is refused", async () => {
    const o = await openCopy();
    const own = await write(o.s, [pref(1)]);
    if ("problem" in own) throw new Error(own.reason);
    await agent(o.dir, 2, "A", "r-1");
    const other = { type: "setProjectPref", payload: { id: "test.own.other", value: 1 } };
    expect(
      await applyCalls(o.dir, [other], createOperationContext(), io, undefined, { agent: "B" }),
    ).toMatchObject({ ok: true, written: true });
    // the last of them touched something else: the first one's value still counts
    expect(await flip(o.s, own.inverse)).toMatchObject({
      problem: { key: "project.write.changedOutside" },
    });
    expect(o.changes.map((c) => c.by)).toEqual(["agent:A", "agent:B"]);
    expect(prefOf(readFileSync(o.file))).toBe(2);
  });

  it("a person's save in the middle is not the agent's: one outside edit", async () => {
    const o = await openCopy();
    const one = await agent(o.dir, 1, "A");
    writeFileSync(o.file, withSize(one.toString("utf8"), 333));
    await agent(o.dir, 2, "A");
    await look(o);
    expect(whose(o)).toEqual([[undefined, undefined]]);
    // and the run starts again from there
    await agent(o.dir, 3, "A");
    await agent(o.dir, 4, "B");
    await look(o);
    expect(o.changes.map((c) => c.by)).toEqual([undefined, "agent:A", "agent:B"]);
  });

  it("a person's save after the last write is not the agent's: one outside edit", async () => {
    const o = await openCopy();
    await agent(o.dir, 1, "A");
    const two = await agent(o.dir, 2, "A");
    writeFileSync(o.file, withSize(two.toString("utf8"), 333));
    await look(o);
    expect(whose(o)).toEqual([[undefined, undefined]]);
  });

  it.each(["a missing link", "a pruned revision", "a revision with other bytes"])(
    "%s: one outside edit",
    async (what) => {
      const o = await openCopy();
      const one = await agent(o.dir, 1, "A");
      await agent(o.dir, 2, "A");
      await agent(o.dir, 3, "A");
      const notes = join(o.dir, ".kinetic", "agent-write.json");
      const rev = join(o.dir, ".kinetic", "revisions", `${revisionOf(one)}.json`);
      if (what === "a missing link")
        writeFileSync(
          notes,
          JSON.stringify(
            JSON.parse(readFileSync(notes, "utf8")).filter((_: unknown, i: number) => i !== 1),
          ),
        );
      else if (what === "a pruned revision") rmSync(rev);
      else writeFileSync(rev, withSize(one.toString("utf8"), 999));
      await look(o);
      expect(whose(o)).toEqual([[undefined, undefined]]);
      expect(o.changes[0]?.before).toEqual(o.original);
    },
  );

  it("a link whose write never landed is passed over", async () => {
    const o = await openCopy();
    const never = Buffer.from(withSize(o.original.toString("utf8"), 5));
    await noteAgentWrite(o.dir, { before: o.original, next: never }, "agent:X", {}, io);
    await agent(o.dir, 1, "A");
    await agent(o.dir, 2, "B");
    await look(o);
    expect(o.changes.map((c) => c.by)).toEqual(["agent:A", "agent:B"]);
  });

  it("an old single note still reads, and the next write goes on from it", async () => {
    const o = await openCopy();
    const one = await agent(o.dir, 1, "A");
    const notes = join(o.dir, ".kinetic", "agent-write.json");
    writeFileSync(notes, JSON.stringify(JSON.parse(readFileSync(notes, "utf8"))[0]));
    await look(o);
    expect(o.changes.map((c) => c.by)).toEqual(["agent:A"]);
    expect(o.changes[0]?.after).toEqual(one);
    await agent(o.dir, 2, "B");
    expect(await readAgentNotes(o.dir)).toHaveLength(2);
    await look(o);
    expect(o.changes.map((c) => c.by)).toEqual(["agent:A", "agent:B"]);
  });

  it("keeps the newest notes only, and tells a whole run of them", async () => {
    const o = await openCopy();
    // a run of `count` writes: the last as agents write, the ones before it put there as files
    const run = async (from: number, count: number) => {
      const first = readFileSync(o.file);
      const state = (i: number) =>
        i === 0 ? first : Buffer.from(withSize(first.toString("utf8"), from + i));
      await keepRevision(o.dir, first, io);
      const notes = Array.from({ length: count - 1 }, (_, i) => {
        const after = state(i + 1);
        const rev = `${revisionOf(after)}.json`;
        writeFileSync(join(o.dir, ".kinetic", "revisions", rev), after);
        return {
          id: `${from}-${i}`,
          before: hashOf(state(i)),
          after: hashOf(after),
          by: "agent:A",
        };
      });
      writeFileSync(join(o.dir, ".kinetic", "agent-write.json"), JSON.stringify(notes));
      const w = { before: state(count - 1), next: state(count) };
      await noteAgentWrite(o.dir, w, "agent:A", {}, io);
      writeFileSync(o.file, w.next);
    };
    await run(1000, KEPT_NOTES + 1);
    expect(await readAgentNotes(o.dir)).toHaveLength(KEPT_NOTES);
    await look(o); // one more than is kept: its first note is gone
    expect(o.changes.map((c) => c.by)).toEqual([undefined]);
    await run(2000, KEPT_NOTES);
    await look(o);
    expect(o.changes.slice(1).map((c) => c.by)).toEqual(Array(KEPT_NOTES).fill("agent:A"));
  });

  it("no link is told twice: a state of the run restored later is another program's", async () => {
    const o = await openCopy();
    const one = await agent(o.dir, 1, "A");
    const two = await agent(o.dir, 2, "B");
    await look(o);
    for (const bytes of [o.original, one, two]) {
      saveOutside(o.dir, bytes);
      await until("the save told", () => o.changes.at(-1)?.after.equals(bytes) === true);
    }
    expect(o.changes.map((c) => c.by)).toEqual([
      "agent:A",
      "agent:B",
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("a write taken back before the app looked is told by no later look", async () => {
    const o = await openCopy();
    const one = await agent(o.dir, 1, "A");
    writeFileSync(o.file, o.original);
    await look(o);
    expect(o.changes).toEqual([]);
    saveOutside(o.dir, one);
    await until("the save told", () => o.changes.length === 1);
    expect(o.changes[0]?.by).toBeUndefined();
  });

  it("nor after the app opens the project again", async () => {
    const o = await openCopy();
    await agent(o.dir, 1, "A");
    const two = await agent(o.dir, 2, "B");
    await look(o);
    o.s.close();
    writeFileSync(o.file, o.original);
    const changes: OutsideChange[] = [];
    const got: ProjectPayload[] = [];
    const s = await ProjectSession.open(o.dir, (p) => got.push(p), {
      io,
      watch: fw.watch,
      bundle,
      onOutside: (c) => changes.push(c),
    });
    sessions.push(s);
    saveOutside(o.dir, two);
    await until("the save told", () => changes.length === 1);
    expect(changes[0]?.by).toBeUndefined();
  });

  it("a run back through the state known tells only what came after it", async () => {
    const o = await openCopy();
    const one = await agent(o.dir, 1, "A");
    await noteAgentWrite(o.dir, { before: one, next: o.original }, "agent:B", {}, io);
    writeFileSync(o.file, o.original);
    await agent(o.dir, 2, "C");
    await look(o);
    expect(o.changes.map((c) => c.by)).toEqual(["agent:C"]);
  });

  it("an agent's write that waits to try a busy file again ends on fake time (#455)", async () => {
    const o = await openCopy();
    let busy = 1;
    before.rename = (path) => {
      if (path.includes("agent-write") && busy-- > 0)
        throw Object.assign(new Error("busy"), { code: "EPERM" });
    };
    await agent(o.dir, 1, "A");
    expect(busy).toBeLessThan(0); // it was tried again
    await look(o);
    expect(o.changes.map((c) => c.by)).toEqual(["agent:A"]);
  });

  it("a write whose revisions can't be kept still has its name", async () => {
    const o = await openCopy();
    before.writeFile = (path) => {
      if (path.includes("revisions")) throw new Error("full");
    };
    await agent(o.dir, 1, "A");
    await look(o);
    expect(o.changes.map((c) => c.by)).toEqual(["agent:A"]);
  });

  it.each(["folder", "link"])(
    "does not attribute edits from a %s in place of the notes",
    async (kind) => {
      const o = await openCopy();
      const file = join(o.dir, ".kinetic", AGENT_WRITE);
      const other = join(o.dir, "other");
      mkdirSync(join(o.dir, ".kinetic"), { recursive: true });
      if (kind === "folder") mkdirSync(file);
      else {
        mkdirSync(other);
        symlinkSync(other, file, "junction");
      }
      const readFile = vi.fn(io.readFile);
      expect(await readAgentNotes(o.dir, { ...io, readFile })).toEqual([]);
      expect(readFile).not.toHaveBeenCalled();
    },
  );

  it("an unreadable note file keeps the unseen writes when adding or dropping a note (#428)", async () => {
    const o = await openCopy();
    await agent(o.dir, 1, "A");
    const notes = join(o.dir, ".kinetic", AGENT_WRITE);
    const beforeFailure = readFileSync(notes);
    const ids = (await readAgentNotes(o.dir)).map((n) => n.id);
    before.readFile = (path) => {
      if (path === notes) throw Object.assign(new Error("too many files"), { code: "EMFILE" });
    };
    expect(await readAgentNotes(o.dir, io)).toEqual([]); // observation remains best effort
    await agent(o.dir, 2, "B");
    expect(readFileSync(notes)).toEqual(beforeFailure);
    await expect(
      ft.run(withWriteLock(o.dir, () => dropAgentNotes(o.dir, ids, io), { io })),
    ).rejects.toMatchObject({ code: "EMFILE" });
    expect(readFileSync(notes)).toEqual(beforeFailure);
    before = {};
    await look(o);
    expect(whose(o)).toEqual([[undefined, undefined]]); // B's name is missing
  });

  it.each([
    { step: "readFile", code: undefined },
    { step: "readFile", code: "EIO" },
    { step: "writeFile", code: "EMFILE" },
    { step: "writeFile", code: "EBUSY" },
    { step: "rename", code: "EAGAIN" },
  ] as const)(
    "a person saving the same bytes after a failed write stays outside (cleanup $step, $code, #428)",
    async ({ step, code }) => {
      const o = await openCopy();
      const one = await agent(o.dir, 1, "A");
      await look(o);
      const next = Buffer.from(one.toString("utf8").replace('"test.own.n": 1', '"test.own.n": 2'));
      expect(prefOf(next)).toBe(2);
      let attempts = 0;
      before.rename = (path) => {
        if (!path.includes("project.json")) return;
        before[step] = (file) => {
          if (file.includes(AGENT_WRITE) && ++attempts === 1 && code)
            throw Object.assign(new Error("transient failure"), { code });
        };
        throw Object.assign(new Error("full"), { code: "ENOSPC" });
      };
      expect(
        await applyCalls(o.dir, [pref(2)], createOperationContext(), io, undefined, { agent: "B" }),
      ).toMatchObject({ ok: false, refusal: { code: "project.write.diskFull" } });
      before = {};
      saveOutside(o.dir, next);
      await until("the save told", () => o.changes.length === 2);
      expect(o.changes[1]?.by).toBeUndefined();
      // A real scanner can also hold a later read or rename for a moment.
      expect(attempts).toBeGreaterThanOrEqual(code ? 2 : 1);
      expect((await readAgentNotes(o.dir)).map((n) => n.by)).toEqual(["agent:A"]);
    },
  );

  it.each(["readFile", "rename"] as const)(
    "a persistently busy %s gets only one scanner retry budget (#428)",
    async (step) => {
      const o = await openCopy();
      await agent(o.dir, 1, "A");
      const ids = (await readAgentNotes(o.dir)).map((n) => n.id);
      let tries = 0;
      before[step] = (path) => {
        if (!path.includes(AGENT_WRITE)) return;
        ++tries;
        throw Object.assign(new Error("busy"), { code: "EBUSY" });
      };
      await expect(
        ft.run(withWriteLock(o.dir, () => dropAgentNotes(o.dir, ids, io), { io })),
      ).rejects.toMatchObject({ code: "EBUSY" });
      expect(tries).toBe(RENAME_RETRY_MS.length + 1);
    },
  );

  it("after a busy read clears, a failed rename retries from the current notes (#428)", async () => {
    const o = await openCopy();
    await agent(o.dir, 1, "A");
    const ids = (await readAgentNotes(o.dir)).map((n) => n.id);
    await agent(o.dir, 2, "B");
    const notes = join(o.dir, ".kinetic", AGENT_WRITE);
    before.readFile = (path) => {
      if (path !== notes) return;
      delete before.readFile;
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    };
    before.rename = (path) => {
      if (!path.includes(AGENT_WRITE)) return;
      before = {};
      writeFileSync(notes, readFileSync(notes, "utf8").replace("agent:B", "agent:C"));
      throw Object.assign(new Error("unavailable"), { code: "EIO" });
    };
    await ft.run(withWriteLock(o.dir, () => dropAgentNotes(o.dir, ids, io), { io }));
    expect((await readAgentNotes(o.dir)).map((n) => n.by)).toEqual(["agent:C"]);
  });

  it("cleanup never replaces an unparseable file with an earlier list (#428)", async () => {
    const o = await openCopy();
    await agent(o.dir, 1, "A");
    const ids = (await readAgentNotes(o.dir)).map((n) => n.id);
    const notes = join(o.dir, ".kinetic", AGENT_WRITE);
    before.writeFile = (path) => {
      if (!path.includes(AGENT_WRITE)) return;
      before = {};
      writeFileSync(notes, "[{");
      throw Object.assign(new Error("unavailable"), { code: "EIO" });
    };
    await expect(
      ft.run(withWriteLock(o.dir, () => dropAgentNotes(o.dir, ids, io), { io })),
    ).rejects.toThrow(SyntaxError);
    expect(readFileSync(notes, "utf8")).toBe("[{");
  });

  it("a write tried again after another save leaves the note of the try that landed only", async () => {
    const o = await openCopy();
    const other = withSize(o.original.toString("utf8"), 321);
    let tries = 0;
    before.writeFile = (path) => {
      // another program saves once the first try's note is there
      if (path.includes("project.json") && !path.includes(".kinetic") && ++tries === 1)
        writeFileSync(o.file, other);
    };
    await agent(o.dir, 1, "A");
    const notes = await readAgentNotes(o.dir);
    expect(notes.map((n) => n.before)).toEqual([hashOf(Buffer.from(other))]);
  });

  it("a retry that cannot leave its own note never keeps the failed try's note (#428)", async () => {
    const o = await openCopy();
    let tries = 0;
    before.writeFile = (path) => {
      if (path.includes("project.json") && !path.includes(".kinetic") && ++tries === 1)
        writeFileSync(o.file, withSize(o.original.toString("utf8"), 321));
    };
    before.rename = (path) => {
      if (tries > 0 && path.includes(AGENT_WRITE) && JSON.parse(readFileSync(path, "utf8")).length)
        throw new Error("no room for the retry's note");
    };
    await agent(o.dir, 1, "A");
    expect(tries).toBe(2);
    expect(await readAgentNotes(o.dir)).toEqual([]);
  });

  /** Another process that holds the write lock and never lets go, its clock run on fast. */
  const heldElsewhere = (dir: string) => {
    const lock = join(dir, ".kinetic", "write.lock");
    const token = "0123456789abcdef";
    mkdirSync(lock);
    writeFileSync(join(lock, `${token}.json`), JSON.stringify({ pid: process.ppid, token }));
    return () => rmSync(lock, { recursive: true });
  };

  it("Ctrl+C during a failed write drops its note under the original lock before another writer enters (#428)", async () => {
    const o = await openCopy();
    const stop = new AbortController();
    const lock = join(o.dir, ".kinetic", "write.lock");
    const owners: string[][] = [];
    before.rename = (path) => {
      if (path.includes(AGENT_WRITE)) owners.push(readdirSync(lock));
      if (path.includes("project.json") && !path.includes(".kinetic")) {
        stop.abort();
        throw Object.assign(new Error("full"), { code: "ENOSPC" });
      }
    };
    let release: (() => void) | undefined;
    io.rmdir = async (path) => {
      await ft.io.rmdir(path);
      if (path === lock && !release) release = heldElsewhere(o.dir);
    };
    let done = false;
    const run = startApply(o.dir, [pref(1)], createOperationContext(), io, stop.signal).finally(
      () => (done = true),
    );
    const finished = await ft.advanceUntil(() => done, 1000);
    release?.();
    expect(await ft.run(run)).toMatchObject({
      ok: false,
      refusal: { code: "project.write.diskFull" },
    });
    expect(finished).toBe(true);
    expect(owners).toHaveLength(2);
    expect(owners[1]).toEqual(owners[0]);
    expect(await readAgentNotes(o.dir)).toEqual([]);
  });

  it("a lock another process never lets go: the look goes on with what it read", async () => {
    const o = await openCopy();
    const one = await agent(o.dir, 1, "A");
    const two = Buffer.from(withSize(one.toString("utf8"), 444));
    await noteAgentWrite(o.dir, { before: one, next: two }, "agent:B", {}, io);
    heldElsewhere(o.dir);
    let t = performance.now();
    const clock = vi.spyOn(performance, "now").mockImplementation(() => {
      t += 1000;
      return t;
    });
    try {
      await look(o);
    } finally {
      clock.mockRestore();
    }
    expect(reloads(o.got)[0]?.load).not.toBeNull();
    expect(o.changes.map((c) => c.by)).toEqual(["agent:A"]);
  });

  it("a close ends the wait for that lock, and is done once the reload is (#283)", async () => {
    const o = await openCopy();
    const two = Buffer.from(withSize(o.original.toString("utf8"), 444));
    await noteAgentWrite(o.dir, { before: o.original, next: two }, "agent:B", {}, io);
    heldElsewhere(o.dir);
    fw.emit(o.dir, "project.json");
    await ft.advance(500);
    o.s.close();
    let done = false;
    void o.s.whenRead().then(() => (done = true));
    await ft.advance(100); // a poll of the lock, never its ten seconds
    expect(done).toBe(true);
    expect(reloads(o.got)).toEqual([]);
  });

  it("a close waits for a reload that holds the lock, so none is left in a moved folder (#283)", async () => {
    const inLock = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const locked = (dir: string) => readdirSync(join(dir, ".kinetic")).includes("write.lock");
    const { readFile } = io;
    io.readFile = async (path) => {
      if (path === join(o.dir, "project.json") && locked(o.dir)) {
        inLock.resolve();
        await release.promise;
      }
      return readFile(path);
    };
    const o = await openCopy();
    const two = Buffer.from(withSize(o.original.toString("utf8"), 444));
    await noteAgentWrite(o.dir, { before: o.original, next: two }, "agent:B", {}, io);
    fw.emit(o.dir, "project.json");
    await ft.advance(500);
    await inLock.promise;
    o.s.close();
    let done = false;
    const read = o.s.whenRead().then(() => (done = true));
    await ft.advance(500);
    expect(done).toBe(false);
    release.resolve();
    await read;
    expect(locked(o.dir)).toBe(false);
  });

  it("a closed project is not built once its reload has read it (#283)", async () => {
    const held = Promise.withResolvers<void>();
    const reading = Promise.withResolvers<void>();
    const { readFile } = io;
    let hold = false;
    io.readFile = async (path) => {
      if (hold && path.endsWith("project.json")) {
        reading.resolve();
        await held.promise;
      }
      return readFile(path);
    };
    const o = await openCopy();
    hold = true;
    bundle.mockClear();
    fw.emit(o.dir, "components/Title.ts");
    await ft.advance(500);
    await reading.promise;
    o.s.close();
    held.resolve();
    await o.s.whenRead();
    expect(bundle).not.toHaveBeenCalled();
  });

  it("a save during a reload doesn't make a close answer before that reload ends (#283)", async () => {
    const o = await openCopy();
    const building = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    bundle.mockImplementationOnce(async () => {
      building.resolve();
      await held.promise;
      return { code: "", files: [], problems: [] };
    });
    saveOutside(o.dir, withSize(o.original.toString("utf8"), 444));
    await ft.advance(500);
    await building.promise;
    fw.emit(o.dir, "project.json"); // its own timer fires while the first reload runs
    await ft.advance(500);
    o.s.close();
    let done = false;
    const read = o.s.whenRead().then(() => (done = true));
    await ft.advance(500);
    expect(done).toBe(false);
    held.resolve();
    await read;
  });

  it("a component's reload doesn't wait for that lock, and the write is named after", async () => {
    const o = await openCopy();
    const two = Buffer.from(withSize(o.original.toString("utf8"), 444));
    await noteAgentWrite(o.dir, { before: o.original, next: two }, "agent:B", {}, io);
    const letGo = heldElsewhere(o.dir);
    fw.emit(o.dir, "components/Own.tsx");
    await ft.advance(500);
    expect(reloads(o.got).map((p) => p.changed)).toEqual([["components/Own.tsx"]]);
    letGo();
    saveOutside(o.dir, two);
    await until("the write told", () => o.changes.length === 1);
    expect(o.changes[0]?.by).toBe("agent:B");
  });

  it("a component reload waits for the pending agent when project.json also changed (#428)", async () => {
    const o = await openCopy();
    const other = Buffer.from(withSize(o.original.toString("utf8"), 222));
    const two = Buffer.from(withSize(other.toString("utf8"), 444));
    writeFileSync(o.file, other); // the watcher only heard the component
    await noteAgentWrite(o.dir, { before: other, next: two }, "agent:B", {}, io);
    const letGo = heldElsewhere(o.dir);
    fw.emit(o.dir, "components/Own.tsx");
    await ft.advance(500);
    expect(reloads(o.got)).toEqual([]);
    writeFileSync(o.file, two);
    letGo();
    await until("component reload", () => reloads(o.got).length === 1);
    expect(whose(o)).toEqual([[undefined, undefined]]);
    expect(o.changes[0]?.after).toEqual(two);
  });

  it("a look between an agent's note and its rename still names that write after", async () => {
    const o = await openCopy();
    const one = await agent(o.dir, 1, "A");
    const two = Buffer.from(withSize(one.toString("utf8"), 444));
    // another process, under the write lock: its note is there, its rename not yet
    let noted = () => {};
    let land = () => {};
    const there = new Promise<void>((r) => {
      noted = r;
    });
    const landing = new Promise<void>((r) => {
      land = r;
    });
    const b = withWriteLock(
      o.dir,
      async () => {
        await startNote(o.dir, { before: one, next: two }, "agent:B", {}, io);
        noted();
        await landing;
        saveOutside(o.dir, two);
      },
      { io },
    );
    await ft.run(there);
    fw.emit(o.dir, "project.json");
    await ft.advance(500);
    expect(o.changes).toEqual([]); // it waits for that write to end
    land();
    await ft.run(b);
    await until("both told", () => o.changes.length === 2);
    expect(o.changes.map((c) => c.by)).toEqual(["agent:A", "agent:B"]);
    expect(readdirSync(join(o.dir, ".kinetic"))).not.toContain("write.lock");
  });
});

describe("outside edits", () => {
  it("a valid outside save → one outside change: the document before as its undo, the values it touched, numbered", async () => {
    const { dir, got, changes, original } = await openCopy();
    const next = withSize(original.toString("utf8"), 321);
    saveOutside(dir, next);
    await until("the reload", () => reloads(got).length === 1);
    expect(changes).toHaveLength(1);
    const c = changes[0] as OutsideChange;
    expect(c.write).toBe(1);
    expect(reloads(got)[0]?.writes).toBe(1);
    expect(c.before.equals(original)).toBe(true);
    expect(c.after.toString("utf8")).toBe(next);
    expect(c.inverse).toEqual([
      { type: "replaceDocument", payload: { doc: JSON.parse(original.toString("utf8")) } },
    ]);
    expect(c.touched).toEqual([{ clip: firstClip(next), path: ["props", "size"] }]);
  });

  it("its undo writes the bytes from before exactly while the file is as the edit left it, and is no outside change", async () => {
    const { dir, file, got, changes, s, original } = await openCopy();
    saveOutside(dir, withSize(original.toString("utf8"), 321));
    await until("the outside change", () => changes.length === 1);
    const c = changes[0] as OutsideChange;
    const r = await write(s, c.inverse, outsideExact(c));
    expect(r).toMatchObject({ write: 2 });
    expect(readFileSync(file).equals(original)).toBe(true);
    fw.emit(dir, "project.json");
    await until("the reload after the undo", () => reloads(got).some((p) => p.writes === 2));
    expect(changes).toHaveLength(1);
  });

  it("an invalid save: the reload reports it and there is no change; the next valid one goes back to the last good bytes", async () => {
    const { dir, got, changes, original } = await openCopy();
    const text = original.toString("utf8");
    saveOutside(dir, text.slice(0, 40));
    await until("the broken reload", () => reloads(got).length === 1);
    expect(reloads(got)[0]?.load).toBeNull();
    expect(changes).toEqual([]);
    saveOutside(dir, withSize(text, 9));
    await until("the good reload", () => reloads(got).length === 2);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.before.equals(original)).toBe(true);
  });

  /** Another program holds project.json: the next `times` reads of it fail. */
  const heldFor = (times: number) => {
    before.readFile = (path) => {
      if (path.endsWith("project.json") && times-- > 0)
        throw Object.assign(new Error("busy"), { code: "EBUSY" });
    };
  };

  it("a save whose first read fails, held by another program, is still told (#456)", async () => {
    const { dir, changes, original } = await openCopy();
    const next = Buffer.from(withSize(original.toString("utf8"), 321));
    heldFor(1);
    saveOutside(dir, next);
    await until("the save told", () => changes.length === 1);
    expect(changes[0]?.after).toEqual(next);
  });

  it("while a save stays held, the app's next write never replaces it, and tells it once it can", async () => {
    const { dir, file, got, changes, s, original } = await openCopy();
    const next = Buffer.from(withSize(original.toString("utf8"), 321));
    heldFor(Number.POSITIVE_INFINITY);
    saveOutside(dir, next);
    await until("the reload", () => reloads(got).length === 1);
    expect(reloads(got)[0]?.problems.map((p) => p.message)).toEqual([
      "Couldn't read project.json.",
    ]);
    expect(await write(s, [pref(1)])).toHaveProperty("problem");
    expect(readFileSync(file)).toEqual(next);
    expect(changes).toEqual([]);

    before = {};
    expect(await write(s, [pref(1)])).toMatchObject({ write: 2 });
    expect(changes.map((c) => c.after)).toEqual([next]);
    const doc = JSON.parse(readFileSync(file, "utf8"));
    expect(doc.prefs).toEqual({ "test.own.n": 1 });
    expect(doc.tracks[0].clips[0].props.size).toBe(321);
  });

  it("a save that changes only spacing is no change", async () => {
    const { dir, got, changes, original } = await openCopy();
    saveOutside(dir, JSON.stringify(JSON.parse(original.toString("utf8"))));
    await until("the reload", () => reloads(got).length === 1);
    expect(changes).toEqual([]);
  });

  it("own write never becomes an outside entry under load: the watch hears every step of every write", async () => {
    const { dir, file, got, changes, s } = await openCopy();
    // each step of a write is heard as a change of project.json, and its reload is due at once:
    // a reload's read lands between any two steps of the writes, as on a loaded machine
    for (const step of ["readFile", "writeFile", "rename"] as const)
      before[step] = (path) => {
        if (path.startsWith(dir)) fw.emit(dir, "project.json");
      };
    const answers = Array.from({ length: 20 }, (_, i) => startWrite(s, [pref(i)]));
    let done = 0;
    for (const a of answers) void a.then(() => done++);
    await until("every write", () => done === answers.length);
    before = {};
    fw.emit(dir, "project.json");
    await until("the reload after the last write", () =>
      reloads(got).some((p) => p.writes === answers.length),
    );
    expect(changes).toEqual([]);
    expect((await Promise.all(answers)).map((r) => ("write" in r ? r.write : r))).toEqual(
      answers.map((_, i) => i + 1),
    );
    expect(JSON.parse(readFileSync(file, "utf8")).prefs).toEqual({ "test.own.n": 19 });
  });

  it("an outside save between a write's read and its rename: the write runs again on it, after the outside change", async () => {
    const { dir, file, changes, s, original } = await openCopy();
    let once = false;
    before.writeFile = () => {
      if (once) return;
      once = true;
      saveOutside(dir, withSize(original.toString("utf8"), 77));
    };
    const r = await write(s, [pref(1)]);
    expect(r).toMatchObject({ write: 2 });
    expect(changes.map((c) => c.write)).toEqual([1]);
    const doc = JSON.parse(readFileSync(file, "utf8"));
    expect(doc.prefs).toEqual({ "test.own.n": 1 });
    expect(doc.tracks[0].clips[0].props.size).toBe(77);
  });

  it("outside saves landing as a reload reads are told once each, in order, chained", async () => {
    const { dir, changes, original } = await openCopy();
    const text = original.toString("utf8");
    const last = withSize(text, 3);
    // the next save lands as the reload of the one before reads project.json
    let next = 2;
    before.readFile = (path) => {
      if (path.endsWith("project.json") && next <= 3) saveOutside(dir, withSize(text, next++));
    };
    saveOutside(dir, withSize(text, 1));
    await until("the last save told", () => changes.at(-1)?.after.toString("utf8") === last);
    expect(changes.map((c) => c.write)).toEqual(changes.map((_, i) => i + 1));
    expect(changes[0]?.before.equals(original)).toBe(true);
    for (let i = 1; i < changes.length; i++)
      expect(changes[i]?.before.equals(changes[i - 1]?.after as Buffer)).toBe(true);
  });
});

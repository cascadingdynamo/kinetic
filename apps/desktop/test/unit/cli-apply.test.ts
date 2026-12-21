/**
 * `kinetic apply` (plan Task 22): a batch file is read into calls, checked (known, public, the
 * right shape) and written through the app's own write path, all or nothing. Every refusal names
 * the call's index, its type, where in the batch file, and what would be accepted; nothing is
 * written then. Each test works in its own temp folder.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { BUILTIN_COMPONENTS, quoted, say } from "@kinetic/engine";
import {
  applyBatch,
  type ChangeResult,
  CURRENT_SCHEMA_VERSION,
  createOperationContext,
  exampleProject,
  getOperation,
  migrateText,
  publicOperationTypes,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readRequest, recordRequest, stageRequestStep } from "../../src/main/agent-requests.js";
import { AGENT_WRITE, readAgentNotes } from "../../src/main/agent-write.js";
import { type FileIo, REAL_IO } from "../../src/main/atomic-file.js";
import { applyCalls, formatApplied, formatRefusal, readBatch } from "../../src/main/cli-apply.js";
import {
  KEPT_REVISIONS,
  keepRevision,
  newReadId,
  parseBase,
  readRevision,
  revisionOf,
} from "../../src/main/revisions.js";
import { projectPrefProblem } from "../../src/main/settings.js";
import { withWriteLock } from "../../src/main/write-lock.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let dir: string;
const file = () => join(dir, "project.json");
const ctx = () => createOperationContext(BUILTIN_COMPONENTS);
const TEXT = `${JSON.stringify(exampleProject(), null, 2)}\n`;

beforeEach(() => {
  dir = realTempDir("kinetic-cli-apply-");
  writeFileSync(file(), TEXT);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("readBatch", () => {
  it("reads a JSON list of calls", () => {
    expect(readBatch('[{"type":"removeClip","payload":{"clip":"box"}}]')).toEqual({
      calls: [{ type: "removeClip", payload: { clip: "box" } }],
    });
  });

  it("refuses a file that is not JSON, or not a list, with the shape that is accepted", () => {
    const bad = readBatch("{ nope");
    expect(bad).toMatchObject({ refusal: { index: null, type: null } });
    if (!("refusal" in bad)) throw new Error("accepted");
    expect(bad.refusal.message).toMatch(/^The batch file is not valid JSON/);
    expect(bad.refusal.accepted).toEqual([
      { type: "moveClip", payload: { clip: "box", from: 150 } },
    ]);
    expect(readBatch('{"type":"removeClip"}')).toMatchObject({
      refusal: { message: expect.stringMatching(/must be a JSON list of calls/) },
    });
    expect(readBatch("[]")).toMatchObject({
      refusal: { code: "batch.empty", message: expect.stringMatching(/has no calls/) },
    });
  });

  it("refuses an unknown type naming the call and the public operations", () => {
    const r = readBatch(
      '[{"type":"removeClip","payload":{"clip":"box"}},{"type":"deleteClip","payload":{}}]',
    );
    expect(r).toMatchObject({
      refusal: {
        index: 1,
        type: "deleteClip",
        at: "[1].type",
        code: "operation.unknown",
        message: expect.stringMatching(
          /^There is no operation "deleteClip"\. Use one of: setProjectPref, addClip, /,
        ),
      },
    });
  });

  it("refuses an internal operation with a clear message", () => {
    const r = readBatch('[{"type":"replaceDocument","payload":{"doc":{}}}]');
    expect(r).toMatchObject({
      refusal: {
        index: 0,
        type: "replaceDocument",
        at: "[0].type",
        code: "operation.internal",
        message: expect.stringMatching(
          /^"replaceDocument" is internal to Kinetic \(its own undo steps and outside edits\): an agent can't run it\./,
        ),
      },
    });
  });

  it("refuses undo-only members on every operation", () => {
    for (const type of publicOperationTypes()) {
      const example = getOperation(type)?.about?.example as Record<string, unknown>;
      for (const [field, value] of [
        ["after", null],
        ["before", "c1"],
        ["keepList", true],
        ["places", [{ track: "main" }]],
        ["repairIndex", 0],
      ] as const) {
        const r = readBatch(JSON.stringify([{ type, payload: { ...example, [field]: value } }]));
        expect(r, `${type}.${field}`).toMatchObject({
          refusal: { code: `${type}.badPayload`, field },
        });
      }
    }
  });

  it("refuses a payload of the wrong shape at its path, with the operation's example", () => {
    const r = readBatch('[{"type":"moveClip","payload":{"clip":"box","from":"soon"}}]');
    expect(r).toEqual({
      refusal: {
        index: 0,
        type: "moveClip",
        at: "[0].payload.from",
        code: "moveClip.badPayload",
        message: say`from must be a whole number of frames (0 or more)`,
        field: "from",
        accepted: { type: "moveClip", payload: { clip: "box", from: 150 } },
      },
      total: 1,
    });
  });

  it("a refusal says how many calls the batch has, for its 'Change 2 of 3'", () => {
    const r = readBatch(
      '[{"type":"removeClip","payload":{"clip":"box"}},{"type":"moveClip","payload":{"from":1}},{}]',
    );
    expect(r).toMatchObject({ refusal: { index: 1 }, total: 3 });
    expect(readBatch("{ nope")).toMatchObject({ total: 0 });
  });

  it("refuses a call with no payload object", () => {
    expect(readBatch('[{"type":"removeClip"}]')).toMatchObject({
      refusal: { index: 0, type: "removeClip", at: "[0].payload" },
    });
  });

  it("checks a restorePref undo of a core project setting as a set one (#261)", () => {
    const bad = { id: "kinetic.project.snapshotsKept", value: "lots", index: 0 };
    expect(projectPrefProblem({ type: "restorePref", payload: bad })).toEqual(
      projectPrefProblem({ type: "setProjectPref", payload: { id: bad.id, value: bad.value } }),
    );
    expect(projectPrefProblem({ type: "restorePref", payload: bad })).not.toBeNull();
  });

  it("refuses a core project setting with a bad value, as the app does", () => {
    expect(
      readBatch(
        '[{"type":"setProjectPref","payload":{"id":"kinetic.project.snapshotsKept","value":"lots"}}]',
      ),
    ).toMatchObject({ refusal: { index: 0, type: "setProjectPref", at: "[0].payload" } });
  });
});

describe("readBatch: the labelled envelope (Task 47)", () => {
  it("takes { label, calls } as well as a bare list", () => {
    expect(
      readBatch('{"label":"Make it pop","calls":[{"type":"removeClip","payload":{"clip":"box"}}]}'),
    ).toEqual({
      label: "Make it pop",
      calls: [{ type: "removeClip", payload: { clip: "box" } }],
    });
    expect(readBatch('{"calls":[{"type":"removeClip","payload":{"clip":"box"}}]}')).toEqual({
      calls: [{ type: "removeClip", payload: { clip: "box" } }],
    });
  });

  it("refuses an envelope without calls, or with a label that isn't text", () => {
    expect(readBatch('{"label":"x"}')).toMatchObject({
      refusal: { code: "batch.notList", at: ".calls" },
    });
    expect(readBatch('{"label":5,"calls":[]}')).toMatchObject({
      refusal: { code: "batch.badLabel", at: ".label" },
    });
  });

  it("a call in an envelope is named at its place under calls", () => {
    expect(
      readBatch('{"calls":[{"type":"moveClip","payload":{"clip":"box","from":"x"}}]}'),
    ).toMatchObject({
      refusal: { index: 0, at: ".calls[0].payload.from" },
    });
  });
});

describe("applyCalls", () => {
  it("refuses a batch nested far too deep plainly, writing nothing (#263)", async () => {
    const n = 100_000;
    const deep = `${"[".repeat(n)}${"]".repeat(n)}`;
    expect(
      readBatch(`[{"type":"setProjectPref","payload":{"id":"acme.a.b","value":${deep}}}]`),
    ).toMatchObject({
      refusal: {
        index: 0,
        message: expect.stringMatching(/^acme\.a\.b: the value is nested too deep/),
      },
    });
    const batch = readBatch(
      `[{"type":"setProp","payload":{"clip":"box","path":["props","x"],"value":${deep}}}]`,
    );
    if (!("calls" in batch)) throw new Error(batch.refusal.message);
    const r = await applyCalls(dir, batch.calls, ctx());
    expect(r).toMatchObject({
      ok: false,
      refusal: {
        code: "setProp.tooDeep",
        message: expect.stringMatching(/^The payload is nested too deep/),
      },
    });
    expect(readFileSync(file(), "utf8")).toBe(TEXT);
  });

  it("gives the ChangeResult of the write: what changed, what it made, how to check it", async () => {
    const r = await applyCalls(
      dir,
      [
        { type: "moveClip", payload: { clip: "box", from: 200 } },
        {
          type: "addClip",
          payload: {
            track: "main",
            clip: { component: "Rect", from: 100, duration: 10, props: {} },
          },
        },
      ],
      ctx(),
    );
    if (!r.ok) throw new Error(r.refusal.message);
    expect(r.result).toMatchObject({
      applied: 2,
      changed: [{ id: "box", name: "box" }],
      created: [{ id: expect.stringMatching(/^c_/), name: expect.any(String) }],
      verify: {
        kind: "frames",
        ranges: [
          { from: 100, to: 109 },
          { from: 120, to: 179 },
          { from: 200, to: 259 },
        ],
      },
      warnings: [],
    });
    const doc = JSON.parse(readFileSync(file(), "utf8"));
    expect(doc.tracks[1].clips.map((c: { id: string }) => c.id)).toContain(r.result.created[0]?.id);
  });

  it("--dry-run works the change out and writes nothing: no file, no snapshot, no lock, no note", async () => {
    const r = await applyCalls(
      dir,
      [{ type: "moveClip", payload: { clip: "box", from: 200 } }],
      ctx(),
      {},
      undefined,
      { dryRun: true },
    );
    expect(r).toMatchObject({
      ok: true,
      written: false,
      dryRun: true,
      wouldWrite: true,
      result: { applied: 1, changed: [{ id: "box", name: "box" }], verify: { kind: "frames" } },
    });
    expect(readFileSync(file(), "utf8")).toBe(TEXT);
    expect(readdirSync(dir)).toEqual(["project.json"]);
  });

  it("a call whose undo is impossible is named, with its code and what to do", async () => {
    writeFileSync(
      file(),
      `${JSON.stringify({ ...exampleProject(), prefs: { "test.prefs.big": 0 } }, null, 2).replace('"test.prefs.big": 0', '"test.prefs.big": 1e400')}\n`,
    );
    const r = await applyCalls(
      dir,
      [
        { type: "moveClip", payload: { clip: "box", from: 200 } },
        { type: "setProjectPref", payload: { id: "test.prefs.big" } },
      ],
      ctx(),
    );
    expect(r).toMatchObject({
      ok: false,
      refusal: {
        index: 1,
        type: "setProjectPref",
        at: "[1]",
        code: "setProjectPref.undoImpossible",
        fix: expect.stringMatching(/project\.json/),
      },
    });
  });

  it("--dry-run gives the same refusal the write would", async () => {
    const calls = [{ type: "removeClip", payload: { clip: "mark" } }];
    const dry = await applyCalls(dir, calls, ctx(), {}, undefined, { dryRun: true });
    const real = await applyCalls(dir, calls, ctx());
    expect(dry).toEqual(real);
    expect(dry).toMatchObject({ ok: false, refusal: { code: "track.locked", index: 0 } });
  });

  it("notes the write as its agent's, for a project open in the app", async () => {
    await applyCalls(
      dir,
      [{ type: "moveClip", payload: { clip: "box", from: 200 } }],
      ctx(),
      {},
      undefined,
      { agent: "Claude", label: "Slide in" },
    );
    const notes = JSON.parse(readFileSync(join(dir, ".kinetic", "agent-write.json"), "utf8"));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ by: "agent:Claude", label: "Slide in" });
  });

  it("applies a batch atomically: every call, in one write", async () => {
    const r = await applyCalls(
      dir,
      [
        { type: "moveClip", payload: { clip: "box", from: 150 } },
        { type: "setClipMeta", payload: { clip: "box", name: "Accent" } },
        {
          type: "addTrack",
          payload: { track: { id: "overlay", name: "Overlay", kind: "visual" } },
        },
      ],
      ctx(),
    );
    expect(r).toMatchObject({ ok: true, written: true });
    const doc = JSON.parse(readFileSync(file(), "utf8"));
    const box = doc.tracks[1].clips[1];
    expect([box.from, box.name, doc.tracks.at(-1).id]).toEqual([150, "Accent", "overlay"]);
    // no temp file left beside it; the snapshot of the project as it was is in .kinetic
    expect(readdirSync(dir).sort()).toEqual([".kinetic", "project.json"]);
  });

  it("takes a snapshot of the project as it was before every write, and names it", async () => {
    const move = (from: number) => [{ type: "moveClip", payload: { clip: "box", from } }];
    const first = await applyCalls(dir, move(150), ctx());
    if (!first.ok || !first.snapshot || !("path" in first.snapshot)) throw new Error("no snapshot");
    expect(first.snapshot.path).toMatch(/^\.kinetic\/snapshots\/\d{6,}-/);
    expect(readFileSync(join(dir, first.snapshot.path, "project.json"), "utf8")).toBe(TEXT);
    const after = readFileSync(file(), "utf8");
    // the next write: a new snapshot (the newest no longer holds the file), not 10 minutes later
    const second = await applyCalls(dir, move(160), ctx());
    if (!second.ok || !second.snapshot || !("path" in second.snapshot)) throw new Error("none");
    expect(second.snapshot.path).not.toBe(first.snapshot.path);
    expect(readFileSync(join(dir, second.snapshot.path, "project.json"), "utf8")).toBe(after);
    expect(readdirSync(join(dir, ".kinetic", "snapshots"))).toHaveLength(2);
    // a batch that changes nothing writes nothing and takes no snapshot
    const none = await applyCalls(dir, move(160), ctx());
    expect(none).toMatchObject({
      ok: true,
      written: false,
      result: { applied: 1, changed: [], created: [], verify: { kind: "none" } },
    });
    expect(none).not.toHaveProperty("snapshot");
    expect(readdirSync(join(dir, ".kinetic", "snapshots"))).toHaveLength(2);
  });

  it("the snapshot is taken from its own read before the write lock, which covers only the write (review)", async () => {
    const lock = join(dir, ".kinetic", "write.lock");
    /** Whether the write lock was held at each step of the snapshot's copy. */
    const lockedWhileCopying: boolean[] = [];
    const copying = (path: string) => {
      if (path.includes("snapshots")) lockedWhileCopying.push(existsSync(lock));
    };
    const r = await applyCalls(
      dir,
      [{ type: "moveClip", payload: { clip: "box", from: 150 } }],
      ctx(),
      {
        writeFile: async (path, data) => {
          copying(path);
          writeFileSync(path, data);
        },
        writeNew: async (path, data) => {
          copying(path);
          writeFileSync(path, data, { flag: "wx" });
        },
      },
    );
    if (!r.ok || !r.snapshot || !("path" in r.snapshot)) throw new Error("no snapshot");
    expect(readFileSync(join(dir, r.snapshot.path, "project.json"), "utf8")).toBe(TEXT);
    expect(lockedWhileCopying.length).toBeGreaterThan(0);
    expect(lockedWhileCopying).not.toContain(true);
  });

  it("another program's save between the snapshot and the write is caught: the snapshot named is the file just before the write", async () => {
    const theirs = TEXT.replace('"durationFrames": 300', '"durationFrames": 299');
    expect(theirs).not.toBe(TEXT);
    let reads = 0;
    const r = await applyCalls(
      dir,
      [{ type: "moveClip", payload: { clip: "box", from: 150 } }],
      ctx(),
      {
        readFile: async (path) => {
          // the write's own read, after the snapshot of the first: another program saved first
          if (path === file() && ++reads === 2) writeFileSync(file(), theirs);
          return readFileSync(path);
        },
      },
    );
    if (!r.ok || !r.snapshot || !("path" in r.snapshot)) throw new Error("no snapshot");
    expect(readFileSync(join(dir, r.snapshot.path, "project.json"), "utf8")).toBe(theirs);
    // their save kept, and this change made on it
    const doc = JSON.parse(readFileSync(file(), "utf8"));
    expect([doc.settings.durationFrames, doc.tracks[1].clips[1].from]).toEqual([299, 150]);
    expect(readdirSync(join(dir, ".kinetic", "snapshots"))).toHaveLength(2);
  });

  it("Ctrl+C while waiting for another Kinetic's write stops it, writing nothing (review)", async () => {
    // a live process (this one's parent) holds the lock
    mkdirSync(join(dir, ".kinetic"), { recursive: true });
    writeFileSync(
      join(dir, ".kinetic", "write.lock"),
      JSON.stringify({ pid: process.ppid, token: "theirs" }),
    );
    const stop = new AbortController();
    const r = applyCalls(
      dir,
      [{ type: "moveClip", payload: { clip: "box", from: 150 } }],
      ctx(),
      {},
      stop.signal,
    );
    stop.abort(new Error("stopped by SIGINT"));
    await expect(r).rejects.toThrow("stopped by SIGINT");
    expect(readFileSync(file(), "utf8")).toBe(TEXT);
  });

  it("a change whose undo the app would refuse plans no write: no snapshot, no .kinetic (review)", async () => {
    // a hand-edited stored value the setting doesn't accept: setting it can't be undone
    const doc = JSON.parse(TEXT);
    doc.prefs = { ...doc.prefs, "kinetic.project.snapshotsKept": "lots" };
    const text = `${JSON.stringify(doc, null, 2)}\n`;
    writeFileSync(file(), text);
    const r = await applyCalls(
      dir,
      [{ type: "setProjectPref", payload: { id: "kinetic.project.snapshotsKept", value: 10 } }],
      ctx(),
    );
    expect(r.ok).toBe(false);
    expect(readFileSync(file(), "utf8")).toBe(text);
    expect(readdirSync(dir)).toEqual(["project.json"]);
  });

  it("the newest snapshot already holding the file is named, not copied again", async () => {
    const move = [{ type: "moveClip", payload: { clip: "box", from: 150 } }];
    const one = await applyCalls(dir, move, ctx());
    if (!one.ok) throw new Error("refused");
    // another program puts the file back as it was: the newest snapshot holds exactly that
    writeFileSync(file(), TEXT);
    const again = await applyCalls(dir, move, ctx());
    if (!again.ok) throw new Error("refused");
    expect(again.snapshot).toEqual(one.snapshot);
    expect(readdirSync(join(dir, ".kinetic", "snapshots"))).toHaveLength(1);
  });

  it("a snapshot that can't be taken never stops the write: its reason is the answer", async () => {
    writeFileSync(join(dir, ".kinetic"), "a file, not a folder");
    const r = await applyCalls(
      dir,
      [{ type: "moveClip", payload: { clip: "box", from: 150 } }],
      ctx(),
    );
    expect(r).toMatchObject({
      ok: true,
      written: true,
      snapshot: { notTaken: expect.any(String) },
    });
    expect(JSON.parse(readFileSync(file(), "utf8")).tracks[1].clips[1].from).toBe(150);
  });

  it("a refusal names the call and writes nothing", async () => {
    const r = await applyCalls(
      dir,
      [
        { type: "moveClip", payload: { clip: "box", from: 150 } },
        { type: "removeClip", payload: { clip: "mark" } },
      ],
      ctx(),
    );
    expect(r).toEqual({
      ok: false,
      refusal: {
        index: 1,
        type: "removeClip",
        at: "[1]",
        code: "track.locked",
        // a lock is the user's: the agent is told to ask, and is handed no unlock call (#55)
        message:
          'Track "Locked" is locked, so its clips can\'t change. Ask the user before unlocking it.',
        track: "locked",
      },
    });
    expect(readFileSync(file(), "utf8")).toBe(TEXT);
    // nor anything beside it: no .kinetic (lock, snapshot) for a write that never happens
    expect(readdirSync(dir)).toEqual(["project.json"]);
    // a batch that changes nothing neither
    await applyCalls(dir, [{ type: "moveClip", payload: { clip: "box", from: 120 } }], ctx());
    expect(readdirSync(dir)).toEqual(["project.json"]);
  });

  it("a batch that changes nothing writes nothing", async () => {
    const r = await applyCalls(
      dir,
      [
        {
          type: "setModifierEnabled",
          payload: { clip: "title", modifier: "shadow", enabled: true },
        },
      ],
      ctx(),
    );
    expect(r).toMatchObject({ ok: true, written: false, result: { changed: [] } });
    expect(readFileSync(file(), "utf8")).toBe(TEXT);
  });

  it("upgrades a version 1 file with its backup, as the app does", async () => {
    const v2 = exampleProject();
    const v1 = { ...v2, schemaVersion: 1 };
    // version 1 keys have no ids
    const strip = JSON.parse(JSON.stringify(v1), (k, v) =>
      k === "id" && typeof v === "string" && v.startsWith("k_") ? undefined : v,
    );
    const text = `${JSON.stringify(strip, null, 2)}\n`;
    expect("problem" in migrateText(text)).toBe(false);
    writeFileSync(file(), text);
    const r = await applyCalls(
      dir,
      [{ type: "moveClip", payload: { clip: "box", from: 150 } }],
      ctx(),
    );
    expect(r).toMatchObject({ ok: true, written: true });
    expect(readFileSync(join(dir, "project.json.backup"), "utf8")).toBe(text);
    expect(JSON.parse(readFileSync(file(), "utf8")).schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
  });

  it("a call's own refusal has no fix line (its reason and example say it)", async () => {
    const r = await applyCalls(dir, [{ type: "removeClip", payload: { clip: "mark" } }], ctx());
    if (r.ok) throw new Error("applied");
    expect(r.refusal.index).toBe(0);
    expect(r.refusal.fix).toBeUndefined();
  });

  it("a file with errors is refused without a call index", async () => {
    writeFileSync(file(), "{ broken");
    const r = await applyCalls(dir, [{ type: "removeClip", payload: { clip: "box" } }], ctx());
    expect(r).toMatchObject({
      ok: false,
      refusal: {
        index: null,
        type: null,
        at: "",
        // what to do: the file is at fault, not a call
        fix: say`Run \`kinetic validate ${quoted(dir)}\` to see what is wrong with project.json, fix it, then apply again.`,
      },
    });
    expect(readFileSync(file(), "utf8")).toBe("{ broken");
  });
});

/** Real files, not forced to disk: these tests write many, and each flush slows every test that
    runs beside them (a snapshot test timed out in the commit check). */
const QUICK = { writeFile: async (p: string, data: string | Uint8Array) => writeFileSync(p, data) };

describe("applyCalls without a base, project.json saved while it runs (#248)", () => {
  const USER = TEXT.replace('"durationFrames": 300', '"durationFrames": 299');
  const length = [{ type: "updateSettings", payload: { durationFrames: 310 } }];
  /** File steps where the user saves `text` just before this run's read number `at`. */
  const savedAtRead = (at: number, text = USER) => {
    let reads = 0;
    return {
      ...QUICK,
      readFile: async (path: string) => {
        if (path === file() && ++reads === at) writeFileSync(file(), text);
        return readFileSync(path);
      },
    };
  };

  // 2: the write's first read; 3: its last look before the rename, so the write tries again
  it.each([2, 3])(
    "a value saved at read %i is never written over: the whole batch is refused",
    async (at) => {
      const r = await applyCalls(
        dir,
        [{ type: "moveClip", payload: { clip: "box", from: 150 } }, ...length],
        ctx(),
        savedAtRead(at),
      );
      expect(r).toMatchObject({
        ok: false,
        refusal: {
          index: null,
          code: "conflict.changedSince",
          conflicts: [{ path: ["settings", "durationFrames"], now: 299 }],
        },
      });
      expect(readFileSync(file(), "utf8")).toBe(USER);
    },
  );

  it.each([2, 3])(
    "another value saved at read %i is kept, and the batch lands on it",
    async (at) => {
      const move = [{ type: "moveClip", payload: { clip: "box", from: 150 } }];
      const r = await applyCalls(dir, move, ctx(), savedAtRead(at));
      // what it left is not all the agent has seen: no base for a next write
      expect(r).toMatchObject({ ok: true, written: true, revision: null });
      const doc = JSON.parse(readFileSync(file(), "utf8"));
      expect([doc.settings.durationFrames, doc.tracks[1].clips[1].from]).toEqual([299, 150]);
    },
  );

  it.each([true, false])(
    "is checked from the caller's own earlier read (dryRun %s)",
    async (dryRun) => {
      writeFileSync(file(), USER);
      const read = Buffer.from(TEXT);
      const r = await applyCalls(dir, length, ctx(), QUICK, undefined, { dryRun, read });
      expect(r).toMatchObject({ ok: false, refusal: { code: "conflict.changedSince" } });
      expect(readFileSync(file(), "utf8")).toBe(USER);
    },
  );

  it.each([
    ["caught half a save", Buffer.from(USER.slice(0, 100))],
    ["failed", null],
  ])("a first read that %s checks nothing, so the batch is refused", async (_, read) => {
    writeFileSync(file(), USER);
    const r = await applyCalls(dir, length, ctx(), QUICK, undefined, { read });
    expect(r).toMatchObject({ ok: false, refusal: { code: "conflict.changedSince" } });
    expect(readFileSync(file(), "utf8")).toBe(USER);
  });
});

describe("applyCalls with a base (#248)", () => {
  type Doc = { tracks: { clips: { id: string; props: Record<string, unknown> }[] }[] };
  const titleOf = (d: unknown) =>
    (d as Doc).tracks[1]?.clips.find((c) => c.id === "title") as unknown as {
      from: number;
      props: Record<string, unknown>;
    };
  /** The revision read, kept, as an agent that gives bare revisions passes it. */
  const inspect = () => keepRevision(dir, readFileSync(file()), QUICK);
  /** What `kinetic inspect` gives: the revision read, kept, with this read's own id. A command of
      its own, so never in the millisecond of the step before. */
  const inspectId = async () => {
    await new Promise((r) => setTimeout(r, 2));
    return newReadId(await inspect());
  };
  /** The user saves project.json with `edit` made to it. */
  const userEdit = (edit: (doc: Doc) => void) => {
    const doc = JSON.parse(readFileSync(file(), "utf8"));
    edit(doc);
    const text = `${JSON.stringify(doc, null, 2)}\n`;
    writeFileSync(file(), text);
    return text;
  };
  const textTo = (value: string) => [
    { type: "setProp", payload: { clip: "title", path: ["props", "text"], value } },
  ];
  const textOf = () => titleOf(JSON.parse(readFileSync(file(), "utf8"))).props.text;

  it("a base equal to now writes, and the revision written is given and kept", async () => {
    const base = await inspect();
    const r = await applyCalls(dir, textTo("Hi"), ctx(), QUICK, undefined, { base });
    if (!r.ok || r.revision === null) throw new Error("no revision");
    expect(r.written).toBe(true);
    const given = parseBase(r.revision);
    expect(given).toEqual({
      revision: revisionOf(readFileSync(file())),
      read: expect.any(Number),
    });
    expect(await readRevision(dir, given?.revision ?? "")).not.toBeNull();
    // the next write of the agent, based on it, goes through
    const next = await applyCalls(dir, textTo("Hey"), ctx(), QUICK, undefined, {
      base: r.revision,
    });
    expect(next).toMatchObject({ ok: true, written: true });
  });

  it("a user edit to the same value since the read refuses and writes nothing", async () => {
    const base = await inspect();
    const text = userEdit((d) => {
      titleOf(d).props.text = "User";
    });
    const r = await applyCalls(dir, textTo("Agent"), ctx(), QUICK, undefined, { base });
    expect(r).toMatchObject({
      ok: false,
      refusal: {
        code: "conflict.changedSince",
        conflicts: [{ clip: "title", path: ["props", "text"], now: "User" }],
      },
    });
    // the current revision would pass as a base without a read, over what the refusal didn't name
    if (!r.ok) expect(r.refusal).not.toHaveProperty("revision");
    expect(readFileSync(file(), "utf8")).toBe(text);
    if (!r.ok) expect(formatRefusal(r.refusal, 1)).toMatch(/"props\.text" of clip "title"/);
  });

  it("a user edit to another value lets the write through", async () => {
    const base = await inspect();
    userEdit((d) => {
      titleOf(d).props.size = 72;
    });
    const r = await applyCalls(dir, textTo("Hi"), ctx(), QUICK, undefined, { base });
    expect(r).toMatchObject({ ok: true, written: true });
    expect(textOf()).toBe("Hi");
  });

  it("an unknown base refuses conflict.baseUnknown", async () => {
    const r = await applyCalls(dir, textTo("Hi"), ctx(), QUICK, undefined, {
      base: "0123456789abcdef",
    });
    expect(r).toMatchObject({
      ok: false,
      refusal: { code: "conflict.baseUnknown" },
    });
    expect(readFileSync(file(), "utf8")).toBe(TEXT);
  });

  it("a malformed read id, or one of a revision not kept, refuses conflict.baseUnknown", async () => {
    const rev = await inspect();
    for (const base of [
      `${rev}-`,
      `${rev}-nope`,
      `${rev}-${"A".repeat(15)}`,
      newReadId("0123456789abcdef"),
    ])
      for (const request of [undefined, "r-1"])
        expect(
          await applyCalls(dir, textTo("Hi"), ctx(), QUICK, undefined, {
            base,
            ...(request === undefined ? {} : { request }),
          }),
          base,
        ).toMatchObject({ ok: false, refusal: { code: "conflict.baseUnknown" } });
    expect(readFileSync(file(), "utf8")).toBe(TEXT);
  });

  it("a read id is checked as its revision is", async () => {
    const base = await inspectId();
    const same = await applyCalls(dir, textTo(String(textOf())), ctx(), QUICK, undefined, { base });
    // nothing written: the state is the one read, so the id is still that read's
    expect(same).toMatchObject({ ok: true, written: false, revision: base });
    userEdit((d) => {
      titleOf(d).props.text = "User";
    });
    const r = await applyCalls(dir, textTo("Agent"), ctx(), QUICK, undefined, { base });
    expect(r).toMatchObject({ ok: false, refusal: { code: "conflict.changedSince" } });
    expect(textOf()).toBe("User");
  });

  it("--dry-run with a base refuses the same", async () => {
    const base = await inspect();
    userEdit((d) => {
      titleOf(d).props.text = "User";
    });
    const dry = { dryRun: true, base };
    expect(await applyCalls(dir, textTo("Agent"), ctx(), QUICK, undefined, dry)).toMatchObject({
      ok: false,
      refusal: { code: "conflict.changedSince" },
    });
    const unknown = { dryRun: true, base: "0123456789abcdef" };
    expect(await applyCalls(dir, textTo("Agent"), ctx(), QUICK, undefined, unknown)).toMatchObject({
      ok: false,
      refusal: { code: "conflict.baseUnknown" },
    });
  });

  it("a key of a clip the user moved follows the move, with a warning", async () => {
    const base = await inspect();
    const moved = applyBatch(
      JSON.parse(readFileSync(file(), "utf8")),
      [{ type: "moveClip", payload: { clip: "title", from: 30 } }],
      ctx(),
    );
    if ("problem" in moved) throw new Error(moved.problem);
    writeFileSync(file(), `${JSON.stringify(moved.doc, null, 2)}\n`);
    const key = [
      {
        type: "setKeyframe",
        payload: { clip: "title", path: ["props", "size"], frame: 20, value: 70 },
      },
    ];
    const r = await applyCalls(dir, key, ctx(), QUICK, undefined, { base });
    if (!r.ok) throw new Error(r.refusal.message);
    expect(r.result.warnings).toContainEqual(
      expect.stringMatching(/clip "title" moved 30.*Keep using the frames you read, or read/i),
    );
    const size = titleOf(JSON.parse(readFileSync(file(), "utf8"))).props.size as {
      keyframes: { frame: number; value: number }[];
    };
    expect(size.keyframes).toContainEqual(expect.objectContaining({ frame: 50, value: 70 }));
  });

  it("a stale move or trim of a clip the user moved is refused, and the batch with it", async () => {
    const base = await inspect();
    const moved = applyBatch(
      JSON.parse(readFileSync(file(), "utf8")),
      [{ type: "moveClip", payload: { clip: "title", from: 30 } }],
      ctx(),
    );
    if ("problem" in moved) throw new Error(moved.problem);
    const text = `${JSON.stringify(moved.doc, null, 2)}\n`;
    writeFileSync(file(), text);
    const stale = [
      { type: "moveClip", payload: { clip: "title", from: 10 } },
      { type: "moveClip", payload: { clip: "title", from: 0 } },
      { type: "trimClip", payload: { clip: "title", edge: "end", frame: 50 } },
    ];
    for (const call of stale) {
      // alone, and beside an edit that would go through by itself
      for (const batch of [[call], [...textTo("Agent"), call]]) {
        const r = await applyCalls(dir, batch, ctx(), QUICK, undefined, { base });
        expect(r, call.type).toMatchObject({
          ok: false,
          refusal: {
            code: "conflict.changedSince",
            conflicts: [{ clip: "title", path: ["from"], now: 30 }],
          },
        });
        expect(readFileSync(file(), "utf8")).toBe(text);
      }
    }
    // an edit that leaves the clip where the user put it goes through
    const r = await applyCalls(dir, textTo("Agent"), ctx(), QUICK, undefined, { base });
    expect(r).toMatchObject({ ok: true, written: true });
    const title = titleOf(JSON.parse(readFileSync(file(), "utf8"))) as unknown as { from: number };
    expect(title.from).toBe(30);
    expect(textOf()).toBe("Agent");
  });

  it("a stale move of a clip the user trimmed and moved is a conflict, not an overlap", async () => {
    const base = await inspect();
    const edited = applyBatch(
      JSON.parse(readFileSync(file(), "utf8")),
      [
        { type: "trimClip", payload: { clip: "title", edge: "end", frame: 60 } },
        { type: "moveClip", payload: { clip: "title", from: 50 } },
      ],
      ctx(),
    );
    if ("problem" in edited) throw new Error(edited.problem);
    const text = `${JSON.stringify(edited.doc, null, 2)}\n`;
    writeFileSync(file(), text);
    const by = (n: number) => ({ type: "moveClips", payload: { clips: ["title"], by: n } });
    // the second cancels itself out: still refused, never "nothing to change"
    for (const batch of [[by(40)], [by(10), by(-10)]]) {
      const r = await applyCalls(dir, batch, ctx(), QUICK, undefined, { base });
      expect(r).toMatchObject({
        ok: false,
        refusal: {
          code: "conflict.changedSince",
          conflicts: [{ clip: "title", path: ["from"], now: 50 }],
        },
      });
      expect(readFileSync(file(), "utf8")).toBe(text);
    }
  });

  it("a save landing before the write's locked read is seen by the check", async () => {
    const base = await inspect();
    let reads = 0;
    const io = {
      readFile: async (p: string) => {
        // the run's own first read is outside the lock; the user saves before the write's read
        if (p.endsWith("project.json") && ++reads === 2)
          userEdit((d) => {
            titleOf(d).props.text = "User";
          });
        return readFileSync(p);
      },
    };
    const r = await applyCalls(dir, textTo("Agent"), ctx(), io, undefined, { base });
    expect(r).toMatchObject({ ok: false, refusal: { code: "conflict.changedSince" } });
    expect(textOf()).toBe("User");
  });

  it("without a base there is no revision: nothing says what the agent has seen", async () => {
    for (const dryRun of [true, false]) {
      const r = await applyCalls(dir, textTo("Hi"), ctx(), QUICK, undefined, { dryRun });
      if (!r.ok) throw new Error(r.refusal.message);
      expect(r.revision).toBeNull();
      expect(r.result.warnings).toEqual([]);
      expect(formatApplied("p/project.json", 1, r)).not.toMatch(/Revision/);
    }
  });

  it("a frame rate changed since the read refuses every edit that carries frames", async () => {
    const base = await inspect();
    const faster = applyBatch(
      JSON.parse(TEXT),
      [{ type: "updateSettings", payload: { fps: 60 } }],
      ctx(),
    );
    if ("problem" in faster) throw new Error(faster.problem);
    const text = `${JSON.stringify(faster.doc, null, 2)}\n`;
    const prop = (path: string[], value: unknown) => ({
      type: "setProp",
      payload: { clip: "title", path, value },
    });
    const shape = { component: "Rect", from: 900, duration: 30 };
    const frames = [
      {
        type: "setKeyframe",
        payload: { clip: "title", path: ["props", "size"], frame: 40, value: 70 },
      },
      { type: "moveClip", payload: { clip: "title", from: 10 } }, // at 0: the rate left it there
      { type: "moveClips", payload: { clips: ["title"], by: 10 } },
      { type: "trimClip", payload: { clip: "title", edge: "end", frame: 60 } },
      { type: "splitClip", payload: { clip: "title", at: 45 } },
      {
        type: "setAnimated",
        payload: { clip: "title", path: ["props", "size"], animated: false, frame: 5 },
      },
      { type: "updateSettings", payload: { durationFrames: 2000 } },
      { type: "addClip", payload: { track: "main", clip: { props: {}, ...shape } } },
    ];
    for (const call of frames) {
      writeFileSync(file(), text);
      const r = await applyCalls(dir, [call], ctx(), QUICK, undefined, { base });
      if (r.ok) throw new Error(`${call.type} written`);
      expect(r.refusal.message, call.type).toMatch(/"settings\.fps".*\(now 60\)/);
      expect(r.refusal.conflicts, call.type).toContainEqual({ path: ["settings", "fps"], now: 60 });
      expect(readFileSync(file(), "utf8")).toBe(text);
    }
    const others = [
      ...textTo("Agent"),
      prop(["props", "color"], "#ff0000"),
      prop(["transform", "opacity"], 0.5),
      { type: "setClipMeta", payload: { clip: "title", name: "Name" } },
      { type: "addTrack", payload: { track: { id: "free", name: "Free", kind: "visual" } } },
      { type: "moveClip", payload: { clip: "title", track: "free" } },
    ];
    for (const [i, call] of others.entries()) {
      writeFileSync(file(), text);
      // the last one moves to the track before it
      const calls = others.slice(i === others.length - 1 ? i - 1 : i, i + 1);
      const r = await applyCalls(dir, calls, ctx(), QUICK, undefined, { base });
      expect(r, JSON.stringify(call)).toMatchObject({ ok: true, written: true });
    }
  });

  it("gives no revision to build on when others changed something, and says so", async () => {
    const base = await inspect();
    userEdit((d) => {
      titleOf(d).props.text = "User";
    });
    const color = [
      { type: "setProp", payload: { clip: "title", path: ["props", "color"], value: "#ff0000" } },
    ];
    for (const dryRun of [true, false]) {
      const r = await applyCalls(dir, color, ctx(), QUICK, undefined, { base, dryRun });
      if (!r.ok) throw new Error(r.refusal.message);
      expect(r.revision).toBeNull();
      expect(r.result.warnings).toEqual([
        expect.stringMatching(/"props\.text" of clip "title".*Read the project again/),
      ]);
    }
    // a read is the next base: it holds the user's text
    const next = await applyCalls(dir, textTo("Agent"), ctx(), QUICK, undefined, {
      base: await inspect(),
    });
    expect(next).toMatchObject({ ok: true, revision: expect.any(String) });
  });

  describe("in a request (--request)", () => {
    const as = { agent: "Claude", request: "r-1" };
    const colorTo = (value: string) => [
      { type: "setProp", payload: { clip: "title", path: ["props", "color"], value } },
    ];
    const colorOf = () => titleOf(JSON.parse(readFileSync(file(), "utf8"))).props.color;

    it("a later apply without --base may change again what the request wrote", async () => {
      const base = await inspect();
      const first = await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base });
      expect(first).toMatchObject({ ok: true, written: true });
      // the base is the request's: what changed since is the request's own
      const r = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, as);
      expect(r).toMatchObject({ ok: true, written: true });
      expect(textOf()).toBe("Two");
    });

    it("a user change to a value the request wrote refuses its next write there", async () => {
      const base = await inspect();
      await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base });
      const text = userEdit((d) => {
        titleOf(d).props.text = "User";
      });
      const r = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, as);
      expect(r).toMatchObject({
        ok: false,
        refusal: {
          code: "conflict.changedSince",
          conflicts: [{ clip: "title", path: ["props", "text"], now: "User" }],
        },
      });
      expect(readFileSync(file(), "utf8")).toBe(text);
      // another request of the same agent has its own ledger: its first step needs its own base
      const other = await applyCalls(dir, colorTo("#ff0000"), ctx(), QUICK, undefined, {
        ...as,
        request: "r-2",
        base: revisionOf(Buffer.from(text)),
      });
      expect(other).toMatchObject({ ok: true, written: true });
    });

    it("the user taking back a step exactly still counts as a change after it", async () => {
      const base = await inspect();
      await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base });
      // Undo Agent Change writes the earlier bytes verbatim: project.json is the base again
      writeFileSync(file(), TEXT);
      const r = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, as);
      expect(r).toMatchObject({ ok: false, refusal: { code: "conflict.changedSince" } });
      expect(readFileSync(file(), "utf8")).toBe(TEXT);
    });

    it("the user taking back a step exactly refuses a step that repeats its --base", async () => {
      const base = await inspect();
      await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base });
      writeFileSync(file(), TEXT);
      // an agent that sends its first read on every step: the same --base as the read again
      const r = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, { ...as, base });
      expect(r).toMatchObject({ ok: false, refusal: { code: "conflict.changedSince" } });
      expect(readFileSync(file(), "utf8")).toBe(TEXT);
    });

    it("after a refusal, a read again given as --base goes through", async () => {
      const base = await inspect();
      await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base });
      writeFileSync(file(), TEXT);
      const refused = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, as);
      expect(refused).toMatchObject({ ok: false });
      // the read again is the base's own revision: the agent's read is the file now
      const again = await inspect();
      expect(again).toBe(base);
      const r = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, {
        ...as,
        base: again,
      });
      expect(r).toMatchObject({ ok: true, written: true });
      expect(textOf()).toBe("Two");
      // the step that passed clears the refusal: a repeat of that base is the ledger's again
      writeFileSync(file(), TEXT);
      const repeat = await applyCalls(dir, textTo("Three"), ctx(), QUICK, undefined, {
        ...as,
        base,
      });
      expect(repeat).toMatchObject({ ok: false, refusal: { code: "conflict.changedSince" } });
    });

    it("a step tried again after a save at its rename records the revision it wrote", async () => {
      const base = await inspect();
      await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base });
      let saved = false;
      const io = {
        writeFile: async (p: string, data: string | Uint8Array) => {
          // another program saves while the write's temp file is made: the write tries again
          if (!saved && /[/\\]project\.json\..*\.tmp$/.test(p)) {
            saved = true;
            userEdit((d) => {
              titleOf(d).props.color = "#00ff00";
            });
          }
          writeFileSync(p, data);
        },
      };
      const r = await applyCalls(dir, textTo("Two"), ctx(), io, undefined, as);
      if (!r.ok) throw new Error(r.refusal.message);
      expect(saved).toBe(true);
      expect([textOf(), colorOf()]).toEqual(["Two", "#00ff00"]);
      expect(await readRequest(dir, "Claude", "r-1")).toMatchObject({
        last: revisionOf(readFileSync(file())),
        theirs: [{ clip: "title", path: ["props", "color"] }],
      });
    });

    it("a request longer than the revisions kept keeps its base", async () => {
      const base = await inspect();
      await applyCalls(dir, textTo("s0"), ctx(), QUICK, undefined, { ...as, base });
      // others' reads between the steps, over twice what is kept in all. Plain files: each write
      // of Kinetic's own is forced to disk, and 35 of them slowed every test beside this one.
      const others = Math.ceil(KEPT_REVISIONS * 0.75);
      for (let i = 1; i <= 3; i++) {
        for (let n = 0; n < others; n++) {
          const bytes = `${i}/${n}`;
          const name = `${revisionOf(Buffer.from(bytes))}.json`;
          writeFileSync(join(dir, ".kinetic", "revisions", name), bytes);
        }
        const r = await applyCalls(dir, textTo(`s${i}`), ctx(), QUICK, undefined, as);
        if (!r.ok) throw new Error(`step ${i}: ${r.refusal.message}`);
      }
    });

    it("a step without --base and no ledger is refused, never written unchecked", async () => {
      const base = await inspect();
      await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base });
      rmSync(join(dir, ".kinetic", "requests"), { recursive: true, force: true });
      const text = userEdit((d) => {
        titleOf(d).props.text = "User";
      });
      const r = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, as);
      expect(r).toMatchObject({
        ok: false,
        refusal: { code: "conflict.baseUnknown" },
      });
      expect(readFileSync(file(), "utf8")).toBe(text);
      // a first step without --base is the same
      const first = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, {
        ...as,
        request: "r-new",
      });
      expect(first).toMatchObject({ ok: false, refusal: { code: "conflict.baseUnknown" } });
    });

    it("a step whose last write Kinetic no longer keeps is refused conflict.baseUnknown", async () => {
      const base = await inspect();
      const one = await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base });
      if (!one.ok) throw new Error(one.refusal.message);
      rmSync(join(dir, ".kinetic", "revisions", `${parseBase(one.revision ?? "")?.revision}.json`));
      userEdit((d) => {
        titleOf(d).props.color = "#00ff00";
      });
      const r = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, as);
      expect(r).toMatchObject({ ok: false, refusal: { code: "conflict.baseUnknown" } });
      expect(textOf()).toBe("One");
    });

    it("a value the user changed stays not the request's own after a step elsewhere", async () => {
      const base = await inspect();
      await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base });
      userEdit((d) => {
        titleOf(d).props.text = "User";
      });
      // a step on another value passes; the ledger keeps text as theirs
      const color = await applyCalls(dir, colorTo("#ff0000"), ctx(), QUICK, undefined, as);
      expect(color).toMatchObject({ ok: true, written: true });
      const r = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, as);
      expect(r).toMatchObject({
        ok: false,
        refusal: { code: "conflict.changedSince", conflicts: [{ path: ["props", "text"] }] },
      });
      expect(textOf()).toBe("User");
    });

    it("a refused step leaves the ledger as it was, but for the refusal's revision", async () => {
      const base = await inspect();
      await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base });
      const before = await readRequest(dir, "Claude", "r-1");
      const text = userEdit((d) => {
        titleOf(d).props.text = "User";
      });
      const r = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, as);
      expect(r).toMatchObject({ ok: false });
      expect(await readRequest(dir, "Claude", "r-1")).toEqual({
        ...before,
        refusedAt: revisionOf(Buffer.from(text)),
      });
    });

    it("--dry-run in a request refuses as the write would, keeping only the refusal", async () => {
      const base = await inspect();
      await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base });
      const before = await readRequest(dir, "Claude", "r-1");
      const ok = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, {
        ...as,
        dryRun: true,
      });
      expect(ok).toMatchObject({ ok: true, dryRun: true, wouldWrite: true });
      expect(await readRequest(dir, "Claude", "r-1")).toEqual(before);
      const text = userEdit((d) => {
        titleOf(d).props.text = "User";
      });
      const dry = { ...as, dryRun: true };
      expect(await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, dry)).toMatchObject({
        ok: false,
        refusal: { code: "conflict.changedSince" },
      });
      expect(await readRequest(dir, "Claude", "r-1")).toEqual({
        ...before,
        refusedAt: revisionOf(Buffer.from(text)),
      });
    });

    it("two applies of one request writing the same value at once both pass", async () => {
      const base = await inspect();
      const [a, b] = await Promise.all([
        applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base }),
        applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, { ...as, base }),
      ]);
      // the second sees the first's write as the request's own
      expect(a).toMatchObject({ ok: true, written: true });
      expect(b).toMatchObject({ ok: true, written: true });
    });

    it("a new --base starts the request over", async () => {
      const base = await inspect();
      await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base });
      userEdit((d) => {
        titleOf(d).props.text = "User";
      });
      // the agent read again: the user's change is in what it read
      const again = await inspect();
      const r = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, {
        ...as,
        base: again,
      });
      expect(r).toMatchObject({ ok: true, written: true });
      const next = await applyCalls(dir, textTo("Three"), ctx(), QUICK, undefined, as);
      expect(next).toMatchObject({ ok: true, written: true });
      expect(textOf()).toBe("Three");
    });

    it("two applies of one request at once: neither write counts as someone else's", async () => {
      const base = await inspect();
      const [a, b] = await Promise.all([
        applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, { ...as, base }),
        applyCalls(dir, colorTo("#ff0000"), ctx(), QUICK, undefined, { ...as, base }),
      ]);
      expect(a).toMatchObject({ ok: true, written: true });
      expect(b).toMatchObject({ ok: true, written: true });
      const l = await readRequest(dir, "Claude", "r-1");
      expect(l?.theirs).toEqual([]);
      // so both are the request's own: its next write changes both
      const both = [...textTo("Two"), ...colorTo("#00ff00")];
      const r = await applyCalls(dir, both, ctx(), QUICK, undefined, as);
      expect(r).toMatchObject({ ok: true, written: true });
      expect([textOf(), colorOf()]).toEqual(["Two", "#00ff00"]);
    });

    it("concurrent preference steps with the same read both land in one request (#398)", async () => {
      const read = readFileSync(file());
      const base = newReadId(await keepRevision(dir, read));
      const results = await Promise.all(
        [1, 2].map((value) => {
          const id = `test.req.step${value}`;
          const calls = [{ type: "setProjectPref", payload: { id, value } }];
          return applyCalls(dir, calls, ctx(), {}, undefined, {
            agent: "Claude",
            request: "req-1",
            base,
            read,
          });
        }),
      );
      for (const result of results)
        expect(result).toMatchObject({
          ok: true,
          written: true,
          result: { applied: 1, changed: [], created: [] },
          revision: expect.any(String),
        });
      expect(JSON.parse(readFileSync(file(), "utf8")).prefs).toMatchObject({
        "test.req.step1": 1,
        "test.req.step2": 2,
      });
    });

    /** One step of the request, as `kinetic apply --request r-1`. */
    const step = (
      calls: Parameters<typeof applyCalls>[1],
      { io = QUICK, ...o }: { base?: string; dryRun?: boolean; io?: Partial<FileIo> } = {},
    ) => applyCalls(dir, calls, ctx(), io, undefined, { ...as, ...o });
    const moveTo = (from: number) => [{ type: "moveClip", payload: { clip: "title", from } }];
    const fromOf = () => titleOf(JSON.parse(readFileSync(file(), "utf8"))).from;
    /** The user's own edit by operations (a move takes the clip's keys with it). */
    const userRuns = (calls: Parameters<typeof applyCalls>[1]) => {
      const r = applyBatch(JSON.parse(readFileSync(file(), "utf8")), calls, ctx());
      if ("problem" in r) throw new Error(r.problem);
      writeFileSync(file(), `${JSON.stringify(r.doc, null, 2)}\n`);
    };

    it("a value the user took back stays theirs after a step elsewhere", async () => {
      for (const back of ["exact", "retyped"]) {
        writeFileSync(file(), TEXT);
        const o = { ...as, request: `r-${back}` };
        const was = textOf();
        await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, {
          ...o,
          base: await inspect(),
        });
        if (back === "exact") writeFileSync(file(), TEXT);
        else
          userEdit((d) => {
            titleOf(d).props.text = was;
          });
        // the text equals the base again, and the ledger's last write has it so too
        const color = await applyCalls(dir, colorTo("#ff0000"), ctx(), QUICK, undefined, o);
        expect(color).toMatchObject({ ok: true, written: true });
        const r = await applyCalls(dir, textTo("Two"), ctx(), QUICK, undefined, o);
        expect(r, back).toMatchObject({
          ok: false,
          refusal: { code: "conflict.changedSince", conflicts: [{ path: ["props", "text"] }] },
        });
        expect(textOf()).toBe(was);
      }
    });

    it("a move the user took back is not made again after a step elsewhere", async () => {
      await step(moveTo(20), { base: await inspect() });
      writeFileSync(file(), TEXT);
      expect(await step(colorTo("#ff0000"))).toMatchObject({ ok: true, written: true });
      expect(await step(moveTo(20))).toMatchObject({
        ok: false,
        refusal: { code: "conflict.changedSince", conflicts: [{ path: ["from"] }] },
      });
      expect(fromOf()).toBe(0);
    });

    it("a value seen changed by a step that wrote nothing stays changed", async () => {
      await step(textTo("One"), { base: await inspect() });
      const one = readFileSync(file());
      userEdit((d) => {
        titleOf(d).props.text = "Two";
      });
      expect(await step(textTo("Two"))).toMatchObject({ ok: true, written: false });
      writeFileSync(file(), one);
      expect(await step(textTo("Three"))).toMatchObject({
        ok: false,
        refusal: { code: "conflict.changedSince" },
      });
    });

    it("frames follow the user taking the request's move back, whole or in part", async () => {
      for (const [i, back] of [0, 5].entries()) {
        writeFileSync(file(), TEXT);
        const o = { ...as, request: `r-move-${i}` };
        const base = await inspect();
        await applyCalls(dir, moveTo(20), ctx(), QUICK, undefined, { ...o, base });
        userRuns(moveTo(back));
        // twice: a move is followed once, however many steps came after it
        for (const frame of [40, 45]) {
          const key = {
            type: "setKeyframe",
            payload: { clip: "title", path: ["props", "size"], frame, value: frame },
          };
          const r = await applyCalls(dir, [key], ctx(), QUICK, undefined, o);
          if (!r.ok) throw new Error(r.refusal.message);
          const size = titleOf(JSON.parse(readFileSync(file(), "utf8"))).props.size;
          // 20 and 25 frames into the clip, where the agent last knew it at 20
          expect(size).toMatchObject({
            keyframes: expect.arrayContaining([
              expect.objectContaining({ frame: frame - 20 + back, value: frame }),
            ]),
          });
        }
      }
    });

    it("a revision the request gave or was given is never a read again", async () => {
      const one = await step(textTo("One"), { base: await inspect() });
      if (!one.ok || one.revision === null) throw new Error("no revision");
      const r1 = readFileSync(file());
      // the last write's revision continues the request
      expect(await step(textTo("Two"), { base: one.revision })).toMatchObject({ ok: true });
      for (const [bytes, base] of [
        [r1, one.revision],
        [Buffer.from(TEXT), revisionOf(Buffer.from(TEXT))],
      ] as const) {
        writeFileSync(file(), bytes); // the user undoes to there
        expect(await step(textTo("Three"), { base })).toMatchObject({
          ok: false,
          refusal: { code: "conflict.changedSince" },
        });
      }
    });

    it("a --base that may be a repeat or a read again never has a move followed", async () => {
      const base = await inspect();
      await step(moveTo(20), { base });
      writeFileSync(file(), TEXT);
      const key = {
        type: "setKeyframe",
        payload: { clip: "title", path: ["props", "size"], frame: 40, value: 70 },
      };
      // read again, the frame is 40 as it stands; from the first read it would be 20
      expect(await step([key], { base: await inspect() })).toMatchObject({
        ok: false,
        refusal: { code: "conflict.changedSince", conflicts: [{ path: ["from"], now: 0 }] },
      });
      expect(await step([key], { base })).toMatchObject({ ok: true, written: true });
      expect(titleOf(JSON.parse(readFileSync(file(), "utf8"))).props.size).toMatchObject({
        keyframes: expect.arrayContaining([expect.objectContaining({ frame: 40, value: 70 })]),
      });
    });

    it("a read after others' changes is a read, also when it is the request's last write", async () => {
      await step(textTo("One"), { base: await inspect() });
      writeFileSync(file(), TEXT);
      const color = await step(colorTo("#ff0000"));
      expect(color).toMatchObject({ ok: true, revision: null });
      expect(await step(textTo("Two"), { base: await inspect() })).toMatchObject({
        ok: true,
        written: true,
        revision: expect.any(String),
      });
    });

    const keyAt = (frame: number) => [
      {
        type: "setKeyframe",
        payload: { clip: "title", path: ["props", "size"], frame, value: 100 + frame },
      },
    ];
    const keyFramesOf = () =>
      (
        titleOf(JSON.parse(readFileSync(file(), "utf8"))).props.size as {
          keyframes: { frame: number; value: number }[];
        }
      ).keyframes;
    /** Steps that pass a read's check and write nothing. */
    const unwritten = {
      "a step that changes nothing": () => ({ calls: textTo(String(textOf())), dryRun: false }),
      "a dry run": () => ({ calls: colorTo("#abcdef"), dryRun: true }),
      "a dry run that changes nothing": () => ({ calls: textTo(String(textOf())), dryRun: true }),
      "a step its operation refuses": () => ({
        calls: [{ type: "removeClip", payload: { clip: "nope" } }],
        dryRun: false,
      }),
    };

    for (const [name, of] of Object.entries(unwritten)) {
      it(`${name} keeps the read it was given: a repeat of it is no new read`, async () => {
        await step(colorTo("#ff0000"), { base: await inspect() });
        userEdit((d) => {
          titleOf(d).props.color = "#00ff00";
        });
        const base = await inspect();
        const read = readFileSync(file());
        const { calls, dryRun } = of();
        await step(calls, { base, dryRun });
        expect(await step(textTo("One"))).toMatchObject({ ok: true, written: true });
        writeFileSync(file(), read); // the user takes it back
        expect(await step(textTo("Two"), { base })).toMatchObject({
          ok: false,
          refusal: { code: "conflict.changedSince" },
        });
        expect(readFileSync(file()).equals(read)).toBe(true);
      });

      it(`${name} keeps the read it was given: an earlier move is not followed again`, async () => {
        await step(textTo("One"), { base: await inspect() });
        userRuns(moveTo(20));
        const { calls, dryRun } = of();
        await step(calls, { base: await inspect(), dryRun });
        expect(await step(keyAt(60))).toMatchObject({ ok: true, written: true });
        expect(keyFramesOf()).toContainEqual(expect.objectContaining({ frame: 60, value: 160 }));
      });
    }

    it("a write after its dry run with the same --base follows a move as the dry run did", async () => {
      await step(textTo("One"), { base: await inspect() });
      userEdit((d) => {
        titleOf(d).props.color = "#00ff00";
      });
      const base = await inspect();
      userRuns(moveTo(20));
      expect(await step(keyAt(40), { base, dryRun: true })).toMatchObject({ ok: true });
      expect(await step(keyAt(40), { base })).toMatchObject({ ok: true, written: true });
      expect(keyFramesOf()).toContainEqual(expect.objectContaining({ frame: 60, value: 140 }));
    });

    it("a read again that looks like a repeat never has a move followed at a later step", async () => {
      await step(moveTo(20), { base: await inspect() });
      writeFileSync(file(), TEXT);
      const border = [{ type: "setClipMeta", payload: { clip: "box", name: "B" } }];
      expect(await step(border, { base: await inspect() })).toMatchObject({ ok: true });
      expect(await step(keyAt(60))).toMatchObject({
        ok: false,
        refusal: { code: "conflict.changedSince" },
      });
    });

    it("a frame rate changed since the read refuses frames at every step, nothing else", async () => {
      const base = await inspect();
      await step(colorTo("#ff0000"), { base });
      userRuns([{ type: "updateSettings", payload: { fps: 60 } }]);
      expect(await step(textTo("One"))).toMatchObject({ ok: true, written: true });
      userRuns([{ type: "updateSettings", payload: { fps: 30 } }]); // and back: still theirs
      expect(await step(colorTo("#00ff00"))).toMatchObject({ ok: true, written: true });
      expect(await step(keyAt(40))).toMatchObject({
        ok: false,
        refusal: { conflicts: [{ path: ["settings", "fps"], now: 30 }] },
      });
      expect(await step(keyAt(40), { base: await inspect() })).toMatchObject({ ok: true });
    });

    it("a refused dry run then a read again goes through, after an exact undo", async () => {
      const base = await inspect();
      await step(textTo("One"), { base });
      writeFileSync(file(), TEXT);
      const snapshots = readdirSync(join(dir, ".kinetic", "snapshots"));
      const notes = await readAgentNotes(dir);
      const dry = { base, dryRun: true };
      expect(await step(textTo("Two"), dry)).toMatchObject({ ok: false });
      expect(readFileSync(file(), "utf8")).toBe(TEXT);
      expect(readdirSync(join(dir, ".kinetic", "snapshots"))).toEqual(snapshots);
      expect(await readAgentNotes(dir)).toEqual(notes);
      expect(existsSync(join(dir, ".kinetic", "write.lock"))).toBe(false);
      expect(await inspect()).toBe(base);
      expect(await step(textTo("Two"), dry)).toMatchObject({ ok: true, wouldWrite: true });
      expect(await step(textTo("Two"), { base })).toMatchObject({ ok: true, written: true });
    });

    it("a refused dry run of a first step keeps no ledger", async () => {
      const base = await inspect();
      userEdit((d) => {
        titleOf(d).props.text = "User";
      });
      expect(await step(textTo("One"), { base, dryRun: true })).toMatchObject({ ok: false });
      expect(existsSync(join(dir, ".kinetic", "requests"))).toBe(false);
    });

    /** Any order of edits, undos and steps: never over an unseen change, never stuck. `baseOf`:
        what the agent gives of a read id. */
    const anyOrder = async (baseOf: (id: string) => string) => {
      type Seen = { text: unknown; color: unknown; from: number };
      const doc = () => JSON.parse(readFileSync(file(), "utf8"));
      const now = (): Seen => ({ text: textOf(), color: colorOf(), from: fromOf() });
      let written = 0;
      let refused = 0;
      for (let seed = 1; seed <= 5; seed++) {
        let x = seed * 7919;
        const pick = <T>(list: readonly T[]): T => {
          x = (x * 48271) % 2147483647;
          return list[x % list.length] as T;
        };
        writeFileSync(file(), TEXT);
        const o = { ...as, request: `r-seed-${seed}` };
        // the model: what the agent believes (its last read and its own writes), what others
        // changed since that read, and the document it left
        let view = now();
        let theirs = new Set<keyof Seen>();
        let left = JSON.stringify(doc());
        let unseen = false;
        // a read again the request can't tell from a repeated --base: refused once more at worst
        let doubt = false;
        // others changed something at a step that passed, noted by the request or not
        let maybe = false;
        const known = new Set<string>();
        // what the request's last step left: where a read in doubt meets the same value again, the
        // value passes as read (the limit `checkStep` names)
        let mine = view;
        let mineWhole = left;
        // a read not yet written from; the first and the newest base the request has been given
        let fresh: string | undefined = baseOf(await inspectId());
        let first: string | undefined;
        let given: string | undefined;
        const states = [readFileSync(file())];
        const log: string[] = [];
        for (let i = 0; i < 16; i++) {
          const act = pick([
            "text",
            "color",
            "move",
            "back",
            "step",
            "step",
            "step",
            "read",
            "read",
          ]);
          if (act === "text" || act === "color")
            userEdit((d) => {
              titleOf(d).props[act] =
                act === "text" ? pick(["a", "b"]) : pick(["#111111", "#222222"]);
            });
          else if (act === "move") userRuns(moveTo(pick([0, 10, 20, 30])));
          else if (act === "back") writeFileSync(file(), pick(states));
          states.push(readFileSync(file()));
          log.push(`${act} ${JSON.stringify(now())}`);
          const read = async () => {
            fresh = baseOf(await inspectId());
            view = now();
            theirs = new Set();
            left = JSON.stringify(doc());
            unseen = false;
            maybe = false;
            doubt = known.has(fresh);
          };
          if (act === "read") await read();
          if (act !== "step") continue;
          const what = pick(["text", "color", "from", "key", "same"] as const);
          const to = pick([0, 5, 15, 25]);
          const field = what === "same" ? "text" : what;
          const run = async (dryRun: boolean) => {
            // a key of its own, `31 + i` frames into the clip, as the agent places it
            const key = {
              type: "setKeyframe",
              payload: {
                clip: "title",
                path: ["props", "size"],
                frame: view.from + 31 + i,
                value: 100 + i,
              },
            };
            const calls =
              what === "key"
                ? [key]
                : what === "from"
                  ? moveTo(to)
                  : field === "text"
                    ? textTo(what === "same" ? String(view.text) : `t${to}`)
                    : colorTo(`#3333${to + 10}`);
            const base = fresh ?? pick([undefined, undefined, first, given]);
            const before = now();
            const whole = JSON.stringify(doc());
            const others = unseen || whole !== left;
            const r = await applyCalls(dir, calls, ctx(), QUICK, undefined, {
              ...o,
              dryRun,
              ...(base === undefined ? {} : { base }),
            });
            log.push(
              `${dryRun ? "dry " : ""}${what} ${to} base ${base}: ${r.ok ? "ok" : "refused"}`,
            );
            const why = `seed ${seed}:\n${log.join("\n")}`;
            if (!r.ok) {
              refused++;
              expect(r.refusal.code, why).toMatch(/^conflict\./);
              expect(others || maybe || doubt, why).toBe(true);
              return false;
            }
            if (r.revision !== null)
              expect(others && !(doubt && whole === mineWhole), why).toBe(false);
            if ((r.written || r.wouldWrite) && field !== "key")
              expect(
                (theirs.has(field) || before[field] !== view[field]) &&
                  !(doubt && before[field] === mine[field]),
                why,
              ).toBe(false);
            maybe ||= others;
            // a read the request took, written from or not, needs no --base again
            if (first !== undefined || r.written) {
              for (const k of [base, r.revision]) if (k) known.add(baseOf(k));
              if (r.written || pick([true, false])) {
                first ??= fresh;
                fresh = undefined;
              }
            }
            // a step with nothing to write has seen others' changes too, once there is a ledger
            if (r.written || (first !== undefined && !r.wouldWrite)) {
              for (const k of ["text", "color", "from"] as const)
                if (before[k] !== view[k]) theirs.add(k);
              unseen = others;
            }
            if (!r.written) return true;
            written++;
            if (what === "key" && !(doubt && before.from === mine.from))
              expect(titleOf(doc()).props.size, why).toMatchObject({
                keyframes: expect.arrayContaining([
                  expect.objectContaining({ frame: before.from + 31 + i, value: 100 + i }),
                ]),
              });
            left = JSON.stringify(doc());
            if (field !== "key") view = { ...view, [field]: now()[field] };
            given = r.revision === null ? given : baseOf(r.revision);
            mine = now();
            mineWhole = JSON.stringify(doc());
            states.push(readFileSync(file()));
            return true;
          };
          const dryFirst = pick([true, false, false]);
          for (const dry of dryFirst ? [true, false] : [false]) {
            if (await run(dry)) continue;
            await read();
            doubt = false;
            expect(await run(dry), `stuck, seed ${seed}:\n${log.join("\n")}`).toBe(true);
          }
        }
      }
      // the sequences reach both answers
      expect(written).toBeGreaterThan(10);
      expect(refused).toBeGreaterThan(1);
    };
    it("any order of edits, undos and steps, with read ids: none is ever in doubt", async () => {
      await anyOrder((id) => id);
    }, 30_000);
    it("any order of edits, undos and steps, with bare revisions", async () => {
      await anyOrder((id) => id.slice(0, 16));
    }, 30_000);

    describe("with a read id for each read (#399, #402)", () => {
      /** #399: the agent reads B1, a text the user typed, then B1 again, and the user types that
          text once more before the agent's step over it. */
      const sameBytesTwice = async (read: () => Promise<string>) => {
        await step(nameTo("A"), { base: await read() });
        const b1 = readFileSync(file());
        // the request knows B1: a step was given it
        await step(nameTo("A"), { base: await read() });
        const typed = () =>
          userEdit((d) => {
            titleOf(d).props.text = "User";
          });
        typed();
        expect(await step(colorTo("#ff0000"), { base: await read() })).toMatchObject({ ok: true });
        writeFileSync(file(), b1);
        const base = await read();
        typed();
        return step(textTo("Agent"), { base });
      };
      const nameTo = (name: string) => [{ type: "setClipMeta", payload: { clip: "box", name } }];

      it("a value the user typed again since the last read is refused (#399)", async () => {
        expect(await sameBytesTwice(inspectId)).toMatchObject({
          ok: false,
          refusal: {
            code: "conflict.changedSince",
            conflicts: [{ clip: "title", path: ["props", "text"], now: "User" }],
          },
        });
        expect(textOf()).toBe("User");
      });

      it("known gap: with bare revisions the same sequence writes over it (#399)", async () => {
        expect(await sameBytesTwice(inspect)).toMatchObject({ ok: true, written: true });
        expect(textOf()).toBe("Agent");
      });

      it.each([false, true])(
        "a new read whose step was refused still starts the request over (#402, dryRun %s)",
        async (dryRun) => {
          await step(textTo("One"), { base: await inspectId() });
          userRuns(moveTo(20));
          const base = await inspectId();
          userEdit((d) => {
            titleOf(d).props.color = "#00ff00";
          });
          expect(await step(colorTo("#ff0000"), { base, dryRun })).toMatchObject({
            ok: false,
            refusal: { code: "conflict.changedSince" },
          });
          // the agent saw the move at that read: its frame is not moved along again
          expect(await step(keyAt(60))).toMatchObject({ ok: true, written: true });
          expect(keyFramesOf()).toContainEqual(expect.objectContaining({ frame: 60, value: 160 }));
          // and what changed after that read is still not the agent's
          expect(await step(colorTo("#ff0000"))).toMatchObject({ ok: false });
          expect(colorOf()).toBe("#00ff00");
        },
      );

      it("a new read Kinetic has no copy of never goes on from the older one", async () => {
        await step(textTo("One"), { base: await inspectId() });
        userRuns(moveTo(20));
        const base = await inspectId();
        rmSync(join(dir, ".kinetic", "revisions", `${base.slice(0, 16)}.json`));
        userEdit((d) => {
          titleOf(d).props.color = "#00ff00";
        });
        for (const o of [{ base }, {}])
          expect(await step(keyAt(60), o)).toMatchObject({
            ok: false,
            refusal: { code: "conflict.baseUnknown" },
          });
        expect(await step(keyAt(60), { base: await inspectId() })).toMatchObject({ ok: true });
      });

      it("an id already seen is the same read, also at the revision last refused", async () => {
        const base = await inspectId();
        await step(textTo("One"), { base });
        writeFileSync(file(), TEXT); // the user takes it back: the base's revision again
        for (let i = 0; i < 2; i++)
          expect(await step(textTo("Two"), { base })).toMatchObject({
            ok: false,
            refusal: { code: "conflict.changedSince" },
          });
        expect(await readRequest(dir, "Claude", "r-1")).toMatchObject({
          refusedAt: base.slice(0, 16),
        });
        expect(readFileSync(file(), "utf8")).toBe(TEXT);
        // its revision alone is taken as a read again there, as before read ids
        const bare = await step(textTo("Two"), { base: base.slice(0, 16), dryRun: true });
        expect(bare).toMatchObject({ ok: true, wouldWrite: true });
      });

      it("an id already seen never follows a move: it may be given after a newer read", async () => {
        const base = await inspectId();
        await step(moveTo(20), { base });
        writeFileSync(file(), TEXT);
        expect(await step(keyAt(40), { base })).toMatchObject({
          ok: false,
          refusal: {
            code: "conflict.changedSince",
            conflicts: [{ clip: "title", path: ["from"], now: 0 }],
          },
        });
        // without one the frames are the request's own last, and follow
        expect(await step(keyAt(40))).toMatchObject({ ok: true, written: true });
        expect(keyFramesOf()).toContainEqual(expect.objectContaining({ frame: 20, value: 140 }));
      });

      it("an id already seen is no base for a value the user put back since a newer read", async () => {
        const base = await inspectId();
        await step(textTo("One"), { base });
        const one = readFileSync(file());
        await step(moveTo(15));
        writeFileSync(file(), TEXT);
        await inspectId(); // the agent sees the first text again, and gives the old id all the same
        writeFileSync(file(), one); // the user takes the text back, with the clip where it was
        expect(await step(textTo("Two"), { base })).toMatchObject({
          ok: false,
          refusal: { code: "conflict.changedSince" },
        });
        expect(readFileSync(file()).equals(one)).toBe(true);
        expect(await step(textTo("Two"), { base: await inspectId() })).toMatchObject({ ok: true });
      });

      it("the bare revision of an id already seen is no new read", async () => {
        const base = await inspectId();
        await step(textTo("One"), { base });
        writeFileSync(file(), TEXT);
        expect(await step(textTo("Two"), { base: base.slice(0, 16) })).toMatchObject({
          ok: false,
          refusal: { code: "conflict.changedSince" },
        });
      });

      it("an id a step gave goes on with the request, also from one that wrote nothing", async () => {
        const first = await inspectId();
        const dry = await step(textTo("One"), { base: first, dryRun: true });
        expect(dry).toMatchObject({ ok: true, revision: first });
        await step(textTo("One"), { base: first });
        // the same project, saved by another program in another layout
        writeFileSync(file(), JSON.stringify(JSON.parse(readFileSync(file(), "utf8"))));
        const saved = readFileSync(file());
        const none = await step(textTo("One"));
        if (!none.ok || none.revision === null) throw new Error("no revision");
        expect(none.written).toBe(false);
        const two = await step(textTo("Two"));
        expect(two).toMatchObject({ ok: true, written: true });
        writeFileSync(file(), saved); // the user takes it back
        expect(await step(textTo("Three"), { base: none.revision })).toMatchObject({
          ok: false,
          refusal: { code: "conflict.changedSince" },
        });
      });

      /** An older read is refused, writing nothing, and a read after it goes through. */
      const refusedAsOlder = async (
        base: string,
        calls: Parameters<typeof applyCalls>[1] = textTo("Older"),
      ) => {
        const was = readFileSync(file());
        expect(await step(calls, { base })).toMatchObject({
          ok: false,
          refusal: {
            code: "conflict.baseUnknown",
            message: expect.stringContaining("from before"),
          },
        });
        expect(readFileSync(file()).equals(was)).toBe(true);
        expect(await step(calls, { base: await inspectId() })).toMatchObject({
          ok: true,
          written: true,
        });
      };

      it("an unused read from before the request's last step is refused, after an undo too", async () => {
        const [one, two] = [await inspectId(), await inspectId()];
        await step(textTo("One"), { base: two });
        writeFileSync(file(), TEXT); // the user takes it back
        await refusedAsOlder(one);
      });

      it("so is one of another state, whose frames came from there", async () => {
        const one = await inspectId();
        userRuns(moveTo(20));
        await step(textTo("One"), { base: await inspectId() });
        await refusedAsOlder(one, keyAt(40));
      });

      it("so is the id a dry run gave before the first write", async () => {
        const rev = await inspect();
        const dry = await step(textTo("One"), { base: rev, dryRun: true });
        if (!dry.ok || dry.revision === null) throw new Error("no revision");
        await step(textTo("One"), { base: rev });
        writeFileSync(file(), TEXT);
        await refusedAsOlder(dry.revision);
      });

      it("so is one read in the same millisecond as the request's last step", async () => {
        const rev = await inspect();
        const one = await inspectId();
        await step(textTo("One"), { base: one });
        const { time } = (await readRequest(dir, "Claude", "r-1")) ?? {};
        writeFileSync(file(), TEXT);
        await refusedAsOlder(newReadId(rev, time));
      });

      it("so is one given before a step that passed beside others' changes", async () => {
        const [one, two] = [await inspectId(), await inspectId()];
        userEdit((d) => {
          titleOf(d).props.size = 72;
        });
        expect(await step(textTo("One"), { base: one })).toMatchObject({
          ok: true,
          revision: null,
        });
        writeFileSync(file(), TEXT);
        await refusedAsOlder(two);
      });

      it("so is one given while the step was written, before its file was in place", async () => {
        const base = await inspectId();
        let during = "";
        const io = {
          ...QUICK,
          rename: async (a: string, b: string) => {
            if (b === file()) during = await inspectId();
            renameSync(a, b);
          },
        };
        const o = { request: "r-1", agent: "Claude", base };
        expect(await applyCalls(dir, textTo("One"), ctx(), io, undefined, o)).toMatchObject({
          ok: true,
        });
        expect(during).not.toBe("");
        writeFileSync(file(), TEXT);
        await refusedAsOlder(during);
      });

      it("so is it when the write was stopped (Ctrl+C) as its file was put in place", async () => {
        const base = await inspectId();
        let during = "";
        const stop = new AbortController();
        const io = {
          ...QUICK,
          rename: async (a: string, b: string) => {
            if (b === file()) {
              during = await inspectId();
              stop.abort(new Error("stopped"));
            }
            renameSync(a, b);
          },
        };
        const o = { request: "r-1", agent: "Claude", base };
        await applyCalls(dir, textTo("One"), ctx(), io, stop.signal, o).catch(() => {});
        expect(textOf()).toBe("One");
        writeFileSync(file(), TEXT);
        await refusedAsOlder(during);
        // the one refusal set a real time again
        expect(await step(textTo("Three"), { base: await inspectId() })).toMatchObject({
          ok: true,
        });
        expect((await readRequest(dir, "Claude", "r-1"))?.time).toBeLessThanOrEqual(Date.now());
      });

      it("a save right after the write doesn't stop the ledger's real time", async () => {
        const io = {
          ...QUICK,
          rename: async (a: string, b: string) => {
            renameSync(a, b);
            if (b === file()) writeFileSync(b, TEXT);
          },
        };
        const o = { request: "r-1", agent: "Claude", base: await inspectId() };
        await applyCalls(dir, textTo("One"), ctx(), io, undefined, o);
        expect((await readRequest(dir, "Claude", "r-1"))?.time).toBeLessThanOrEqual(Date.now());
      });

      it("the ledger's real time never writes over a step that landed meanwhile", async () => {
        userEdit((d) => {
          titleOf(d).props.color = "#101010";
        });
        await step(textTo("One"), { base: await inspectId() });
        const setColor = (color: string) =>
          userEdit((d) => {
            titleOf(d).props.color = color;
          });
        let ledgers = 0;
        let beside: Promise<unknown> | undefined;
        const io = {
          writeFile: async (p: string, data: string | Uint8Array) => {
            if (p.includes("requests") && ++ledgers === 2) {
              setColor("#abcdef");
              beside = step(textTo("Three"));
              await new Promise((r) => setTimeout(r, 400));
            }
            writeFileSync(p, data);
          },
        };
        const o = { request: "r-1", agent: "Claude" };
        await applyCalls(dir, textTo("Two"), ctx(), io, undefined, o);
        expect(ledgers).toBe(2);
        expect(await beside).toMatchObject({ ok: true });
        setColor("#101010"); // back to what the request read: only the ledger knows it changed
        expect(await step(colorTo("#000009"))).toMatchObject({
          refusal: { code: "conflict.changedSince" },
        });
        expect(colorOf()).toBe("#101010");
      });

      it.each([false, true])(
        "a refused dry run cannot make a pre-rename read new after undo (timestamp fails %s, #427)",
        async (failStamp) => {
          const before = await inspect();
          let now = 1_765_900_000_000; // advance the simulated clock only at read and rename
          const base = newReadId(before, now - 1);
          const older = newReadId(before, now - 2);
          const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
          const waiting = Promise.withResolvers<void>();
          const released = Promise.withResolvers<void>();
          const lock = join(dir, ".kinetic", "write.lock");
          const dryIo = {
            ...QUICK,
            mkdir: async (path: string, recursive: boolean) => {
              if (path === lock) {
                // The dry run has checked the step and wants to save its refusal.
                waiting.resolve();
                await released.promise;
              }
              await REAL_IO.mkdir(path, recursive);
            },
          };
          let during = "";
          let dry: ReturnType<typeof applyCalls> | undefined;
          let stamps = 0;
          const io = {
            ...QUICK,
            rename: async (a: string, b: string) => {
              if (b.includes(join(".kinetic", "requests")) && ++stamps === 2 && failStamp)
                throw Object.assign(new Error("full"), { code: "ENOSPC" });
              if (b !== file()) return renameSync(a, b);
              dry = step(textTo("Dry"), { base: older, dryRun: true, io: dryIo });
              await Promise.race([waiting.promise, dry]);
              during = newReadId(await inspect(), ++now);
              renameSync(a, b);
              ++now;
              writeFileSync(b, TEXT); // the user takes the change back immediately
            },
            rmdir: async (path: string) => {
              await REAL_IO.rmdir(path);
              if (path === lock && dry) {
                released.resolve();
                await dry; // the waiting dry run gets the next turn
              }
            },
          };
          try {
            expect(await step(textTo("One"), { base, io })).toMatchObject({
              ok: true,
              written: true,
            });
            expect(await dry).toMatchObject({
              ok: false,
              refusal: { code: "conflict.baseUnknown" },
            });
            expect(during).not.toBe("");
            expect(await step(textTo("Two"), { base: during })).toMatchObject({
              ok: false,
              refusal: { code: "conflict.baseUnknown" },
            });
            expect(readFileSync(file(), "utf8")).toBe(TEXT);
            expect(stamps).toBe(2);
          } finally {
            released.resolve();
            clock.mockRestore();
          }
        },
      );

      /** The writer's folder probe misses .kinetic, which is visible again by the check.
          Both whileNoWrite and applyProjectBatch resolve project.json before that probe. */
      const missedFolder = (code: string) => {
        let paths = 0;
        return {
          ...QUICK,
          realpath: async (path: string) => {
            if (path === file()) ++paths;
            return REAL_IO.realpath(path);
          },
          lstat: async (path: string) => {
            if (paths === 2 && path === join(dir, ".kinetic")) {
              ++paths;
              throw Object.assign(new Error("missed folder"), { code });
            }
            return REAL_IO.lstat(path);
          },
        };
      };

      it.each(["EIO", "ENOENT"])(
        "a preflight after %s cannot date a pending step before its save and undo (#427)",
        async (code) => {
          const before = await inspect();
          let now = 1_765_900_000_000;
          const next = JSON.parse(TEXT);
          titleOf(next).props.text = "One";
          const bytes = Buffer.from(`${JSON.stringify(next, null, 2)}\n`);
          const older = newReadId(before, now - 1);
          let during = "";
          let settlingError: unknown;
          const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
          try {
            await withWriteLock(dir, async () => {
              const settle = await stageRequestStep(
                dir,
                as.agent,
                as.request,
                {
                  last: revisionOf(bytes),
                  known: [],
                  theirs: [],
                },
                QUICK,
              );
              expect(
                await step(textTo("Earlier"), { base: older, io: missedFolder(code) }),
              ).toMatchObject({ ok: false, refusal: { code: "conflict.baseUnknown" } });
              during = newReadId(before, ++now);
              writeFileSync(file(), bytes);
              ++now;
              await settle(true).catch((error) => {
                settlingError = error;
              });
            });
            writeFileSync(file(), TEXT);
            expect(await step(textTo("Two"), { base: during })).toMatchObject({
              ok: false,
              refusal: { code: "conflict.baseUnknown" },
            });
            expect(readFileSync(file(), "utf8")).toBe(TEXT);
            expect(settlingError).toBeUndefined();
          } finally {
            clock.mockRestore();
          }
        },
      );

      it("preflight cannot cache the request across a write before the lock (#427)", async () => {
        await step(textTo("One"), { base: await inspectId() });
        const previous = await readRequest(dir, as.agent, as.request);
        const base = await inspectId();
        let observed: unknown;
        const io = {
          ...missedFolder("ENOENT"),
          mkdir: async (path: string, recursive: boolean) => {
            if (path === join(dir, ".kinetic", "write.lock")) {
              observed = await readRequest(dir, as.agent, as.request);
              // A second writer finishes just as the first attempts to take the lock.
              userRuns(textTo("Two"));
              await recordRequest(dir, as.agent, as.request, {
                last: await inspect(),
                time: Date.now(),
                known: [],
                theirs: [],
              });
            }
            await REAL_IO.mkdir(path, recursive);
          },
        };
        const result = await step(textTo("Three"), { base, io });
        expect(observed).toEqual(previous);
        expect(result).toMatchObject({ ok: false, refusal: { code: "conflict.baseUnknown" } });
        expect(textOf()).toBe("Two");
      });

      const fullAtRename = {
        ...QUICK,
        rename: async (a: string, b: string) => {
          if (b === file()) throw Object.assign(new Error("full"), { code: "ENOSPC" });
          renameSync(a, b);
        },
      };

      it.each(["once", "persistently"])(
        "failed request cleanup cannot read the notes %s, preserving earlier writes (#428)",
        async (fault) => {
          await step(textTo("One"), { base: await inspectId() });
          const previous = await readRequest(dir, as.agent, as.request);
          const notes = await readAgentNotes(dir);
          let failed = false;
          let reads = 0;
          const io = {
            ...fullAtRename,
            rename: async (a: string, b: string) => {
              if (b === file()) failed = true;
              return fullAtRename.rename(a, b);
            },
            readFile: async (path: string) => {
              if (
                failed &&
                path.endsWith(AGENT_WRITE) &&
                (++reads === 1 || fault === "persistently")
              )
                throw Object.assign(new Error("too many files"), { code: "EMFILE" });
              return readFileSync(path);
            },
          };
          expect(await step(textTo("Two"), { io })).toMatchObject({
            ok: false,
            refusal: { code: "project.write.diskFull" },
          });
          if (fault === "persistently") expect(reads).toBe(2);
          else expect(reads).toBeGreaterThanOrEqual(2);
          const kept = await readAgentNotes(dir);
          expect(kept.slice(0, notes.length)).toEqual(notes);
          if (fault === "once") expect(kept).toEqual(notes);
          expect(await readRequest(dir, as.agent, as.request)).toEqual(previous);
          expect(textOf()).toBe("One");
        },
      );

      it.each([
        { fault: "write", first: true },
        { fault: "rename", first: true },
        { fault: "write", first: false },
        { fault: "rename", first: false },
      ])(
        "failed marker $fault stops a tracked edit before saving (first step $first, #397)",
        async ({ fault, first }) => {
          const base = await inspectId();
          if (!first)
            expect(await step(textTo("One"), { base })).toMatchObject({ ok: true, written: true });
          const previous = await readRequest(dir, as.agent, as.request);
          const notes = await readAgentNotes(dir);
          const before = readFileSync(file());
          const options = first ? { base } : {};
          let projectAttempts = 0;
          const markerError = () =>
            Object.assign(new Error("tracking unavailable"), { code: "EIO" });
          const io = {
            writeFile: async (path: string, data: string | Uint8Array) => {
              if (path.startsWith(`${file()}.`)) ++projectAttempts;
              if (fault === "write" && path.includes(".json.pending.")) throw markerError();
              writeFileSync(path, data);
            },
            rename: async (a: string, b: string) => {
              if (fault === "rename" && b.endsWith(".json.pending")) throw markerError();
              renameSync(a, b);
            },
          };
          const failed = await step(textTo("Two"), { ...options, io });
          expect(failed).toMatchObject({
            ok: false,
            refusal: {
              index: null,
              code: "project.write.ioFailed",
              errno: "EIO",
              message: expect.stringContaining("request"),
              fix: expect.stringContaining("apply again"),
            },
          });
          expect(projectAttempts).toBe(0);
          expect(readFileSync(file())).toEqual(before);
          expect(await readRequest(dir, as.agent, as.request)).toEqual(previous);
          expect(await readAgentNotes(dir)).toEqual(notes);
          expect(await step(textTo("Two"), options)).toMatchObject({ ok: true, written: true });
          writeFileSync(file(), before); // the user undoes the successful retry
          expect(await step(textTo("Three"), options)).toMatchObject({
            ok: false,
            refusal: { code: "conflict.changedSince" },
          });
          expect(readFileSync(file())).toEqual(before);
          // A command outside the request can still save on a drive that refuses its marker.
          expect(await applyCalls(dir, textTo("Other"), ctx(), io)).toMatchObject({
            ok: true,
            written: true,
          });
        },
      );

      /** The project temp file fills the disk. Restoring the request may itself fail. */
      const fullAtWrite = (fault: "write" | "read" | "cleanup") => {
        let full = false;
        const noSpace = () => Object.assign(new Error("full"), { code: "ENOSPC" });
        return {
          writeFile: async (path: string, bytes: string | Uint8Array) => {
            if (path.startsWith(`${file()}.`)) full = true;
            if (full && (fault !== "read" || path.startsWith(`${file()}.`))) throw noSpace();
            writeFileSync(path, bytes);
          },
          readFile: async (path: string) => {
            if (full && fault === "read" && path.includes(join(".kinetic", "requests")))
              throw Object.assign(new Error("unreadable"), { code: "EIO" });
            return readFileSync(path);
          },
          unlink: async (path: string) => {
            if (full && fault === "cleanup" && path.includes(join(".kinetic", "requests")))
              throw noSpace();
            await REAL_IO.unlink(path);
          },
        };
      };

      const failures = [
        { fault: "write", first: true },
        { fault: "write", first: false },
        { fault: "read", first: true },
        { fault: "read", first: false },
      ] as const;
      const failedStep = async ({ fault, first }: (typeof failures)[number]) => {
        const base = await inspectId();
        if (!first)
          expect(await step(textTo("One"), { base })).toMatchObject({ ok: true, written: true });
        const previous = await readRequest(dir, as.agent, as.request);
        const before = readFileSync(file());
        const options = first ? { base } : {};
        expect(await step(textTo("Two"), { ...options, io: fullAtWrite(fault) })).toMatchObject({
          ok: false,
          refusal: { code: "project.write.diskFull" },
        });
        expect(readFileSync(file())).toEqual(before);
        return { options, previous };
      };

      it.each(failures)(
        "retry works even if rollback cannot $fault (first step $first, #397)",
        async (failure) => {
          const { options, previous } = await failedStep(failure);
          expect(await readRequest(dir, as.agent, as.request)).toEqual(previous);
          expect(await step(textTo("Two"), options)).toMatchObject({ ok: true, written: true });
        },
      );

      it.each(failures)(
        "a matching user edit stays theirs when rollback cannot $fault (first step $first, #397)",
        async (failure) => {
          const { options } = await failedStep(failure);
          userRuns(textTo("Two"));
          expect(await step(textTo("Three"), options)).toMatchObject({
            ok: false,
            refusal: { code: "conflict.changedSince" },
          });
          expect(textOf()).toBe("Two");
        },
      );

      it("an interrupted request cannot claim a project write until a fresh read (#397)", async () => {
        const base = await inspectId();
        await step(textTo("One"), { base });
        expect(await step(textTo("Two"), { io: fullAtWrite("cleanup") })).toMatchObject({
          ok: false,
          refusal: { code: "project.write.diskFull" },
        });
        userRuns(textTo("Two"));
        for (const options of [{}, { base }, { base: await inspect() }, {}])
          expect(await step(textTo("Three"), options)).toMatchObject({
            ok: false,
            refusal: { code: "conflict.baseUnknown" },
          });
        expect(textOf()).toBe("Two");
        expect(await step(textTo("Three"), { base: await inspectId() })).toMatchObject({
          ok: true,
          written: true,
        });
      });

      it.each(["stamp", "cleanup"])(
        "an unreadable marker after failed %s cannot make an undo safe to overwrite (#397, #427)",
        async (fault) => {
          const base = await inspectId();
          let saved = false;
          const io = {
            ...QUICK,
            rename: async (a: string, b: string) => {
              if (fault === "stamp" && saved && b.includes(join(".kinetic", "requests")))
                throw Object.assign(new Error("full"), { code: "ENOSPC" });
              renameSync(a, b);
              if (b === file()) saved = true;
            },
            unlink: async (path: string) => {
              if (fault === "cleanup" && saved && path.endsWith(".json.pending"))
                throw Object.assign(new Error("unavailable"), { code: "EIO" });
              await REAL_IO.unlink(path);
            },
          };
          expect(await step(textTo("One"), { base, io })).toMatchObject({
            ok: true,
            written: true,
          });
          expect(textOf()).toBe("One");
          expect(await readRequest(dir, as.agent, as.request)).toMatchObject({ last: null });
          writeFileSync(file(), TEXT);
          const unreadable = {
            ...QUICK,
            lstat: async (path: string) => {
              if (path.endsWith(".pending"))
                throw Object.assign(new Error("unreadable"), { code: "EIO" });
              return REAL_IO.lstat(path);
            },
          };
          expect(await step(textTo("Two"), { base, io: unreadable })).toMatchObject({
            ok: false,
            refusal: { code: "conflict.baseUnknown" },
          });
          expect(await step(textTo("Two"))).toMatchObject({
            ok: false,
            refusal: { code: "conflict.baseUnknown" },
          });
          expect(readFileSync(file(), "utf8")).toBe(TEXT);
          expect(await step(textTo("Two"), { base: await inspectId() })).toMatchObject({
            ok: true,
            written: true,
          });
        },
      );

      it.each([false, true])(
        "failed recovery keeps the earlier interruption until a new read is recorded (user undo %s, #397)",
        async (undo) => {
          await step(textTo("One"), { base: await inspectId() });
          const one = readFileSync(file());
          let recovering = false;
          let attempts = 0;
          const io = {
            writeFile: async (path: string, bytes: string | Uint8Array) => {
              if (recovering && path.startsWith(`${file()}.`)) ++attempts;
              writeFileSync(path, bytes);
            },
            rename: async (a: string, b: string) => {
              if (b.includes(join(".kinetic", "requests")) && b.endsWith(".json")) {
                // Two lands without its stamp. The user can undo it while the next step
                // tries to record that it saw Two. The regular request file still says One.
                if (recovering && undo) writeFileSync(file(), one);
                throw Object.assign(new Error("unavailable"), { code: "EIO" });
              }
              renameSync(a, b);
            },
          };
          expect(await step(textTo("Two"), { io })).toMatchObject({
            ok: true,
            written: true,
          });
          expect(textOf()).toBe("Two");
          const blocked = { ok: false, refusal: { code: "conflict.baseUnknown" } };
          expect(await step(textTo("Three"))).toMatchObject(blocked);
          const pending = await readRequest(dir, as.agent, as.request);
          const base = await inspectId();
          recovering = true;
          const retry = await step(textTo("Three"), { base, io });
          // Once the disk recovers, a step without a base must never resume from One.
          expect(await step(textTo("Four"))).toMatchObject(blocked);
          expect(textOf()).toBe(undo ? "One" : "Two");
          expect(retry).toMatchObject({
            ok: false,
            refusal: { code: "project.write.ioFailed", errno: "EIO" },
          });
          expect(attempts).toBe(0);
          expect(await readRequest(dir, as.agent, as.request)).toEqual(pending);
          if (undo) {
            expect(await step(textTo("Three"), { base })).toMatchObject({
              ok: false,
              refusal: { code: "conflict.changedSince" },
            });
            expect(textOf()).toBe("One");
          }
          expect(
            await step(textTo("Three"), { base: undo ? await inspectId() : base }),
          ).toMatchObject({ ok: true, written: true });
          expect(await step(textTo("Four"))).toMatchObject({ ok: true, written: true });
        },
      );

      it("a failed rename lets the same step retry with its original read on the first try (#397)", async () => {
        const base = newReadId(await inspect());
        expect(await step(textTo("One"), { base, io: fullAtRename })).toMatchObject({
          ok: false,
          refusal: { code: "project.write.diskFull" },
        });
        expect(readFileSync(file(), "utf8")).toBe(TEXT);
        expect(await readRequest(dir, as.agent, as.request)).toBeNull();
        expect(await step(textTo("One"), { base })).toMatchObject({ ok: true, written: true });
        expect(textOf()).toBe("One");
      });

      it("a failed later step keeps previous steps and still respects the user's undo (#397)", async () => {
        const base = newReadId(await inspect());
        expect(await step(textTo("One"), { base })).toMatchObject({ ok: true, written: true });
        const previous = await readRequest(dir, as.agent, as.request);
        expect(await step(textTo("Two"), { io: fullAtRename })).toMatchObject({
          ok: false,
          refusal: { code: "project.write.diskFull" },
        });
        expect(textOf()).toBe("One");
        expect(await readRequest(dir, as.agent, as.request)).toEqual(previous);
        expect(await step(textTo("Two"))).toMatchObject({ ok: true, written: true });
        writeFileSync(file(), TEXT);
        expect(await step(textTo("Three"), { base })).toMatchObject({
          ok: false,
          refusal: { code: "conflict.changedSince" },
        });
        expect(readFileSync(file(), "utf8")).toBe(TEXT);
      });

      it("a failed rename doesn't make a later edit by the user the request's own (#397)", async () => {
        const base = await inspectId();
        expect(await step(textTo("One"), { base, io: fullAtRename })).toMatchObject({ ok: false });
        userEdit((d) => {
          titleOf(d).props.text = "One";
        });
        expect(await step(textTo("Two"), { base })).toMatchObject({
          ok: false,
          refusal: { code: "conflict.changedSince" },
        });
        expect(textOf()).toBe("One");
      });

      it("a write that failed leaves the next read a new one", async () => {
        expect(
          await step(textTo("One"), { base: await inspectId(), io: fullAtRename }),
        ).toMatchObject({
          ok: false,
        });
        expect(await step(textTo("One"), { base: await inspectId() })).toMatchObject({ ok: true });
      });

      it("a refused older read leaves the request as it was, for a step without a base", async () => {
        const one = await inspectId();
        await step(textTo("One"), { base: await inspectId() });
        const was = await readRequest(dir, "Claude", "r-1");
        expect(await step(textTo("Two"), { base: one })).toMatchObject({ ok: false });
        expect(await readRequest(dir, "Claude", "r-1")).toMatchObject({ ...was });
        expect(await step(textTo("Two"))).toMatchObject({ ok: true, written: true });
      });

      it("a read older than one only tried in a dry run is refused too", async () => {
        await step(textTo("One"), { base: await inspectId() });
        const [older, newer] = [await inspectId(), await inspectId()];
        expect(await step(textTo("Two"), { base: newer, dryRun: true })).toMatchObject({
          ok: true,
        });
        await refusedAsOlder(older);
      });

      it("so is the id of a dry run another step wrote during", async () => {
        const base = await inspectId();
        let reads = 0;
        const io = {
          ...QUICK,
          readFile: async (path: string) => {
            const bytes = readFileSync(path);
            // the dry run has its bytes; then the step lands
            if (path === file() && ++reads === 2) await step(textTo("One"), { base });
            return bytes;
          },
        };
        const o = { agent: "Claude", base: base.slice(0, 16), dryRun: true };
        const dry = await applyCalls(dir, textTo("One"), ctx(), io, undefined, o);
        expect(textOf()).toBe("One");
        if (!dry.ok || dry.revision === null) throw new Error("no revision");
        writeFileSync(file(), TEXT);
        await refusedAsOlder(dry.revision);
      });

      it("two steps at once from two reads: the second is refused, neither is lost or written over", async () => {
        const [one, two] = [await inspectId(), await inspectId()];
        const done = await Promise.all([
          step(textTo("One"), { base: one }),
          step(colorTo("#ff0000"), { base: two }),
        ]);
        // whichever came second
        expect(done.filter((r) => r.ok)).toHaveLength(1);
        const again = done[0].ok ? colorTo("#ff0000") : textTo("One");
        expect(await step(again, { base: await inspectId() })).toMatchObject({ ok: true });
        expect([textOf(), colorOf()]).toEqual(["One", "#ff0000"]);
        // both are the request's own, so it may change them again
        expect(await step([...textTo("Two"), ...colorTo("#00ff00")])).toMatchObject({ ok: true });
      });

      it("after a mistyped base the right one still goes through", async () => {
        await step(textTo("One"), { base: await inspectId() });
        const base = await inspectId();
        const typo = `${base[0] === "a" ? "b" : "a"}${base.slice(1)}`;
        const unknown = { ok: false, refusal: { code: "conflict.baseUnknown" } };
        expect(await step(textTo("Two"), { base: typo })).toMatchObject(unknown);
        expect(await step(textTo("Two"))).toMatchObject(unknown);
        expect(await step(textTo("Two"), { base })).toMatchObject({ ok: true, written: true });
      });

      it("a refused step doesn't make the read given next an older one", async () => {
        await step(textTo("One"), { base: await inspectId() });
        userEdit((d) => {
          titleOf(d).props.text = "User";
        });
        const base = await inspectId();
        expect(await step(textTo("Two"))).toMatchObject({ ok: false });
        expect(await step(textTo("Two"), { base })).toMatchObject({ ok: true, written: true });
      });

      it("a read again after an undo is a read, of a state the request knew too", async () => {
        await step(textTo("One"), { base: await inspectId() });
        writeFileSync(file(), TEXT);
        expect(await step(textTo("Two"), { base: await inspectId() })).toMatchObject({
          ok: true,
          written: true,
        });
      });

      it("the clock set back: one refusal, then a read again goes through", async () => {
        const real = Date.now;
        const unused = await inspectId();
        await step(textTo("One"), { base: await inspectId() });
        writeFileSync(file(), TEXT);
        const clock = vi.spyOn(Date, "now").mockImplementation(() => real() - 3_600_000);
        try {
          // a read made now looks older than the request's last step
          await refusedAsOlder(await inspectId());
          // from then on the request goes by the clock as it is
          writeFileSync(file(), TEXT);
          expect(await step(textTo("Two"), { base: await inspectId() })).toMatchObject({
            ok: true,
          });
          // a read from before, unused, is still no new one, though its time is later
          writeFileSync(file(), TEXT);
          await refusedAsOlder(unused);
        } finally {
          clock.mockRestore();
        }
      });

      it("a written step gives an id of its own, which the ledger knows", async () => {
        const one = await step(textTo("One"), { base: await inspectId() });
        if (!one.ok || one.revision === null) throw new Error("no revision");
        expect(parseBase(one.revision)).toEqual({
          revision: revisionOf(readFileSync(file())),
          read: expect.any(Number),
        });
        expect((await readRequest(dir, "Claude", "r-1"))?.known).toContain(one.revision);
      });

      it("a bare revision whose step was refused doesn't start the request over, as before", async () => {
        await step(textTo("One"), { base: await inspect() });
        const was = await readRequest(dir, "Claude", "r-1");
        userRuns(moveTo(20));
        const base = await inspect();
        userEdit((d) => {
          titleOf(d).props.color = "#00ff00";
        });
        expect(await step(colorTo("#ff0000"), { base })).toMatchObject({ ok: false });
        expect(await readRequest(dir, "Claude", "r-1")).toEqual({
          ...was,
          refusedAt: revisionOf(readFileSync(file())),
        });
      });

      it("goes on with a ledger written before read ids", async () => {
        const rev = await inspect();
        await recordRequest(dir, "Claude", "r-1", { last: rev, theirs: [], known: [rev] });
        userEdit((d) => {
          titleOf(d).props.text = "User";
        });
        // it doesn't say when it was written, so whether this read came after: once, to be safe
        expect(await step(textTo("One"), { base: await inspectId() })).toMatchObject({
          ok: false,
          refusal: { code: "conflict.baseUnknown" },
        });
        // a read with an id is new to it, also of a revision it knows
        expect(await step(textTo("One"), { base: await inspectId() })).toMatchObject({ ok: true });
        expect(await step(textTo("Two"))).toMatchObject({ ok: true, written: true });
      });
    });

    it("the note read back holds the request", async () => {
      await applyCalls(dir, textTo("One"), ctx(), QUICK, undefined, {
        ...as,
        base: await inspect(),
      });
      expect(await readAgentNotes(dir)).toMatchObject([{ by: "agent:Claude", request: "r-1" }]);
    });

    it("every write keeps the revision before and after it (#398)", async () => {
      const kept = () =>
        readdirSync(join(dir, ".kinetic", "revisions"))
          .map((n) => n.slice(0, 16))
          .sort();
      const other = () =>
        userEdit((d) => {
          titleOf(d).props.size = 72;
        });
      const cases: [string, () => Promise<{ base?: string; request?: string }>][] = [
        ["no base", async () => ({})],
        ["a base", async () => ({ base: await inspect() })],
        ["a request", async () => ({ base: await inspect(), request: "r-1" })],
        [
          "a base, others changed something",
          async () => {
            const base = await inspect();
            other();
            return { base };
          },
        ],
        [
          "a request, others changed something",
          async () => {
            const base = await inspect();
            other();
            return { base, request: "r-2" };
          },
        ],
      ];
      for (const [name, of] of cases) {
        writeFileSync(file(), TEXT);
        const o = await of();
        rmSync(join(dir, ".kinetic", "revisions"), { recursive: true, force: true });
        // the base's copy only: what the check itself needs
        if (o.base) await keepRevision(dir, Buffer.from(TEXT), QUICK);
        const before = revisionOf(readFileSync(file()));
        const r = await applyCalls(dir, textTo(name), ctx(), QUICK, undefined, o);
        expect(r, name).toMatchObject({ ok: true, written: true });
        expect(kept(), name).toEqual(
          expect.arrayContaining([before, revisionOf(readFileSync(file()))]),
        );
      }
    });

    it("a dry run racing a real step leaves the ledger as the real step wrote it (#398)", async () => {
      await step(textTo("One"), { base: await inspect() });
      let real: unknown;
      let raced = false;
      const io = {
        ...QUICK,
        // the real step lands just after the dry run read project.json
        readFile: async (path: string) => {
          if (raced || !path.includes(join(".kinetic", "requests"))) return readFileSync(path);
          raced = true;
          expect(await step(textTo("Two"))).toMatchObject({ ok: true, written: true });
          real = await readRequest(dir, "Claude", "r-1");
          return readFileSync(path);
        },
      };
      await applyCalls(dir, textTo("Three"), ctx(), io, undefined, { ...as, dryRun: true });
      expect(raced).toBe(true);
      expect(await readRequest(dir, "Claude", "r-1")).toEqual(real);
      // so the request goes on
      expect(await step(textTo("Four"))).toMatchObject({ ok: true, written: true });
    });
  });
});

describe("the text output", () => {
  it("a refusal: the call, where, why, what is accepted, and that nothing was written", () => {
    expect(
      formatRefusal(
        {
          index: 1,
          type: "moveClip",
          at: say`[1].payload.from`,
          code: "moveClip.badPayload",
          message: say`from must be a whole number of frames (0 or more)`,
          accepted: { type: "moveClip", payload: { clip: "box", from: 150 } },
        },
        3,
      ),
    ).toBe(
      [
        "Change 2 of 3 (moveClip) at [1].payload.from: from must be a whole number of frames (0 or more)",
        'Accepted, for example: {"type":"moveClip","payload":{"clip":"box","from":150}}',
        "Nothing was written.",
      ].join("\n"),
    );
    expect(
      formatRefusal(
        {
          index: null,
          type: null,
          at: "",
          code: "project.write.hasErrors",
          message: say`project.json is not valid JSON`,
        },
        2,
      ),
    ).toBe("project.json is not valid JSON\nNothing was written.");
    // a refusal of the file or the disk says what to do, before "Nothing was written."
    expect(
      formatRefusal(
        {
          index: null,
          type: null,
          at: "",
          code: "project.write.locked",
          message: say`another Kinetic (process 7) is writing this project`,
          fix: say`Apply again once the other Kinetic has finished writing.`,
        },
        1,
      ),
    ).toBe(
      [
        "another Kinetic (process 7) is writing this project",
        "Apply again once the other Kinetic has finished writing.",
        "Nothing was written.",
      ].join("\n"),
    );
  });

  const result = (o: Partial<ChangeResult> = {}): ChangeResult => ({
    applied: 1,
    changed: [],
    created: [],
    verify: { kind: "none" },
    warnings: [],
    ...o,
  });

  it("applied: how many changes, and whether the file changed", () => {
    expect(
      formatApplied("p/project.json", 3, {
        ok: true,
        written: true,
        result: result({ applied: 3 }),
      }),
    ).toBe("Applied 3 changes to p/project.json.");
    expect(formatApplied("p/project.json", 1, { ok: true, written: false, result: result() })).toBe(
      "Nothing to change: p/project.json already is as the batch asks.",
    );
    expect(
      formatApplied("p/project.json", 1, {
        ok: true,
        written: false,
        result: result(),
        revision: "0123456789abcdef",
      }),
    ).toBe(
      "Nothing to change: p/project.json already is as the batch asks.\nRevision: 0123456789abcdef",
    );
    expect(
      formatApplied("p/project.json", 1, {
        ok: true,
        written: true,
        result: result(),
        snapshot: { path: ".kinetic/snapshots/000003-x" },
      }),
    ).toBe(
      "Applied 1 change to p/project.json.\nThe project as it was is in .kinetic/snapshots/000003-x.",
    );
    expect(
      formatApplied("p/project.json", 1, {
        ok: true,
        written: true,
        result: result(),
        snapshot: { notTaken: ".kinetic is a file, not a folder" },
      }),
    ).toBe(
      'Applied 1 change to p/project.json.\nSnapshot not taken: ".kinetic is a file, not a folder"',
    );
  });

  it("names the revision written, the --base of a next write", () => {
    expect(
      formatApplied("p/project.json", 1, {
        ok: true,
        written: true,
        result: result(),
        revision: "0123456789abcdef",
      }),
    ).toBe("Applied 1 change to p/project.json.\nRevision: 0123456789abcdef");
  });

  it("a conflict lists each value on its own line", () => {
    const text = formatRefusal(
      {
        index: null,
        type: null,
        at: "",
        code: "conflict.changedSince",
        message: say`2 values you write changed since your read.`,
        conflicts: [
          { clip: "title", path: ["props", "text"], now: "User" },
          { path: ["settings", "fps"], now: 25 },
        ],
      },
      1,
    );
    expect(text.split("\n")).toEqual([
      "2 values you write changed since your read.",
      '  clip "title" props.text, now "User"',
      "  settings.fps, now 25",
      "Nothing was written.",
    ]);
  });

  it("says how to check the change, and of a dry run only that nothing was written", () => {
    const frames = result({
      verify: {
        kind: "frames",
        ranges: [
          { from: 120, to: 179 },
          { from: 200, to: 200 },
        ],
      },
    });
    expect(formatApplied("p/project.json", 1, { ok: true, written: true, result: frames })).toBe(
      "Applied 1 change to p/project.json.\nTo check it, render frames 120-179 and 200 (kinetic render-frame).",
    );
    expect(
      formatApplied("p/project.json", 2, {
        ok: true,
        written: false,
        dryRun: true,
        wouldWrite: true,
        result: result({
          applied: 2,
          verify: { kind: "project", why: "", ranges: [{ from: 5, to: 9 }] },
        }),
      }),
    ).toBe("Dry run: 2 changes would apply to p/project.json; nothing was written.");
    expect(
      formatApplied("p/project.json", 1, {
        ok: true,
        written: true,
        result: result({ verify: { kind: "project", why: "" } }),
      }),
    ).toContain("render frames across the project (kinetic render-frame)");
    expect(
      formatApplied("p/project.json", 1, {
        ok: true,
        written: true,
        result: result({
          verify: { kind: "read" },
          warnings: [say`Clip ${quoted("box")}: Unknown key ${quoted("x")}`],
        }),
      }),
    ).toBe(
      'Applied 1 change to p/project.json.\nTo check it, read the project back (kinetic inspect).\nWarning: Clip "box": Unknown key "x"',
    );
  });
});

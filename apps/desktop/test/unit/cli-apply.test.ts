/**
 * `kinetic apply` (plan Task 22): a batch file is read into calls, checked (known, public, the
 * right shape) and written through the app's own write path, all or nothing. Every refusal names
 * the call's index, its type, where in the batch file, and what would be accepted; nothing is
 * written then. Each test works in its own temp folder.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import {
  CURRENT_SCHEMA_VERSION,
  createOperationContext,
  exampleProject,
  migrateText,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyCalls, formatApplied, formatRefusal, readBatch } from "../../src/main/cli-apply.js";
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
    expect(bad.refusal.reason).toMatch(/^The batch file is not valid JSON/);
    expect(bad.refusal.example).toEqual([
      { type: "moveClip", payload: { clip: "box", from: 150 } },
    ]);
    expect(readBatch('{"type":"removeClip"}')).toMatchObject({
      refusal: { reason: expect.stringMatching(/must be a JSON list of calls/) },
    });
    expect(readBatch("[]")).toMatchObject({
      refusal: { reason: expect.stringMatching(/has no calls/) },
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
        reason: expect.stringMatching(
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
        reason: expect.stringMatching(
          /^"replaceDocument" is internal to Kinetic \(its own undo steps and outside edits\): kinetic apply can't run it\./,
        ),
      },
    });
  });

  it("refuses a payload of the wrong shape at its path, with the operation's example", () => {
    const r = readBatch('[{"type":"moveClip","payload":{"clip":"box","from":"soon"}}]');
    expect(r).toEqual({
      refusal: {
        index: 0,
        type: "moveClip",
        at: "[0].payload.from",
        reason: "from must be a whole number of frames (0 or more)",
        example: { type: "moveClip", payload: { clip: "box", from: 150 } },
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

  it("refuses a core project setting with a bad value, as the app does", () => {
    expect(
      readBatch(
        '[{"type":"setProjectPref","payload":{"id":"kinetic.project.snapshotsKept","value":"lots"}}]',
      ),
    ).toMatchObject({ refusal: { index: 0, type: "setProjectPref", at: "[0].payload" } });
  });
});

describe("applyCalls", () => {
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
    expect(none).toEqual({ ok: true, written: false, changed: [] });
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
        reason: 'Track "Locked" is locked. Unlock it to change its clips.',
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
    expect(r).toMatchObject({ ok: true, written: false, changed: [] });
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
        fix: `Run \`kinetic validate ${dir}\` to see what is wrong with project.json, fix it, then apply again.`,
      },
    });
    expect(readFileSync(file(), "utf8")).toBe("{ broken");
  });
});

describe("the text output", () => {
  it("a refusal: the call, where, why, what is accepted, and that nothing was written", () => {
    expect(
      formatRefusal(
        {
          index: 1,
          type: "moveClip",
          at: "[1].payload.from",
          reason: "from must be a whole number of frames (0 or more)",
          example: { type: "moveClip", payload: { clip: "box", from: 150 } },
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
        { index: null, type: null, at: "", reason: "project.json is not valid JSON" },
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
          reason: "another Kinetic (process 7) is writing this project",
          fix: "Apply again once the other Kinetic has finished writing.",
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

  it("applied: how many changes, and whether the file changed", () => {
    expect(
      formatApplied("p/project.json", 3, { ok: true, written: true, changed: [{ path: [] }] }),
    ).toBe("Applied 3 changes to p/project.json.");
    expect(formatApplied("p/project.json", 1, { ok: true, written: false, changed: [] })).toBe(
      "Nothing to change: p/project.json already is as the batch asks.",
    );
    const changed = [{ path: [] }];
    expect(
      formatApplied("p/project.json", 1, {
        ok: true,
        written: true,
        changed,
        snapshot: { path: ".kinetic/snapshots/000003-x" },
      }),
    ).toBe(
      "Applied 1 change to p/project.json.\nThe project as it was is in .kinetic/snapshots/000003-x.",
    );
    expect(
      formatApplied("p/project.json", 1, {
        ok: true,
        written: true,
        changed,
        snapshot: { notTaken: ".kinetic is a file, not a folder" },
      }),
    ).toBe(
      "Applied 1 change to p/project.json.\nSnapshot not taken: .kinetic is a file, not a folder",
    );
  });
});

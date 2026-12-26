/**
 * Writing project.json (plan Task 10): `applyProjectOperation` reads the file fresh, refuses a
 * change that adds errors, writes only what the operation changed, never overwrites an edit made on disk
 * meanwhile, and replaces the file atomically (temp file, flush, rename) through a symlink with its
 * mode kept. Every test works in its own temp folder.
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { rename as realRename, writeFile as realWriteFile } from "node:fs/promises";
import { join } from "node:path";
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS, p, quoted, say } from "@kinetic/engine";
import {
  CURRENT_SCHEMA_VERSION,
  createOperationContext,
  MAX_PREF_BYTES,
  migrateText,
  prefCallOf,
  validateProject,
  versionProblem,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fileChoice } from "../../src/main/asset-choice.js";
import { type FileIo, ioOf, REAL_IO } from "../../src/main/atomic-file.js";
import { buildLoadPayload } from "../../src/main/load-payload.js";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import { keyframeIdsFor } from "../../src/main/project-upgrade.js";
import {
  applyProjectBatch,
  applyProjectOperation,
  backupBeforeUpgrade,
  forgetProjectBytes,
  KEEP_TOTAL_BYTES,
  planWrite,
  projectBytesKept,
  rememberBytes,
  writeDocumentOf,
} from "../../src/main/project-write.js";
import { checkScopedWrite, projectPrefProblem } from "../../src/main/settings.js";
import { withWriteLock } from "../../src/main/write-lock.js";
import { defineSetting } from "../../src/shared/settings/define.js";
import { copyExample, EXAMPLE_SOURCE } from "../helpers/example.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

/** The files beside project.json, but for `.kinetic` (the write lock's folder, `write-lock.ts`). */
const besideIt = () => readdirSync(dir).filter((n) => n !== ".kinetic");

const example = join(EXAMPLE_SOURCE, "project.json");
/** The example as it ships: a version 1 file. */
const V1 = readFileSync(example, "utf8");
/** The example upgraded: what most tests start from, so only the operation changes the file. */
const SAMPLE = (() => {
  const m = migrateText(V1);
  if ("problem" in m) throw new Error(m.problem.message);
  return m.text;
})();

let dir: string;
beforeEach(() => {
  dir = realTempDir("kinetic-project-write-");
});
afterEach(() => {
  chmodSync(dir, 0o755);
  rmSync(dir, { recursive: true, force: true });
});

const file = () => join(dir, "project.json");
const read = () => readFileSync(file(), "utf8");
// The same IO also renames the write lock's token before the project is read.
function projectRename(rename: FileIo["rename"]): FileIo["rename"] {
  return (from, to) => (to === file() ? rename(from, to) : realRename(from, to));
}
const set = (id: string, value?: unknown) => ({
  type: "setProjectPref",
  payload: value === undefined ? { id } : { id, value },
});
/** chmod does not stop root, and Windows has no POSIX modes. */
const noChmod = process.platform === "win32" || process.getuid?.() === 0;

/** The text with the prefs member (and the comma before it) cut out. */
function withoutPrefs(text: string): string {
  return text.replace(/,\s*"prefs": \{[^}]*\}/, "");
}

/** SAMPLE with the clips named given a start before the video's (a hand-written error each). */
function broken(starts: Record<string, number>): string {
  const doc = JSON.parse(SAMPLE) as { tracks: { clips: { id: string; from: number }[] }[] };
  for (const t of doc.tracks)
    for (const c of t.clips) if (c.id in starts) c.from = starts[c.id] ?? 0;
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** The validation errors of a project.json text, as "code at path". */
function errorsOn(text: string): string[] {
  return validateProject(JSON.parse(text), BUILTIN_COMPONENTS, BUILTIN_MODIFIERS)
    .problems.filter((p) => p.severity === "error" && p.code !== "unknown-component")
    .map((p) => `${p.code} ${p.message} at ${p.path.join(".")}`);
}

describe("applyProjectOperation", () => {
  it.each(["undo", "redo", "change"] as const)(
    "keeps an inverse per call for History flips only (%s)",
    async (step) => {
      writeFileSync(file(), SAMPLE);
      const flag = "test.prefs.flag";
      const other = "test.prefs.other";
      const r = await applyProjectBatch(
        dir,
        [set(flag, true), set(other), set(flag)],
        {},
        undefined,
        undefined,
        undefined,
        undefined,
        { step, flip: true },
      );
      if ("problem" in r) throw new Error(r.reason);
      expect(read()).toBe(SAMPLE);
      expect(r.exact).toBeUndefined();
      // Retry Save also checks for outside saves, but is still a new change.
      if (step === "change") return expect(r.inverse).toEqual([]);
      expect(r.inverse).toHaveLength(3);
      await applyProjectOperation(dir, set(other, 7));
      for (const [i, call] of r.inverse.entries()) {
        expect(await applyProjectOperation(dir, call)).toHaveProperty("inverse");
        const prefs = JSON.parse(read()).prefs;
        expect(prefs[flag]).toBe(i < 2 ? true : undefined);
        expect(prefs[other]).toBe(7);
      }
    },
  );

  it("a single unchanged write still returns an executable, harmless inverse", async () => {
    writeFileSync(file(), SAMPLE);
    const same = await applyProjectOperation(dir, set("test.prefs.flag"));
    if (!("inverse" in same)) throw new Error(same.reason);
    expect(same.inverse).toBeDefined();
    expect(same.exact).toBeUndefined();
    await applyProjectOperation(dir, set("test.prefs.flag", true));
    const latest = read();
    const back = await applyProjectOperation(dir, same.inverse);
    expect(back).toHaveProperty("inverse");
    expect(read()).toBe(latest);
  });

  it.each([false, true])(
    "attributes a refused inverse before a no-op to its original call (leading change %s)",
    async (leading) => {
      const doc = JSON.parse(SAMPLE);
      doc.prefs = { "test.prefs.big": "x".repeat(65_537) };
      const text = JSON.stringify(doc);
      writeFileSync(file(), text);
      const { id, name } = doc.tracks[0];
      const result = await applyProjectBatch(
        dir,
        [
          ...(leading ? [set("test.prefs.other", 1)] : []),
          set("test.prefs.big", 5),
          { type: "setTrackMeta", payload: { track: id, name } },
        ],
        {},
        projectPrefProblem,
      );
      expect(result).toMatchObject({
        problem: { key: "project.write.undoImpossible", id: "test.prefs.big" },
        at: { index: leading ? 1 : 0 },
        refusal: { code: "setProjectPref.undoImpossible" },
      });
      expect(read()).toBe(text);
    },
  );

  describe("a single value inverse for a mixed batch", () => {
    const track = { id: "t2", name: "Before", kind: "visual", clips: [] };
    const rename = [
      { type: "removeTrack", payload: { track: track.id } },
      { type: "addTrack", payload: { track: { ...track, name: "After" } } },
    ];
    const big = "test.prefs.big";
    const flag = "test.prefs.flag";
    const project = (prefs: Record<string, unknown>) =>
      JSON.stringify({ ...JSON.parse(SAMPLE), tracks: [track], prefs });
    const oversized = "x".repeat(MAX_PREF_BYTES + 1);
    const half = "x".repeat(MAX_PREF_BYTES / 2);

    it.each([
      ["a replacement", oversized, [set(big, 5)]],
      ["removal of the last pref", oversized, [set(big)]],
      ["repeated writes", oversized, [set(big, 5), set(big, 6)]],
      ["a nested edit", { a: half, b: half }, [set(big, { a: half, b: 5 })]],
    ] as const)("checks the original pref before %s", async (_name, original, edits) => {
      const text = project({ [big]: original });
      writeFileSync(file(), text);
      const calls = [...rename, ...edits];
      const plan = planWrite(
        Buffer.from(text),
        calls,
        createOperationContext(),
        projectPrefProblem,
      );
      const result = await applyProjectBatch(dir, calls, {}, projectPrefProblem);
      expect(result).toMatchObject({
        problem: { key: "project.write.undoImpossible", id: big },
        at: { index: rename.length },
        refusal: { code: "setProjectPref.undoImpossible" },
      });
      expect(plan).toEqual(result);
      expect(read()).toBe(text);
    });

    it("attributes a refused removal to the first write after an absent pref's no-op", async () => {
      const text = project({ [big]: oversized });
      writeFileSync(file(), text);
      const calls = [...rename, set(flag), set(flag, 1), set(flag, 2)];
      const result = await applyProjectBatch(dir, calls, {}, (inv) =>
        prefCallOf(inv)?.id === flag ? say`no` : projectPrefProblem(inv),
      );
      expect(result).toMatchObject({
        problem: { key: "project.write.undoImpossible", id: flag },
        at: { index: rename.length + 1 },
        refusal: { code: "setProjectPref.undoImpossible" },
      });
      expect(read()).toBe(text);
    });

    it("leaves an oversized sibling, no-op and cancelled pref alone through Undo and Redo", async () => {
      const other = "test.prefs.other";
      const original = { on: true };
      const text = project({ [big]: oversized, [other]: original, [flag]: 1 });
      writeFileSync(file(), text);
      const calls = [
        ...rename,
        set(other, original),
        set(other, 2),
        set(other, original),
        set(flag, 3),
      ];
      const result = await applyProjectBatch(dir, calls, {}, (inv) =>
        prefCallOf(inv)?.id === other ? say`no` : projectPrefProblem(inv),
      );
      if ("problem" in result) throw new Error(result.reason);
      expect(result.inverse.map((c) => c.type)).toEqual(["restoreValues"]);
      const changed = read();
      expect(JSON.parse(changed).prefs).toEqual({ [big]: oversized, [other]: original, [flag]: 3 });
      const flip = (inverse: typeof result.inverse, step: "undo" | "redo") =>
        applyProjectBatch(dir, inverse, {}, projectPrefProblem, undefined, undefined, undefined, {
          step,
          flip: true,
        });
      const back = await flip(result.inverse, "undo");
      if ("problem" in back) throw new Error(back.reason);
      expect(read()).toBe(text);
      expect(await flip(back.inverse, "redo")).toHaveProperty("inverse");
      expect(read()).toBe(changed);
    });
  });

  it("keeps fitted ends in range through a dry run, save, Undo and rebased Redo", async () => {
    const doc = JSON.parse(SAMPLE);
    doc.settings.durationFrames = "fit";
    const clip = { id: "box", component: "Rect", from: 0, duration: 1, props: {} };
    doc.tracks = [{ ...doc.tracks[0], clips: [clip] }];
    const text = JSON.stringify(doc);
    writeFileSync(file(), text);
    const move = (from: number) => ({ type: "moveClip", payload: { clip: clip.id, from } });
    const beyond = move(Number.MAX_SAFE_INTEGER);
    const refused = {
      problem: { key: "project.write.refused" },
      reason: expect.stringMatching(/frame range/),
    };
    expect(planWrite(Buffer.from(text), [beyond], createOperationContext())).toMatchObject(refused);
    expect(await applyProjectOperation(dir, beyond)).toMatchObject(refused);
    expect(read()).toBe(text);

    const last = await applyProjectOperation(dir, move(Number.MAX_SAFE_INTEGER - 1));
    if (!("inverse" in last)) throw new Error(last.reason);
    const undo = await applyProjectOperation(dir, last.inverse, {}, undefined, last.exact);
    if (!("inverse" in undo)) throw new Error(undo.reason);
    expect(read()).toBe(text);
    clip.duration = 2;
    writeFileSync(file(), JSON.stringify(doc));
    expect(await applyProjectOperation(dir, undo.inverse, {}, undefined, undo.exact)).toMatchObject(
      refused,
    );
    expect(read()).toBe(JSON.stringify(doc));
  });

  it("refuses an unsafe fitted end on disk before it can become an Undo target", async () => {
    const doc = JSON.parse(SAMPLE);
    doc.settings.durationFrames = "fit";
    const clip = {
      id: "box",
      component: "Rect",
      from: 1,
      duration: Number.MAX_SAFE_INTEGER,
      props: {},
    };
    doc.tracks = [{ ...doc.tracks[0], clips: [clip] }];
    const broken = JSON.stringify(doc);
    writeFileSync(file(), broken);
    const repair = { type: "moveClip", payload: { clip: clip.id, from: 0 } };
    expect(await applyProjectOperation(dir, repair)).toMatchObject({
      reason: expect.stringMatching(/frame range.*project\.json/),
    });
    expect(read()).toBe(broken);

    clip.from = 0;
    const good = JSON.stringify(doc);
    writeFileSync(file(), good);
    const exact = {
      before: rememberBytes(Buffer.from(broken)),
      after: rememberBytes(Buffer.from(good)),
    };
    const back = { type: "moveClip", payload: { clip: clip.id, from: 1 } };
    expect(await applyProjectOperation(dir, back, {}, undefined, exact)).toMatchObject({
      problem: { key: "project.write.refused" },
    });
    // The writer uses the kept bytes verbatim even when the operation would give a safe length.
    expect(
      await applyProjectOperation(dir, set("test.prefs.flag", true), {}, undefined, exact),
    ).toMatchObject({ problem: { key: "project.write.refused" } });
    expect(read()).toBe(good);
  });

  it("adds the pref and leaves every other byte of a hand-written file alone", async () => {
    const tabs = SAMPLE.replace(/\n/g, "\r\n").replace(/ {2}/g, "\t");
    writeFileSync(file(), tabs);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect(r).toEqual({ inverse: set("test.prefs.flag"), exact: expect.any(Object) });
    const out = read();
    expect(JSON.parse(out).prefs).toEqual({ "test.prefs.flag": true });
    expect(withoutPrefs(out)).toBe(tabs);
  });

  it("applies the inverse to give back the file byte for byte", async () => {
    writeFileSync(file(), SAMPLE);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    if (!("inverse" in r)) throw new Error("refused");
    const back = await applyProjectOperation(dir, r.inverse);
    expect("inverse" in back).toBe(true);
    expect(read()).toBe(SAMPLE);
  });

  it("refuses a project.json that isn't valid JSON, and leaves it as it was", async () => {
    const broken = `${SAMPLE.slice(0, 40)}`;
    writeFileSync(file(), broken);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect(r).toMatchObject({ problem: { key: "project.write.hasErrors" } });
    expect(read()).toBe(broken);
  });

  it.each([
    ["0", 0],
    ["-1", -1],
    ["2.5", 2.5],
    ['"3"', "3"],
    ["null", null],
    ["missing", undefined],
  ])(
    "refuses a schemaVersion the reader refuses (%s), as the reader does (#78 P3)",
    async (_n, v) => {
      const doc = JSON.parse(SAMPLE) as Record<string, unknown>;
      if (v === undefined) delete doc.schemaVersion;
      else doc.schemaVersion = v;
      const text = `${JSON.stringify(doc, null, 2)}\n`;
      writeFileSync(file(), text);
      const readerSays = versionProblem(JSON.parse(text));
      expect(readerSays).not.toBeNull();
      const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
      expect(r).toMatchObject({
        problem: { key: "project.write.hasErrors" },
        reason: expect.stringContaining(readerSays?.message ?? ""),
      });
      expect(read()).toBe(text);
    },
  );

  it("writes a change to a project.json with errors when it adds none (#259)", async () => {
    const bad = SAMPLE.replace('"fps": 30', '"fps": "fast"');
    writeFileSync(file(), bad);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect("inverse" in r).toBe(true);
    expect(JSON.parse(read()).prefs).toEqual({ "test.prefs.flag": true });
  });

  it("removing a broken hand-written clip is written: the errors only shrink (#259)", async () => {
    writeFileSync(file(), broken({ cap1: -5, cap3: -7 }));
    const before = errorsOn(read());
    const r = await applyProjectOperation(dir, { type: "removeClip", payload: { clip: "cap1" } });
    expect("inverse" in r).toBe(true);
    const after = errorsOn(read());
    // cap1's own error goes, and so does its overlap with cap3 (-5..55 and -7..53: r3 R-m2)
    expect(after.length).toBeLessThan(before.length);
    // the other broken clip's error is still there, at its new place
    expect(after).toEqual([expect.stringContaining("from")]);
  });

  it("removing a clip before one with no id is written: its error didn't move (r3 m6)", async () => {
    const doc = JSON.parse(SAMPLE) as { tracks: { clips: Record<string, unknown>[] }[] };
    const clips = doc.tracks.find((t) => t.clips.some((c) => c.id === "cap1"))?.clips ?? [];
    const last = clips[clips.length - 1];
    if (last === undefined || last.id === "cap1") throw new Error("needs a clip after cap1");
    delete last.id;
    writeFileSync(file(), `${JSON.stringify(doc, null, 2)}\n`);
    expect(errorsOn(read()).length).toBeGreaterThan(0);
    const r = await applyProjectOperation(dir, { type: "removeClip", payload: { clip: "cap1" } });
    expect("reason" in r ? r.reason : "written").toBe("written");
  });

  it("a schema error elsewhere doesn't hide an error the change adds (r3 I1)", async () => {
    const bad = SAMPLE.replace('"fps": 30', '"fps": "fast"');
    writeFileSync(file(), bad);
    const r = await applyProjectOperation(dir, {
      type: "addClip",
      payload: {
        track: JSON.parse(SAMPLE).tracks[0].id,
        clip: { component: "Rect", from: 900, duration: 10, props: { fill: 5 } },
      },
    });
    expect(r).toMatchObject({ problem: { key: "project.write.refused" } });
    expect(read()).toBe(bad);
  });

  it("a change under a lock is refused naming the track, for the page to show its lock (#55)", async () => {
    const doc = JSON.parse(SAMPLE) as {
      tracks: { id: string; name?: string; locked?: boolean; clips: { id: string }[] }[];
    };
    const t = doc.tracks.find((x) => x.clips.length > 0);
    const c = t?.clips[0];
    if (!t || !c) throw new Error("needs a clip");
    t.locked = true;
    t.name = "Titles";
    const text = `${JSON.stringify(doc, null, 2)}\n`;
    writeFileSync(file(), text);
    const r = await applyProjectOperation(dir, { type: "removeClip", payload: { clip: c.id } });
    expect(r).toMatchObject({
      problem: { key: "project.write.trackLocked", track: t.id, name: "Titles" },
      refusal: { code: "track.locked" },
    });
    expect(read()).toBe(text);
  });

  it("the exact undo of a change written to a file with errors is written back (#259)", async () => {
    const text = broken({ cap1: -5, cap3: -7 });
    writeFileSync(file(), text);
    const r = await applyProjectOperation(dir, { type: "removeClip", payload: { clip: "cap1" } });
    if (!("inverse" in r)) throw new Error(r.reason);
    // it returns to bytes the file had, errors and all: never refused as adding one
    const u = await applyProjectOperation(dir, r.inverse, {}, undefined, r.exact);
    if (!("inverse" in u)) throw new Error(u.reason);
    expect(read()).toBe(text);
  });

  /**
   * A non-exact undo (the file moved on since) is judged against the entry's own document from
   * before, which main keeps by hash: it may add back exactly the errors that document had (by
   * code and stable place), nothing new (review r3 R-I2, controller ruling).
   */
  describe("the undo of a change written to a file with errors, after another edit (R-I2)", () => {
    const bg = (text: string, to: string) =>
      text.replace(/"background": "[^"]*"/, `"background": "${to}"`);

    it("is written: the broken clip back, the other edit kept, no other new error", async () => {
      const text = broken({ cap1: -5, cap3: -7 });
      writeFileSync(file(), text);
      const r = await applyProjectOperation(dir, { type: "removeClip", payload: { clip: "cap1" } });
      if (!("inverse" in r)) throw new Error(r.reason);
      // another program's edit to another value
      writeFileSync(file(), bg(read(), "#0b0821"));
      const u = await applyProjectOperation(dir, r.inverse, {}, undefined, r.exact);
      if (!("inverse" in u)) throw new Error(u.reason);
      expect(read()).toBe(bg(text, "#0b0821"));
      expect(errorsOn(read())).toEqual(errorsOn(text));
    });

    it("after another Kinetic write (a pref) too", async () => {
      const text = broken({ cap1: -5, cap3: -7 });
      writeFileSync(file(), text);
      const r = await applyProjectOperation(dir, { type: "removeClip", payload: { clip: "cap1" } });
      if (!("inverse" in r)) throw new Error(r.reason);
      const p = await applyProjectOperation(dir, set("test.prefs.flag", true));
      if (!("inverse" in p)) throw new Error(p.reason);
      const u = await applyProjectOperation(dir, r.inverse, {}, undefined, r.exact);
      if (!("inverse" in u)) throw new Error(u.reason);
      expect(JSON.parse(read()).prefs).toEqual({ "test.prefs.flag": true });
      expect(errorsOn(read())).toEqual(errorsOn(text));
    });

    it("an error its document from before didn't have is still refused (an overlap; r3 R-m2)", async () => {
      const text = broken({ cap1: -5 });
      writeFileSync(file(), text);
      const r = await applyProjectOperation(dir, { type: "removeClip", payload: { clip: "cap1" } });
      if (!("inverse" in r)) throw new Error(r.reason);
      // another program puts a clip where cap1 was: putting cap1 back would overlap it, an
      // error the document from before didn't have
      const doc = JSON.parse(read()) as {
        tracks: { id: string; clips: { id: string; from: number; duration: number }[] }[];
      };
      const home = JSON.parse(text).tracks.find((t: { clips: { id: string }[] }) =>
        t.clips.some((c) => c.id === "cap1"),
      );
      const cap1 = home.clips.find((c: { id: string }) => c.id === "cap1");
      const track = doc.tracks.find((t) => t.id === home.id);
      if (!track) throw new Error("no track");
      track.clips.unshift({ ...cap1, id: "squat", from: 0 });
      const edited = `${JSON.stringify(doc, null, 2)}\n`;
      writeFileSync(file(), edited);
      const u = await applyProjectOperation(dir, r.inverse, {}, undefined, r.exact);
      expect("inverse" in u).toBe(false);
      expect(read()).toBe(edited);
    });
    it("the shared rules still hold: a track locked since refuses it", async () => {
      const text = broken({ cap1: -5 });
      writeFileSync(file(), text);
      const r = await applyProjectOperation(dir, { type: "removeClip", payload: { clip: "cap1" } });
      if (!("inverse" in r)) throw new Error(r.reason);
      const home = (
        JSON.parse(text) as { tracks: { id: string; clips: { id: string }[] }[] }
      ).tracks.find((t) => t.clips.some((c) => c.id === "cap1"));
      if (!home) throw new Error("no track");
      const l = await applyProjectOperation(dir, {
        type: "setTrackMeta",
        payload: { track: home.id, locked: true },
      });
      if (!("inverse" in l)) throw new Error(l.reason);
      const locked = read();
      const u = await applyProjectOperation(dir, r.inverse, {}, undefined, r.exact);
      expect("inverse" in u).toBe(false);
      expect(read()).toBe(locked);
    });
  });

  it("refuses a change that adds an error, naming it, and leaves the file as it was", async () => {
    const text = broken({ cap1: -5 });
    writeFileSync(file(), text);
    const r = await applyProjectOperation(dir, {
      type: "setProp",
      payload: { clip: "cap2", path: ["props", "size"], value: "big" },
    });
    expect(r).toMatchObject({ problem: { key: "project.write.refused" } });
    expect("reason" in r && r.reason).toMatch(/size/);
    expect(read()).toBe(text);
  });

  it("checks a clip of a project component named like a built-in by the project's (#254)", () => {
    const doc = JSON.parse(SAMPLE);
    const clip = { id: "box", component: "Rect", from: 0, duration: 10, props: {} };
    doc.tracks = [{ ...doc.tracks[0], clips: [clip] }];
    const text = JSON.stringify(doc);
    const own = new Map([["Rect", { props: { w: p.text() } }]]);
    const call = { type: "setProp", payload: { clip: "box", path: ["props", "w"], value: "wide" } };
    expect(planWrite(Buffer.from(text), [call], createOperationContext(own))).not.toHaveProperty(
      "problem",
    );
  });

  it("writes a project whose clips use its own components (main doesn't build them)", async () => {
    const own = SAMPLE.replace('"component": "Gradient"', '"component": "MyOwnTitle"');
    writeFileSync(file(), own);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect("inverse" in r).toBe(true);
  });

  it("refuses bytes that aren't UTF-8, so other members can't be damaged", async () => {
    // an invalid byte inside a string, so the file is otherwise valid JSON
    const text = Buffer.from(SAMPLE.replace('"Background"', '"Bxckground"'));
    text[text.indexOf("Bxckground") + 1] = 0xff;
    writeFileSync(file(), text);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect(r).toMatchObject({ problem: { key: "project.write.unreadable" } });
    expect(readFileSync(file()).equals(text)).toBe(true);
  });

  it("refuses a missing project.json as gone, with its code", async () => {
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect(r).toMatchObject({ problem: { key: "project.write.gone" }, code: "ENOENT" });
  });

  it("applyProjectBatch waits for the lock before reading project.json (#458)", async () => {
    writeFileSync(file(), SAMPLE);
    const polled = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    const sleep = () => {
      polled.resolve();
      return released.promise;
    };
    const doc = JSON.parse(SAMPLE);
    doc.settings.durationFrames += 1;
    const edited = `${JSON.stringify(doc, null, 2)}\n`;
    expect(edited).not.toBe(SAMPLE);
    const readFile = vi.fn(REAL_IO.readFile);
    const readProject = () => readFile.mock.calls.some(([path]) => path === file());
    // A nested contender reaches the disk lock directly, without waiting in the local queue.
    const { batch, readEarly } = await withWriteLock(dir, async () => {
      const batch = applyProjectBatch(
        dir,
        [set("test.prefs.flag", true)],
        { readFile },
        undefined,
        undefined,
        undefined,
        undefined,
        { lock: { sleep } },
      );
      await Promise.race([polled.promise, batch]); // also finish if the batch skipped the lock
      writeFileSync(file(), edited);
      return { batch, readEarly: readProject() };
    });
    released.resolve();
    expect(await batch).toHaveProperty("inverse");
    expect(readEarly).toBe(false);
    expect(readProject()).toBe(true);
    expect(withoutPrefs(read())).toBe(edited);
    expect(JSON.parse(read()).prefs).toEqual({ "test.prefs.flag": true });
  });

  it("keeps an edit made on disk after the app loaded the project, and adds the pref", async () => {
    writeFileSync(file(), SAMPLE);
    // the user's editor saved a change before this call: the file is read fresh
    const edited = SAMPLE.replace('"durationFrames": 450', '"durationFrames": 300');
    writeFileSync(file(), edited);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect("inverse" in r).toBe(true);
    const out = JSON.parse(read());
    expect(out.settings.durationFrames).toBe(300);
    expect(out.prefs).toEqual({ "test.prefs.flag": true });
  });

  it("an editor saving between the read and the rename: runs again on the new text", async () => {
    writeFileSync(file(), SAMPLE);
    const edited = SAMPLE.replace('"durationFrames": 450', '"durationFrames": 300');
    let saves = 0;
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true), {
      writeFile: async (path, data) => {
        // the editor saves once, while Kinetic writes its temp file
        if (saves++ === 0) await realWriteFile(file(), edited);
        await realWriteFile(path, data);
      },
    });
    expect("inverse" in r).toBe(true);
    const out = read();
    expect(JSON.parse(out).settings.durationFrames).toBe(300);
    expect(JSON.parse(out).prefs).toEqual({ "test.prefs.flag": true });
    expect(withoutPrefs(out)).toBe(edited);
    expect(readdirSync(dir).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  it("a file that keeps changing is refused, and the last outside edit stays", async () => {
    writeFileSync(file(), SAMPLE);
    let n = 0;
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true), {
      writeFile: async (path, data) => {
        n++;
        await realWriteFile(
          file(),
          SAMPLE.replace('"durationFrames": 450', `"durationFrames": ${n}`),
        );
        await realWriteFile(path, data);
      },
    });
    expect(r).toMatchObject({ problem: { key: "project.write.changedOutside" } });
    expect(JSON.parse(read()).settings.durationFrames).toBe(n);
    expect(JSON.parse(read()).prefs).toBeUndefined();
    expect(readdirSync(dir).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  it("a failed rename leaves the old file whole and no temp file behind", async () => {
    writeFileSync(file(), SAMPLE);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true), {
      rename: projectRename(async () => {
        throw Object.assign(new Error("no space"), { code: "ENOSPC" });
      }),
    });
    expect(r).toMatchObject({ problem: { key: "project.write.diskFull" }, code: "ENOSPC" });
    expect(read()).toBe(SAMPLE);
    expect(besideIt()).toEqual(["project.json"]);
  });

  it("retries a rename Windows reports busy, then writes", async () => {
    writeFileSync(file(), SAMPLE);
    let tries = 0;
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true), {
      rename: projectRename(async (from, to) => {
        if (tries++ < 2) throw Object.assign(new Error("busy"), { code: "EBUSY" });
        await realRename(from, to);
      }),
    });
    expect(tries).toBeGreaterThanOrEqual(3);
    expect("inverse" in r).toBe(true);
    expect(JSON.parse(read()).prefs).toEqual({ "test.prefs.flag": true });
  });

  it("lands a write through ioOf with a rename that fails once, every step going through the seam", async () => {
    writeFileSync(file(), SAMPLE);
    let failed = false;
    const seen: string[] = [];
    const real = ioOf();
    const spy =
      <A extends unknown[], R>(name: string, f: (...a: A) => R) =>
      (...a: A): R => {
        seen.push(name);
        return f(...a);
      };
    const r = await applyProjectOperation(
      dir,
      set("test.prefs.flag", true),
      ioOf({
        rename: projectRename(async (from, to) => {
          seen.push("rename");
          if (!failed) {
            failed = true;
            throw Object.assign(new Error("busy"), { code: "EBUSY" });
          }
          await real.rename(from, to);
        }),
        realpath: spy("realpath", real.realpath),
        readFile: spy("readFile", real.readFile),
        stat: spy("stat", real.stat),
        access: spy("access", real.access),
        chmod: spy("chmod", real.chmod),
      }),
    );
    expect("inverse" in r).toBe(true);
    expect(JSON.parse(read()).prefs).toEqual({ "test.prefs.flag": true });
    expect(failed).toBe(true);
    for (const step of ["realpath", "readFile", "stat", "access", "chmod", "rename"])
      expect(seen).toContain(step);
  });

  it("removes its temp file through the seam when the write fails", async () => {
    writeFileSync(file(), SAMPLE);
    const removed: string[] = [];
    const real = ioOf();
    const r = await applyProjectOperation(
      dir,
      set("test.prefs.flag", true),
      ioOf({
        rename: projectRename(async () => {
          throw new Error("nope");
        }),
        rm: async (p) => {
          removed.push(p);
          await real.rm(p);
        },
      }),
    );
    expect(r).toMatchObject({ problem: { key: "project.write.failed" } });
    expect(removed).toHaveLength(1);
    expect(besideIt()).toEqual(["project.json"]);
  });

  it.skipIf(noChmod)("refuses a read-only project.json and leaves it alone", async () => {
    writeFileSync(file(), SAMPLE);
    chmodSync(file(), 0o444);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect(r).toMatchObject({ problem: { key: "project.write.readOnly" }, code: "EACCES" });
    expect(read()).toBe(SAMPLE);
    expect(statSync(file()).mode & 0o777).toBe(0o444);
  });

  it.skipIf(noChmod)(
    "a folder Kinetic can't write in: refused as read-only, the file unchanged",
    async () => {
      writeFileSync(file(), SAMPLE);
      chmodSync(dir, 0o555);
      const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
      expect(r).toMatchObject({ problem: { key: "project.write.readOnly" } });
      chmodSync(dir, 0o755);
      expect(read()).toBe(SAMPLE);
    },
  );

  // Task 20: each disk error has its own problem and its code (the page keeps the change unsaved)
  const failing = (step: "writeFile" | "access", code: string) =>
    ioOf({
      [step]: async () => {
        throw Object.assign(new Error(code), { code });
      },
    });
  it.each([
    ["writeFile", "ENOSPC", "project.write.diskFull"],
    ["writeFile", "EROFS", "project.write.readOnlyDisk"],
    ["access", "EROFS", "project.write.readOnlyDisk"],
    ["access", "EACCES", "project.write.readOnly"],
    ["writeFile", "EIO", "project.write.ioFailed"],
  ] as const)("a %s failing with %s is %s, nothing written", async (step, code, key) => {
    writeFileSync(file(), SAMPLE);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true), failing(step, code));
    expect(r).toMatchObject({ problem: { key }, code });
    expect(read()).toBe(SAMPLE);
    expect(besideIt()).toEqual(["project.json"]);
  });

  it("a rename that stays busy through every retry is busy, nothing written", async () => {
    writeFileSync(file(), SAMPLE);
    let tries = 0;
    const r = await applyProjectOperation(
      dir,
      set("test.prefs.flag", true),
      ioOf({
        rename: projectRename(async () => {
          tries++;
          throw Object.assign(new Error("busy"), { code: "EBUSY" });
        }),
      }),
    );
    expect(r).toMatchObject({ problem: { key: "project.write.busy" }, code: "EBUSY" });
    expect(tries).toBeGreaterThan(1);
    expect(read()).toBe(SAMPLE);
    expect(besideIt()).toEqual(["project.json"]);
  });

  it("an editor saving while the rename is retried: the retry stops and the change runs on its text (fix round 1)", async () => {
    writeFileSync(file(), SAMPLE);
    const edited = SAMPLE.replace('"durationFrames": ', '"durationFrames": 1');
    let renames = 0;
    const r = await applyProjectOperation(
      dir,
      set("test.prefs.flag", true),
      ioOf({
        rename: projectRename(async (from, to) => {
          renames++;
          if (renames === 1) {
            // the editor holds the file while it saves: busy, and its new bytes land meanwhile
            writeFileSync(file(), edited);
            throw Object.assign(new Error("busy"), { code: "EBUSY" });
          }
          await realRename(from, to);
        }),
      }),
    );
    expect("inverse" in r).toBe(true);
    const now = JSON.parse(read());
    // the editor's save is kept, and the change is on top of it
    expect(now.settings.durationFrames).toBe(JSON.parse(edited).settings.durationFrames);
    expect(now.prefs).toEqual({ "test.prefs.flag": true });
    expect(readdirSync(dir).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  it("a vanished project folder is gone, with its code", async () => {
    writeFileSync(file(), SAMPLE);
    rmSync(dir, { recursive: true, force: true });
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect(r).toMatchObject({ problem: { key: "project.write.gone" }, code: "ENOENT" });
    mkdirSync(dir);
  });

  it("a write that fails with no system code is refused, with no code (not kept)", async () => {
    writeFileSync(file(), SAMPLE);
    const r = await applyProjectOperation(
      dir,
      set("test.prefs.flag", true),
      ioOf({
        rename: projectRename(async () => {
          throw new Error("nope");
        }),
      }),
    );
    expect(r).toMatchObject({ problem: { key: "project.write.failed" } });
    expect(r).not.toHaveProperty("code");
  });

  it.skipIf(noChmod)("keeps the file's mode", async () => {
    writeFileSync(file(), SAMPLE);
    chmodSync(file(), 0o640);
    await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect(statSync(file()).mode & 0o777).toBe(0o640);
  });

  it.skipIf(process.platform === "win32")(
    "writes through a symlinked project.json: the link stays, its target changes",
    async () => {
      const real = join(dir, "real");
      mkdirSync(real);
      writeFileSync(join(real, "project.json"), SAMPLE);
      const proj = join(dir, "proj");
      mkdirSync(proj);
      symlinkSync(join(real, "project.json"), join(proj, "project.json"));
      const r = await applyProjectOperation(proj, set("test.prefs.flag", true));
      expect("inverse" in r).toBe(true);
      expect(lstatSync(join(proj, "project.json")).isSymbolicLink()).toBe(true);
      expect(JSON.parse(readFileSync(join(real, "project.json"), "utf8")).prefs).toEqual({
        "test.prefs.flag": true,
      });
    },
  );

  it("a change whose undo would be refused names the pref (no confirmation)", async () => {
    writeFileSync(
      file(),
      SAMPLE.replace(/\n}\s*$/, ',\n  "prefs": {\n    "test.prefs.big": 1e400\n  }\n}\n'),
    );
    const before = read();
    const r = await applyProjectOperation(dir, set("test.prefs.big"));
    expect(r).toMatchObject({
      problem: { key: "project.write.undoImpossible", id: "test.prefs.big" },
    });
    expect(read()).toBe(before);
  });

  it("a prefs member that isn't an object refuses writes with its own problem", async () => {
    const odd = SAMPLE.replace(/\n}\s*$/, ',\n  "prefs": []\n}\n');
    writeFileSync(file(), odd);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect(r).toMatchObject({ problem: { key: "project.write.prefsNotObject" } });
    expect(read()).toBe(odd);
  });

  it("any other refusal is a generic problem with the reason for the log", async () => {
    writeFileSync(file(), SAMPLE);
    const r = await applyProjectOperation(dir, set("Not An Id", true));
    expect(r).toMatchObject({ problem: { key: "project.write.refused" } });
    expect((r as { reason: string }).reason).toMatch(/id/i);
    expect(read()).toBe(SAMPLE);
  });

  it("two calls at once in one process: both changes land", async () => {
    writeFileSync(file(), SAMPLE);
    const [a, b] = await Promise.all([
      applyProjectOperation(dir, set("test.prefs.a", 1)),
      applyProjectOperation(dir, set("test.prefs.b", 2)),
    ]);
    expect("inverse" in a && "inverse" in b).toBe(true);
    expect(JSON.parse(read()).prefs).toEqual({ "test.prefs.a": 1, "test.prefs.b": 2 });
    expect(readdirSync(dir).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  it("a change whose undo main would refuse (a hand-written value failing its schema) is refused first", async () => {
    // a core project setting whose stored value is a number from 0 to 10
    const core = [
      defineSetting({
        id: "kinetic.video.level",
        section: "video",
        scope: "project",
        kind: { type: "number", min: 0, max: 10, step: 1 },
        default: 2,
        title: "settings.section.video",
        since: "0.7.0",
      }),
    ];
    const hand = SAMPLE.replace(
      /\n}\s*$/,
      ',\n  "prefs": {\n    "kinetic.video.level": "huge"\n  }\n}\n',
    );
    writeFileSync(file(), hand);
    const r = await applyProjectOperation(dir, set("kinetic.video.level", 3), {}, (inverse) => {
      const p = inverse.payload as { id: string; value?: unknown };
      try {
        checkScopedWrite("project", p.id, "value" in p ? { value: p.value } : undefined, core);
        return null;
      } catch (e) {
        return say`${quoted(e instanceof Error ? e.message : String(e))}`;
      }
    });
    expect(r).toMatchObject({
      problem: { key: "project.write.undoImpossible", id: "kinetic.video.level" },
    });
    expect(read()).toBe(hand);
  });

  it("an undo main would refuse names its call: the operation's undoImpossible code, at its place", async () => {
    writeFileSync(file(), SAMPLE);
    // the second call's undo is the one refused
    const r = await applyProjectBatch(
      dir,
      [set("test.prefs.a", 1), set("test.prefs.b", 2)],
      {},
      (inverse) => ((inverse.payload as { id: string }).id === "test.prefs.b" ? say`no` : null),
    );
    expect(r).toMatchObject({
      problem: { key: "project.write.undoImpossible" },
      at: { index: 1, reason: expect.stringMatching(/couldn't be undone: no/) },
      refusal: { code: "setProjectPref.undoImpossible" },
    });
    expect(read()).toBe(SAMPLE);
  });

  it("a throwing inverse check is a problem, not a throw, and the next call still runs", async () => {
    writeFileSync(file(), SAMPLE);
    const r = await applyProjectOperation(dir, set("test.prefs.a", 1), {}, () => {
      throw new Error("checker broke");
    });
    expect(r).toMatchObject({ problem: { key: "project.write.refused" } });
    expect((r as { reason: string }).reason).toMatch(/checker broke/);
    expect(read()).toBe(SAMPLE);
    const next = await applyProjectOperation(dir, set("test.prefs.b", 2));
    expect("inverse" in next).toBe(true);
  });
});

describe("undo is byte for byte while the file is as the change left it (I2)", () => {
  /** Applies `call`, then its inverse with the answer's `exact`; returns the file after each. */
  async function doThenUndo(start: string, call: ReturnType<typeof set>) {
    writeFileSync(file(), start);
    const r = await applyProjectOperation(dir, call);
    if (!("inverse" in r)) throw new Error(r.reason);
    const changed = read();
    const u = await applyProjectOperation(dir, r.inverse, {}, undefined, r.exact);
    if (!("inverse" in u)) throw new Error(u.reason);
    return { changed, undone: read(), redo: u };
  }
  const project = (prefs: string) => SAMPLE.replace(/\n}\s*$/, `,\n  "prefs": ${prefs}\n}\n`);

  const cases: [string, string, ReturnType<typeof set>][] = [
    [
      "a reset in the middle keeps the key order",
      '{ "acme.a.a": 1, "acme.a.b": 2, "acme.a.c": 3 }',
      set("acme.a.b"),
    ],
    [
      "a reset of the only pref brings prefs back as written",
      '{\n    "acme.a.b" : true\n  }',
      set("acme.a.b"),
    ],
    ["a pre-existing empty prefs stays", "{}", set("acme.a.b", 1)],
    ["1e5 stays 1e5", '{ "acme.a.b": 1e5 }', set("acme.a.b", 2)],
    ["escapes stay as written", '{ "acme.a.b": "caf\\u00e9 \\/ x" }', set("acme.a.b", "plain")],
    [
      "an inline object stays inline",
      '{ "acme.a.b": {"x":1,"y":[1,2]} }',
      set("acme.a.b", { x: 2, y: [] }),
    ],
  ];
  for (const [name, prefs, call] of cases)
    it(name, async () => {
      const start = project(prefs);
      const { changed, undone } = await doThenUndo(start, call);
      expect(changed).not.toBe(start);
      expect(undone).toBe(start);
    });

  it("redo after an exact undo is exact too", async () => {
    const start = project('{ "acme.a.b": 1e5 }');
    const { changed, redo } = await doThenUndo(start, set("acme.a.b", 2));
    if (!("inverse" in redo)) throw new Error("refused");
    await applyProjectOperation(dir, redo.inverse, {}, undefined, redo.exact);
    expect(read()).toBe(changed);
  });

  it("a value Kinetic wouldn't write comes back: the undo is judged against the bytes it returns to (#259)", async () => {
    // a pref deeper than Kinetic writes: setProjectPref's own rules refuse to set it again
    const start = project(`{ "acme.a.b": ${"[".repeat(101)}1${"]".repeat(101)} }`);
    const { undone } = await doThenUndo(start, set("acme.a.b", 1));
    expect(undone).toBe(start);
  });

  it("a value Kinetic wouldn't write comes back out of order too: undo of the first of two changes (#261)", async () => {
    // two-track undo: a later change to another pref stays, so the file isn't the kept bytes
    const deep = `${"[".repeat(101)}1${"]".repeat(101)}`;
    writeFileSync(file(), project(`{ "acme.a.b": ${deep}, "acme.a.c": 1 }`));
    const first = await applyProjectOperation(dir, set("acme.a.b", 1));
    if (!("inverse" in first)) throw new Error(first.reason);
    const second = await applyProjectOperation(dir, set("acme.a.c", 2));
    if (!("inverse" in second)) throw new Error(second.reason);
    const u = await applyProjectOperation(dir, first.inverse, {}, undefined, first.exact);
    if (!("inverse" in u)) throw new Error(u.reason);
    const prefs = JSON.parse(read()).prefs;
    expect(JSON.stringify(prefs["acme.a.b"])).toBe(deep);
    expect(prefs["acme.a.c"]).toBe(2);
    expect(Object.keys(prefs)).toEqual(["acme.a.b", "acme.a.c"]);
  });

  it("an edit on disk since the change: undo falls back to the operation and keeps the edit", async () => {
    writeFileSync(file(), project('{ "acme.a.b": 1e5 }'));
    const r = await applyProjectOperation(dir, set("acme.a.b", 2));
    if (!("inverse" in r)) throw new Error(r.reason);
    writeFileSync(file(), read().replace('"prefs"', '"x-note": "hullo",\n  "prefs"'));
    await applyProjectOperation(dir, r.inverse, {}, undefined, r.exact);
    expect(JSON.parse(read()).prefs["acme.a.b"]).toBe(100000);
    expect(read()).toContain('"x-note": "hullo"');
  });
});

describe("the bytes an exact undo keeps (M6)", () => {
  it("are at most 32 MiB in all, the oldest dropped first, and forgotten when the project closes", () => {
    forgetProjectBytes();
    expect(KEEP_TOTAL_BYTES).toBe(32 * 1024 * 1024);
    const big = (fill: number) => Buffer.alloc(12 * 1024 * 1024, fill);
    for (const fill of [1, 2, 3]) rememberBytes(big(fill));
    expect(projectBytesKept().bytes).toBeLessThanOrEqual(KEEP_TOTAL_BYTES);
    expect(projectBytesKept().count).toBe(2);
    forgetProjectBytes();
    expect(projectBytesKept()).toEqual({ count: 0, bytes: 0 });
  });

  it("an undo after the project closed (its bytes forgotten) runs the operation instead", async () => {
    writeFileSync(file(), SAMPLE.replace(/\n}\s*$/, ',\n  "prefs": { "acme.a.b": 1e5 }\n}\n'));
    const r = await applyProjectOperation(dir, set("acme.a.b", 2));
    if (!("inverse" in r)) throw new Error(r.reason);
    forgetProjectBytes();
    await applyProjectOperation(dir, r.inverse, {}, undefined, r.exact);
    expect(JSON.parse(read()).prefs["acme.a.b"]).toBe(100000);
    expect(read()).toContain('"acme.a.b": 100000');
  });
});

/** Every keyframe id in a project's JSON, in file order. */
function keyframeIds(json: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === "object" && v !== null) {
      const o = v as Record<string, unknown>;
      if (Array.isArray(o.keyframes))
        for (const k of o.keyframes) out.push(String((k as { id?: unknown }).id));
      else Object.values(o).forEach(walk);
    }
  };
  walk(json);
  return out;
}

/** The example upgraded with the ids main gives this content (the ones the page was sent). */
function upgradedV1(): string {
  const m = migrateText(V1, keyframeIdsFor(JSON.parse(V1)));
  if ("problem" in m) throw new Error(m.problem.message);
  return m.text;
}

describe("a version 1 project is upgraded on its first change, after a backup", () => {
  it("opening a v1 project writes nothing (bytes and modified time unchanged, no backup)", async () => {
    const proj = join(dir, "hello-short");
    copyExample(proj);
    const pj = join(proj, "project.json");
    const before = statSync(pj).mtimeMs;
    for (let i = 0; i < 2; i++) await buildLoadPayload(await loadProjectFolder(proj));
    expect(readFileSync(pj, "utf8")).toBe(V1);
    expect(statSync(pj).mtimeMs).toBe(before);
    expect(readdirSync(proj).filter((n) => n.includes("backup"))).toEqual([]);
  });

  it("the keyframe ids the page is sent survive other projects and are the ones written", async () => {
    const proj = join(dir, "hello-short");
    copyExample(proj);
    const first = await buildLoadPayload(await loadProjectFolder(proj));
    const seen = keyframeIds(first?.project);
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.every((id) => /^k_[0-9a-z]{8}$/.test(id))).toBe(true);
    const other = JSON.parse(V1);
    for (let i = 0; i < 17; i++) {
      other.settings.width = 1100 + i * 2;
      const ids = keyframeIds(writeDocumentOf(Buffer.from(JSON.stringify(other))));
      expect(ids).toHaveLength(seen.length);
      expect(ids[0]).not.toBe(seen[0]);
    }
    const again = await buildLoadPayload(await loadProjectFolder(proj));
    expect(keyframeIds(again?.project)).toEqual(seen);
    expect((first?.project as { schemaVersion?: number } | undefined)?.schemaVersion).toBe(
      CURRENT_SCHEMA_VERSION,
    );
    const r = await applyProjectOperation(proj, set("test.prefs.flag", true));
    expect("inverse" in r).toBe(true);
    expect(keyframeIds(JSON.parse(readFileSync(join(proj, "project.json"), "utf8")))).toEqual(seen);
  });

  it("preserves an explicit keyframe id and refuses an edit by a stale id", async () => {
    const doc = JSON.parse(V1);
    const old = keyframeIds(writeDocumentOf(Buffer.from(V1)))[0];
    doc.tracks[0].clips[0].props.angle.keyframes[0].id = "k_explicit";
    const text = JSON.stringify(doc);
    writeFileSync(file(), text);
    const ids = keyframeIds(writeDocumentOf(Buffer.from(text)));
    expect(ids[0]).toBe("k_explicit");
    expect(new Set(ids).size).toBe(ids.length);
    const edit = {
      type: "setKeyframe",
      payload: { clip: "bg", path: ["props", "angle"], key: old, frame: 0, value: 173 },
    };
    expect(await applyProjectOperation(dir, edit)).toMatchObject({
      refusal: { code: "key.notFound" },
    });
    expect(read()).toBe(text);
  });

  it("the first change: project.json.backup is the original, project.json the upgrade plus the change", async () => {
    writeFileSync(file(), V1);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect(r).toEqual({ inverse: set("test.prefs.flag"), exact: expect.any(Object) });
    expect(readFileSync(join(dir, "project.json.backup"), "utf8")).toBe(V1);
    const out = read();
    expect(JSON.parse(out).prefs).toEqual({ "test.prefs.flag": true });
    expect(withoutPrefs(out)).toBe(upgradedV1());
  });

  it("undo of the first change leaves the upgrade (one entry: the change)", async () => {
    writeFileSync(file(), V1);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    if (!("inverse" in r)) throw new Error(r.reason);
    const u = await applyProjectOperation(dir, r.inverse, {}, undefined, r.exact);
    expect("inverse" in u).toBe(true);
    expect(read()).toBe(upgradedV1());
    // a second change makes no second backup: the file is version 2 now
    await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect(readdirSync(dir).filter((n) => n.includes("backup"))).toEqual(["project.json.backup"]);
  });

  it("never writes over a backup: .backup, then .backup.1, then .backup.2", async () => {
    writeFileSync(join(dir, "project.json.backup"), "older backup");
    writeFileSync(file(), V1);
    await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect(readFileSync(join(dir, "project.json.backup"), "utf8")).toBe("older backup");
    expect(readFileSync(join(dir, "project.json.backup.1"), "utf8")).toBe(V1);

    const other = V1.replace('"durationFrames": 450', '"durationFrames": 300');
    writeFileSync(file(), other);
    expect(await backupBeforeUpgrade(file(), ioOf())).toBe(join(dir, "project.json.backup.2"));
    expect(readFileSync(join(dir, "project.json.backup.2"), "utf8")).toBe(other);
    expect(readFileSync(join(dir, "project.json.backup.1"), "utf8")).toBe(V1);
  });

  it("a refused change tried again makes no second backup (the same bytes reuse it)", async () => {
    writeFileSync(file(), V1);
    const failRename = ioOf({
      rename: projectRename(async () => {
        throw Object.assign(new Error("i/o"), { code: "EIO" });
      }),
    });
    for (let i = 0; i < 2; i++) {
      const r = await applyProjectOperation(dir, set("test.prefs.flag", true), failRename);
      expect(r).toMatchObject({ problem: { key: "project.write.ioFailed" }, code: "EIO" });
    }
    expect(read()).toBe(V1);
    expect(besideIt().sort()).toEqual(["project.json", "project.json.backup"]);
    expect(readFileSync(join(dir, "project.json.backup"), "utf8")).toBe(V1);
    // and the change that then works uses that backup too
    await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect(besideIt().sort()).toEqual(["project.json", "project.json.backup"]);
  });

  it.skipIf(process.platform === "win32")(
    "a .backup that is a link to project.json is taken, never reused: the copy goes to .backup.1",
    async () => {
      writeFileSync(file(), V1);
      symlinkSync(file(), join(dir, "project.json.backup"));
      const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
      expect("inverse" in r).toBe(true);
      const copy = join(dir, "project.json.backup.1");
      expect(lstatSync(copy).isSymbolicLink()).toBe(false);
      expect(readFileSync(copy, "utf8")).toBe(V1);
    },
  );

  it.skipIf(process.platform === "win32")(
    "a .backup that is a FIFO neither hangs the write nor is reused",
    async () => {
      writeFileSync(file(), V1);
      execFileSync("mkfifo", [join(dir, "project.json.backup")]);
      const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
      expect("inverse" in r).toBe(true);
      expect(readFileSync(join(dir, "project.json.backup.1"), "utf8")).toBe(V1);
      expect(lstatSync(join(dir, "project.json.backup")).isFIFO()).toBe(true);
    },
    5000,
  );

  it.skipIf(process.platform === "win32")(
    "a symlinked project.json: the backup is a plain copy beside the link, in the project folder",
    async () => {
      const target = join(dir, "elsewhere");
      const proj = join(dir, "proj");
      mkdirSync(target);
      mkdirSync(proj);
      writeFileSync(join(target, "project.json"), V1);
      symlinkSync(join(target, "project.json"), join(proj, "project.json"));
      const r = await applyProjectOperation(proj, set("test.prefs.flag", true));
      expect("inverse" in r).toBe(true);
      const backup = join(proj, "project.json.backup");
      expect(lstatSync(backup).isSymbolicLink()).toBe(false);
      expect(readFileSync(backup, "utf8")).toBe(V1);
      expect(readdirSync(target)).toEqual(["project.json"]);
      expect(lstatSync(join(proj, "project.json")).isSymbolicLink()).toBe(true);
      expect(JSON.parse(readFileSync(join(target, "project.json"), "utf8")).schemaVersion).toBe(
        CURRENT_SCHEMA_VERSION,
      );
    },
  );

  it("a backup that can't be written: nothing is written to project.json and the change is refused", async () => {
    writeFileSync(file(), V1);
    const before = statSync(file()).mtimeMs;
    const r = await applyProjectOperation(
      dir,
      set("test.prefs.flag", true),
      ioOf({
        writeNew: async (path, bytes) => {
          if (!path.endsWith("project.json.backup")) return REAL_IO.writeNew(path, bytes);
          throw Object.assign(new Error("no space"), { code: "ENOSPC" });
        },
      }),
    );
    // a disk error: the disk's own problem and code, so the page keeps the change (Task 20 review)
    expect(r).toEqual({
      problem: { key: "project.write.diskFull" },
      reason: expect.stringContaining("Couldn't back up project.json"),
      code: "ENOSPC",
    });
    expect(read()).toBe(V1);
    expect(statSync(file()).mtimeMs).toBe(before);
    expect(besideIt()).toEqual(["project.json"]);
  });

  it("a backup that fails with no system code is backupFailed, not kept", async () => {
    writeFileSync(file(), V1);
    const r = await applyProjectOperation(
      dir,
      set("test.prefs.flag", true),
      ioOf({
        writeNew: async (path, bytes) => {
          if (!path.endsWith("project.json.backup")) return REAL_IO.writeNew(path, bytes);
          throw new Error("odd");
        },
      }),
    );
    expect(r).toEqual({
      problem: { key: "project.write.backupFailed" },
      reason: expect.stringContaining("Couldn't back up project.json"),
    });
  });

  it("a read that fails with no system code is unreadable, not failed (Task 20 review)", async () => {
    writeFileSync(file(), SAMPLE);
    const r = await applyProjectOperation(
      dir,
      set("test.prefs.flag", true),
      ioOf({
        readFile: async () => {
          throw new Error("odd");
        },
      }),
    );
    expect(r).toMatchObject({ problem: { key: "project.write.unreadable" } });
    expect(r).not.toHaveProperty("code");
  });

  it("a read-only project.json is refused before any backup is made", async () => {
    if (noChmod) return;
    writeFileSync(file(), V1);
    chmodSync(file(), 0o444);
    const r = await applyProjectOperation(dir, set("test.prefs.flag", true));
    expect(r).toMatchObject({ problem: { key: "project.write.readOnly" } });
    expect(besideIt()).toEqual(["project.json"]);
  });
});

describe("a project from a newer version is read-only", () => {
  // a version no Kinetic has written yet, so a later format bump keeps this test meaning "newer"
  const NEWER = SAMPLE.replace(/"schemaVersion": \d+/, '"schemaVersion": 99');

  it("every operation is refused with project.readOnly.newer, and nothing is written", async () => {
    writeFileSync(file(), NEWER);
    for (const call of [set("test.prefs.flag", true), set("test.prefs.flag")]) {
      const r = await applyProjectOperation(dir, call);
      expect(r).toEqual({
        problem: { key: "project.readOnly.newer" },
        reason: expect.stringContaining("newer"),
      });
    }
    expect(read()).toBe(NEWER);
    expect(besideIt()).toEqual(["project.json"]);
  });

  it("its load payload says so; a current or v1 project's doesn't", async () => {
    const proj = join(dir, "hello-short");
    copyExample(proj);
    const v1 = await buildLoadPayload(await loadProjectFolder(proj));
    expect(v1?.readOnly).toBeUndefined();
    writeFileSync(join(proj, "project.json"), NEWER);
    const newer = await buildLoadPayload(await loadProjectFolder(proj));
    expect(newer?.readOnly).toBe("newer-version");
    expect((newer?.project as { schemaVersion?: number } | undefined)?.schemaVersion).toBe(99);
  });
});

describe("the guard on the bytes a write read (#248)", () => {
  const batch = (o: Parameters<typeof applyProjectBatch>[7]) =>
    applyProjectBatch(
      dir,
      [set("test.prefs.flag", true)],
      {},
      undefined,
      undefined,
      undefined,
      undefined,
      o,
    );

  it("is given the bytes read and their document upgraded; its refusal writes nothing", async () => {
    writeFileSync(file(), V1);
    const seen: { bytes: string; version: unknown }[] = [];
    const refusal = { code: "conflict.changedSince", message: say`Changed since your read.` };
    const r = await batch({
      guard: async (w) => {
        seen.push({ bytes: w.bytes.toString("utf8"), version: w.doc.schemaVersion });
        return { refusal };
      },
    });
    expect(seen).toEqual([{ bytes: V1, version: CURRENT_SCHEMA_VERSION }]);
    expect(r).toMatchObject({ problem: { key: "project.write.refused" }, refusal });
    expect(read()).toBe(V1);
  });

  it("its calls replace the batch", async () => {
    writeFileSync(file(), SAMPLE);
    await batch({ guard: async () => ({ calls: [set("test.prefs.flag", false)], warnings: [] }) });
    expect(JSON.parse(read()).prefs["test.prefs.flag"]).toBe(false);
  });

  it("a missing folder separates the read-only preflight from the locked check", async () => {
    writeFileSync(file(), SAMPLE);
    const passes: [string, boolean][] = [];
    await batch({
      guard: async ({ phase }) => {
        passes.push([phase, existsSync(join(dir, ".kinetic", "write.lock"))]);
        return null;
      },
    });
    expect(passes).toEqual([
      ["preflight", false],
      ["locked", true],
    ]);
  });

  it("failed request tracking refuses the write before publishing any agent note", async () => {
    writeFileSync(file(), SAMPLE);
    let noted = false;
    const r = await batch({
      trackWrite: async () => {
        throw Object.assign(new Error("full"), { code: "ENOSPC" });
      },
      beforeWrite: async () => {
        noted = true;
      },
    });
    expect(r).toMatchObject({ problem: { key: "project.write.diskFull" }, code: "ENOSPC" });
    expect(noted).toBe(false);
    expect(read()).toBe(SAMPLE);
  });

  it("settles each attempt under the same lock, even when another program saved first", async () => {
    writeFileSync(file(), SAMPLE);
    const lock = join(dir, ".kinetic", "write.lock");
    const attempts: { written: boolean; sameLock: boolean }[] = [];
    const r = await batch({
      trackWrite: async () => {
        const token = readdirSync(lock)[0];
        if (attempts.length === 0) writeFileSync(file(), `${SAMPLE}\n`);
        return async (written) => {
          attempts.push({ written, sameLock: readdirSync(lock)[0] === token });
          throw new Error("failed to update the ledger");
        };
      },
    });
    expect(attempts).toEqual([
      { written: false, sameLock: true },
      { written: true, sameLock: true },
    ]);
    expect("inverse" in r).toBe(true);
    expect(JSON.parse(read()).prefs).toEqual({ "test.prefs.flag": true });
  });
});

describe("the snapshot before a write (plan Task 21)", () => {
  type Seen = { bytes: string; upgrade: boolean; onDisk: string };
  /** A `beforeWrite` that records what it was given and what project.json held then. */
  const watching = (seen: Seen[], o: { fails?: boolean } = {}) => ({
    beforeWrite: async (w: { bytes: Buffer; upgrade: boolean }) => {
      seen.push({ bytes: w.bytes.toString("utf8"), upgrade: w.upgrade, onDisk: read() });
      if (o.fails) throw new Error("the snapshot broke");
    },
  });

  it("a migration write: told it upgrades, with the version 1 bytes, before anything is written", async () => {
    writeFileSync(file(), V1);
    const seen: Seen[] = [];
    const r = await applyProjectBatch(
      dir,
      [set("test.prefs.flag", true)],
      {},
      undefined,
      undefined,
      undefined,
      undefined,
      watching(seen),
    );
    expect("inverse" in r).toBe(true);
    expect(seen).toEqual([{ bytes: V1, upgrade: true, onDisk: V1 }]);
    // and the backup is there too, as before
    expect(readFileSync(join(dir, "project.json.backup"), "utf8")).toBe(V1);
  });

  it("an ordinary change: told it doesn't upgrade, with the bytes it changes", async () => {
    writeFileSync(file(), SAMPLE);
    const seen: Seen[] = [];
    await applyProjectBatch(
      dir,
      [set("test.prefs.flag", true)],
      {},
      undefined,
      undefined,
      undefined,
      undefined,
      watching(seen),
    );
    expect(seen).toEqual([{ bytes: SAMPLE, upgrade: false, onDisk: SAMPLE }]);
  });

  it("a refused change, or one that changes nothing, writes nothing and takes no snapshot", async () => {
    writeFileSync(file(), SAMPLE);
    const seen: Seen[] = [];
    const bad = { type: "setProjectPref", payload: { id: "no" } };
    const refused = await applyProjectBatch(
      dir,
      [bad],
      {},
      undefined,
      undefined,
      undefined,
      undefined,
      watching(seen),
    );
    expect("problem" in refused).toBe(true);
    const noop = await applyProjectBatch(
      dir,
      [set("test.prefs.flag")],
      {},
      undefined,
      undefined,
      undefined,
      undefined,
      watching(seen),
    );
    expect(noop).toMatchObject({ touched: [] });
    expect(seen).toEqual([]);
  });

  it.skipIf(noChmod)("a read-only project.json: refused before any snapshot", async () => {
    writeFileSync(file(), SAMPLE);
    chmodSync(file(), 0o444);
    const seen: Seen[] = [];
    const r = await applyProjectBatch(
      dir,
      [set("test.prefs.flag", true)],
      {},
      undefined,
      undefined,
      undefined,
      undefined,
      watching(seen),
    );
    expect(r).toMatchObject({ problem: { key: "project.write.readOnly" } });
    expect(seen).toEqual([]);
  });

  it("a backup that fails: refused, and no snapshot is taken", async () => {
    writeFileSync(file(), V1);
    const seen: Seen[] = [];
    const r = await applyProjectBatch(
      dir,
      [set("test.prefs.flag", true)],
      ioOf({
        writeNew: async (path, bytes) => {
          if (!path.endsWith("project.json.backup")) return REAL_IO.writeNew(path, bytes);
          throw new Error("odd");
        },
      }),
      undefined,
      undefined,
      undefined,
      undefined,
      watching(seen),
    );
    expect(r).toMatchObject({ problem: { key: "project.write.backupFailed" } });
    expect(seen).toEqual([]);
    expect(read()).toBe(V1);
  });

  it("a snapshot that fails never stops the change", async () => {
    writeFileSync(file(), SAMPLE);
    const seen: Seen[] = [];
    const r = await applyProjectBatch(
      dir,
      [set("test.prefs.flag", true)],
      {},
      undefined,
      undefined,
      undefined,
      undefined,
      watching(seen, { fails: true }),
    );
    expect("inverse" in r).toBe(true);
    expect(seen).toHaveLength(1);
    expect(JSON.parse(read()).prefs).toEqual({ "test.prefs.flag": true });
  });
});

describe("a file chosen before another program's save", () => {
  const logo = { id: "logo", type: "image", path: "./logo.png" } as const;
  const song = { id: "song", type: "audio", path: "song.wav" } as const;
  const files = [logo, song];
  const selected = files.map((a) => ({ ...a, path: `assets/${a.path.split("/").at(-1)}` }));
  const calls = selected.map(({ id, path }) => ({
    type: "setAssetPath",
    payload: { asset: id, path },
  }));
  const sessionId = 7;
  const time = new Date(1_700_000_000_000);
  let choice: ReturnType<typeof fileChoice>;
  beforeEach(async () => {
    mkdirSync(join(dir, "assets"));
    const checked = await Promise.all(
      selected.map(async (a) => {
        const at = join(dir, a.path);
        writeFileSync(at, "checked");
        utimesSync(at, time, time);
        return { ...a, at, stamp: await REAL_IO.stamp(at) };
      }),
    );
    choice = fileChoice(dir, sessionId, true, checked);
  });
  const project = (assets: unknown[]) => JSON.stringify({ ...JSON.parse(SAMPLE), assets });
  const write = (
    options: { beforeWrite?: () => Promise<void>; flip?: boolean } = {},
    io: Partial<FileIo> = {},
  ) =>
    applyProjectBatch(dir, calls, io, undefined, undefined, undefined, undefined, {
      relink: { files, choice, sessionId },
      ...options,
    });

  it.each([
    ["path", [{ ...logo, path: "other/logo.png" }, song]],
    ["kind", [{ ...logo, type: "font" }, song]],
    ["missing", [logo]],
    ["ambiguous", [logo, song, song]],
  ] as const)("refuses the whole change when a target changed (%s)", async (_, assets) => {
    const saved = project([...assets]);
    writeFileSync(file(), saved);
    expect(await write()).toMatchObject({
      problem: { key: "project.write.changedOutside", relink: "initial" },
    });
    expect(await write({ flip: true })).toMatchObject({
      problem: { key: "project.write.changedOutside", relink: "retry" },
    });
    expect(read()).toBe(saved);
  });

  it("checks the sibling again under the lock on every attempt", async () => {
    writeFileSync(file(), project(files));
    const saved = project([logo, { ...song, path: "elsewhere.wav" }]);
    const change = vi.fn(async () => writeFileSync(file(), saved));
    expect(await write({ beforeWrite: change })).toMatchObject({
      problem: { key: "project.write.changedOutside" },
    });
    expect(change).toHaveBeenCalledOnce();
    expect(read()).toBe(saved);
  });

  it.each(["before writing", "on a busy retry"])("checks a returning sibling %s", async (when) => {
    const saved = project(files);
    writeFileSync(file(), saved);
    const restore = () => writeFileSync(join(dir, song.path), "back");
    const rename = vi.fn(async (from: string, to: string) => {
      if (when === "on a busy retry" && !existsSync(join(dir, song.path))) {
        restore();
        throw Object.assign(new Error("in use"), { code: "EBUSY" });
      }
      await realRename(from, to);
    });
    const beforeWrite = async () => {
      if (when === "before writing") restore();
    };
    expect(await write({ beforeWrite }, { rename: projectRename(rename) })).toMatchObject({
      problem: { key: "project.write.changedOutside", relink: "initial" },
    });
    expect(rename).toHaveBeenCalledTimes(when === "before writing" ? 0 : 1);
    expect(read()).toBe(saved);
    expect(besideIt().sort()).toEqual(["assets", "project.json", "song.wav"]);
  });

  it.each(["session", "mode", "destination", "sibling", "version"])(
    "rejects another %s before touching any media",
    async (what) => {
      const saved = project(files);
      writeFileSync(file(), saved);
      const relink = {
        sessionId: what === "session" ? sessionId + 1 : sessionId,
        files: what === "sibling" ? [logo] : files,
        choice: {
          ...choice,
          missing: what !== "mode",
          version: what === "version" ? "0".repeat(64) : choice.version,
        },
      };
      const changed = calls.slice(0, relink.files.length);
      if (what === "destination")
        changed[0] = { type: "setAssetPath", payload: { asset: logo.id, path: "other.png" } };
      const stamp = vi.fn(REAL_IO.stamp);
      const result = await applyProjectBatch(
        dir,
        changed,
        { stamp },
        undefined,
        undefined,
        undefined,
        undefined,
        { relink },
      );
      expect(result).toMatchObject({ problem: { key: "project.write.changedOutside" } });
      expect(stamp.mock.calls.filter(([at]) => /\.(png|wav)$/.test(at))).toEqual([]);
      expect(read()).toBe(saved);
    },
  );

  it("refuses another file with the same size and modification time at the chosen path", async () => {
    const saved = project(files);
    writeFileSync(file(), saved);
    const at = join(dir, "assets/logo.png");
    const before = await REAL_IO.stamp(at);
    const other = join(dir, "other.png");
    writeFileSync(other, "changed");
    utimesSync(other, time, time);
    await realRename(other, at);
    const now = await REAL_IO.stamp(at);
    expect(now.ino).not.toBe(before.ino);
    expect(now).toEqual({ ...before, ino: now.ino });
    expect(await write()).toMatchObject({
      problem: { key: "project.write.changedOutside", relink: "initial" },
    });
    expect(read()).toBe(saved);
  });

  it("does not follow a link out of the project that replaced a destination folder", async () => {
    const saved = project(files);
    writeFileSync(file(), saved);
    const outside = realTempDir("kinetic-other-media-");
    try {
      rmSync(join(dir, "assets"), { recursive: true });
      symlinkSync(outside, join(dir, "assets"), "junction");
      const stamp = vi.fn(REAL_IO.stamp);
      const readlink = vi.fn(REAL_IO.readlink);
      expect(await write({}, { stamp, readlink })).toMatchObject({
        problem: { key: "project.write.changedOutside" },
      });
      for (const [at] of [...stamp.mock.calls, ...readlink.mock.calls])
        expect(at.startsWith(outside)).toBe(false);
      expect(read()).toBe(saved);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("keeps unrelated changes and undoes to the bytes the writer actually read", async () => {
    const other = { id: "other", type: "image", path: "other.png" };
    const saved = project([song, other, logo]);
    writeFileSync(file(), saved);
    const result = await write();
    if ("problem" in result) throw new Error(result.reason);
    expect(JSON.parse(read()).assets).toEqual([
      { ...song, path: "assets/song.wav" },
      other,
      { ...logo, path: "assets/logo.png" },
    ]);
    await applyProjectBatch(dir, result.inverse, {}, undefined, result.exact);
    expect(read()).toBe(saved);
  });
});

describe("an undo over another program's save the page hadn't heard of (Task 20 review)", () => {
  it("leaves a removed clip out when an unseen save changed the frame rate (#275)", async () => {
    writeFileSync(file(), SAMPLE);
    const r = await applyProjectBatch(dir, [{ type: "removeClip", payload: { clip: "cap1" } }]);
    if (!("inverse" in r)) throw new Error(r.reason);
    const rate = await applyProjectBatch(dir, [{ type: "updateSettings", payload: { fps: 60 } }]);
    if (!("inverse" in rate)) throw new Error(rate.reason);
    const before = read();
    const undo = await applyProjectBatch(
      dir,
      r.inverse,
      {},
      undefined,
      undefined,
      undefined,
      undefined,
      {
        flip: true,
        unheard: rate.touched,
      },
    );
    expect(undo).toMatchObject({ problem: { key: "project.write.changedOutside" } });
    expect(read()).toBe(before);
  });

  it("is refused (changedOutside) when that save changed what it writes; nothing is written", async () => {
    writeFileSync(file(), SAMPLE);
    const r = await applyProjectBatch(dir, [set("test.prefs.flag", true)]);
    if (!("inverse" in r)) throw new Error(r.reason);
    const before = read();
    const flip = (unheard: { path: string[] }[]) =>
      applyProjectBatch(dir, r.inverse, {}, undefined, undefined, undefined, undefined, {
        flip: true,
        unheard,
      });
    expect(await flip([{ path: ["prefs", "test.prefs.flag"] }])).toMatchObject({
      problem: { key: "project.write.changedOutside" },
    });
    expect(read()).toBe(before);
    // a save of other values: the undo is written
    expect(await flip([{ path: ["settings", "fps"] }])).toMatchObject({
      touched: expect.any(Array),
    });
    expect(JSON.parse(read()).prefs ?? {}).toEqual({});
  });
});

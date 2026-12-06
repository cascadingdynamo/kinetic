/**
 * Snapshots (plan Task 21, spec §4.5): `<project>/.kinetic/snapshots/<time>/` holds project.json
 * and the text files of components/ (no assets). One is taken when a project opens, at most one
 * every 10 minutes while edits happen, and one before a migration write; the newest N are kept
 * (`kinetic.project.snapshotsKept`). A snapshot that can't be taken never stops an edit: it is
 * told once (`onFailure`, an Output line in the app) and the edit goes on.
 *
 * The clock is the test's own (`now`), so no test waits: a "10 minutes later" is a number.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { ioOf } from "../../src/main/atomic-file.js";
import {
  listSnapshots,
  MAX_SNAPSHOT_BYTES,
  MAX_SNAPSHOT_FILES,
  MAX_TEXT_BYTES,
  ProjectSnapshots,
  SNAPSHOT_EVERY_MS,
  type SnapshotSeam,
  snapshotName,
  snapshotsKeptOf,
} from "../../src/main/snapshots.js";
import { CORE_SECTIONS, CORE_SETTINGS, SNAPSHOTS_KEPT_ID } from "../../src/shared/settings/core.js";
import { resolveValue } from "../../src/shared/settings/define.js";
import { en } from "../../src/shared/strings/index.js";
import { copyExample } from "../helpers/example.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const T0 = Date.UTC(2026, 11, 5, 9, 0, 0, 0);
const MIN = 60_000;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A copy of hello-short (project.json, components/ with a subfolder, assets/ with a font). */
function project(): string {
  const dir = realTempDir("kinetic-snapshots-");
  dirs.push(dir);
  copyExample(dir);
  return dir;
}

/** Snapshots on `dir` with a clock the test moves (`now`; `skew` sets the wall clock off it, as a
    dual boot does, while the time that passes stays `now`), kept `kept`, failures collected. */
function snapshots(
  dir: string,
  o: { kept?: number; io?: SnapshotSeam["io"]; alive?: (pid: number) => boolean } = {},
) {
  const clock = { now: T0, skew: 0 };
  const failures: string[] = [];
  const s = new ProjectSnapshots(dir, {
    now: () => clock.now + clock.skew,
    elapsed: () => clock.now,
    ...(o.alive ? { alive: o.alive } : {}),
    kept: () => o.kept ?? 30,
    onFailure: (reason) => failures.push(reason),
    ...(o.io ? { io: o.io } : {}),
  });
  return { s, clock, failures };
}

const snapDir = (dir: string) => join(dir, ".kinetic", "snapshots");
const bytesOf = (dir: string) => readFileSync(join(dir, "project.json"));
/** Another save of project.json (as the edits before it left it): its bytes. */
const saved = (dir: string, n: number) => {
  writeFileSync(join(dir, "project.json"), `{ "edit": ${n} }`);
  return bytesOf(dir);
};

describe("taking a snapshot", () => {
  it("holds project.json and the components' text files, never the assets", async () => {
    const dir = project();
    // a binary file among the components is no text: left out, as an asset is
    writeFileSync(join(dir, "components", "thumb.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]));
    const { s, failures } = snapshots(dir);
    const r = await s.take("open");
    expect(r).toEqual({ ok: true, name: snapshotName(1, T0) });
    const at = join(snapDir(dir), snapshotName(1, T0));
    expect(readFileSync(join(at, "project.json"))).toEqual(bytesOf(dir));
    for (const f of ["BarChart.ts", "TitleSlam.ts", "lib/easing.ts"])
      expect(readFileSync(join(at, "components", f))).toEqual(
        readFileSync(join(dir, "components", f)),
      );
    expect(existsSync(join(at, "components", "thumb.png"))).toBe(false);
    expect(existsSync(join(at, "assets"))).toBe(false);
    expect(readdirSync(at).sort()).toEqual(["components", "project.json"]);
    // .kinetic stays out of the user's version control
    expect(readFileSync(join(dir, ".kinetic", ".gitignore"), "utf8")).toBe("*\n");
    // nothing half-made is left beside it
    expect(readdirSync(snapDir(dir))).toEqual([snapshotName(1, T0)]);
    expect(failures).toEqual([]);
  });

  it("names a snapshot by its number, then its time: in the order taken, safe on every OS", () => {
    expect(snapshotName(1, T0)).toBe("000001-2026-12-05T09-00-00-000Z");
    expect(snapshotName(42, T0 + 61_001)).toBe("000042-2026-12-05T09-01-01-001Z");
  });

  it("two in the same millisecond both stay", async () => {
    const dir = project();
    const { s } = snapshots(dir);
    await s.take("open");
    const second = await s.take("edit", saved(dir, 1));
    expect(second).toEqual({ ok: true, name: snapshotName(2, T0) });
    expect(await listSnapshots(dir)).toEqual([snapshotName(1, T0), snapshotName(2, T0)]);
  });

  it("one the newest already holds isn't taken again: opening an unchanged project keeps older ones", async () => {
    const dir = project();
    const { s, clock } = snapshots(dir, { kept: 2 });
    await s.take("open");
    clock.now = T0 + MIN;
    saved(dir, 1);
    await s.take("open");
    for (const at of [2, 3, 4]) {
      clock.now = T0 + at * MIN;
      expect(await s.take("open")).toEqual({ ok: true, name: snapshotName(2, T0 + MIN) });
    }
    expect(await listSnapshots(dir)).toEqual([snapshotName(1, T0), snapshotName(2, T0 + MIN)]);
    // a component changed: a new one
    writeFileSync(join(dir, "components", "lib", "easing.ts"), "export const e = 2;\n");
    clock.now = T0 + 5 * MIN;
    expect(await s.take("open")).toEqual({ ok: true, name: snapshotName(3, T0 + 5 * MIN) });
  });

  it("two windows finishing one at once: the second takes the next number", async () => {
    const dir = project();
    let first = true;
    const { s } = snapshots(dir, {
      io: {
        rename: async (from, to) => {
          if (first) {
            // the other window renames its finished copy to this name just before this one
            first = false;
            mkdirSync(to);
            writeFileSync(join(to, "project.json"), "{}");
          }
          renameSync(from, to);
        },
      },
    });
    expect(await s.take("open")).toEqual({ ok: true, name: snapshotName(2, T0) });
    expect(await listSnapshots(dir)).toEqual([snapshotName(1, T0), snapshotName(2, T0)]);
    expect(readFileSync(join(snapDir(dir), snapshotName(1, T0), "project.json"), "utf8")).toBe(
      "{}",
    );
  });

  it("a busy rename (Windows: an antivirus holding the new files) is tried again", async () => {
    const dir = project();
    let busy = 2;
    const { s } = snapshots(dir, {
      io: {
        rename: async (from, to) => {
          if (busy-- > 0) throw Object.assign(new Error("busy"), { code: "EACCES" });
          renameSync(from, to);
        },
      },
    });
    expect(await s.take("open")).toEqual({ ok: true, name: snapshotName(1, T0) });
  });

  it("a project without components/ is a snapshot of project.json alone", async () => {
    const dir = project();
    rmSync(join(dir, "components"), { recursive: true });
    const { s } = snapshots(dir);
    expect(await s.take("open")).toMatchObject({ ok: true });
    expect(readdirSync(join(snapDir(dir), snapshotName(1, T0)))).toEqual(["project.json"]);
  });

  it("never follows a link out of components/", async () => {
    const dir = project();
    const outside = realTempDir("kinetic-snapshots-outside-");
    dirs.push(outside);
    writeFileSync(join(outside, "secret.ts"), "export const x = 1;\n");
    symlinkSync(join(outside, "secret.ts"), join(dir, "components", "linked.ts"));
    symlinkSync(outside, join(dir, "components", "linkedDir"), "dir");
    const { s } = snapshots(dir);
    expect(await s.take("open")).toMatchObject({ ok: true });
    const comps = readdirSync(join(snapDir(dir), snapshotName(1, T0), "components")).sort();
    expect(comps).toEqual(["BarChart.ts", "TitleSlam.ts", "lib"]);
  });
});

describe("when snapshots are taken", () => {
  it("while edits happen: at most one every 10 minutes", async () => {
    const dir = project();
    const { s, clock } = snapshots(dir);
    await s.take("open");
    const edit = async (at: number) => {
      clock.now = T0 + at;
      await s.beforeWrite({ bytes: saved(dir, at), upgrade: false });
    };
    await edit(1 * MIN);
    await edit(9 * MIN);
    expect(await listSnapshots(dir)).toHaveLength(1);
    await edit(SNAPSHOT_EVERY_MS - 1);
    expect(await listSnapshots(dir)).toHaveLength(1);
    await edit(SNAPSHOT_EVERY_MS);
    expect(await listSnapshots(dir)).toEqual([snapshotName(1, T0), snapshotName(2, T0 + 10 * MIN)]);
    await edit(15 * MIN);
    await edit(19 * MIN);
    expect(await listSnapshots(dir)).toHaveLength(2);
    await edit(21 * MIN);
    expect(await listSnapshots(dir)).toHaveLength(3);
  });

  it("no edits, no snapshots: time alone takes none", async () => {
    const dir = project();
    const { s, clock } = snapshots(dir);
    await s.take("open");
    clock.now = T0 + 60 * MIN;
    expect(await listSnapshots(dir)).toHaveLength(1);
  });

  it("an edit's snapshot holds project.json as it was before the edit", async () => {
    const dir = project();
    const { s, clock } = snapshots(dir);
    await s.take("open");
    const before = saved(dir, 1); // as the edits since the open left it
    clock.now = T0 + 10 * MIN;
    await s.beforeWrite({ bytes: before, upgrade: false });
    writeFileSync(join(dir, "project.json"), "{}");
    const at = join(snapDir(dir), snapshotName(2, T0 + 10 * MIN));
    expect(readFileSync(join(at, "project.json"))).toEqual(before);
  });

  it("before a migration write, whatever the time since the last", async () => {
    const dir = project(); // hello-short is format 1
    const { s, clock } = snapshots(dir);
    await s.take("open");
    // another program saved the version 1 file since (still format 1)
    const v1 = Buffer.from(bytesOf(dir).toString("utf8").replace('"fps": 30', '"fps": 25'));
    expect(v1.equals(bytesOf(dir))).toBe(false);
    clock.now = T0 + 1 * MIN;
    await s.beforeWrite({ bytes: v1, upgrade: true });
    const names = await listSnapshots(dir);
    expect(names).toEqual([snapshotName(1, T0), snapshotName(2, T0 + MIN)]);
    expect(readFileSync(join(snapDir(dir), snapshotName(2, T0 + MIN), "project.json"))).toEqual(v1);
    // the same upgrade tried again (refused the first time): the newest already holds it
    clock.now = T0 + 2 * MIN;
    await s.beforeWrite({ bytes: v1, upgrade: true });
    expect(await listSnapshots(dir)).toHaveLength(2);
  });
});

describe("the newest N are kept", () => {
  it("older ones go; folders that aren't snapshots stay", async () => {
    const dir = project();
    const { s, clock } = snapshots(dir, { kept: 3 });
    mkdirSync(snapDir(dir), { recursive: true });
    mkdirSync(join(snapDir(dir), "my notes"));
    for (let i = 0; i < 5; i++) {
      clock.now = T0 + i * MIN;
      saved(dir, i);
      expect(await s.take("open")).toMatchObject({ ok: true });
    }
    expect(await listSnapshots(dir)).toEqual(
      [2, 3, 4].map((i) => snapshotName(i + 1, T0 + i * MIN)),
    );
    expect(existsSync(join(snapDir(dir), "my notes"))).toBe(true);
  });

  it("a snapshot left half made by a run that ended is cleared, whatever the clock says", async () => {
    const dir = project();
    const DEAD = 2147483646;
    const half = join(snapDir(dir), `.partial-${DEAD}-0123abcd`);
    mkdirSync(join(half, "components"), { recursive: true });
    writeFileSync(join(half, "project.json"), "{");
    // one of a running process may be another window's copy, still being written: left alone,
    // however old the clock makes it look
    const running = join(snapDir(dir), `.partial-${process.pid}-4567cdef`);
    mkdirSync(running);
    for (const skew of [-7 * 60 * MIN, 7 * 60 * MIN]) {
      const { s, clock } = snapshots(dir, { alive: (pid) => pid !== DEAD });
      clock.skew = skew;
      saved(dir, skew);
      await s.take("open");
      expect(existsSync(half)).toBe(false);
      expect(existsSync(running)).toBe(true);
    }
  });

  for (const [when, skew] of [
    ["7 hours behind", -7 * 60 * MIN],
    ["7 hours ahead", 7 * 60 * MIN],
  ] as const)
    it(`with the clock ${when} (a dual boot), the new snapshot is the newest and is kept`, async () => {
      const dir = project();
      const { s, clock } = snapshots(dir, { kept: 2 });
      await s.take("open");
      clock.now = T0 + MIN;
      saved(dir, 1);
      await s.take("open");
      // the clock jumps; the next snapshot is still the newest, kept, with the bytes it took
      clock.now = T0 + 2 * MIN;
      clock.skew = skew;
      const bytes = saved(dir, 2);
      const r = await s.take("open");
      expect(r).toEqual({ ok: true, name: snapshotName(3, T0 + 2 * MIN + skew) });
      const names = await listSnapshots(dir);
      expect(names).toEqual([snapshotName(2, T0 + MIN), snapshotName(3, T0 + 2 * MIN + skew)]);
      expect(readFileSync(join(snapDir(dir), names[1] as string, "project.json"))).toEqual(bytes);
      // and edits still take one every 10 minutes: the spacing is time passed, not the clock
      clock.now = T0 + 12 * MIN;
      await s.beforeWrite({ bytes: saved(dir, 3), upgrade: false });
      expect((await listSnapshots(dir)).at(-1)).toBe(snapshotName(4, T0 + 12 * MIN + skew));
    });

  it("pruning never follows a link that looks like a snapshot", async () => {
    const dir = project();
    const outside = realTempDir("kinetic-snapshots-outside-");
    dirs.push(outside);
    writeFileSync(join(outside, "keep.txt"), "mine");
    mkdirSync(snapDir(dir), { recursive: true });
    symlinkSync(outside, join(snapDir(dir), snapshotName(1, T0 - 60 * MIN)), "dir");
    const { s } = snapshots(dir, { kept: 1 });
    await s.take("open");
    expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("mine");
    expect(await listSnapshots(dir)).toEqual([snapshotName(2, T0)]);
  });
});

describe("a snapshot that can't be taken never stops an edit", () => {
  it("a file where .kinetic should be: told once, nothing written", async () => {
    const dir = project();
    writeFileSync(join(dir, ".kinetic"), "not a folder");
    const { s, failures } = snapshots(dir);
    const r = await s.take("open");
    expect(r).toEqual({ ok: false, reason: expect.stringContaining(".kinetic") });
    expect(failures).toEqual([expect.stringContaining(".kinetic")]);
    expect(readFileSync(join(dir, ".kinetic"), "utf8")).toBe("not a folder");
  });

  it("a link where snapshots/ should be is never written through", async () => {
    const dir = project();
    const outside = realTempDir("kinetic-snapshots-outside-");
    dirs.push(outside);
    mkdirSync(join(dir, ".kinetic"));
    symlinkSync(outside, snapDir(dir), "dir");
    const { s, failures } = snapshots(dir);
    expect(await s.take("open")).toMatchObject({ ok: false });
    expect(readdirSync(outside)).toEqual([]);
    expect(failures).toHaveLength(1);
  });

  it("a disk error mid-copy: beforeWrite still resolves, nothing half made is left", async () => {
    const dir = project();
    const { s, clock, failures } = snapshots(dir, {
      io: {
        writeNew: async (path) => {
          if (path.endsWith("easing.ts"))
            throw Object.assign(new Error("no space"), { code: "ENOSPC" });
          writeFileSync(path, readFileSync(join(dir, "project.json")), { flag: "wx" });
        },
      },
    });
    clock.now = T0 + 10 * MIN;
    await expect(s.beforeWrite({ bytes: bytesOf(dir), upgrade: false })).resolves.toBeUndefined();
    expect(failures).toEqual([expect.stringContaining("the disk is full")]);
    expect(readdirSync(snapDir(dir))).toEqual([]);
  });

  it("components too many to copy: none taken, one line saying so", async () => {
    const dir = project();
    mkdirSync(join(dir, "components", "many"));
    for (let i = 0; i < MAX_SNAPSHOT_FILES; i++)
      writeFileSync(join(dir, "components", "many", `f${i}.ts`), "x");
    const { s, failures } = snapshots(dir);
    expect(await s.take("open")).toEqual({
      ok: false,
      reason: expect.stringContaining("too many or too large to copy"),
    });
    expect(failures).toHaveLength(1);
    expect(await listSnapshots(dir)).toEqual([]);
  });

  it("the cap is counted while reading: past it, no more files are read", async () => {
    const dir = project();
    mkdirSync(join(dir, "components", "many"));
    for (let i = 0; i < MAX_SNAPSHOT_FILES + 200; i++)
      writeFileSync(join(dir, "components", "many", `f${i}.ts`), "x");
    let reads = 0;
    const { s } = snapshots(dir, {
      io: {
        readFile: async (path: string) => {
          reads++;
          return readFileSync(path);
        },
      },
    });
    expect(await s.take("open")).toMatchObject({ ok: false });
    // project.json and the components up to one past the cap, never all of them
    expect(reads).toBeLessThanOrEqual(MAX_SNAPSHOT_FILES + 2);
  });

  it("…and by size: a file that would pass the byte cap is never read", async () => {
    const dir = project();
    for (let i = 0; i < 20; i++) writeFileSync(join(dir, "components", `big${i}.ts`), "x");
    let reads = 0;
    const real = ioOf();
    const { s } = snapshots(dir, {
      io: {
        // each component says it is 4 MB (the most a text file may be): 17 pass 64 MB
        lstat: async (path: string) => {
          const st = await real.lstat(path);
          return path.endsWith(".ts")
            ? Object.assign(Object.create(st), { size: MAX_TEXT_BYTES, isFile: () => true })
            : st;
        },
        readFile: async (path: string) => {
          reads++;
          return readFileSync(path);
        },
      },
    });
    expect(await s.take("open")).toEqual({
      ok: false,
      reason: expect.stringContaining("too many or too large to copy"),
    });
    expect(reads).toBeLessThanOrEqual(1 + MAX_SNAPSHOT_BYTES / MAX_TEXT_BYTES);
  });

  it("a failure waits its 10 minutes like a snapshot: one line, not one per edit", async () => {
    const dir = project();
    writeFileSync(join(dir, ".kinetic"), "not a folder");
    const { s, clock, failures } = snapshots(dir);
    await s.take("open");
    for (const at of [1, 2, 3]) {
      clock.now = T0 + at * MIN;
      await s.beforeWrite({ bytes: bytesOf(dir), upgrade: false });
    }
    expect(failures).toHaveLength(1);
  });
});

describe("the Snapshots Kept setting", () => {
  const def =
    CORE_SETTINGS.find((s) => s.id === SNAPSHOTS_KEPT_ID) ?? expect.fail("no snapshots setting");

  it("is a project-local number in the Project tab's Snapshots section, 30 by default", () => {
    expect(SNAPSHOTS_KEPT_ID).toBe("kinetic.project.snapshotsKept");
    expect(def.kind).toEqual({ type: "number", min: 1, max: 200, step: 1 });
    expect(def.default).toBe(30);
    expect([def.section, def.scope, def.applies, def.appliesIn]).toEqual([
      "snapshots",
      "project-local",
      "live",
      "main",
    ]);
    expect(CORE_SECTIONS.find((s) => s.id === "snapshots")?.tab).toBe("project");
  });

  it("rejects a count that isn't a whole number from 1 to 200: the default is used", () => {
    expect(resolveValue(def, 5, true)).toEqual({ value: 5, bad: false });
    for (const bad of [0, 201, 2.5, "10", null])
      expect(resolveValue(def, bad, true), String(bad)).toEqual({ value: 30, bad: true });
    expect(resolveValue(def, undefined, false)).toEqual({ value: 30, bad: false });
  });

  it("main keeps what the project's .kinetic/prefs.json says, else 30", () => {
    expect(snapshotsKeptOf({})).toBe(30);
    expect(snapshotsKeptOf({ [SNAPSHOTS_KEPT_ID]: 3 })).toBe(3);
    expect(snapshotsKeptOf({ [SNAPSHOTS_KEPT_ID]: -1 })).toBe(30);
  });

  it("has a plain title with a translator note, and is listed in the generated settings doc", () => {
    expect(en[def.title as keyof typeof en].text).toBe("Snapshots Kept");
    expect(en[def.title as keyof typeof en].note).toBeTruthy();
    const doc = readFileSync(
      new URL("../../../../docs/generated/settings.md", import.meta.url),
      "utf8",
    );
    expect(doc).toMatch(/Snapshots Kept \| `kinetic\.project\.snapshotsKept` \| project-local \|/);
  });
});

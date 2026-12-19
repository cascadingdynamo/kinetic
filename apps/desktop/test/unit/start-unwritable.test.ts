/**
 * Break-it #78, start-up: a full disk, a profile folder Kinetic can't write to, a folder or a
 * file in the place of its own files. The session log and the "closed unexpectedly" marker are
 * best effort: starting never throws for them, the failure is told (`problem`, false), no temp
 * file is left, and a folder named `unseen-crash.json` never brings the crash dialog back.
 * Every kind once by default; `KINETIC_FUZZ=large` runs seeded combinations of them.
 */
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What the fs seam fails with, by the start of a path's file name (none: the real call). */
const fail = vi.hoisted(() => ({ write: new Map<string, string>(), renameBusy: 0 }));
vi.mock("node:fs", async (orig) => {
  const real = await orig<typeof import("node:fs")>();
  const failing = (path: unknown) => {
    for (const [name, code] of fail.write)
      if (String(path).split(/[\\/]/).pop()?.startsWith(name))
        return Object.assign(new Error(`${code}: failed`), { code });
    return undefined;
  };
  return {
    ...real,
    writeFileSync: (path: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      const e = failing(path);
      if (e) throw e;
      return (real.writeFileSync as (...a: unknown[]) => void)(path, ...rest);
    },
    renameSync: (from: fs.PathLike, to: fs.PathLike) => {
      if (fail.renameBusy > 0) {
        fail.renameBusy--;
        throw Object.assign(new Error("EBUSY: busy"), { code: "EBUSY" });
      }
      return real.renameSync(from, to);
    },
  };
});

const { initDiagnostics } = await import("../../src/diagnostics/index.js");
const { lastSession, markCleanExit, markFatalCrash, clearFatalCrash, markRunning } = await import(
  "../../src/main/crash-marker.js"
);

const LARGE = process.env.KINETIC_FUZZ === "large";
/** chmod means nothing to root, and Windows has no mode bits for folders. */
const MODES = process.platform !== "win32" && process.getuid?.() !== 0;

const KINDS = [
  "logs-is-a-file",
  "crashes-is-a-file",
  "logs-read-only",
  "diagnostics-read-only",
  "disk-full",
  "marker-is-a-folder",
  "profile-read-only",
  "marker-busy",
  "unseen-is-a-folder",
] as const;
type Kind = (typeof KINDS)[number];
const needsModes = (k: Kind) => k.endsWith("read-only");

let root: string;
const saved = process.env.KINETIC_DIAGNOSTICS_DIR;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "kinetic-unwritable-")));
  process.env.KINETIC_DIAGNOSTICS_DIR = join(root, "diagnostics");
  fail.write.clear();
  fail.renameBusy = 0;
});
afterEach(() => {
  if (saved === undefined) delete process.env.KINETIC_DIAGNOSTICS_DIR;
  else process.env.KINETIC_DIAGNOSTICS_DIR = saved;
  for (const f of fs.readdirSync(root, { recursive: true }) as string[])
    fs.chmodSync(join(root, f), 0o755);
  fs.chmodSync(root, 0o755);
  fs.rmSync(root, { recursive: true, force: true });
});

function damage(kinds: readonly Kind[], profile: string): void {
  const diag = join(root, "diagnostics");
  fs.mkdirSync(diag, { recursive: true });
  for (const k of kinds) {
    if (k === "logs-is-a-file") fs.writeFileSync(join(diag, "logs"), "x");
    if (k === "crashes-is-a-file") fs.writeFileSync(join(diag, "crashes"), "x");
    if (k === "logs-read-only" && !fs.existsSync(join(diag, "logs"))) {
      fs.mkdirSync(join(diag, "logs"));
      fs.chmodSync(join(diag, "logs"), 0o555);
    }
    if (k === "disk-full") {
      fail.write.set("2", "ENOSPC"); // the session log, `<stamp>-<pid>.jsonl`
      fail.write.set("session.marker", "ENOSPC");
    }
    if (k === "marker-is-a-folder")
      fs.mkdirSync(join(profile, "session.marker"), { recursive: true });
    if (k === "marker-busy") fail.renameBusy = 2;
    if (k === "unseen-is-a-folder")
      fs.mkdirSync(join(profile, "unseen-crash.json"), { recursive: true });
  }
  // last: nothing more can be made inside them
  if (kinds.includes("diagnostics-read-only")) fs.chmodSync(diag, 0o555);
  if (kinds.includes("profile-read-only")) fs.chmodSync(profile, 0o555);
}

/** Runs the start-up steps against the damage: each must return, saying what failed. */
async function start(kinds: readonly Kind[]) {
  const profile = join(root, "profile");
  fs.mkdirSync(profile);
  damage(kinds, profile);
  const diag = initDiagnostics({ proc: "app", appVersion: "1.0.0", capture: false });
  diag.log("info", "still logs in memory");
  await diag.flush(); // Neither teardown nor the next seed may race the log append.
  const before = lastSession(profile, []);
  const marked = markRunning(profile);
  markFatalCrash(profile);
  clearFatalCrash(profile);
  markCleanExit(profile);
  const after = lastSession(profile, []);
  const temps = (fs.readdirSync(profile) as string[]).filter((f) => f.endsWith(".tmp"));
  return { diag, before, marked, after, temps };
}

const unwritableLog = (k: Kind) =>
  [
    "logs-is-a-file",
    "crashes-is-a-file",
    "logs-read-only",
    "diagnostics-read-only",
    "disk-full",
  ].includes(k);
const unwritableMarker = (k: Kind) =>
  ["disk-full", "marker-is-a-folder", "profile-read-only"].includes(k);

describe("start-up with a profile that can't be written", () => {
  for (const kind of KINDS) {
    const skip = needsModes(kind) && !MODES;
    it.skipIf(skip)(`${kind}: nothing throws, the failure is told`, async () => {
      const r = await start([kind]);
      expect(r.diag.problem !== undefined).toBe(unwritableLog(kind));
      if (r.diag.problem === undefined) {
        const logs = join(root, "diagnostics", "logs");
        const [file = ""] = fs.readdirSync(logs);
        expect(fs.readFileSync(join(logs, file), "utf8")).toContain("still logs in memory");
      }
      expect(r.marked).toBe(!unwritableMarker(kind));
      expect(r.temps).toEqual([]);
      // a dismissal ends the dialog: nothing left says the last run crashed
      if (r.marked) expect(r.after).toEqual({ crashed: false });
      expect(r.before).toEqual({ crashed: false });
    });
  }

  it.runIf(LARGE)(
    "seeded combinations: nothing throws, no temp file is left",
    async () => {
      let s = 78;
      const r = () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 2 ** 32;
      };
      for (let i = 0; i < 300; i++) {
        const kinds = KINDS.filter((k) => r() < 0.3 && (MODES || !needsModes(k)));
        const out = await start(kinds);
        expect(out.temps, `seed ${i}: ${kinds.join(",")}`).toEqual([]);
        fail.write.clear();
        fail.renameBusy = 0;
        for (const f of fs.readdirSync(root, { recursive: true }) as string[])
          fs.chmodSync(join(root, f), 0o755);
        fs.rmSync(join(root, "profile"), { recursive: true, force: true });
        fs.rmSync(join(root, "diagnostics"), { recursive: true, force: true });
      }
    },
    120_000,
  );
});

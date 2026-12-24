/**
 * Project-local prefs (plan Task 10): `<project>/.kinetic/prefs.json` in the keyed-file format,
 * never shared: creating the folder also writes `.kinetic/.gitignore` (`*`). Reading never creates
 * anything, and a `.kinetic` that is a link or a file is never written through.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectLocalPrefs } from "../../src/main/project-local.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let dir: string;
beforeEach(() => {
  dir = realTempDir("kinetic-project-local-");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const local = (...p: string[]) => join(dir, ".kinetic", ...p);
/** chmod does not stop root, and Windows has no POSIX modes. */
const noChmod = process.platform === "win32" || process.getuid?.() === 0;
/** Loads the prefs and returns them (the load notice aside). */
const open = async (d = dir) => (await ProjectLocalPrefs.load(d)).prefs;
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));

describe("ProjectLocalPrefs", () => {
  it("loading a project without .kinetic creates nothing", async () => {
    const prefs = await open();
    expect(prefs.values()).toEqual({});
    expect(existsSync(local())).toBe(false);
  });

  it("the first write creates .kinetic/prefs.json and a .gitignore of *", async () => {
    const prefs = await open();
    await prefs.set("test.view.zoom", 2);
    expect(readJson(local("prefs.json"))).toEqual({
      version: 2,
      values: { "test.view.zoom": 2 },
    });
    expect(readFileSync(local(".gitignore"), "utf8")).toBe("*\n");
    expect(prefs.values()).toEqual({ "test.view.zoom": 2 });
  });

  it("keeps an unknown id and other fields, and removes a value set to undefined", async () => {
    mkdirSync(local());
    writeFileSync(
      local("prefs.json"),
      JSON.stringify({ version: 2, values: { "acme.a.b": [1], "test.x.y": 1 }, extra: true }),
    );
    const prefs = await open();
    expect(prefs.values()).toEqual({ "acme.a.b": [1], "test.x.y": 1 });
    await prefs.set("test.x.y", undefined);
    expect(readJson(local("prefs.json"))).toEqual({
      version: 2,
      values: { "acme.a.b": [1] },
      extra: true,
    });
  });

  it("leaves a .gitignore the user wrote alone", async () => {
    mkdirSync(local());
    writeFileSync(local(".gitignore"), "prefs.json\n");
    const prefs = await open();
    await prefs.set("test.view.zoom", 1);
    expect(readFileSync(local(".gitignore"), "utf8")).toBe("prefs.json\n");
  });

  it.skipIf(process.platform === "win32")(
    "never writes through a .kinetic that is a link to somewhere else",
    async () => {
      const elsewhere = join(dir, "elsewhere");
      mkdirSync(elsewhere);
      const proj = join(dir, "proj");
      mkdirSync(proj);
      symlinkSync(elsewhere, join(proj, ".kinetic"));
      const prefs = await open(proj);
      await expect(prefs.set("test.view.zoom", 1)).rejects.toThrow("project.local.notFolder");
      expect(existsSync(join(elsewhere, "prefs.json"))).toBe(false);
      expect(existsSync(join(elsewhere, ".gitignore"))).toBe(false);
    },
  );

  it.skipIf(process.platform === "win32")(
    "never writes through a prefs.json that is a link",
    async () => {
      mkdirSync(local());
      const target = join(dir, "target.json");
      writeFileSync(target, JSON.stringify({ version: 2, values: {} }));
      symlinkSync(target, local("prefs.json"));
      const prefs = await open();
      await expect(prefs.set("test.view.zoom", 1)).rejects.toThrow("project.local.notFolder");
      expect(readJson(target)).toEqual({ version: 2, values: {} });
    },
  );

  it("a .kinetic that is a file: writes are refused, the file stays", async () => {
    writeFileSync(local(), "not a folder");
    const prefs = await open();
    expect(prefs.values()).toEqual({});
    await expect(prefs.set("test.view.zoom", 1)).rejects.toThrow("project.local.notFolder");
    expect(readFileSync(local(), "utf8")).toBe("not a folder");
  });

  it("a file with a UTF-8 BOM (a Windows editor) loads as written", async () => {
    mkdirSync(local());
    writeFileSync(
      local("prefs.json"),
      `\uFEFF${JSON.stringify({ version: 2, values: { "test.x.y": 3 } })}`,
    );
    const { prefs, notice } = await ProjectLocalPrefs.load(dir);
    expect(notice).toBeUndefined();
    expect(prefs.values()).toEqual({ "test.x.y": 3 });
    expect(readdirSync(local())).toEqual(["prefs.json"]);
  });

  it("a broken prefs.json: a notice, no values, the file never moved, writes refused until fixed", async () => {
    mkdirSync(local());
    writeFileSync(local("prefs.json"), "{ hand edited, broken");
    const { prefs, notice } = await ProjectLocalPrefs.load(dir);
    expect(notice).toEqual({ key: "project.local.notice.damaged" });
    expect(prefs.values()).toEqual({});
    expect(readdirSync(local())).toEqual(["prefs.json"]);
    await expect(prefs.set("test.view.zoom", 1)).rejects.toThrow("project.local.unreadable");
    expect(readFileSync(local("prefs.json"), "utf8")).toBe("{ hand edited, broken");
    // the user fixes the file: the next write reads it again and keeps what it holds
    writeFileSync(local("prefs.json"), JSON.stringify({ version: 2, values: { "test.x.y": 1 } }));
    await prefs.set("test.view.zoom", 1);
    expect(readJson(local("prefs.json")).values).toEqual({ "test.x.y": 1, "test.view.zoom": 1 });
  });

  it.skipIf(noChmod)(
    "an unreadable prefs.json: a notice, and writes reject instead of pretending",
    async () => {
      mkdirSync(local());
      writeFileSync(local("prefs.json"), JSON.stringify({ version: 2, values: { "test.x.y": 1 } }));
      chmodSync(local("prefs.json"), 0o000);
      try {
        const { prefs, notice } = await ProjectLocalPrefs.load(dir);
        expect(notice).toEqual({ key: "project.local.notice.unreadable" });
        await expect(prefs.set("test.view.zoom", 1)).rejects.toThrow("project.local.unreadable");
      } finally {
        chmodSync(local("prefs.json"), 0o644);
      }
      expect(readJson(local("prefs.json")).values).toEqual({ "test.x.y": 1 });
    },
  );

  it.skipIf(process.platform === "win32")(
    "a linked prefs.json removed after loading: the next write reads again and writes a real file",
    async () => {
      mkdirSync(local());
      const target = join(dir, "target.json");
      writeFileSync(target, JSON.stringify({ version: 2, values: {} }));
      symlinkSync(target, local("prefs.json"));
      const prefs = await open();
      unlinkSync(local("prefs.json"));
      await prefs.set("test.view.zoom", 2);
      expect(readJson(local("prefs.json")).values).toEqual({ "test.view.zoom": 2 });
      expect(readJson(target)).toEqual({ version: 2, values: {} });
    },
  );

  it.skipIf(noChmod)("a write that fails rejects with its key", async () => {
    const prefs = await open();
    await prefs.set("test.view.zoom", 1);
    chmodSync(local(), 0o555);
    try {
      await expect(prefs.set("test.view.zoom", 2)).rejects.toThrow("project.local.failed");
    } finally {
      chmodSync(local(), 0o755);
    }
    expect(readJson(local("prefs.json")).values).toEqual({ "test.view.zoom": 1 });
  });

  it("fixed, then three writes at once: all land and each reports what was saved", async () => {
    mkdirSync(local());
    writeFileSync(local("prefs.json"), "{ broken");
    const prefs = await open();
    writeFileSync(local("prefs.json"), JSON.stringify({ version: 2, values: { "test.x.y": 1 } }));
    const results = await Promise.allSettled([
      prefs.set("test.view.a", 1),
      prefs.set("test.view.b", 2),
      prefs.set("test.view.c", 3),
    ]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
    expect(readJson(local("prefs.json")).values).toEqual({
      "test.x.y": 1,
      "test.view.a": 1,
      "test.view.b": 2,
      "test.view.c": 3,
    });
    expect(prefs.values()).toEqual(readJson(local("prefs.json")).values);
    expect(readdirSync(local()).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  it("three first writes at once into a project with no .kinetic: all land", async () => {
    const prefs = await open();
    const results = await Promise.allSettled([
      prefs.set("test.view.a", 1),
      prefs.set("test.view.b", 2),
      prefs.set("test.view.c", 3),
    ]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
    expect(readJson(local("prefs.json")).values).toEqual({
      "test.view.a": 1,
      "test.view.b": 2,
      "test.view.c": 3,
    });
    expect(readFileSync(local(".gitignore"), "utf8")).toBe("*\n");
  });

  it("a burst of sets while a write is in flight folds into one more write of the latest values", async () => {
    // the first write is held at its temp file; `started` says it got there
    let writes = 0;
    let reach = () => {};
    const started = new Promise<void>((r) => {
      reach = r;
    });
    let release = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    const { writeFile } = await import("node:fs/promises");
    const prefs = (
      await ProjectLocalPrefs.load(dir, {
        writeFile: async (path, data) => {
          if (path.startsWith(local("prefs.json.")) && path.endsWith(".tmp")) {
            if (++writes === 1) {
              reach();
              await held;
            }
          }
          await writeFile(path, data);
        },
      })
    ).prefs;
    const first = prefs.set("test.view.a", 0);
    await started;
    const later = [1, 2, 3, 4, 5].map((n) => prefs.set("test.view.a", n));
    const removed = prefs.set("test.view.gone", undefined);
    const other = prefs.set("test.view.b", 9);
    release();
    await Promise.all([first, ...later, removed, other]);
    expect(writes).toBe(2);
    expect(readJson(local("prefs.json")).values).toEqual({ "test.view.a": 5, "test.view.b": 9 });
  });

  it("two instances making .kinetic at once: neither fails on the other's folder", async () => {
    const [p1, p2] = [await open(), await open()];
    await Promise.all([p1.set("test.view.a", 1), p2.set("test.view.b", 2)]);
    expect(existsSync(local("prefs.json"))).toBe(true);
  });

  it("a reopen while the last session's write is in flight: both writes end up in the file", async () => {
    const first = await open();
    const old = first.set("test.view.old", 7); // still running when the project opens again
    const again = await open();
    await again.set("test.view.new", 1);
    await old;
    expect(readJson(local("prefs.json")).values).toEqual({
      "test.view.old": 7,
      "test.view.new": 1,
    });
  });

  it("the same project through a symlinked path shares the wait: both writes land", async () => {
    const link = `${dir}-link`;
    symlinkSync(dir, link, "dir");
    try {
      const first = await open(dir);
      const old = first.set("test.view.old", 7);
      const again = await open(link); // the same folder, another path to it
      await again.set("test.view.new", 1);
      await old;
      expect(readJson(local("prefs.json")).values).toEqual({
        "test.view.old": 7,
        "test.view.new": 1,
      });
    } finally {
      unlinkSync(link);
    }
  });
});

// Windows logoff ends the process as soon as main's session-end listeners return (session-end.ts):
// a write still queued would never run, so flushSync writes it before it returns.
describe("ProjectLocalPrefs.flushSync", () => {
  it("writes queued sets and removes before it returns, .kinetic and its .gitignore included", async () => {
    const prefs = await open();
    const writes = [
      prefs.set("test.view.zoom", 2),
      prefs.set("test.view.grid", true),
      prefs.set("test.view.zoom", undefined),
      prefs.set("test.view.fit", "width"),
    ];
    prefs.flushSync();
    expect(readJson(local("prefs.json"))).toEqual({
      version: 2,
      values: { "test.view.grid": true, "test.view.fit": "width" },
    });
    expect(readFileSync(local(".gitignore"), "utf8")).toBe("*\n");
    await Promise.all(writes);
    expect(readJson(local("prefs.json")).values).toEqual({
      "test.view.grid": true,
      "test.view.fit": "width",
    });
  });

  it("keeps the file's unknown ids and fields", async () => {
    mkdirSync(local());
    writeFileSync(
      local("prefs.json"),
      JSON.stringify({ version: 3, values: { "acme.a.b": [1] }, extra: true }),
    );
    const prefs = await open();
    const w = prefs.set("test.view.zoom", 2);
    prefs.flushSync();
    expect(readJson(local("prefs.json"))).toEqual({
      version: 3,
      values: { "acme.a.b": [1], "test.view.zoom": 2 },
      extra: true,
    });
    await w;
  });

  it("a waiting set whose check refuses what is there isn't written", async () => {
    const prefs = await open();
    await prefs.set("test.view.zoom", 1);
    const w = prefs.set("test.view.zoom", 2, () => {
      throw new Error("changed meanwhile");
    });
    const other = prefs.set("test.view.grid", true);
    expect(prefs.flushSync()).toBe(true);
    expect(readJson(local("prefs.json")).values).toEqual({
      "test.view.zoom": 1,
      "test.view.grid": true,
    });
    await expect(w).rejects.toThrow("project.local.failed");
    await other;
  });

  it("writes nothing when nothing is waiting: no .kinetic is made", async () => {
    const prefs = await open();
    prefs.flushSync();
    expect(existsSync(local())).toBe(false);
  });

  it("never writes through a .kinetic that is a link or a file, and never throws", async () => {
    const outside = mkdtempSync(join(tmpdir(), "kinetic-outside-"));
    try {
      symlinkSync(outside, local(), "dir");
      const prefs = await open();
      const w = prefs.set("test.view.zoom", 2).catch(() => "refused");
      expect(() => prefs.flushSync()).not.toThrow();
      expect(readdirSync(outside)).toEqual([]);
      expect(await w).toBe("refused");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

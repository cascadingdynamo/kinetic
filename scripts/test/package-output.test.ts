/**
 * The folders `npm run package` deletes: the build output it clears before each build, and the
 * staging folder stage.mjs recreates. Neither may ever reach outside its own folder.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error -- plain .mjs script without type declarations
import * as packager from "../package/package.mjs";
// @ts-expect-error -- plain .mjs script without type declarations
import * as stager from "../package/stage.mjs";

const { clearOutput } = packager as { clearOutput: (dir: string) => Promise<string[]> };
const { stage, assertSafeStageDir } = stager as {
  stage: (o: { target: "linux" | "win"; out: string; version: string }) => Promise<void>;
  assertSafeStageDir: (dir: string) => void;
};

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-output-"));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function put(root: string, rel: string) {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, "x");
}

const BUILD_OUTPUT = [
  "Kinetic-0.5.0-windows-x64-setup.exe",
  "Kinetic-0.5.0-windows-x64-setup.exe.blockmap",
  "Kinetic-0.5.0-linux-x64.AppImage",
  "kinetic_0.5.0_amd64.deb",
  "latest.yml",
  "latest-linux.yml",
  "win-unpacked/Kinetic.exe",
  "linux-unpacked/kinetic",
  ".icon-ico/icon.ico",
];
const NOT_OURS = ["notes.txt", "mine/keep.txt", "builder-debug.yml"];

describe("clearOutput", () => {
  it("removes old packages, update metadata and unpacked trees, nothing else", async () => {
    const out = join(temp(), "apps/desktop/release/out");
    for (const f of [...BUILD_OUTPUT, ...NOT_OURS]) put(out, f);
    const removed = await clearOutput(out);
    expect(removed.sort()).toEqual([...new Set(BUILD_OUTPUT.map((f) => f.split("/")[0]))].sort());
    expect(readdirSync(out).sort()).toEqual(["builder-debug.yml", "mine", "notes.txt"]);
    expect(existsSync(join(out, "mine/keep.txt"))).toBe(true);
  });

  it("is fine when the folder does not exist yet", async () => {
    expect(await clearOutput(join(temp(), "apps/desktop/release/out"))).toEqual([]);
  });

  it("refuses any folder that is not apps/desktop/release/out", async () => {
    const root = temp();
    const desktop = join(root, "apps/desktop");
    put(desktop, "Kinetic-0.5.0-linux-x64.AppImage");
    put(desktop, "latest.yml");
    // Only throwaway folders here: the test must be harmless even against an unguarded clear.
    for (const dir of [desktop, root, join(root, "apps/desktop/release")]) {
      await expect(clearOutput(dir)).rejects.toThrow(/refusing to clear/);
    }
    expect(readdirSync(desktop).sort()).toEqual(["Kinetic-0.5.0-linux-x64.AppImage", "latest.yml"]);
  });
});

describe("stage folder guard", () => {
  const unsafe = [
    ["the repo", repo],
    ["apps/desktop", join(repo, "apps/desktop")],
    ["apps/desktop/release", join(repo, "apps/desktop/release")],
    ["the build output", join(repo, "apps/desktop/release/out")],
    ["a folder in the source tree", join(repo, "scripts/package")],
    ["the parent of the repo", dirname(repo)],
    ["the home folder", homedir()],
    ["the temp folder", tmpdir()],
    ["the filesystem root", "/"],
  ];

  it.each(unsafe)("refuses %s", (_name, dir) => {
    expect(() => assertSafeStageDir(dir)).toThrow(/refusing to stage into/);
  });

  it("allows the default staging folder and a fresh temp folder", () => {
    expect(() => assertSafeStageDir(join(repo, "apps/desktop/release/app"))).not.toThrow();
    expect(() => assertSafeStageDir(join(temp(), "stage"))).not.toThrow();
  });

  it("stage() refuses before building or deleting anything", async () => {
    // A folder in the source tree that does not exist: even an unguarded stage() deletes nothing.
    const missing = join(repo, "scripts/package", `no-such-folder-${process.pid}`);
    await expect(stage({ target: "linux", out: missing, version: "1.2.3" })).rejects.toThrow(
      /refusing to stage into/,
    );
    expect(existsSync(missing)).toBe(false);
  }, 240_000);
});

/**
 * The folders `npm run package` deletes: the build output it clears before each build, and the
 * staging folder stage.mjs recreates. Neither may ever reach outside its own folder.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error -- plain .mjs script without type declarations
import * as packager from "../package/package.mjs";
// @ts-expect-error -- plain .mjs script without type declarations
import * as stager from "../package/stage.mjs";

type Target = "linux" | "win" | "mac";
const { clearOutput } = packager as {
  clearOutput: (dir: string, o?: { root?: string; targets?: Target[] }) => Promise<string[]>;
};
const { stage, assertSafeStageDir, clearStage, shipsFromDist, STAGE_MARKER } = stager as {
  stage: (o: {
    target: Target;
    out: string;
    version: string;
    build?: () => Promise<void>;
  }) => Promise<void>;
  assertSafeStageDir: (dir: string, o?: { platform?: NodeJS.Platform }) => void;
  clearStage: (dir: string) => Promise<void>;
  shipsFromDist: (name: string) => boolean;
  STAGE_MARKER: string;
};

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dirs: string[] = [];
// Every folder these tests may delete is a fresh one under the temp folder, never a real path.
const temp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "kinetic-output-")));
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
  // electron-builder's log of the effective config: cleared with the outputs.
  "builder-debug.yml",
];
const NOT_OURS = ["notes.txt", "mine/keep.txt", "builder-debug.yml.bak"];

const WIN_OUTPUT = [
  "Kinetic-0.5.0-windows-x64-setup.exe",
  "Kinetic-0.5.0-windows-x64-setup.exe.blockmap",
  "latest.yml",
  "win-unpacked",
  ".icon-ico",
];
const LINUX_OUTPUT = [
  "Kinetic-0.5.0-linux-x64.AppImage",
  "kinetic_0.5.0_amd64.deb",
  "latest-linux.yml",
  "linux-unpacked",
];

/** A throwaway repo root holding apps/desktop/release/out, and that out folder. */
function fakeOutput(files: string[]): { root: string; out: string } {
  const root = temp();
  const out = join(root, "apps/desktop/release/out");
  for (const f of files) put(out, f);
  return { root, out };
}

describe("clearOutput", () => {
  it("removes old packages, update metadata and unpacked trees, nothing else", async () => {
    const { root, out } = fakeOutput([...BUILD_OUTPUT, ...NOT_OURS]);
    const removed = await clearOutput(out, { root });
    expect(removed.sort()).toEqual([...new Set(BUILD_OUTPUT.map((f) => f.split("/")[0]))].sort());
    expect(readdirSync(out).sort()).toEqual(["builder-debug.yml.bak", "mine", "notes.txt"]);
    expect(existsSync(join(out, "mine/keep.txt"))).toBe(true);
  });

  it("is fine when the folder does not exist yet", async () => {
    const root = temp();
    expect(await clearOutput(join(root, "apps/desktop/release/out"), { root })).toEqual([]);
  });

  it("refuses any folder that is not apps/desktop/release/out of its root", async () => {
    const root = temp();
    const desktop = join(root, "apps/desktop");
    put(desktop, "Kinetic-0.5.0-linux-x64.AppImage");
    put(desktop, "latest.yml");
    // Only throwaway folders here: the test must be harmless even against an unguarded clear.
    for (const dir of [desktop, root, join(root, "apps/desktop/release")]) {
      await expect(clearOutput(dir, { root })).rejects.toThrow(/refusing to clear/);
    }
    expect(readdirSync(desktop).sort()).toEqual(["Kinetic-0.5.0-linux-x64.AppImage", "latest.yml"]);
  });

  it("refuses a folder that only has the right name, outside the repo", async () => {
    const { out } = fakeOutput(["latest.yml", "keep/user-data.txt"]);
    await expect(clearOutput(out)).rejects.toThrow(/refusing to clear/);
    expect(readdirSync(out).sort()).toEqual(["keep", "latest.yml"]);
  });

  it("refuses an out folder reached through a linked parent", async () => {
    const elsewhere = temp();
    put(elsewhere, "out/latest.yml");
    put(elsewhere, "out/user-data.txt");
    const root = temp();
    mkdirSync(join(root, "apps/desktop"), { recursive: true });
    symlinkSync(elsewhere, join(root, "apps/desktop/release"), "dir");
    await expect(clearOutput(join(root, "apps/desktop/release/out"), { root })).rejects.toThrow(
      /refusing to clear/,
    );
    expect(readdirSync(join(elsewhere, "out")).sort()).toEqual(["latest.yml", "user-data.txt"]);
  });

  it("removes only the unpacked folders electron-builder makes", async () => {
    const ours = ["linux-arm64-unpacked", "win-ia32-unpacked"];
    const mine = ["photos-unpacked", "my-unpacked", "linux-x-unpacked"];
    const { root, out } = fakeOutput([...ours, ...mine].map((d) => `${d}/f`));
    expect((await clearOutput(out, { root })).sort()).toEqual(ours.sort());
    expect(readdirSync(out).sort()).toEqual(mine.sort());
  });

  it("a Linux-only build leaves the Windows installer and its metadata alone", async () => {
    const { root, out } = fakeOutput([...WIN_OUTPUT, ...LINUX_OUTPUT].map((f) => `${f}/f`));
    expect((await clearOutput(out, { root, targets: ["linux"] })).sort()).toEqual(
      [...LINUX_OUTPUT].sort(),
    );
    expect(readdirSync(out).sort()).toEqual([...WIN_OUTPUT].sort());
  });

  it("a Windows-only build leaves the Linux packages and their metadata alone", async () => {
    const { root, out } = fakeOutput([...WIN_OUTPUT, ...LINUX_OUTPUT].map((f) => `${f}/f`));
    expect((await clearOutput(out, { root, targets: ["win"] })).sort()).toEqual(
      [...WIN_OUTPUT].sort(),
    );
    expect(readdirSync(out).sort()).toEqual([...LINUX_OUTPUT].sort());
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

  it("allows an empty folder", () => {
    expect(() => assertSafeStageDir(temp())).not.toThrow();
  });

  it("allows a folder holding a previous stage", () => {
    const prev = temp();
    put(prev, STAGE_MARKER);
    put(prev, "package.json");
    put(prev, "dist/main.cjs");
    expect(() => assertSafeStageDir(prev)).not.toThrow();
  });

  it("refuses a previous stage holding files stage() never writes, and leaves them", async () => {
    const prev = temp();
    put(prev, STAGE_MARKER);
    put(prev, "package.json");
    put(prev, "photo.jpg");
    expect(() => assertSafeStageDir(prev)).toThrow(/photo\.jpg/);
    await expect(clearStage(prev)).rejects.toThrow(/refusing to stage into/);
    await expect(stage({ target: "linux", out: prev, version: "1.2.3" })).rejects.toThrow(
      /photo\.jpg/,
    );
    expect(readdirSync(prev).sort()).toEqual([STAGE_MARKER, "package.json", "photo.jpg"].sort());
  }, 240_000);

  it("clearStage deletes only the names stage() writes, not the folder", async () => {
    const prev = temp();
    for (const f of [
      STAGE_MARKER,
      "package.json",
      "package-lock.json",
      "dist/main.cjs",
      "node_modules/esbuild/package.json",
    ])
      put(prev, f);
    await clearStage(prev);
    expect(existsSync(prev)).toBe(true);
    expect(readdirSync(prev)).toEqual([]);
  });

  it("checks the folder again right before deleting (after the build)", async () => {
    const prev = temp();
    put(prev, STAGE_MARKER);
    put(prev, "package.json");
    // Someone drops a file into the folder while the app builds.
    const build = async () => put(prev, "arrived-during-build.txt");
    await expect(stage({ target: "linux", out: prev, version: "1.2.3", build })).rejects.toThrow(
      /arrived-during-build\.txt/,
    );
    expect(existsSync(join(prev, "arrived-during-build.txt"))).toBe(true);
    expect(existsSync(join(prev, "package.json"))).toBe(true);
  });

  it("copies only what the app runs from dist: no tests, sources, .tsbuildinfo, build stamp or a test run's dist claim", () => {
    for (const name of ["main.cjs", "ui.js", "ui.css", "host.html", "locales", "locales/de.json"])
      expect(shipsFromDist(name), name).toBe(true);
    for (const name of [
      ".tsbuildinfo",
      "test-driver.cjs",
      "test",
      "src",
      "build-mode.json",
      ".in-use-4242.json",
    ])
      expect(shipsFromDist(name), name).toBe(false);
  });

  it("refuses a folder with only a stage-like package.json", () => {
    const look = temp();
    writeFileSync(
      join(look, "package.json"),
      JSON.stringify({ name: "kinetic", main: "dist/main.cjs", desktopName: "kinetic.desktop" }),
    );
    expect(() => assertSafeStageDir(look)).toThrow(/refusing to stage into/);
  });

  it("refuses a file", () => {
    const file = join(temp(), "a-file");
    writeFileSync(file, "x");
    expect(() => assertSafeStageDir(file)).toThrow(/refusing to stage into/);
  });

  it("stage() refuses a folder with someone's files in it and leaves them", async () => {
    const theirs = temp();
    put(theirs, "user-data.txt");
    await expect(stage({ target: "linux", out: theirs, version: "1.2.3" })).rejects.toThrow(
      /refusing to stage into/,
    );
    expect(existsSync(join(theirs, "user-data.txt"))).toBe(true);
  }, 240_000);

  it("refuses a linked route into the repo", () => {
    // Only the pure check runs against the link: it points at the real repo.
    const link = join(temp(), "repo-link");
    symlinkSync(repo, link, "dir");
    expect(() => assertSafeStageDir(join(link, "apps"))).toThrow(/refusing to stage into/);
    expect(() => assertSafeStageDir(join(link, "apps/desktop/release/out/x"))).toThrow(
      /build output/,
    );
  });

  it("on Windows, compares paths without case", () => {
    const outCase = join(repo, "apps/desktop/release/OUT");
    expect(() => assertSafeStageDir(outCase, { platform: "win32" })).toThrow(/build output/);
    expect(() =>
      assertSafeStageDir(join(repo, "Apps/Desktop/Release"), { platform: "win32" }),
    ).toThrow(/refusing to stage into/);
  });

  it("refuses every folder that holds the temp folder", () => {
    // A fake temp folder whose parent is empty: only the temp rule can refuse the parent.
    const parent = join(temp(), "parent");
    mkdirSync(parent);
    const saved = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };
    const fake = join(parent, "temp");
    Object.assign(process.env, { TMPDIR: fake, TEMP: fake, TMP: fake });
    try {
      expect(tmpdir()).toBe(fake);
      expect(() => assertSafeStageDir(fake)).toThrow(/temp folder/);
      expect(() => assertSafeStageDir(parent)).toThrow(/temp folder/);
      expect(() => assertSafeStageDir(join(fake, "stage"))).not.toThrow();
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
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

describe("chooseTargets", () => {
  const { chooseTargets } = packager as {
    chooseTargets: (
      args: string[],
      o: { platform: string; hasWine: boolean },
    ) => { targets: Target[]; skipped: string | null };
  };
  it("builds both by default, and skips Windows without wine with a note", () => {
    expect(chooseTargets([], { platform: "linux", hasWine: true })).toEqual({
      targets: ["linux", "win"],
      skipped: null,
    });
    const r = chooseTargets([], { platform: "linux", hasWine: false });
    expect(r.targets).toEqual(["linux"]);
    expect(r.skipped).toMatch(/wine/);
  });
  it("refuses --win without wine instead of building nothing", () => {
    expect(() => chooseTargets(["--win"], { platform: "linux", hasWine: false })).toThrow(
      /--win needs wine/,
    );
    expect(chooseTargets(["--win"], { platform: "win32", hasWine: false }).targets).toEqual([
      "win",
    ]);
    expect(chooseTargets(["--linux"], { platform: "linux", hasWine: false }).targets).toEqual([
      "linux",
    ]);
  });
  it("builds the Mac app on a Mac only: by default there, and --mac refused elsewhere", () => {
    expect(chooseTargets([], { platform: "darwin", hasWine: false })).toEqual({
      targets: ["mac"],
      skipped: null,
    });
    expect(chooseTargets(["--mac"], { platform: "darwin", hasWine: false }).targets).toEqual([
      "mac",
    ]);
    expect(() => chooseTargets(["--mac"], { platform: "linux", hasWine: true })).toThrow(
      /--mac needs a Mac/,
    );
  });
});

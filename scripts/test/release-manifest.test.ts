import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error -- plain .mjs script without type declarations
import * as manifest from "../package/release-manifest.mjs";
// @ts-expect-error -- plain .mjs script without type declarations
import { versionProblems } from "../package/verify.mjs";

vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, open: vi.fn(fs.open) };
});

const release = { tag: "v1.2.3", commit: "a".repeat(40) };
interface Asset {
  name: string;
  platform: string;
  arch: string;
  bytes: number;
  sha256: string;
}
type Manifest = typeof release & { packages: Asset[] };
type Observation = Manifest & { job: string };
const { measurePackages, releaseManifest } = manifest as {
  measurePackages: (dir: string, expected: typeof release, job: string) => Promise<Observation>;
  releaseManifest: (expected: typeof release, build: string, observations: unknown[]) => Manifest;
};

const dirs: string[] = [];
function folder(...names: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-manifest-"));
  dirs.push(dir);
  for (const name of names) writeFileSync(join(dir, name), "data");
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const win = "Kinetic-1.2.3-windows-x64-setup.exe";
const app = "Kinetic-1.2.3-linux-x64.AppImage";
const deb = "kinetic_1.2.3_amd64.deb";
const mac = "Kinetic-1.2.3-mac-arm64.dmg";
const linux = [app, deb];
const yaml = createRequire(import.meta.url)("js-yaml") as { load(text: string): unknown };
const workflow = yaml.load(
  readFileSync(join(import.meta.dirname, "../../.github/workflows/release.yml"), "utf8"),
) as { jobs: { smoke: { strategy: { matrix: { os: string[] } } } } };
const ubuntu = workflow.jobs.smoke.strategy.matrix.os;

async function observations() {
  const build = await measurePackages(folder(win, ...linux), release, "primary");
  const windows = await measurePackages(folder(win), release, "windows");
  const reports = await Promise.all(
    ubuntu.map((job) => measurePackages(folder(...linux), release, job)),
  );
  return [build, windows, ...reports];
}

it("rejects a substituted package with the same name and length", async () => {
  const dir = folder(win, ...linux, "builder-debug.yml", `${win}.blockmap`);
  mkdirSync(join(dir, "win-unpacked"));
  for (const file of ["latest-linux.yml", "latest.yml"])
    writeFileSync(join(dir, file), "version: 1.2.3\n");
  const expected = { kind: "release", next: "1.2.3", latest: null };
  const build = await measurePackages(dir, release, "primary");
  writeFileSync(join(dir, win), "edit");
  expect(await versionProblems(dir, expected)).toEqual([]);
  const tested = folder(win);
  writeFileSync(join(tested, win), readFileSync(join(dir, win)));
  const changed = await measurePackages(tested, release, "windows");
  const other = (await observations()).slice(2);
  expect(() => releaseManifest(release, "primary", [build, changed, ...other])).toThrow(/windows/);
});

it("hashes the entire binary file and counts bytes across chunks", async () => {
  const dir = folder();
  const binary = Buffer.alloc(256 * 1024 + 1, 0x9c);
  binary[binary.length - 1] = 0;
  writeFileSync(join(dir, win), binary);
  const measured = await measurePackages(dir, release, "windows");
  expect(measured.packages[0]).toMatchObject({
    bytes: binary.length,
    sha256: createHash("sha256").update(binary).digest("hex"),
  });
});

it("rejects a short read even when the file size stays the same and closes the handle", async () => {
  const dir = folder(win);
  const file = await open(join(dir, win));
  try {
    // Return only the first two of the four bytes. Both stat calls still see the real file.
    const short = file.createReadStream({ autoClose: false, end: 1 });
    vi.spyOn(file, "createReadStream").mockReturnValueOnce(short);
    vi.mocked(open).mockResolvedValueOnce(file);
    await expect(measurePackages(dir, release, "windows")).rejects.toThrow(/changed while reading/);
    expect(file.fd).toBe(-1);
  } finally {
    await file.close();
  }
});

it("combines every smoke job in the release matrix in any delivery order", async () => {
  const rows = await observations();
  const before = JSON.stringify(rows);
  const sha256 = createHash("sha256").update("data").digest("hex");
  const expected = {
    ...release,
    packages: [win, app, deb].map((name) => ({
      name,
      platform: name === win ? "win32" : "linux",
      arch: "x64",
      bytes: 4,
      sha256,
    })),
  };
  expect(releaseManifest(release, "primary", rows)).toEqual(expected);
  expect(releaseManifest(release, "primary", JSON.parse(before).reverse())).toEqual(expected);
  expect(JSON.stringify(rows)).toEqual(before);
});

it("requires every job exactly once and both Linux packages on each Ubuntu version", async () => {
  const rows = await observations();
  const check = (reports: unknown[]) => releaseManifest(release, "primary", reports);
  expect(() => check([...rows, rows[0]])).toThrow();
  for (const [i, row] of rows.entries()) {
    const replace = (patch: object) => rows.with(i, { ...row, ...patch });
    expect(() => check(rows.toSpliced(i, 1))).toThrow();
    expect(() => check(replace({ ...rows.at(i - 1) }))).toThrow();
    expect(() => check(replace({ tag: "v1.2.4" }))).toThrow();
    expect(() => check(replace({ commit: "b".repeat(40) }))).toThrow();
    for (const [index, pkg] of row.packages.entries()) {
      const packages = row.packages.toSpliced(index, 1);
      expect(() => check(replace({ packages }))).toThrow();
      expect(() => check(replace({ packages: [...row.packages, pkg] }))).toThrow();
      expect(() =>
        check(replace({ packages: row.packages.with(index, { ...pkg, bytes: pkg.bytes + 1 }) })),
      ).toThrow();
      expect(() =>
        check(replace({ packages: row.packages.with(index, { ...pkg, sha256: "1".repeat(64) }) })),
      ).toThrow();
    }
  }
});

it("checks the stable release identity even if every report agrees", async () => {
  const rows = await observations();
  for (const tag of ["1.2.3", "v01.2.3", "v1.2.3-4", "v1.2.3\n", "v../1.2.3"]) {
    await expect(measurePackages(folder(win), { ...release, tag }, "windows")).rejects.toThrow(
      /tag/,
    );
  }
  for (const commit of ["main", "a".repeat(39), "x".repeat(40), "0".repeat(40)]) {
    expect(() => releaseManifest({ ...release, commit }, "primary", rows)).toThrow(/commit/);
  }
  for (const patch of [
    { name: `../${win}` },
    { platform: "linux" },
    { arch: "arm64" },
    { extra: true },
    { bytes: 0 },
    { bytes: 0.1 },
    { bytes: Number.MAX_SAFE_INTEGER + 1 },
    { sha256: "a".repeat(63) },
    { sha256: "g".repeat(64) },
    { sha256: ["a".repeat(64)] },
  ]) {
    const changed = rows.map((row) => ({
      ...row,
      packages: row.packages.map((pkg) => (pkg.name === win ? { ...pkg, ...patch } : pkg)),
    }));
    expect(() => releaseManifest(release, "primary", changed)).toThrow();
  }
  expect(() =>
    releaseManifest(
      release,
      "primary",
      rows.map((r) => ({ ...r, tag: "v1.2.4" })),
    ),
  ).toThrow();
  expect(() =>
    releaseManifest(
      release,
      "primary",
      rows.map((r) => ({ ...r, commit: "b".repeat(40) })),
    ),
  ).toThrow();
});

it("refuses missing, stale, extra, empty or non-file packages", async () => {
  const empty = folder();
  writeFileSync(join(empty, win), "");
  const directory = folder();
  mkdirSync(join(directory, win));
  for (const dir of [
    empty,
    directory,
    folder(),
    folder(win, app),
    folder(win, "Kinetic-1.2.3-windows-arm64.msi"),
    folder(win, win.replace("1.2.3", "1.2.2")),
    folder(win.toUpperCase()),
  ]) {
    await expect(measurePackages(dir, release, "windows")).rejects.toThrow();
  }
  await expect(measurePackages(folder(win), release, "constructor")).rejects.toThrow();
});

it.skipIf(process.platform === "win32")(
  "does not follow a link instead of a release package",
  async () => {
    const dir = folder();
    symlinkSync(join(folder(win), win), join(dir, win));
    await expect(measurePackages(dir, release, "windows")).rejects.toThrow();
  },
);

it("checks a separate Apple silicon DMG against the same release identity", async () => {
  const dir = folder(mac);
  const build = await measurePackages(dir, release, "mac");
  const smoke = await measurePackages(dir, release, "macos");
  const checked = releaseManifest(release, "mac", [build, smoke]);
  expect(checked.packages).toEqual([
    {
      name: mac,
      platform: "darwin",
      arch: "arm64",
      bytes: 4,
      sha256: createHash("sha256").update("data").digest("hex"),
    },
  ]);
  expect(() => releaseManifest(release, "primary", [build, smoke])).toThrow();
  expect(() => releaseManifest(release, "mac", [build, build])).toThrow();
  expect(() =>
    releaseManifest({ ...release, commit: "b".repeat(40) }, "mac", [build, smoke]),
  ).toThrow();
  expect(() => releaseManifest({ ...release, tag: "v1.2.4" }, "mac", [build, smoke])).toThrow();
  await expect(
    measurePackages(folder(mac.replace("arm64", "x64")), release, "mac"),
  ).rejects.toThrow();
  writeFileSync(join(dir, mac), "diff");
  const changed = await measurePackages(dir, release, "macos");
  expect(() => releaseManifest(release, "mac", [build, changed])).toThrow();
});

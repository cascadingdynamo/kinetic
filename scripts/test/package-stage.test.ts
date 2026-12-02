import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import * as stager from "../package/stage.mjs";

const { stage, stageArgs } = stager as {
  stage: (o: { target: "linux" | "win"; out: string; version: string }) => Promise<void>;
  stageArgs: (
    args: string[],
    versions: () => { next: string; latest: string | null },
    env?: Record<string, string | undefined>,
  ) => { target: string; out: string; version: string };
};

const net = process.env.KINETIC_NET_TESTS === "1";
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function staged(target: "linux" | "win"): Promise<string> {
  const out = mkdtempSync(join(tmpdir(), `kinetic-stage-${target}-`));
  dirs.push(out);
  await stage({ target, out, version: "1.2.3" });
  return out;
}

describe.skipIf(!net)("stage (needs network, KINETIC_NET_TESTS=1)", () => {
  it("win gets only the win32 esbuild binary", async () => {
    const out = await staged("win");
    expect(existsSync(join(out, "node_modules/@esbuild/win32-x64/esbuild.exe"))).toBe(true);
    expect(existsSync(join(out, "node_modules/@esbuild/linux-x64"))).toBe(false);
  }, 240_000);

  it("linux gets only the linux esbuild binary and a clean app folder", async () => {
    const out = await staged("linux");
    expect(existsSync(join(out, "node_modules/@esbuild/linux-x64/bin/esbuild"))).toBe(true);
    expect(existsSync(join(out, "node_modules/@esbuild/win32-x64"))).toBe(false);
    expect(existsSync(join(out, "dist/test-driver.cjs"))).toBe(false);
    expect(existsSync(join(out, "dist/test"))).toBe(false);
    expect(existsSync(join(out, "dist/src"))).toBe(false);
    expect(existsSync(join(out, "dist/main.cjs"))).toBe(true);
    // The marker that lets the next stage() recreate this folder.
    expect(existsSync(join(out, ".kinetic-stage"))).toBe(true);
    const pkg = JSON.parse(readFileSync(join(out, "package.json"), "utf8"));
    expect(pkg).toMatchObject({
      name: "kinetic",
      productName: "Kinetic",
      version: "1.2.3",
      main: "dist/main.cjs",
    });
    expect(pkg.dependencies.esbuild).toMatch(/^\d+\.\d+\.\d+$/);
  }, 240_000);
});

describe("stage.mjs run directly (stageArgs)", () => {
  const tags = { next: "1.2.3", latest: "1.2.2" };
  const parse = (...args: string[]) => stageArgs(args, () => tags, {});

  it("refuses a flag given without a value", () => {
    expect(() => parse("--out")).toThrow("--out needs a value");
    expect(() => parse("--target", "--out", join(tmpdir(), "x"))).toThrow("--target needs a value");
    expect(() => parse("--version")).toThrow("--version needs a value");
  });

  it("refuses an unknown flag, so a typo never falls back to a default", () => {
    let read = false;
    const reading = () => {
      read = true;
      return tags;
    };
    expect(() => stageArgs(["--ouput", join(tmpdir(), "x")], reading, {})).toThrow(
      'unknown flag "--ouput"',
    );
    expect(() => parse("--out", join(tmpdir(), "x"), "--targt", "win")).toThrow(
      'unknown flag "--targt"',
    );
    expect(() => parse("--release=1")).toThrow('unknown flag "--release=1"');
    // Refused before the tags are read.
    expect(read).toBe(false);
  });

  it("takes every known flag together", () => {
    const o = parse("--target", "win", "--out", join(tmpdir(), "x"), "--run", "2");
    expect(o).toEqual({ target: "win", out: join(tmpdir(), "x"), version: "1.2.3-2" });
  });

  it("refuses an unknown target", () => {
    expect(() => parse("--target", "mac")).toThrow('unknown target "mac"');
  });

  it("applies the version rule of npm run package", () => {
    expect(parse().version).toBe("1.2.3-0");
    expect(parse("--run", "7").version).toBe("1.2.3-7");
    expect(parse("--version", "1.2.3-4").version).toBe("1.2.3-4");
    expect(() => parse("--version", "1.2.3-dev")).toThrow(/no words/);
    expect(() => parse("--version", "1.2.3")).toThrow(/a build must be 1\.2\.3-<number>/);
    expect(() => parse("--version", "0.0.1-0")).toThrow(/a build must be/);
    expect(() => parse("--release")).toThrow(/--release is for only the release workflow/);
  });

  it("defaults to this platform's target and apps/desktop/release/app", () => {
    const o = parse();
    expect(o.target).toBe(process.platform === "win32" ? "win" : "linux");
    expect(o.out).toBe(join(import.meta.dirname, "../../apps/desktop/release/app"));
  });
});

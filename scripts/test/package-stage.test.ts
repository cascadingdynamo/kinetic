import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import * as stager from "../package/stage.mjs";

const { stage, stageArgs } = stager as {
  stage: (o: {
    target: "linux" | "win";
    out: string;
    version: string;
    build?: (env: Record<string, string | undefined>) => Promise<void>;
  }) => Promise<void>;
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
  it("win gets esbuild-wasm and no native esbuild", async () => {
    const out = await staged("win");
    expect(existsSync(join(out, "node_modules/esbuild-wasm/esbuild.wasm"))).toBe(true);
    expect(existsSync(join(out, "node_modules/@esbuild"))).toBe(false);
  }, 240_000);

  it("linux gets esbuild-wasm, the bundler's worker and a clean app folder", async () => {
    const out = await staged("linux");
    expect(existsSync(join(out, "node_modules/esbuild-wasm/esbuild.wasm"))).toBe(true);
    expect(existsSync(join(out, "node_modules/@esbuild"))).toBe(false);
    expect(existsSync(join(out, "dist/bundler-worker.cjs"))).toBe(true);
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
    expect(pkg.dependencies["esbuild-wasm"]).toMatch(/^\d+\.\d+\.\d+$/);
  }, 240_000);
});

describe("stage makes a package build", () => {
  it("passes KINETIC_PACKAGE_BUILD=1 to the app build, even when run on its own", async () => {
    // node scripts/package/stage.mjs does not go through npm run package, so stage() itself must
    // make it a package build (apps/desktop/build-defines.mjs: React's production build, #40,
    // and lenient UI strings).
    const out = mkdtempSync(join(tmpdir(), "kinetic-stage-env-"));
    dirs.push(out);
    const before = process.env.KINETIC_PACKAGE_BUILD;
    delete process.env.KINETIC_PACKAGE_BUILD;
    let seen: Record<string, string | undefined> | undefined;
    const stop = new Error("stop after the build");
    try {
      await expect(
        stage({
          target: "linux",
          out,
          version: "1.2.3",
          build: async (env) => {
            seen = env;
            throw stop;
          },
        }),
      ).rejects.toBe(stop);
    } finally {
      if (before === undefined) delete process.env.KINETIC_PACKAGE_BUILD;
      else process.env.KINETIC_PACKAGE_BUILD = before;
    }
    expect(seen?.KINETIC_PACKAGE_BUILD).toBe("1");
    expect(seen?.PATH).toBe(process.env.PATH);
  });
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
    expect(() => parse("--target", "beos")).toThrow('unknown target "beos"');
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
    const own: Partial<Record<NodeJS.Platform, string>> = { win32: "win", darwin: "mac" };
    expect(o.target).toBe(own[process.platform] ?? "linux");
    expect(o.out).toBe(join(import.meta.dirname, "../../apps/desktop/release/app"));
  });
});

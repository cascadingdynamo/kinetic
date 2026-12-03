import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import * as staleMod from "../../apps/desktop/bin/stale.mjs";

type Env = Record<string, string | undefined>;
const { isStale, writeBuildStamp, clearBuildStamp } = staleMod as {
  isStale: (desktopDir: string, env?: Env) => boolean;
  writeBuildStamp: (desktopDir: string, env?: Env) => void;
  clearBuildStamp: (desktopDir: string) => void;
};

const PACKAGE_ENV = { KINETIC_PACKAGE_BUILD: "1" };
const DEV_ENV = {};

let tmp: string;
let desktop: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "kinetic-stale-"));
  desktop = join(tmp, "repo/apps/desktop");
  mkdirSync(join(desktop, "src"), { recursive: true });
  mkdirSync(join(desktop, "dist"), { recursive: true });
  writeFileSync(join(desktop, "src/a.ts"), "");
  writeFileSync(join(desktop, "build.mjs"), "");
  writeFileSync(join(desktop, "build-defines.mjs"), "");
  writeFileSync(join(desktop, "build-locales.mjs"), "");
  // Every input a minute old, so a build made now is current.
  const old = new Date(Date.now() - 60_000);
  for (const p of ["src/a.ts", "src", "build.mjs", "build-defines.mjs", "build-locales.mjs"]) {
    utimesSync(join(desktop, p), old, old);
  }
  writeFileSync(join(desktop, "dist/main.cjs"), "");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

// #75: `npm run package` leaves a production build in apps/desktop/dist, and the dev launcher and
// the CLI kept running it (React's production build, no dev warnings) until a source changed.
describe("isStale (the dev launcher's and the CLI's rebuild check)", () => {
  it("a current dev build is not stale", () => {
    writeBuildStamp(desktop, DEV_ENV);
    expect(isStale(desktop, DEV_ENV)).toBe(false);
  });

  it("a package build is stale for a dev run, though no source changed", () => {
    writeBuildStamp(desktop, PACKAGE_ENV);
    expect(isStale(desktop, DEV_ENV)).toBe(true);
  });

  it("a dev build is stale for a package run", () => {
    writeBuildStamp(desktop, DEV_ENV);
    expect(isStale(desktop, PACKAGE_ENV)).toBe(true);
  });

  it("a build with no stamp (made before the stamp, or cut off half way) is stale", () => {
    writeBuildStamp(desktop, DEV_ENV);
    clearBuildStamp(desktop);
    expect(isStale(desktop, DEV_ENV)).toBe(true);
  });

  it("a change to build-defines.mjs makes the build stale", () => {
    writeBuildStamp(desktop, DEV_ENV);
    const fresh = new Date(Date.now() + 5_000);
    utimesSync(join(desktop, "build-defines.mjs"), fresh, fresh);
    expect(isStale(desktop, DEV_ENV)).toBe(true);
  });

  it("a change to build-locales.mjs (build.mjs's language-file copy) makes the build stale", () => {
    writeBuildStamp(desktop, DEV_ENV);
    const fresh = new Date(Date.now() + 5_000);
    utimesSync(join(desktop, "build-locales.mjs"), fresh, fresh);
    expect(isStale(desktop, DEV_ENV)).toBe(true);
  });

  it("a source newer than the build makes it stale", () => {
    writeBuildStamp(desktop, DEV_ENV);
    const fresh = new Date(Date.now() + 5_000);
    utimesSync(join(desktop, "src/a.ts"), fresh, fresh);
    expect(isStale(desktop, DEV_ENV)).toBe(true);
  });
});

describe("build.mjs and the stamp", () => {
  const build = readFileSync(resolve(import.meta.dirname, "../../apps/desktop/build.mjs"), "utf8");

  it("clears the stamp before building and writes it only after every bundle is built", () => {
    const clear = build.indexOf("clearBuildStamp(root)");
    const bundles = build.indexOf("await Promise.all(");
    const write = build.indexOf("writeBuildStamp(root, process.env)");
    expect(clear).toBeGreaterThan(-1);
    expect(clear).toBeLessThan(bundles);
    expect(write).toBeGreaterThan(bundles);
  });
});

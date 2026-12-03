import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import * as distMod from "../../apps/desktop/bin/dist-use.mjs";

type Claim = { pid: number; token: string; checkout: string; since: string };
const { claimDist, releaseDist, distUsers, buildRefusal, distFingerprint, distChangedNote } =
  distMod as {
    claimDist: (desktopDir: string, token: string, pid?: number) => void;
    releaseDist: (desktopDir: string, pid?: number) => void;
    distUsers: (desktopDir: string, alive?: (pid: number) => boolean) => Claim[];
    buildRefusal: (
      desktopDir: string,
      env: Record<string, string | undefined>,
      alive?: (pid: number) => boolean,
    ) => string | null;
    distFingerprint: (desktopDir: string) => string;
    distChangedNote: (desktopDir: string, env: Record<string, string | undefined>) => string;
  };

let tmp: string;
let desktop: string;
const dist = () => join(desktop, "dist");
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "kinetic-dist-use-"));
  desktop = join(tmp, "apps/desktop");
  mkdirSync(dist(), { recursive: true });
  writeFileSync(join(dist(), "main.cjs"), "main");
  writeFileSync(join(dist(), "ui.js"), "ui");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const ALIVE = () => true;
const DEAD = () => false;

describe("dist claims", () => {
  it("a claim names its run; release removes it", () => {
    claimDist(desktop, "tok-1", 4242);
    expect(distUsers(desktop, ALIVE)).toEqual([
      expect.objectContaining({ pid: 4242, token: "tok-1" }),
    ]);
    releaseDist(desktop, 4242);
    expect(distUsers(desktop, ALIVE)).toEqual([]);
  });

  it("a claim whose process is gone does not count, and is removed", () => {
    claimDist(desktop, "tok-1", 4242);
    expect(distUsers(desktop, DEAD)).toEqual([]);
    expect(readdirSync(dist()).filter((f) => f.startsWith("."))).toEqual([]);
  });

  it("no dist folder: nobody uses it", () => {
    rmSync(dist(), { recursive: true });
    expect(distUsers(desktop, ALIVE)).toEqual([]);
    expect(buildRefusal(desktop, {}, ALIVE)).toBeNull();
  });
});

describe("buildRefusal", () => {
  it("refuses a rebuild while another run's claim is live, naming the run", () => {
    claimDist(desktop, "tok-1", 4242);
    const why = buildRefusal(desktop, {}, ALIVE);
    expect(why).toContain("pid 4242");
    expect(why).toContain("integration run");
  });

  it("lets the run that holds the claim build (its token in KINETIC_DIST_TOKEN)", () => {
    claimDist(desktop, "tok-1", 4242);
    expect(buildRefusal(desktop, { KINETIC_DIST_TOKEN: "tok-1" }, ALIVE)).toBeNull();
    expect(buildRefusal(desktop, { KINETIC_DIST_TOKEN: "other" }, ALIVE)).not.toBeNull();
  });

  it("does not refuse for a dead run's claim", () => {
    claimDist(desktop, "tok-1", 4242);
    expect(buildRefusal(desktop, {}, DEAD)).toBeNull();
  });
});

describe("distFingerprint", () => {
  it("changes when a bundle changes, not for claims or tsc output in subfolders", () => {
    const before = distFingerprint(desktop);
    claimDist(desktop, "tok-1", 4242);
    mkdirSync(join(dist(), "src"));
    writeFileSync(join(dist(), "src", "x.js"), "tsc");
    writeFileSync(join(dist(), ".tsbuildinfo"), "tsc");
    expect(distFingerprint(desktop)).toBe(before);
    writeFileSync(join(dist(), "ui.js"), "ui rebuilt");
    expect(distFingerprint(desktop)).not.toBe(before);
  });

  it("changes when a bundle is added or removed", () => {
    const before = distFingerprint(desktop);
    writeFileSync(join(dist(), "host.js"), "");
    const added = distFingerprint(desktop);
    expect(added).not.toBe(before);
    rmSync(join(dist(), "host.js"));
    expect(distFingerprint(desktop)).toBe(before);
  });
});

describe("distChangedNote", () => {
  it("is empty while dist matches the run's fingerprint, or with no fingerprint", () => {
    const env = { KINETIC_DIST_FINGERPRINT: distFingerprint(desktop) };
    expect(distChangedNote(desktop, env)).toBe("");
    expect(distChangedNote(desktop, {})).toBe("");
  });

  it("says dist changed during the run once it has", () => {
    const env = { KINETIC_DIST_FINGERPRINT: distFingerprint(desktop) };
    writeFileSync(join(dist(), "main.cjs"), "rebuilt");
    expect(distChangedNote(desktop, env)).toContain("dist changed during the run");
  });
});

describe("claimDist", () => {
  it("makes dist when there is none yet (a fresh checkout's first run)", () => {
    rmSync(dist(), { recursive: true });
    claimDist(desktop, "tok-1", 4242);
    expect(distUsers(desktop, ALIVE)).toHaveLength(1);
  });
});

describe("build.mjs", () => {
  it("checks for a claim before it builds, and exits IN_USE_EXIT (75) when refused", () => {
    const build = readFileSync(
      resolve(import.meta.dirname, "../../apps/desktop/build.mjs"),
      "utf8",
    );
    expect((distMod as { IN_USE_EXIT: number }).IN_USE_EXIT).toBe(75);
    expect(build.indexOf("buildRefusal(root)")).toBeGreaterThan(-1);
    expect(build.indexOf("buildRefusal(root)")).toBeLessThan(build.indexOf("await Promise.all("));
    expect(build).toContain("process.exit(IN_USE_EXIT)");
  });
});

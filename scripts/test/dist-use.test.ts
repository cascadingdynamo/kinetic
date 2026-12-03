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
    distUsers: (
      desktopDir: string,
      alive?: (pid: number) => boolean,
      startedAt?: (pid: number) => number | null,
      now?: number,
    ) => Claim[];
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

  it("a claim whose pid now belongs to a process started after the claim is stale", () => {
    claimDist(desktop, "tok-1", 4242);
    const since = Date.parse(distUsers(desktop, ALIVE)[0]?.since ?? "");
    expect(distUsers(desktop, ALIVE, () => since - 5000)).toHaveLength(1);
    expect(distUsers(desktop, ALIVE, () => since + 60_000)).toEqual([]);
  });

  it.runIf(process.platform === "linux")(
    "this process's own claim is live with the real start time",
    () => {
      claimDist(desktop, "tok-1", process.pid);
      expect(distUsers(desktop)).toEqual([expect.objectContaining({ pid: process.pid })]);
    },
  );

  it("a claim older than 6 hours is stale, whatever holds its pid", () => {
    claimDist(desktop, "tok-1", 4242);
    const since = Date.parse(distUsers(desktop, ALIVE)[0]?.since ?? "");
    const hour = 3600_000;
    expect(distUsers(desktop, ALIVE, () => null, since + 5 * hour)).toHaveLength(1);
    expect(distUsers(desktop, ALIVE, () => null, since + 7 * hour)).toEqual([]);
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
    // names the claim file, which may be deleted when no run is going
    expect(why).toContain(join(dist(), ".in-use-4242.json"));
    expect(why).toContain("delete");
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

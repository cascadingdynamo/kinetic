// The build-version rule (docs/VERSIONING.md "Build versions"): a release is the plain computed
// next version; every other build is <next>-<N>, N a plain integer (CI run number, 0 locally).
import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain .mjs script without type declarations
import * as v from "../package/version.mjs";

type Kind = "release" | "build";
interface Input {
  kind: Kind;
  next: string;
  latest: string | null;
  run?: string;
  given?: string;
}
const { buildVersion, checkVersion, packageArgs, windowsFileVersion } = v as {
  buildVersion: (i: Input) => string;
  checkVersion: (
    version: string,
    e: { kind: Kind; next: string; latest: string | null },
  ) => string | null;
  packageArgs: (args: string[]) => { kind: Kind; run?: string; given?: string };
  windowsFileVersion: (version: string) => string;
};

describe("buildVersion", () => {
  it("a release is the plain next version", () => {
    expect(buildVersion({ kind: "release", next: "0.6.0", latest: "0.5.0" })).toBe("0.6.0");
    expect(buildVersion({ kind: "release", next: "0.6.0", latest: "0.5.0", given: "0.6.0" })).toBe(
      "0.6.0",
    );
  });

  it("a release refuses any other version", () => {
    expect(() =>
      buildVersion({ kind: "release", next: "0.6.0", latest: "0.5.0", given: "0.5.1" }),
    ).toThrow(/release must be 0\.6\.0/);
    expect(() =>
      buildVersion({ kind: "release", next: "0.6.0", latest: "0.5.0", given: "0.6.0-3" }),
    ).toThrow(/release must be 0\.6\.0/);
    expect(() => buildVersion({ kind: "release", next: "none", latest: "0.5.0" })).toThrow(
      /nothing to release/,
    );
  });

  it("a CI build is next-<run number>", () => {
    expect(buildVersion({ kind: "build", next: "0.6.0", latest: "0.5.0", run: "42" })).toBe(
      "0.6.0-42",
    );
  });

  it("a local build is next-0", () => {
    expect(buildVersion({ kind: "build", next: "0.5.1", latest: "0.5.0" })).toBe("0.5.1-0");
    expect(buildVersion({ kind: "build", next: "0.5.1", latest: "0.5.0", given: "0.5.1-7" })).toBe(
      "0.5.1-7",
    );
  });

  it("with nothing releasable a build is the next patch; with no tag at all 0.1.0", () => {
    expect(buildVersion({ kind: "build", next: "none", latest: "0.5.0", run: "3" })).toBe(
      "0.5.1-3",
    );
    expect(buildVersion({ kind: "build", next: "none", latest: null })).toBe("0.1.0-0");
  });

  it("refuses a malformed version", () => {
    for (const given of ["v0.6.0", "0.6", "0.6.0.1", "0.6.0-", "0.6.0-01", "0.6.0-4.2", ""]) {
      expect(
        () => buildVersion({ kind: "build", next: "0.6.0", latest: "0.5.0", given }),
        given,
      ).toThrow(/not a build version/);
    }
    expect(() => buildVersion({ kind: "build", next: "0.6.0", latest: "0.5.0", run: "x" })).toThrow(
      /run number/,
    );
    expect(() =>
      buildVersion({ kind: "build", next: "0.6.0", latest: "0.5.0", run: "-1" }),
    ).toThrow(/run number/);
  });

  it("refuses words in a version", () => {
    for (const given of ["0.6.0-dev", "0.6.0-test", "0.6.0-pre.1", "0.6.0-0-dev", "0.6.0+dev"]) {
      expect(
        () => buildVersion({ kind: "build", next: "0.6.0", latest: "0.5.0", given }),
        given,
      ).toThrow(/no words/);
    }
    expect(() =>
      buildVersion({ kind: "release", next: "0.6.0", latest: "0.5.0", given: "0.6.0-dev" }),
    ).toThrow(/no words/);
  });

  it("refuses a build of any version but the next one", () => {
    expect(() =>
      buildVersion({ kind: "build", next: "0.6.0", latest: "0.5.0", given: "0.5.1-4" }),
    ).toThrow(/must be 0\.6\.0-<number>/);
  });

  it("refuses a version not greater than the latest tag", () => {
    expect(() => buildVersion({ kind: "build", next: "0.5.0", latest: "0.5.0" })).toThrow(
      /not greater than the latest tag v0\.5\.0/,
    );
    expect(() => buildVersion({ kind: "release", next: "0.4.9", latest: "0.5.0" })).toThrow(
      /not greater than the latest tag v0\.5\.0/,
    );
    expect(() => buildVersion({ kind: "build", next: "0.10.0", latest: "0.9.0" })).not.toThrow();
  });

  it("refuses an unknown kind", () => {
    expect(() => buildVersion({ kind: "dev" as Kind, next: "0.6.0", latest: null })).toThrow(
      /kind/,
    );
  });
});

describe("checkVersion (what verify.mjs applies to each package)", () => {
  const release = { kind: "release" as const, next: "0.6.0", latest: "0.5.0" };
  const build = { kind: "build" as const, next: "0.6.0", latest: "0.5.0" };
  it("accepts what buildVersion makes", () => {
    expect(checkVersion("0.6.0", release)).toBeNull();
    expect(checkVersion("0.6.0-42", build)).toBeNull();
    expect(checkVersion("0.6.0-0", build)).toBeNull();
  });
  it("names what is wrong", () => {
    expect(checkVersion("0.6.0-42", release)).toMatch(/release must be 0\.6\.0/);
    expect(checkVersion("0.6.0", build)).toMatch(/must be 0\.6\.0-<number>/);
    expect(checkVersion("0.6.0-dev", build)).toMatch(/no words/);
    expect(checkVersion("0.5.0-1", { ...build, next: "0.5.0" })).toMatch(/not greater/);
  });
});

describe("npm run package arguments", () => {
  it("builds by default, with run number 0", () => {
    expect(packageArgs(["--linux"])).toEqual({ kind: "build" });
  });
  it("--release, --run and --version", () => {
    expect(packageArgs(["--release", "--version", "0.6.0"])).toEqual({
      kind: "release",
      given: "0.6.0",
    });
    expect(packageArgs(["--run", "42", "--win"])).toEqual({ kind: "build", run: "42" });
  });
  it("refuses a flag without its value", () => {
    expect(() => packageArgs(["--version"])).toThrow(/--version needs a value/);
    expect(() => packageArgs(["--run", "--linux"])).toThrow(/--run needs a value/);
    expect(() => packageArgs(["--release", "--run", "4"])).toThrow(/--run/);
  });
});

describe("windowsFileVersion (Windows needs four numbers)", () => {
  it("puts the build number last", () => {
    expect(windowsFileVersion("0.6.0-42")).toBe("0.6.0.42");
    expect(windowsFileVersion("0.6.0")).toBe("0.6.0.0");
  });
});

describe("electron-builder environment (package.mjs)", () => {
  it("passes the version, and the Windows file version only to the Windows build", async () => {
    // @ts-expect-error -- plain .mjs script without type declarations
    const { builderEnv } = (await import("../package/package.mjs")) as {
      builderEnv: (
        env: Record<string, string | undefined>,
        target: "linux" | "win",
        version: string,
        platform: string,
      ) => Record<string, string | undefined>;
    };
    // CI build-number variables electron-builder would add to the version are dropped.
    const ci = { PATH: "/bin", BUILD_NUMBER: "9", CI_PIPELINE_IID: "3", CIRCLE_BUILD_NUM: "1" };
    const linux = builderEnv(ci, "linux", "0.6.0-42", "linux");
    expect(linux).toEqual({ PATH: "/bin", KINETIC_VERSION: "0.6.0-42" });
    const win = builderEnv(ci, "win", "0.6.0-42", "linux");
    expect(win).toEqual({
      PATH: "/bin",
      KINETIC_VERSION: "0.6.0-42",
      KINETIC_WINDOWS_FILE_VERSION: "0.6.0.42",
      USE_SYSTEM_WINE: "true",
    });
    expect(builderEnv({}, "win", "0.6.0", "win32")).toEqual({
      KINETIC_VERSION: "0.6.0",
      KINETIC_WINDOWS_FILE_VERSION: "0.6.0.0",
    });
  });
});

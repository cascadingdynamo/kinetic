import { posix, win32 } from "node:path";
import { describe, expect, it } from "vitest";
import { esbuildBinaryPath, pointEsbuildAtBundledBinary } from "../../src/main/esbuild-binary.js";

describe("esbuildBinaryPath", () => {
  it("points into app.asar.unpacked on Linux", () => {
    expect(esbuildBinaryPath("/opt/Kinetic/resources", "linux")).toBe(
      posix.join(
        "/opt/Kinetic/resources",
        "app.asar.unpacked/node_modules/@esbuild/linux-x64/bin/esbuild",
      ),
    );
  });

  it("points at esbuild.exe on Windows", () => {
    const got = esbuildBinaryPath("C:\\Kinetic\\resources", "win32");
    expect(win32.normalize(got)).toBe(
      win32.join(
        "C:\\Kinetic\\resources",
        "app.asar.unpacked",
        "node_modules",
        "@esbuild",
        "win32-x64",
        "esbuild.exe",
      ),
    );
  });
});

describe("esbuildBinaryPath on macOS", () => {
  it("points at the binary for the Mac's own chip", () => {
    const r = "/Applications/Kinetic.app/Contents/Resources";
    expect(esbuildBinaryPath(r, "darwin", "arm64")).toBe(
      posix.join(r, "app.asar.unpacked/node_modules/@esbuild/darwin-arm64/bin/esbuild"),
    );
    expect(esbuildBinaryPath(r, "darwin", "x64")).toContain("@esbuild/darwin-x64/bin/esbuild");
  });
});

describe("pointEsbuildAtBundledBinary", () => {
  const base = { resourcesPath: "/r", platform: "linux" as const };

  it("sets the variable when packaged and unset", () => {
    const env: NodeJS.ProcessEnv = {};
    pointEsbuildAtBundledBinary({ ...base, isPackaged: true, env });
    expect(env.ESBUILD_BINARY_PATH).toBe(esbuildBinaryPath("/r", "linux"));
  });

  it("leaves an existing value alone", () => {
    const env: NodeJS.ProcessEnv = { ESBUILD_BINARY_PATH: "/custom/esbuild" };
    pointEsbuildAtBundledBinary({ ...base, isPackaged: true, env });
    expect(env.ESBUILD_BINARY_PATH).toBe("/custom/esbuild");
  });

  it("does nothing when not packaged", () => {
    const env: NodeJS.ProcessEnv = {};
    pointEsbuildAtBundledBinary({ ...base, isPackaged: false, env });
    expect(env.ESBUILD_BINARY_PATH).toBeUndefined();
  });
});

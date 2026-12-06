/**
 * UI code never checks the machine itself (ADR 0012): it reads `machineFacts()`, and a thing that
 * only exists on some machines declares `requires`. The rules are in platform-check-scan.ts.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findPlatformChecks, PLATFORM_CHECK_FREE } from "./platform-check-scan.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const UI = join(ROOT, "apps", "desktop", "src", "ui");
const src = (...lines: string[]) => lines.join("\n");
const lines = (text: string) => findPlatformChecks(text).map((f) => f.line);

describe("findPlatformChecks", () => {
  it("finds each banned read, at its line", () => {
    const s = src(
      "const a = 1;",
      'if (process.platform === "win32") a++;',
      "const p = navigator.platform;",
      'const mac = navigator.userAgent.includes("Mac");',
      "const brands = navigator.userAgentData?.brands;",
      'import os from "node:os";',
      "const w = os.platform();",
    );
    expect(lines(s)).toEqual([2, 3, 4, 5, 7]);
    expect(findPlatformChecks(s)[0]?.text).toBe("process.platform");
  });

  it("finds them through window, globalThis, optional chains and brackets", () => {
    expect(lines("window.navigator.platform")).toEqual([1]);
    expect(lines("globalThis.process.platform")).toEqual([1]);
    expect(lines("globalThis.process?.platform")).toEqual([1]);
    expect(lines("navigator?.userAgent")).toEqual([1]);
    expect(lines('navigator["userAgent"]')).toEqual([1]);
    expect(lines("process[ 'platform' ]")).toEqual([1]);
    expect(lines("process\n  .platform")).toEqual([1]);
  });

  it("finds a destructured read and a platform import from os", () => {
    expect(lines("const { platform } = process;")).toEqual([1]);
    expect(lines("const { userAgent: ua, language } = window.navigator;")).toEqual([1]);
    expect(lines('import { platform } from "node:os";')).toEqual([1]);
    expect(lines('import { platform as p, EOL } from "os";')).toEqual([1]);
    expect(lines("node_os.platform ()")).toEqual([1]);
  });

  it("comments and look-alikes are not reads", () => {
    const s = src(
      "// never read process.platform here",
      "/* navigator.userAgent lies about the distro",
      "   so os.platform() is banned too */",
      "const r = videoAreaRect(platform, device);",
      "const a = platform.videoArea ?? {};",
      "const lang = navigator.language;",
      "const env = process.env.NODE_ENV;",
      "const { language } = navigator;",
      'import { EOL } from "node:os";',
      "const x = myProcess.platformName;",
    );
    expect(lines(s)).toEqual([]);
  });

  it("mutation: each banned read put into clean code is found", () => {
    const clean = src("const f = machineFacts();", 'if (f.os === "windows") run();');
    expect(lines(clean)).toEqual([]);
    for (const read of [
      "process.platform",
      "navigator.platform",
      "navigator.userAgent",
      "navigator.userAgentData",
      "os.platform()",
    ]) {
      expect(lines(clean.replace("f.os", read)), read).toEqual([2]);
    }
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}

describe("the UI code", () => {
  it("never checks the platform or user agent itself (read machineFacts())", () => {
    const bad: string[] = [];
    for (const file of files(UI)) {
      const rel = relative(ROOT, file).split("\\").join("/");
      if (PLATFORM_CHECK_FREE.has(rel)) continue;
      for (const f of findPlatformChecks(readFileSync(file, "utf8")))
        bad.push(`${rel}:${f.line} ${f.text}`);
    }
    expect(bad, "read machineFacts() (apps/desktop/src/ui/machine-facts.ts), ADR 0012").toEqual([]);
  });

  it("mutation: a platform check added to a UI file is reported", () => {
    const file = join(UI, "commands", "defaults.ts");
    const text = readFileSync(file, "utf8");
    expect(findPlatformChecks(text)).toEqual([]);
    const broken = text.replace(
      'requires: ["sandbox:off"],',
      'when: () => process.platform === "linux",',
    );
    expect(broken).not.toBe(text);
    expect(findPlatformChecks(broken).map((f) => f.text)).toEqual(["process.platform"]);
  });

  it("only the preload is exempt, and it exists", () => {
    expect([...PLATFORM_CHECK_FREE]).toEqual(["apps/desktop/src/ui/preload.ts"]);
    for (const f of PLATFORM_CHECK_FREE) expect(statSync(join(ROOT, f)).isFile()).toBe(true);
  });
});

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import * as stager from "../package/stage.mjs";

const { stage } = stager as {
  stage: (o: { target: "linux" | "win"; out: string; version: string }) => Promise<void>;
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

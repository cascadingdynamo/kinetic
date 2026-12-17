/**
 * smoke-mcp.mjs's verdict on a stand-in for the installed app (fake-mcp.mjs). The real app runs it
 * in the release's smoke jobs (smoke.sh, smoke-windows.ps1).
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const dir = mkdtempSync(join(tmpdir(), "kinetic-smoke-mcp-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let runs = 0;

/** Runs it as on this system, or as on `platform`. */
function smoke(mode = "", env: Record<string, string> = {}, platform?: string) {
  const work = join(dir, `run ${++runs}`);
  const as = join(dir, `${platform}.mjs`);
  if (platform)
    writeFileSync(as, `Object.defineProperty(process, "platform", { value: "${platform}" });`);
  const r = spawnSync(
    process.execPath,
    [
      ...(platform ? ["--import", pathToFileURL(as).href] : []),
      join(root, "scripts/package/smoke-mcp.mjs"),
      work,
      process.execPath,
      join(root, "scripts/test/fake-mcp.mjs"),
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        KINETIC_USER_DATA: join(dir, "profile"),
        XDG_CONFIG_HOME: join(dir, "profile"),
        ONLY_IN_THE_SHELL: "1",
        FAKE_MODE: mode,
        ...env,
      },
    },
  );
  return { ...r, all: r.stdout + r.stderr };
}

describe("smoke-mcp.mjs", () => {
  it("starts the server from its setup block alone, reads, writes and ends it", () => {
    const r = smoke();
    expect(r.all).toContain("mcp: 3 tools, read and wrote a project, ended cleanly");
    expect(r.status).toBe(0);
  });

  it.each([
    ["never starts", "ended (exit 0) before it answered initialize"],
    ["logs to stdout", "not the protocol on standard output"],
    ["blank line first", "not the protocol on standard output"],
    ["half a line last", "not the protocol on standard output"],
    ["no edit tool", "no edit tool"],
    ["refuses the edit", "blocked by x"],
    ["writes nothing", "project.json holds size 300, not 160"],
    ["ends with 3", "exited 3"],
    ["no profile", "the setup block doesn't name the test's own profile"],
  ])("fails when the server %s", (mode, why) => {
    const r = smoke(mode);
    expect(r.stderr).toContain(why);
    expect(r.status).toBe(1);
  });

  it("fails, and stops the server, when it outlives its input", async () => {
    const r = smoke("stays open", { SMOKE_MCP_END_MS: "300" });
    expect(r.stderr).toContain("still running");
    expect(r.status).toBe(1);
    const pid = Number(/pid (\d+)\./.exec(r.stderr)?.[1]);
    const runs = () => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    try {
      await expect.poll(runs, { timeout: 5_000 }).toBe(false);
    } finally {
      if (runs()) process.kill(pid, "SIGKILL");
    }
  });

  it("says where it hung, before smoke.sh ends it", () => {
    const r = smoke("never answers find", { SMOKE_MCP_ALL_MS: "3000" });
    expect(r.stderr).toContain("not done after 3 s, waiting for find");
    expect(r.status).toBe(1);
  }, 20_000);

  it("never runs on the user's own profile", () => {
    const r = smoke("", { KINETIC_USER_DATA: "", XDG_CONFIG_HOME: "" });
    expect(r.stderr).toContain("a profile of its own");
    expect(r.status).toBe(1);
  });

  // Windows starts nothing with Linux's list of variables
  describe.skipIf(process.platform === "win32")(
    "on Linux, with a block from before a login",
    () => {
      it("passes when the server says how to make a new one", () => {
        const r = smoke("", { DISPLAY: ":0" }, "linux");
        expect(r.all).toContain("an old setup block: says how to make a new one");
        expect(r.status).toBe(0);
      });

      it("fails when it says nothing of use", () => {
        const r = smoke("quiet about the screen", { DISPLAY: ":0" }, "linux");
        expect(r.stderr).toContain("doesn't say how to make a new setup block");
        expect(r.status).toBe(1);
      });
    },
  );

  it("passes on the same variables as the integration tests' client", () => {
    const lists = (file: string) =>
      [
        ...readFileSync(join(root, file), "utf8").matchAll(/"((?:APPDATA|HOME) [A-Z0-9_() ]+)"/g),
      ].map((m) => m[1]);
    const here = lists("scripts/package/smoke-mcp.mjs");
    expect(here).toHaveLength(2);
    expect(here).toEqual(lists("apps/desktop/test/integration/mcp-peer.ts"));
  });
});

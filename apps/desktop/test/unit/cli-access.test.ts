/**
 * The CLI enforces `access` once, where it starts a command (#103): a command that declares it
 * can't run without the gate. Every command of the table is run against a profile that blocks every
 * category.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Diagnostics } from "../../src/diagnostics/index.js";
import { CLI_COMMANDS, type CliCommand } from "../../src/main/cli-commands.js";
import { AGENT_ACCESS_SETTINGS } from "../../src/shared/agent-access.js";

const at = vi.hoisted(() => ({ dir: "" }));
vi.mock("electron", () => ({ app: { getPath: () => at.dir } }));
vi.mock("../../src/main/render-host.js", () => ({
  RenderHost: { start: () => Promise.reject(new Error("the command ran")) },
  RenderBlockedError: class extends Error {},
  NothingToExportError: class extends Error {},
}));
const { runCli } = await import("../../src/main/cli.js");

let printed = "";
beforeEach(() => {
  at.dir = mkdtempSync(join(tmpdir(), "kinetic-cli-access-"));
  mkdirSync(join(at.dir, "project"));
  printed = "";
  const keep = (text: unknown, done?: unknown) => {
    printed += String(text);
    if (typeof done === "function") done();
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(keep as typeof process.stdout.write);
  vi.spyOn(process.stderr, "write").mockImplementation(keep as typeof process.stderr.write);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(at.dir, { recursive: true, force: true });
});

const store = (value: string) =>
  writeFileSync(
    join(at.dir, "settings.json"),
    JSON.stringify({
      version: 2,
      values: Object.fromEntries(Object.values(AGENT_ACCESS_SETTINGS).map((s) => [s.id, value])),
    }),
  );
const diag = {
  log: () => {},
  reportCrash: async () => undefined,
  listReports: async () => [],
} as unknown as Diagnostics;
/** Runs `c` with every argument it requires, and with `extra`. */
const run = (c: CliCommand, ...extra: string[]) =>
  runCli(
    [
      c.name,
      ...c.positionals
        .filter((p) => !p.optional)
        .map((p) => p.choices?.[0] ?? join(at.dir, "project")),
      ...c.options
        .filter((o) => o.required)
        .flatMap((o) => [`--${o.name}`, o.value === "n" ? "0" : join(at.dir, "out")]),
      ...extra,
    ],
    diag,
  );

describe("a command's access, enforced where it starts", () => {
  const gated = CLI_COMMANDS.filter((c) => c.access);

  it.each(gated)(
    "$name is refused while the user blocks it, before it does anything",
    async (c) => {
      store("blocked");
      const before = readdirSync(at.dir);
      const as = c.access?.onlyWith ? [`--${c.access.onlyWith}`, "Claude"] : [];
      expect(await run(c, ...as, "--json")).toBe(1);
      const message = expect.stringContaining("Settings > Agents");
      expect(JSON.parse(printed)).toEqual({
        type: "error",
        ok: false,
        problems: [],
        clipErrors: [],
        refused: { code: "agentAccess.blocked", message, index: null, type: null, at: "" },
        error: message,
      });
      printed = "";
      expect(await run(c, ...as)).toBe(1);
      expect(printed).toContain("Settings > Agents");
      expect(printed).toContain("Nothing was written.");
      expect(readdirSync(at.dir)).toEqual(before);
    },
  );

  it.each(gated)("$name goes on when the user allows it", async (c) => {
    store("allowed");
    const as = c.access?.onlyWith ? [`--${c.access.onlyWith}`, "Claude"] : [];
    await run(c, ...as, "--json");
    expect(printed).not.toContain("agentAccess");
  });

  it.each(CLI_COMMANDS.filter((c) => !c.access || c.access.onlyWith))(
    "$name without an agent's access is never refused",
    async (c) => {
      store("blocked");
      await run(c, ...(c.name === "help" ? [] : ["--json"]));
      expect(printed).not.toContain("agentAccess");
    },
  );
});

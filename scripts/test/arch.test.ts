import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repo = resolve(import.meta.dirname, "../..");
const config = join(repo, ".dependency-cruiser.cjs");
// its script, run with node: node_modules/.bin/depcruise is a shell script that Windows cannot
// start (there it is depcruise.cmd)
const depcruise = join(repo, "node_modules/dependency-cruiser/bin/dependency-cruiser.mjs");

type Violation = { rule: { name: string }; from: string; to: string };
type Cruise = { summary: { violations: Violation[]; error: number } };

/**
 * The bound on one cruise (here, of the rule fixtures). A cruise is real work: the whole repo
 * took about 1.3 s (1.8 s of CPU) on an idle 8-core machine and 6.9 s with the unit tests running
 * beside 28 busy loops, so vitest's 5 s default, which nobody chose for it, was too tight. 30 s
 * only bounds a hung depcruise; it says nothing about how fast it must be.
 */
const CRUISE_MS = 30_000;

function cruise(cwd: string): Cruise {
  const r = spawnSync(
    process.execPath,
    [depcruise, "packages", "apps", "--config", config, "--output-type", "json"],
    {
      cwd,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: CRUISE_MS,
    },
  );
  return cruiseResult(cwd, r);
}

/**
 * The cruise's JSON, or a clear error. depcruise exits non-zero when it finds violations, so the
 * exit code alone says nothing; but a spawn error, a signal (the timeout, or the OOM killer, which
 * can leave half the output behind) or no output means there is no result to read.
 */
function cruiseResult(
  cwd: string,
  r: { error?: Error; signal: NodeJS.Signals | null; stdout: string; stderr: string },
): Cruise {
  if (r.error || r.signal || !r.stdout) {
    const why = r.error?.message ?? (r.signal ? `killed by ${r.signal}` : "no output");
    throw new Error(`depcruise in ${cwd} failed: ${why}\n${r.stderr}`);
  }
  return JSON.parse(r.stdout) as Cruise;
}

describe("cruiseResult", () => {
  it("fails by name on a killed cruise, not on its half-written JSON", () => {
    expect(() =>
      cruiseResult("x", { signal: "SIGKILL", stdout: '{"summary": {"viol', stderr: "" }),
    ).toThrow(/depcruise in x failed: killed by SIGKILL/);
    expect(() => cruiseResult("x", { signal: null, stdout: "", stderr: "boom" })).toThrow(
      /no output\nboom/,
    );
    expect(
      cruiseResult("x", {
        signal: null,
        stdout: '{"summary":{"violations":[],"error":0}}',
        stderr: "",
      }),
    ).toEqual({ summary: { violations: [], error: 0 } });
  });
});

describe("architecture guardrails (real rules)", () => {
  let tmp: string;
  let fixture: Cruise;

  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), "arch-fixtures-"));
    cpSync(join(repo, "scripts/arch-fixtures"), tmp, { recursive: true });
    // Stub node_modules so electron and the workspace package resolve like in the real repo.
    const nm = join(tmp, "node_modules");
    mkdirSync(join(nm, "electron"), { recursive: true });
    writeFileSync(join(nm, "electron/package.json"), '{"name":"electron","main":"index.js"}');
    writeFileSync(join(nm, "electron/index.js"), "exports.app = {};");
    mkdirSync(join(nm, "dockview-core"), { recursive: true });
    writeFileSync(
      join(nm, "dockview-core/package.json"),
      '{"name":"dockview-core","main":"index.js"}',
    );
    writeFileSync(join(nm, "dockview-core/index.js"), "module.exports = {};");
    mkdirSync(join(nm, "@codemirror/view"), { recursive: true });
    writeFileSync(
      join(nm, "@codemirror/view/package.json"),
      '{"name":"@codemirror/view","main":"index.js"}',
    );
    writeFileSync(join(nm, "@codemirror/view/index.js"), "exports.EditorView = {};");
    mkdirSync(join(nm, "react"), { recursive: true });
    writeFileSync(join(nm, "react/package.json"), '{"name":"react","main":"index.js"}');
    writeFileSync(join(nm, "react/index.js"), "exports.useState = {};");
    mkdirSync(join(nm, "@kinetic"), { recursive: true });
    symlinkSync(join(tmp, "packages/engine"), join(nm, "@kinetic/engine"), "dir");
    fixture = cruise(tmp);
  }, CRUISE_MS);

  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  const expected: [rule: string, from: string][] = [
    ["engine-is-pure", "packages/engine/src/bad-node-core.ts"],
    ["engine-is-pure", "packages/engine/src/bad-type-from-app.ts"],
    ["project-depends-only-on-engine", "packages/project/src/bad-electron.ts"],
    ["no-upward-deps", "packages/engine/src/bad-type-from-app.ts"],
    ["no-node-or-electron-in-pure-packages", "packages/engine/src/bad-node-core.ts"],
    ["no-electron-in-pure-packages", "packages/project/src/bad-electron.ts"],
    ["no-deep-imports", "packages/project/src/bad-deep-relative.ts"],
    ["no-deep-imports", "apps/desktop/src/bad-deep.ts"],
    ["no-unresolvable", "packages/project/src/bad-deep-package.ts"],
    ["ui-and-shared-are-sandboxed", "apps/desktop/src/ui/bad-node-core.ts"],
    ["no-electron-in-ui-and-shared", "apps/desktop/src/shared/bad-electron.ts"],
    ["preload-imports-only-electron-and-shared", "apps/desktop/src/ui/preload.ts"],
    ["dockview-only-in-layout", "apps/desktop/src/ui/bad-dockview.ts"],
    ["windows-only-through-their-front-door", "apps/desktop/src/ui/bad-windows-deep.ts"],
    ["no-circular", "packages/engine/src/circular-a.ts"],
    ["codemirror-only-in-the-code-view", "apps/desktop/src/ui/bad-codemirror.ts"],
    ["code-view-is-its-own-bundle", "apps/desktop/src/ui/code/view/bad-store.ts"],
    ["code-view-loads-lazily", "apps/desktop/src/ui/code/bad-eager.ts"],
    ["extensions-use-only-the-public-api", "apps/desktop/src/ui/extensions/bad-ext/index.ts"],
    ["extensions-use-only-the-public-api", "apps/desktop/src/ui/extensions/bad-ext/sibling.ts"],
    ["extensions-use-only-the-public-api", "apps/desktop/src/ui/extensions/index.ts"],
    [
      "extension-api-imports-nothing-from-the-app",
      "apps/desktop/src/ui/extension-api/bad-import.ts",
    ],
    ["agent-tools-change-nothing-themselves", "apps/desktop/src/main/mcp/tools/bad-write.ts"],
    ["agent-tools-change-nothing-themselves", "apps/desktop/src/main/mcp/tools/bad-fs.ts"],
    ["agent-tools-change-nothing-themselves", "apps/desktop/src/main/mcp/tools/bad-server.ts"],
    ["agent-tools-change-nothing-themselves", "apps/desktop/src/main/mcp/bad-helper.ts"],
  ];

  it.each(expected)("fires %s for %s", (rule, from) => {
    const hit = fixture.summary.violations.find((v) => v.rule.name === rule && v.from === from);
    expect(hit, `${rule} did not fire for ${from}`).toBeDefined();
  });

  it("allows CodeMirror inside src/ui/code/view", () => {
    const ok = fixture.summary.violations.filter(
      (v) => v.from === "apps/desktop/src/ui/code/view/index.ts",
    );
    expect(ok).toEqual([]);
  });

  it("lets UI code import the window registry's front door, and the registry its own files", () => {
    const hit = fixture.summary.violations.find(
      (v) => v.from.endsWith("ui/ok-windows.ts") || v.from.includes("ui/windows/"),
    );
    expect(hit).toBeUndefined();
  });

  it("lets the MCP server take what agent tools may not, and a tool its types", () => {
    const ok = ["server.ts", "tool.ts", "tools/ok.ts"].map((f) => `apps/desktop/src/main/mcp/${f}`);
    expect(fixture.summary.violations.filter((v) => ok.includes(v.from))).toEqual([]);
  });

  it("allows dockview-core inside src/ui/layout", () => {
    const hit = fixture.summary.violations.find((v) => v.from.includes("ui/layout/"));
    expect(hit).toBeUndefined();
  });

  it("lets an extension import its own folder (code and css), the extension API, the kit, icons and React", () => {
    const hit = fixture.summary.violations.find((v) => v.from.includes("ui/extensions/ok-ext/"));
    expect(hit).toBeUndefined();
    // The installed list may import the extension folders and the API (only the store is wrong).
    const fromList = fixture.summary.violations.filter(
      (v) => v.from === "apps/desktop/src/ui/extensions/index.ts",
    );
    expect(fromList.map((v) => v.to)).toEqual(["apps/desktop/src/ui/store.ts"]);
    // The public API may import React types.
    const fromApi = fixture.summary.violations.find(
      (v) => v.from === "apps/desktop/src/ui/extension-api/index.ts",
    );
    expect(fromApi).toBeUndefined();
  });

  it("fires every rule defined in the config", async () => {
    const mod = (await import(config)) as { default: { forbidden: { name: string }[] } };
    const fired = new Set(fixture.summary.violations.map((v) => v.rule.name));
    for (const rule of mod.default.forbidden) expect(fired, rule.name).toContain(rule.name);
  });
  // The real tree's own cruise is `npm run arch`, a step of check:fast (and of CI): the same
  // command and config, so a test running it again only added a second heavy cruise.
});

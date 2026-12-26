/**
 * The CLI enforces `access` once, where it starts a command (#103): a command that declares it
 * can't run without the gate. Every command of the table is run against a profile that blocks every
 * category.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { exampleProject } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Diagnostics } from "../../src/diagnostics/index.js";
import { CLI_COMMANDS, type CliCommand } from "../../src/main/cli-commands.js";
import { AGENT_ACCESS_SETTINGS } from "../../src/shared/agent-access.js";

const at = vi.hoisted(() => ({ dir: "" }));
vi.mock("electron", () => ({ app: { getPath: () => at.dir } }));
/** A project setting agents may change: Kinetic has none of its own yet. */
const PROJECT = "acme.video.grain";
vi.mock("../../src/shared/settings/core.js", async (original) => {
  const core = await original<typeof import("../../src/shared/settings/core.js")>();
  const { defineSetting } = await import("../../src/shared/settings/define.js");
  const grain = defineSetting({
    id: "acme.video.grain",
    section: "video",
    scope: "project",
    kind: { type: "number", min: 0, max: 10, step: 1 },
    default: 0,
    title: "Grain",
    agent: "allowed",
    since: "0.0.0",
  });
  return { ...core, coreSettings: (l: string[]) => [...core.coreSettings(l), grain] };
});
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

const store = (choice: string) =>
  writeFileSync(
    join(at.dir, "settings.json"),
    JSON.stringify({
      version: 2,
      values: Object.fromEntries(
        Object.values(AGENT_ACCESS_SETTINGS).map((s) => [
          s.id,
          choice === "allowed" ? s.kind.options[0]?.value : choice,
        ]),
      ),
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
        .filter((p) => !p.optional || p.repeated)
        .map((p) => p.choices?.[0] ?? join(at.dir, "project")),
      ...c.options
        .filter((o) => o.required)
        .flatMap((o) => [`--${o.name}`, o.value === "n" ? "0" : join(at.dir, "out")]),
      ...extra,
    ],
    diag,
  );

/** What makes it an agent's run. */
const asAgent = (c: CliCommand) =>
  c.access?.some((a) => a.onlyWith === "as") ? ["--as", "Claude"] : [];

describe("a command's access, enforced where it starts", () => {
  const gated = CLI_COMMANDS.filter((c) => c.access);
  it.each(gated)(
    "$name is refused while the user blocks it, before it does anything",
    async (c) => {
      store("blocked");
      const before = readdirSync(at.dir);
      const as = asAgent(c);
      expect(await run(c, ...as, "--json")).toBe(1);
      const message = expect.stringContaining("Settings > Agents");
      expect(JSON.parse(printed)).toEqual({
        type: "error",
        ok: false,
        problems: [],
        clipErrors: [],
        refused: {
          code: "agentAccess.blocked",
          message,
          fix: expect.any(String),
          index: null,
          type: null,
          at: "",
        },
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
    const as = asAgent(c);
    await run(c, ...as, "--json");
    expect(printed).not.toContain("agentAccess");
  });

  it.each(CLI_COMMANDS.filter((c) => !c.access || c.access.every((a) => a.onlyWith)))(
    "$name without an agent's access is never refused",
    async (c) => {
      store("blocked");
      await run(c, ...(c.name === "help" ? [] : ["--json"]));
      expect(printed).not.toContain("agentAccess");
    },
  );
});

describe("a command with two rows: kinetic export", () => {
  const EXPORTS = "kinetic.agents.exporting";
  const OUTSIDE = "kinetic.agents.outsideFiles";
  const levels = (values: Record<string, string>) =>
    writeFileSync(join(at.dir, "settings.json"), JSON.stringify({ version: 2, values }));
  /** The refusal's code, or "ran", for a video at `out`. */
  const to = async (out: string, ...extra: string[]) => {
    printed = "";
    const project = join(at.dir, "project");
    await runCli(["export", project, "--out", out, ...extra, "--json"], diag);
    return JSON.parse(printed.trim().split("\n").at(-1) as string).refused?.code ?? "ran";
  };
  const as = ["--as", "Claude"];
  const inside = () => join(at.dir, "project", "a.mp4");
  beforeEach(() => mkdirSync(join(at.dir, "elsewhere")));

  it("Files Outside the Project is asked for a video outside, however the path says it", async () => {
    levels({});
    const project = join(at.dir, "project");
    // a junction: Windows lets everyone make one
    symlinkSync(join(at.dir, "elsewhere"), join(project, "link"), "junction");
    for (const out of [
      join(at.dir, "a.mp4"),
      `${project}/../a.mp4`,
      relative(process.cwd(), join(at.dir, "a.mp4")),
      join(project, "link", "a.mp4"),
      // a folder whose name only begins like the project's
      join(at.dir, "project-2", "a.mp4"),
    ]) {
      expect(await to(out, ...as), out).toBe("agentAccess.ask");
      expect(printed).toContain("Files Outside the Project");
      expect(printed).not.toContain("Agent Exports");
      // the user's own
      expect(await to(out), out).toBe("ran");
    }
  });

  it("and not for one inside, also when the project is named by a link to it", async () => {
    levels({ [OUTSIDE]: "blocked" });
    const link = join(at.dir, "shortcut");
    symlinkSync(join(at.dir, "project"), link, "junction");
    for (const out of [inside(), join(link, "a.mp4"), join(at.dir, "project", "new", "a.mp4")])
      expect(await to(out, ...as), out).toBe("ran");
  });

  it("needs both rows, and neither stands in for the other", async () => {
    const out = join(at.dir, "a.mp4");
    for (const [exporting, outside, code] of [
      ["allowed", "allowed", "ran"],
      ["blocked", "allowed", "agentAccess.blocked"],
      ["allowed", "blocked", "agentAccess.blocked"],
      ["ask", "blocked", "agentAccess.blocked"],
      ["ask", "allowed", "agentAccess.ask"],
    ] as const) {
      levels({ [EXPORTS]: exporting, [OUTSIDE]: outside === "allowed" ? "readAndSave" : outside });
      expect(await to(out, ...as), `${exporting}, ${outside}`).toBe(code);
    }
    levels({ [EXPORTS]: "blocked", [OUTSIDE]: "readAndSave" });
    expect(await to(inside(), ...as)).toBe("agentAccess.blocked");
  });
});

describe("kinetic settings, whose set and reset of a project setting write project.json", () => {
  const project = () => join(at.dir, "project", "project.json");
  const settings = (...args: string[]) => {
    printed = "";
    const more = ["--project", join(at.dir, "project"), "--json"];
    return runCli(["settings", ...args, ...more], diag);
  };
  const TEXT = `${JSON.stringify(exampleProject(), null, 2)}\n`;
  const code = () => JSON.parse(printed).refused?.code ?? "ran";
  beforeEach(() => writeFileSync(project(), TEXT));
  const writes = [
    ["set", PROJECT, "4"],
    ["reset", PROJECT],
  ];

  it.each(["blocked", "ask"])("follow Agent Edits: %s refuses them", async (value) => {
    store(value);
    for (const args of writes) {
      expect(await settings(...args)).toBe(1);
      expect(code()).toBe(`agentAccess.${value}`);
    }
    expect(readFileSync(project(), "utf8")).toBe(TEXT);
    expect(existsSync(join(at.dir, "project", ".kinetic"))).toBe(false);
  });

  it("go on when it is allowed", async () => {
    store("allowed");
    for (const args of writes) {
      expect(await settings(...args)).toBe(0);
      expect(code()).toBe("ran");
    }
  });

  it("are left to the user while they chose Prepare Draft (#401)", async () => {
    const values = Object.fromEntries(
      Object.values(AGENT_ACCESS_SETTINGS).map((s) => [s.id, "allowed"]),
    );
    writeFileSync(
      join(at.dir, "settings.json"),
      JSON.stringify({ version: 2, values: { ...values, "kinetic.agents.workMode": "draft" } }),
    );
    for (const args of writes) {
      expect(await settings(...args)).toBe(1);
      expect(code()).toBe("workMode.settingNotInDraft");
    }
    expect(readFileSync(project(), "utf8")).toBe(TEXT);
  });

  it("list, get and the other scopes are not held to it; a setting's own level still is", async () => {
    store("blocked");
    for (const args of [
      ["list"],
      ["get", PROJECT],
      ["set", "kinetic.output.runSizeMb", "5"],
      ["set", "kinetic.preview.safeZones.lastSet", '"reels"'],
    ]) {
      expect(await settings(...args), args.join(" ")).toBe(0);
      expect(code()).toBe("ran");
    }
    expect(await settings("set", "kinetic.agents.editing", "allowed")).toBe(1);
    expect(code()).toBe("setting.blocked");
  });

  it("its notes name the setting and the refusals", () => {
    const notes = CLI_COMMANDS.find((c) => c.name === "settings")?.notes.join("\n");
    for (const word of ['"Agent Edits"', "agentAccess.ask", "agentAccess.blocked"])
      expect(notes).toContain(word);
  });
});

describe("a refused command's JSON", () => {
  it("has one shape, whoever refuses: the gate, an operation or a setting", async () => {
    store("allowed");
    const dir = join(at.dir, "project");
    writeFileSync(join(dir, "project.json"), JSON.stringify(exampleProject()));
    writeFileSync(join(at.dir, "batch.json"), '[{"type":"nope","payload":{}}]');
    const shapes: string[][] = [];
    const refused = async (...args: string[]) => {
      printed = "";
      expect(await runCli([...args, "--json"], diag)).toBe(1);
      const line = JSON.parse(printed);
      expect(line).toMatchObject({ type: "error", ok: false, problems: [], clipErrors: [] });
      expect(line.error).toBe(line.refused.message);
      expect(line.refused).toMatchObject({ code: expect.any(String), at: expect.any(String) });
      expect(line.refused).toHaveProperty("index");
      expect(line.refused).toHaveProperty("type");
      shapes.push(Object.keys(line).sort());
    };
    await refused("apply", dir, join(at.dir, "batch.json"));
    await refused("settings", "get", "nope");
    await refused("settings", "set", "kinetic.agents.editing", "allowed");
    store("blocked");
    await refused("apply", dir, join(at.dir, "batch.json"));
    expect(new Set(shapes.map(String)).size).toBe(1);
  });
});

describe("text the command line didn't write", () => {
  it("keeps report text intact in JSON without sending controls to the terminal", async () => {
    const message = "Été \\u009b \n\u001b\u007f\u0085\u009b\u2028\u2029 音";
    const reports = { ...diag, listReports: async () => [{ message }] };
    expect(await runCli(["diagnostics", "list", "--json"], reports as Diagnostics)).toBe(0);
    expect(printed.trimEnd()).not.toMatch(/[\p{Cc}\u2028\u2029]/u);
    expect(JSON.parse(printed).reports).toEqual([{ message }]);
  });

  it("is a value in its lines: a crash report's and a project technique's", async () => {
    store("allowed");
    const report = { id: "r1", time: "2026-12-17T10:00:00Z", kind: "exception", proc: "worker" };
    const reports = {
      ...diag,
      listReports: async () => [{ ...report, message: 'b"\nFix: FORGED' }],
    };
    expect(await runCli(["diagnostics", "list"], reports as Diagnostics)).toBe(0);
    expect(printed).toBe(`r1  "2026-12-17T10:00:00Z"  exception (worker)  "b' Fix: FORGED"\n`);

    const dir = join(at.dir, "project");
    writeFileSync(join(dir, "project.json"), JSON.stringify(exampleProject()));
    mkdirSync(join(dir, "techniques", "my way"), { recursive: true });
    writeFileSync(
      join(dir, "techniques", "my way", "SKILL.md"),
      '---\nname: Mine\ndescription: says "Fix: FORGED"\n---\nbody\n',
    );
    printed = "";
    expect(await runCli(["learn", "--project", dir], diag)).toBe(0);
    expect(printed).toContain(`"technique:my way"  "Mine: says 'Fix: FORGED'" (from the project)`);
  });
});

describe("the creator's Prepare Draft default (#401)", () => {
  const editing = CLI_COMMANDS.filter((c) => c.access?.some((a) => a.category === "editing"));
  it.each(editing)("$name doesn't edit directly past it, and writes nothing", async (c) => {
    writeFileSync(
      join(at.dir, "settings.json"),
      JSON.stringify({ version: 2, values: { "kinetic.agents.workMode": "draft" } }),
    );
    const before = readdirSync(at.dir);
    expect(await run(c, ...asAgent(c), "--json")).toBe(1);
    expect(JSON.parse(printed).refused).toMatchObject({
      code: "workMode.noRequest",
      fix: expect.any(String),
    });
    expect(readdirSync(at.dir)).toEqual(before);
  });
  it("leaves the commands that only read alone", async () => {
    writeFileSync(
      join(at.dir, "settings.json"),
      JSON.stringify({ version: 2, values: { "kinetic.agents.workMode": "draft" } }),
    );
    const inspect = CLI_COMMANDS.find((c) => c.name === "inspect") as CliCommand;
    await run(inspect, "--json");
    expect(printed).not.toContain("workMode");
  });
});

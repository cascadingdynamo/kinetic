/** What an agent may do, per category (#103): the fixed list, the gate and the file it reads. */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { say } from "@kinetic/engine";
import { type Refusal, refusalLint } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { storedUserSettings } from "../../src/main/agent-access.js";
import { REAL_IO } from "../../src/main/atomic-file.js";
import { CLI_COMMANDS } from "../../src/main/cli-commands.js";
import { projectPrefProblem } from "../../src/main/settings.js";
import {
  AGENT_ACCESS_CATEGORIES,
  AGENT_ACCESS_SETTINGS,
  type AgentAccessCategory,
  agentAccess,
} from "../../src/shared/agent-access.js";
import { CORE_SECTIONS, CORE_SETTINGS } from "../../src/shared/settings/core.js";
import { resolveValue } from "../../src/shared/settings/define.js";
import { en } from "../../src/shared/strings/index.js";

const EDITING = "kinetic.agents.editing";
const EXPORTING = "kinetic.agents.exporting";
const OUTSIDE = "kinetic.agents.outsideFiles";
const defaultOf = (c: AgentAccessCategory) => AGENT_ACCESS_SETTINGS[c].default;
const textOf = (key: string) => (en as Record<string, { text: string }>)[key]?.text;
const titleOf = (c: AgentAccessCategory) => textOf(AGENT_ACCESS_SETTINGS[c].title) as string;

describe("the categories", () => {
  it("are these, each with its default: one is added with the first action that needs it", () => {
    expect(AGENT_ACCESS_CATEGORIES.map((c) => [AGENT_ACCESS_SETTINGS[c].id, defaultOf(c)])).toEqual(
      [
        [EDITING, "allowed"],
        [EXPORTING, "allowed"],
        [OUTSIDE, "ask"],
      ],
    );
  });

  it.each(AGENT_ACCESS_CATEGORIES)("%s is one setting an agent can never change", (c) => {
    const def = CORE_SETTINGS.find((s) => s.id === `kinetic.agents.${c}`);
    expect(def).toBe(AGENT_ACCESS_SETTINGS[c]);
    expect(def).toMatchObject({
      section: "agents",
      scope: "user",
      applies: "live",
      agent: "blocked",
    });
    expect(
      def?.kind.type === "enum" && def.kind.options.map((o) => [o.value, textOf(o.title ?? "")]),
    ).toEqual([
      [c === "outsideFiles" ? "readAndSave" : "allowed", "Allowed"],
      ["ask", "Ask First"],
      ["blocked", "Blocked"],
    ]);
    expect(textOf(def?.title ?? "")).toBeTruthy();
    expect(textOf(def?.description ?? "")).toBeTruthy();
    expect(def && resolveValue(def, "sometimes", true)).toEqual({
      value: defaultOf(c),
      bad: true,
    });
  });

  it("are all the Agents section holds, beside how a request runs (#401)", () => {
    expect(CORE_SECTIONS.find((s) => s.id === "agents")).toMatchObject({ tab: "app" });
    expect(CORE_SETTINGS.filter((s) => s.section === "agents").map((s) => s.id)).toEqual([
      ...AGENT_ACCESS_CATEGORIES.map((c) => `kinetic.agents.${c}`),
      "kinetic.agents.workMode",
    ]);
  });

  it.each(AGENT_ACCESS_CATEGORIES)("%s has a command it controls, whose help names it", (c) => {
    const commands = CLI_COMMANDS.filter((cmd) => cmd.access?.some((a) => a.category === c));
    expect(commands.length).toBeGreaterThan(0);
    for (const cmd of commands) {
      const notes = cmd.notes.join("\n");
      expect(notes, cmd.name).toContain(`"${titleOf(c)}"`);
      for (const code of ["agentAccess.ask", "agentAccess.blocked", "agentAccess.unreadable"])
        expect(notes, cmd.name).toContain(code);
      expect(
        cmd.options.some((o) => o.name === "as"),
        cmd.name,
      ).toBe(true);
    }
  });

  it("gate the commands that write for an agent, never one that reads", () => {
    expect(CLI_COMMANDS.flatMap((c) => (c.access ? [[c.name, c.access]] : []))).toEqual([
      [
        "export",
        [
          { category: "exporting", onlyWith: "as" },
          { category: "outsideFiles", onlyWith: "as", when: expect.any(Function) },
        ],
      ],
      ["apply", [{ category: "editing" }]],
      // and each file outside the project by itself: cli-import.test.ts
      ["import", [{ category: "editing", onlyWith: "as" }]],
    ]);
  });

  it("can't be set through a project: kinetic apply refuses the id", () => {
    for (const c of AGENT_ACCESS_CATEGORIES)
      expect(
        projectPrefProblem({
          type: "setProjectPref",
          payload: { id: `kinetic.agents.${c}`, value: "allowed" },
        }),
      ).toContain("user setting");
  });
});

describe("the gate", () => {
  const gate = (value?: unknown, c: AgentAccessCategory = "editing") =>
    agentAccess(c, { values: value === undefined ? {} : { [`kinetic.agents.${c}`]: value } });
  const refusalOf = (a: ReturnType<typeof agentAccess>): Refusal => {
    if (a.access === "allowed") throw new Error("it was allowed");
    return a.refusal;
  };

  it("allows with no value (the default) and with Allowed", () => {
    expect(gate()).toEqual({ access: "allowed" });
    expect(gate("allowed")).toEqual({ access: "allowed" });
  });

  it("answers ask and blocked, each with its own code", () => {
    expect(gate("ask")).toMatchObject({ access: "ask", refusal: { code: "agentAccess.ask" } });
    expect(gate("blocked")).toMatchObject({
      access: "blocked",
      refusal: { code: "agentAccess.blocked" },
    });
  });

  it.each([null, "", "Allowed", "allow", true, 1, ["allowed"], { value: "allowed" }])(
    "fails closed for a stored value it doesn't know: %j",
    (value) => {
      expect(gate(value)).toMatchObject({
        access: "blocked",
        refusal: { code: "agentAccess.unreadable" },
      });
    },
  );

  it("fails closed when the settings can't be read, and says why", () => {
    const r = agentAccess("editing", { problem: say`settings.json is damaged` });
    expect(r).toMatchObject({ access: "blocked", refusal: { code: "agentAccess.unreadable" } });
    expect(refusalOf(r).message).toContain("settings.json is damaged");
  });

  it("reads each category alone", () => {
    const stored = { values: { [EDITING]: "blocked", [EXPORTING]: "nonsense" } };
    expect(agentAccess("editing", stored)).toMatchObject({
      refusal: { code: "agentAccess.blocked" },
    });
    expect(agentAccess("exporting", { values: { [EDITING]: "blocked" } }).access).toBe("allowed");
  });

  describe("with two rows", () => {
    const both = ["exporting", "outsideFiles"] as const;
    const asked = (exporting: unknown, outside: unknown, rows: readonly AgentAccessCategory[]) =>
      agentAccess(rows, {
        values: {
          [EXPORTING]: exporting,
          [OUTSIDE]: outside === "allowed" ? "readAndSave" : outside,
        },
      });

    // the strictest first
    const LEVELS = ["blocked", "nonsense", "ask", "allowed"];
    const CODES = ["blocked", "unreadable", "ask"];
    it.each(LEVELS.flatMap((a, i) => LEVELS.map((b, j) => [a, b, CODES[Math.min(i, j)]] as const)))(
      "%s and %s: the strictest answers, in either order",
      (a, b, code) => {
        for (const rows of [both, [...both].reverse()]) {
          const r = asked(a, b, rows);
          if (code === undefined) expect(r).toEqual({ access: "allowed" });
          else {
            expect(r.access).toBe(code === "ask" ? "ask" : "blocked");
            expect(refusalOf(r).code).toBe(`agentAccess.${code}`);
          }
        }
      },
    );

    it("one refusal names every row that says so, and no other", () => {
      const two = refusalOf(asked("ask", "ask", both));
      expect(two.message).toBe(
        '"Agent Exports" and "Files Outside the Project" in Settings > Agents are Ask First: only the user lets an agent do this.',
      );
      expect((two as { fix?: string }).fix).toContain("set them to Allowed");
      for (const level of ["blocked", "nonsense"]) {
        const r = refusalOf(asked(level, level, both));
        expect(refusalLint(r, []), r.message).toEqual({ hard: [], defaults: [] });
        expect(r.message).toContain('"Agent Exports" and "Files Outside the Project"');
      }
      const one = refusalOf(asked("ask", "blocked", both)).message;
      expect(one).toContain('"Files Outside the Project"');
      expect(one).not.toContain("Agent Exports");
    });

    it("settings that can't be read are one refusal too", () => {
      const r = refusalOf(agentAccess(both, { problem: say`settings.json is damaged` }));
      expect(r.code).toBe("agentAccess.unreadable");
      expect(r.message).toContain("settings.json is damaged. Only Kinetic itself repairs it.");
    });

    it("a file from before Files Outside the Project existed reads as Ask First", () => {
      const stored = { values: { [EDITING]: "allowed", [EXPORTING]: "allowed" } };
      expect(agentAccess("outsideFiles", stored).access).toBe("ask");
      expect(agentAccess(both, stored).access).toBe("ask");
      expect(agentAccess("exporting", stored).access).toBe("allowed");
    });

    it("no row at all is a mistake in Kinetic, never a yes", () => {
      expect(() => agentAccess([], { values: {} })).toThrow();
    });
  });

  it.each(AGENT_ACCESS_CATEGORIES)(
    "%s: every refusal passes the refusal lint and names the setting and its place",
    (c) => {
      for (const a of [
        gate("ask", c),
        gate("blocked", c),
        gate("nonsense", c),
        agentAccess(c, { problem: say`settings.json.pending can't be read (permission denied)` }),
      ]) {
        const r = refusalOf(a);
        expect(refusalLint(r, []), r.message).toEqual({ hard: [], defaults: [] });
        expect(r.message).toContain(`"${titleOf(c)}"`);
        expect(r.message).toContain("Settings > Agents");
        expect((r as { fix?: string }).fix).toMatch(/user/);
      }
    },
  );
});

describe("the stored settings the CLI reads", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "kinetic-agent-access-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const put = (name: string, data: unknown) =>
    writeFileSync(join(dir, name), typeof data === "string" ? data : JSON.stringify(data));
  const v2 = (values: unknown, rest = {}) => ({ version: 2, values, ...rest });
  const editing = async () => {
    const a = agentAccess("editing", await storedUserSettings(dir));
    return a.access === "allowed" ? "allowed" : a.refusal.code.replace("agentAccess.", "");
  };
  /** Every file with its bytes: a read must leave them all as they were. */
  const files = () => readdirSync(dir).map((n) => [n, readFileSync(join(dir, n), "utf8")]);

  it("no file, or no folder yet, is the default", async () => {
    expect(await editing()).toBe("allowed");
    expect(await storedUserSettings(join(dir, "none"))).toEqual({ values: {} });
    expect(existsSync(join(dir, "none"))).toBe(false);
  });

  it("gives the stored value, a UTF-8 BOM and a newer version included", async () => {
    put("settings.json", v2({ [EDITING]: "blocked" }));
    expect(await editing()).toBe("blocked");
    put("settings.json", `﻿${JSON.stringify({ version: 9, values: { [EDITING]: "ask" } })}`);
    expect(await editing()).toBe("ask");
    put("settings.json", v2({}));
    expect(await editing()).toBe("allowed");
  });

  it.each([
    "",
    "{",
    "null",
    "[]",
    '{"version":2}',
    '{"version":2,"values":[]}',
    '{"values":{}}',
    '{"version":"2","values":{}}',
  ])("fails closed on a file it can't use, and leaves it alone: %j", async (text) => {
    put("settings.json", text);
    // the app would fall back on it; the gate doesn't guess
    put("settings.json.backup", v2({ [EDITING]: "allowed" }));
    const before = files();
    expect(await editing()).toBe("unreadable");
    expect(files()).toEqual(before);
  });

  it("fails closed on a file that can't be read, and says why", async () => {
    mkdirSync(join(dir, "settings.json"));
    expect(await storedUserSettings(dir)).toEqual({
      problem: "settings.json can't be read (it is a folder)",
    });
    const denied = {
      ...REAL_IO,
      readFile: async (path: string) => {
        if (path !== join(dir, "settings.json")) return REAL_IO.readFile(path);
        throw Object.assign(new Error("no"), { code: "EIO" });
      },
    };
    expect(await storedUserSettings(dir, denied)).toEqual({
      problem: "settings.json can't be read (error EIO)",
    });
  });

  describe("changes made while the file was locked (settings.json.pending)", () => {
    const pending = (set: unknown, o = {}) => ({ version: 1, id: "p1", set, removed: [], ...o });

    it("count, over the file and with no file", async () => {
      put("settings.json", v2({ [EDITING]: "allowed" }));
      put("settings.json.pending", pending({ [EDITING]: "blocked" }));
      expect(await editing()).toBe("blocked");
      rmSync(join(dir, "settings.json"));
      expect(await editing()).toBe("blocked");
    });

    it("a removal brings the default back", async () => {
      put("settings.json", v2({ [EDITING]: "blocked" }));
      put("settings.json.pending", pending({}, { removed: [EDITING] }));
      expect(await editing()).toBe("allowed");
    });

    it("don't count once applied, or when the file changed elsewhere since", async () => {
      put("settings.json", v2({ [EDITING]: "blocked" }, { pendingApplied: "p1" }));
      put("settings.json.pending", pending({ [EDITING]: "allowed" }));
      expect(await editing()).toBe("blocked");
      put("settings.json", v2({ [EDITING]: "blocked" }));
      put(
        "settings.json.pending",
        pending({ [EDITING]: "allowed" }, { base: { mtimeMs: 1, size: 1 } }),
      );
      utimesSync(join(dir, "settings.json.pending"), 1, 1);
      expect(await editing()).toBe("blocked");
    });

    it("fail closed when they can't be used, and stay where they are", async () => {
      put("settings.json", v2({}));
      put("settings.json.pending", "{");
      const before = files();
      expect(await storedUserSettings(dir)).toEqual({
        problem: "settings.json.pending is damaged",
      });
      expect(files()).toEqual(before);
    });
  });

  it("a settings.json of Kinetic 0.7 or older reads as the app's own upgrade would, writing nothing", async () => {
    put("settings.json", { version: 1, uiScale: 1.25 });
    expect(await editing()).toBe("allowed");
    // 0.7 set the newer file aside when it ran: the upgrade brings its values back
    put("settings.json.bad", v2({ [EDITING]: "blocked" }));
    const before = files();
    expect(await editing()).toBe("blocked");
    rmSync(join(dir, "settings.json"));
    expect(await editing()).toBe("blocked");
    expect(files()).toEqual(before.filter(([n]) => n !== "settings.json"));
  });
});

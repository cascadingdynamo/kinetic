/** The wrapper every agent tool runs in: the input, the access, and refusals an agent can act on. */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Sentence, say } from "@kinetic/engine";
import type { Refusal } from "@kinetic/project";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { type CallContext, fixFor, refusalText, runTool } from "../../src/main/mcp/run-tool.js";
import { type Asked, defineTool, type Tool, type ToolContext } from "../../src/main/mcp/tool.js";
import { agentAccess } from "../../src/shared/agent-access.js";

const edit = defineTool({
  name: "edit",
  owner: "kinetic",
  purpose: "Change it",
  resource: "the project",
  access: "editing",
  description: "Changes the project.",
  input: z.strictObject({
    project: z.string().optional().describe("The folder."),
    read_id: z.string().describe("From find."),
    kind: z.enum(["clip", "track"]).optional().describe("What."),
    calls: z
      .array(z.strictObject({ type: z.string().describe("Its name.") }))
      .max(2)
      .optional()
      .describe("The calls."),
  }),
  output: z.strictObject({ applied: z.int() }),
  hints: { readOnly: false, destructive: true },
  example: { read_id: "rd_1" },
  evals: ["edit"],
  run: async () => ({ applied: 1 }),
});
const setSetting = defineTool({
  ...edit,
  name: "set_setting",
  access: () => null,
  input: z.strictObject({
    setting_id: z.string().describe("Which."),
    value: z.string().describe("The value."),
  }),
  example: { setting_id: "kinetic.editing.timeFormat", value: "frames" },
  run: async () => ({ applied: 1 }),
});
const find = { ...edit, access: "reads", hints: { readOnly: true, destructive: false } } as Tool;
const OK = { read_id: "rd_1" };

const allowed: CallContext["gate"] = async () => ({ access: "allowed" });
const context = (o: Partial<CallContext> = {}): CallContext => ({
  project: async () => "/p",
  isOutside: async () => false,
  reads: () => Promise.reject(new Error("none here")) as never,
  agent: "agent:test",
  signal: new AbortController().signal,
  renderer: () => Promise.reject(new Error("none here")),
  gate: allowed,
  powers: () => ({ editing: vi.fn(), exporting: vi.fn(), importing: vi.fn(), setting: vi.fn() }),
  settings: { list: vi.fn(), get: vi.fn() },
  report: () => {},
  ...o,
});
/** A refused call's text, once it is known to be one. */
async function refusedText(tool: Tool, input: unknown, o?: Partial<CallContext>) {
  const answer = await runTool(tool, input, context(o));
  expect(answer.isError).toBe(true);
  expect(answer.structuredContent).toBeUndefined();
  return answer.content.map((c) => ("text" in c ? c.text : "")).join("\n");
}

describe("a call that works", () => {
  it("gives the answer as data and as text", async () => {
    expect(await runTool(edit, OK, context())).toEqual({
      content: [{ type: "text", text: '{"applied":1}' }],
      structuredContent: { applied: 1 },
    });
  });
});

describe("bad arguments", () => {
  it.each([
    ["missing", {}, '"read_id" is missing', "read_id"],
    ["missing", undefined, '"read_id" is missing', "read_id"],
    ["unknown", { ...OK, reed: 1 }, 'no argument "reed"', "reed"],
    ["wrongType", { read_id: 5 }, '"read_id" must be text, not a number', "read_id"],
    ["wrongType", { ...OK, calls: [{ type: null }] }, "not null", "calls.0.type"],
    ["unknown", { ...OK, calls: [{ type: "a", x: 1 }] }, 'in "calls.0"', "calls.0.x"],
    ["badValue", { ...OK, kind: "clap" }, '"kind"', "kind"],
    ["wrongType", "rd_1", "The input must be an object, not text", undefined],
  ])("%s: %j is refused, with the argument and an example", async (code, input, cause, field) => {
    const run = vi.fn();
    const text = await refusedText({ ...edit, run } as Tool, input);
    expect(text).toContain(`Refused (arguments.${code}): `);
    expect(text).toContain(cause);
    if (field !== undefined && code !== "unknown") expect(text).toContain(`Argument: ${field}`);
    expect(text).toContain("Fix: ");
    expect(text).toContain('Example: {"read_id":"rd_1"}');
    expect(text).not.toMatch(/Input validation error|Invalid input: /);
    expect(run).not.toHaveBeenCalled();
  });

  it("says in words what a number, a list and a choice must be", async () => {
    const said = async (schema: z.ZodType, value: unknown) =>
      refusedText({ ...edit, input: z.strictObject({ v: schema }) } as Tool, { v: value });
    expect(await said(z.int(), 1.5)).toContain('"v" must be a whole number, not 1.5.');
    expect(await said(z.int(), "a")).toContain('"v" must be a number, not text.');
    expect(await said(z.number(), null)).toContain('"v" must be a number, not null.');
    expect(await said(z.boolean(), [])).toContain('"v" must be true or false, not a list.');
    expect(await said(z.array(z.string()), {})).toContain('"v" must be a list, not an object.');
    const choice = z.union([z.literal("start"), z.int().min(0), z.array(z.string())]);
    const text = await said(choice, {});
    expect(text).toContain("Refused (arguments.badValue)");
    expect(text).toMatch(/"v" must be one of these: "start", a number, or a list\./);
    // only one of them could have been meant
    expect(await said(choice, -1)).toContain("to be >=0");
    expect(await said(z.enum(["clip", "track"]), "clap")).toContain('"clip"');
  });

  it("names every fault at once, and what there is", async () => {
    const text = await refusedText(edit, { reed: 1 });
    expect(text).toMatch(/"read_id" is missing.*no argument "reed"/);
    expect(await refusedText(edit, { ...OK, reed: 1 })).toContain('- "calls"');
    expect(await refusedText(edit, { ...OK, kind: "clap" })).toContain('- "track"');
  });
});

describe("a picture", () => {
  const image = { type: "image", data: "AQI=", mimeType: "image/png" };
  const showing = (picture?: Tool["picture"]) =>
    ({
      ...find,
      ...(picture ? { picture } : {}),
      run: async (_: unknown, c: ToolContext) => {
        c.show(new Uint8Array([1, 2]));
        return { applied: 1 };
      },
    }) as Tool;
  const text = { type: "text", text: '{"applied":1}' };

  it("comes first, without structured data", async () => {
    expect(await runTool(showing(true), OK, context())).toEqual({ content: [image, text] });
  });

  it("is for a tool that declares it", async () => {
    const report = vi.fn();
    expect(await refusedText(showing(), OK, { report })).toContain("tool.failed");
    expect(report.mock.calls[0]?.[0]).toMatchObject({
      message: expect.stringContaining("doesn't declare"),
    });
  });
});

describe("access", () => {
  const stored = (editing: unknown) => ({ values: { "kinetic.agents.editing": editing } });
  const gate = (editing: unknown) => async () => agentAccess("editing", stored(editing));

  it.each(["ask", "blocked", "unreadable"])("%s: the handler never runs", async (level) => {
    const run = vi.fn();
    const text = await refusedText({ ...edit, run } as Tool, OK, { gate: gate(level) });
    expect(text).toContain(`agentAccess.${level}`);
    expect(run).not.toHaveBeenCalled();
  });

  /** What the handler was given to act with. */
  const handed = async (tool: Tool, o?: Partial<CallContext>) => {
    let given: ToolContext | undefined;
    const run = async (_: unknown, c: ToolContext) => {
      given = c;
      return { applied: 1 };
    };
    await runTool({ ...tool, run } as Tool, OK, context(o));
    // out here: runTool would turn a failed check inside the handler into a refusal
    const own = [
      "agent",
      "can",
      "isOutside",
      "project",
      "reads",
      "renderer",
      "settings",
      "show",
      "signal",
    ];
    expect(Object.keys(given ?? {}).sort()).toEqual(own);
    expect(given?.signal.aborted, "ends with the call").toBe(true);
    return given && Object.keys(given.can);
  };

  it("hands a tool its own category's power and no other", async () => {
    expect(await handed(edit)).toEqual(["editing"]);
    expect(await handed({ ...edit, access: "exporting" } as Tool)).toEqual(["exporting"]);
    const byInput = { ...edit, name: "set_setting", access: () => "editing" } as Tool;
    expect(await handed(byInput)).toEqual(["editing"]);
    expect(await handed(find)).toEqual([]);
  });

  it("hands over only the power to set a setting when no category covers the input", async () => {
    const none = { ...edit, name: "set_setting", access: () => null } as Tool;
    expect(await handed(none)).toEqual(["setting"]);
  });

  /** Runs `edit` with a handler that gets hold of what its power asks. */
  const asking = async (
    o: Partial<CallContext>,
    run: (asked: Asked) => unknown = () => ({ applied: 1 }),
  ) => {
    let asked: Asked | undefined;
    const powers: CallContext["powers"] = (a) => {
      asked = a;
      return { editing: vi.fn(), exporting: vi.fn(), importing: vi.fn(), setting: vi.fn() };
    };
    const tool = { ...edit, run: async () => run(asked as Asked) } as Tool;
    const answer = await runTool(tool, OK, context({ ...o, powers }));
    return { answer, asked: asked as Asked };
  };

  it("has a power ask the user's setting again, as it is by then", async () => {
    let level = "allowed";
    const gate = async () => agentAccess("editing", stored(level));
    const before: unknown[] = [];
    const { answer } = await asking({ gate }, async (asked) => {
      before.push(await asked.allowed({}));
      level = "blocked";
      return asked.allowed({});
    });
    expect(before).toEqual([null]);
    expect(answer.content[0]).toMatchObject({
      text: expect.stringContaining("agentAccess.blocked"),
    });
  });

  it("gives no power past the call's end, or once it is stopped", async () => {
    const { asked } = await asking({});
    expect(asked.signal.aborted).toBe(true);
    expect(await asked.allowed({})).toMatchObject({ code: "call.stopped" });

    const stop = new AbortController();
    const aborted: boolean[] = [];
    const { answer } = await asking({ signal: stop.signal }, (during) => {
      aborted.push(during.signal.aborted);
      stop.abort();
      aborted.push(during.signal.aborted);
      return during.allowed({});
    });
    expect(aborted).toEqual([false, true]);
    expect(answer.content[0]).toMatchObject({
      text: expect.stringMatching(/call\.stopped[\s\S]*may have been changed/),
    });
  });

  it("isn't allowed by an answer that comes after the call's end", async () => {
    let late: (() => void) | undefined;
    let first = true;
    const gate: CallContext["gate"] = async () => {
      if (!first) await new Promise<void>((resolve) => (late = resolve));
      first = false;
      return { access: "allowed" };
    };
    let answer: Promise<Refusal | null> | undefined;
    await asking({ gate }, (asked) => {
      answer = asked.allowed({});
      return { applied: 1 };
    });
    late?.();
    expect(await answer).toMatchObject({ code: "call.stopped" });
  });

  it.each([
    ["edit", "editing"],
    ["export", "exporting"],
  ] as const)(
    "never runs %s while its row is Blocked, whatever its access says",
    async (name, row) => {
      const gate: CallContext["gate"] = async (categories) =>
        agentAccess(categories, { values: { [`kinetic.agents.${row}`]: "blocked" } });
      const run = vi.fn();
      for (const access of [
        row,
        null,
        undefined,
        "",
        "allowed",
        () => null,
        () => "reads",
        () => row,
      ]) {
        const tool = { ...edit, name, access, run } as unknown as Tool;
        const text = await refusedText(tool, OK, { gate });
        expect(text).toContain(access === row ? "agentAccess.blocked" : "tool.failed");
      }
      expect(run).not.toHaveBeenCalled();
    },
  );

  describe("with a second category", () => {
    const also = {
      category: "outsideFiles",
      when: async (i: { kind?: string }) => i.kind === "track",
    };
    const two = { ...edit, access: "exporting", also } as unknown as Tool;
    const rows = (exporting: string, outsideFiles: string) => {
      const values = {
        "kinetic.agents.exporting": exporting,
        "kinetic.agents.outsideFiles": outsideFiles === "allowed" ? "readAndSave" : outsideFiles,
      };
      const gate: CallContext["gate"] = async (asked) => agentAccess(asked, { values });
      return { gate };
    };
    const OUT = { ...OK, kind: "track" };

    it.each([
      ["allowed", "allowed", OUT, "ran"],
      ["allowed", "ask", OUT, "agentAccess.ask"],
      ["ask", "allowed", OUT, "agentAccess.ask"],
      ["ask", "ask", OUT, "agentAccess.ask"],
      ["blocked", "allowed", OUT, "agentAccess.blocked"],
      ["ask", "blocked", OUT, "agentAccess.blocked"],
      // the condition only adds the second: the first always applies
      ["allowed", "blocked", OK, "ran"],
      ["blocked", "allowed", OK, "agentAccess.blocked"],
    ])("%s and %s, for %j: %s", async (exporting, outside, input, want) => {
      const run = vi.fn(async () => ({ applied: 1 }));
      const answer = await runTool(
        { ...two, run } as Tool,
        input,
        context(rows(exporting, outside)),
      );
      if (want === "ran") expect(answer.isError).toBeUndefined();
      else expect(JSON.stringify(answer.content)).toContain(want);
      expect(run).toHaveBeenCalledTimes(want === "ran" ? 1 : 0);
    });

    it("asks once for both, and hands the power what was asked", async () => {
      const gate = vi.fn(allowed);
      let asked: Asked | undefined;
      const powers: CallContext["powers"] = (a) => {
        asked = a;
        return { editing: vi.fn(), exporting: vi.fn(), importing: vi.fn(), setting: vi.fn() };
      };
      await runTool(
        { ...two, run: async () => ({ applied: 1 }) } as Tool,
        OUT,
        context({ gate, powers }),
      );
      expect(gate.mock.calls).toEqual([[["exporting", "outsideFiles"]]]);
      expect(asked?.categories).toEqual(["exporting", "outsideFiles"]);
    });

    it.each([
      ["fails", () => Promise.reject(new Error("no idea"))],
      ["says neither yes nor no", async () => undefined],
    ])("runs nothing when the condition %s", async (_, when) => {
      const run = vi.fn();
      const broken = { ...two, also: { ...also, when }, run };
      expect(await refusedText(broken as unknown as Tool, OUT)).toContain("tool.failed");
      expect(run).not.toHaveBeenCalled();
    });

    it("runs nothing with the second as the tool's own category", async () => {
      const run = vi.fn();
      const wrong = { ...edit, access: "outsideFiles", run } as unknown as Tool;
      expect(await refusedText(wrong, OK)).toContain("tool.failed");
      expect(run).not.toHaveBeenCalled();
    });
  });

  it("works access out only from an input that was checked", async () => {
    const access = vi.fn(() => null);
    const tool = { ...setSetting, access } as Tool;
    await refusedText(tool, { setting_id: 5 });
    expect(access).not.toHaveBeenCalled();
    await runTool(tool, setSetting.example, context());
    expect(access).toHaveBeenCalledWith(setSetting.example);
  });

  it.each([
    [
      "throws",
      () => {
        throw new Error("secret");
      },
    ],
    ["gives undefined", () => undefined],
    ["gives a word", () => "allowed"],
    ["gives reads", () => "reads"],
    ["gives a built-in name", () => "constructor"],
    ["gives a promise", async () => "editing"],
  ])("refuses when the access function %s", async (_, access) => {
    const run = vi.fn();
    const report = vi.fn();
    const tool = { ...edit, name: "set_setting", access, run } as unknown as Tool;
    const text = await refusedText(tool, OK, { report });
    expect(text).toContain("tool.failed");
    expect(text).toContain("Nothing was changed");
    expect(text).not.toContain("secret");
    expect(run).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledOnce();
  });

  it("refuses when the user's settings can't be asked", async () => {
    const run = vi.fn();
    const broken = () => Promise.reject(new Error("no disk"));
    expect(await refusedText({ ...edit, run } as Tool, OK, { gate: broken })).toContain(
      "tool.failed",
    );
    expect(run).not.toHaveBeenCalled();
  });
});

describe("a handler that goes wrong", () => {
  const failing = (tool: Tool, run: () => unknown) => ({ ...tool, run }) as Tool;
  const throws = () => {
    throw new Error("boom\n    at run (/Users/x/run.ts:1:2)");
  };

  it("gives a refusal with no stack, and keeps the error for the user", async () => {
    const report = vi.fn();
    const text = await refusedText(failing(edit, throws), OK, { report });
    expect(text).toContain("Refused (tool.failed)");
    expect(text).toContain("may have been changed");
    expect(text).not.toMatch(/boom|run\.ts|\bat /);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringMatching(/^boom/) }),
    );
    expect(await refusedText(failing(find, throws), OK)).toContain("Nothing was changed");
  });

  it("does the same for an answer that isn't the tool's", async () => {
    const text = await refusedText(
      failing(edit, async () => ({ applied: "one" })),
      OK,
    );
    expect(text).toContain("tool.failed");
  });

  it("says so when the call was stopped, and starts nothing after that", async () => {
    const stop = new AbortController();
    const run = vi.fn();
    const gate = async () => {
      stop.abort();
      return { access: "allowed" } as const;
    };
    const text = await refusedText({ ...edit, run } as Tool, OK, { signal: stop.signal, gate });
    expect(text).toContain("call.stopped");
    expect(run).not.toHaveBeenCalled();
  });
});

describe("a refusal's text", () => {
  it("stays under 8,000 characters and says how many values it left out", () => {
    const conflicts = Array.from({ length: 300 }, (_, i) => ({
      clip: `clip-${i}`,
      path: ["props", "text"],
      now: "x".repeat(2000),
    }));
    const text = refusalText(edit, {
      code: "conflict.changedSince",
      message: "m".repeat(9000) as Sentence,
      fix: say`Call find first.`,
      field: "read_id",
      conflicts,
      accepted: Array.from({ length: 300 }, () => "y".repeat(2000)),
    });
    expect(text.length).toBeLessThan(8000);
    expect(text).toContain("Fix: Call find first.");
    expect(text).toMatch(/- and 2\d\d more/);
  });

  it("lists at most 20 values", () => {
    const accepted = Array.from({ length: 300 }, (_, i) => i);
    const text = refusalText(edit, { code: "clip.notFound", message: say`No.`, accepted });
    expect(text).toContain("- 19\n- and 280 more");
    expect(text).not.toContain("- 20\n");
  });

  it("keeps a handler's own advice, unless it is for the command line", () => {
    const text = (fix: string) =>
      refusalText(edit, { code: "a.b", message: say`No.`, fix: fix as Sentence });
    expect(text("Use the next frame.")).toContain("Fix: Use the next frame.");
    expect(text("Run `kinetic validate /p`.")).not.toContain("validate");
    expect(text("Give `--base`.")).not.toContain("--base");
  });

  it("drops a stack", () => {
    const stack = "Bad.\n    at run (/x/run.ts:1:2)\n    at go (/x/go.ts:3:4)";
    expect(refusalText(edit, { code: "a.b", message: stack as Sentence })).not.toMatch(
      /run\.ts|go\.ts/,
    );
  });
});

describe("refusals shared with the command line", () => {
  const source = (path: string) =>
    readFileSync(fileURLToPath(new URL(`../../src/${path}`, import.meta.url)), "utf8");
  const FILES = [
    "main/agent-settings.ts",
    "main/setting-levels.ts",
    "main/project-write.ts",
    "shared/project-write.ts",
    "shared/agent-access.ts",
  ].map(source);
  const CODES = new Set(
    FILES.flatMap((text) => [
      ...[...text.matchAll(/"((?:setting|project\.write|project\.readOnly)\.[A-Za-z]+)"/g)].map(
        (m) => m[1] as string,
      ),
    ]),
  );
  for (const code of ["ask", "blocked", "unreadable"]) CODES.add(`agentAccess.${code}`);

  it("are found in the source", () => {
    expect(CODES.size).toBeGreaterThan(30);
    expect(FILES.at(-1)?.match(/^\s+"(\w+)",\n\s+[`"]/gm)?.length).toBeGreaterThan(0);
  });

  it.each([...CODES])("%s has this server's own advice", (code) => {
    for (const tool of [edit, setSetting, find]) {
      const fix = fixFor(code, tool);
      expect(fix, "add it to FIXES in run-tool.ts").toBeDefined();
      const text = refusalText(tool, {
        code,
        message: say`No.`,
        field: "id",
        fix: say`Run \`kinetic validate /p\`, or give \`--project <dir>\`.`,
      } as Refusal);
      expect(text).toContain(fix);
      expect(text).not.toMatch(/\bkinetic [a-z]|--[a-z]/);
      const args = Object.keys(tool.input.shape);
      for (const [, name] of text.matchAll(/`([^`]+)`|^Argument: (.+)$/gm))
        if (name !== undefined) expect(args).toContain(name);
      const argument = /^Argument: (.+)$/m.exec(text)?.[1];
      if (argument !== undefined) expect(args).toContain(argument);
    }
  });

  it("say of a setting only what Kinetic's tools do", () => {
    for (const code of ["setting.blocked", "setting.askFirst"]) {
      const fix = fixFor(code, setSetting) as string;
      expect(fix).toMatch(/Kinetic's tools/);
      expect(fix).not.toMatch(/only (the user|they)/i);
    }
  });

  it("names the setting as the tool does", () => {
    const refusal = { code: "setting.unknown", message: say`No.`, field: "id" };
    expect(refusalText(setSetting, refusal)).toContain("Argument: setting_id");
    expect(refusalText(edit, refusal)).not.toContain("Argument");
  });

  it("have no command in their message, which is passed on", () => {
    const said = FILES.flatMap((text) => text.split("\n")).filter(
      (line) => /`kinetic [a-z]|[ `]--[a-z]/.test(line) && !/^\s*(\*|\/[/*]|fix:)/.test(line),
    );
    expect(said).toEqual([]);
  });
});

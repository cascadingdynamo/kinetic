import { say } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { assert, describe, expect, it } from "vitest";
import {
  CLI_COMMANDS,
  cliMarkdown,
  commandHelp,
  EXIT,
  findCommand,
  formatProblems,
  parseArgs,
  usageText,
} from "../../src/main/cli-commands.js";

describe("parseArgs", () => {
  it("parses a command, its positionals and options", () => {
    expect(
      parseArgs(["render-frame", "examples/x", "--frame", "12", "--out", "a.png", "--json"]),
    ).toEqual({
      ok: true,
      command: "render-frame",
      positionals: { dir: "examples/x" },
      options: { frame: "12", out: "a.png", json: true },
    });
  });

  it("accepts --name=value", () => {
    const r = parseArgs(["export", "p", "--out=a.mp4"]);
    expect(r.ok && r.options).toEqual({ out: "a.mp4" });
  });

  it("rejects an unknown command, unknown options and missing arguments", () => {
    expect(parseArgs(["frobnicate"])).toMatchObject({
      ok: false,
      message: "unknown command: frobnicate",
    });
    expect(parseArgs([])).toMatchObject({ ok: false, message: "no command given" });
    expect(parseArgs(["validate", "p", "--nope"])).toMatchObject({
      ok: false,
      message: "validate: unknown option --nope",
    });
    expect(parseArgs(["validate"])).toMatchObject({
      ok: false,
      message: "validate: missing <dir>",
    });
    expect(parseArgs(["render-frame", "p", "--out", "a.png"])).toMatchObject({
      ok: false,
      message: "render-frame: missing --frame <n>",
    });
    expect(parseArgs(["export", "p", "--out"])).toMatchObject({
      ok: false,
      message: "export: --out needs a value",
    });
    expect(parseArgs(["validate", "p", "q"])).toMatchObject({
      ok: false,
      message: "validate: unexpected argument q",
    });
  });

  it("parses apply: a project folder and a batch file", () => {
    expect(parseArgs(["apply", "p", "edits.json", "--json"])).toEqual({
      ok: true,
      command: "apply",
      positionals: { dir: "p", batch: "edits.json" },
      options: { json: true },
    });
    expect(parseArgs(["apply", "p"])).toMatchObject({
      ok: false,
      message: "apply: missing <batch>",
    });
  });

  it("checks the diagnostics action", () => {
    expect(parseArgs(["diagnostics", "show", "abc"])).toMatchObject({
      ok: true,
      positionals: { action: "show", id: "abc" },
    });
    expect(parseArgs(["diagnostics", "show"])).toMatchObject({
      ok: false,
      message: "diagnostics: show needs a report <id>",
    });
    expect(parseArgs(["diagnostics", "wipe"])).toMatchObject({
      ok: false,
      message: "diagnostics: <action> must be one of list, show, path",
    });
  });

  it("checks the settings action and what it needs", () => {
    const parsed = (...args: string[]) => {
      const r = parseArgs(["settings", ...args]);
      return r.ok ? r.positionals : r.message;
    };
    expect(parsed("list")).toEqual({ action: "list" });
    expect(parsed("set", "a.b.c", "-5", "--project", "x", "--as", "me")).toEqual({
      action: "set",
      id: "a.b.c",
      value: "-5",
    });
    expect(parsed("get")).toBe("settings: get needs a setting <id>");
    expect(parsed("set", "a.b.c")).toBe("settings: set needs a <value>");
    expect(parsed("list", "a.b.c")).toBe("settings: unexpected argument a.b.c");
    expect(parsed("reset", "a.b.c", "1")).toBe("settings: unexpected argument 1");
    expect(parsed("wipe")).toBe("settings: <action> must be one of list, get, set, reset");
    expect(parsed("set", "a.b.c", "1", "--force")).toBe("settings: unknown option --force");
  });

  it("keeps the --json flag visible on errors so the error can be printed as JSON", () => {
    expect(parseArgs(["frobnicate", "--json"])).toMatchObject({ ok: false, json: true });
  });
});

describe("formatProblems", () => {
  it("groups by file with file:line:col, severity, code and JSON path", () => {
    const problems: Problem[] = [
      {
        severity: "warning",
        code: "unknown-prop",
        message: say`Unknown prop`,
        path: ["tracks", 0],
      },
      {
        severity: "error",
        code: "component-build",
        message: say`Unexpected ;`,
        path: [],
        file: "components/Bad.ts",
        line: 1,
        column: 39,
      },
      {
        severity: "error",
        code: "json-syntax",
        message: say`Unexpected token`,
        path: [],
        file: "project.json",
        line: 3,
        column: 5,
      },
    ];
    expect(formatProblems(problems)).toBe(
      [
        "components/Bad.ts",
        "  error    components/Bad.ts:1:39  Unexpected ; (component-build)",
        "project.json",
        "  error    project.json:3:5  Unexpected token (json-syntax)",
        "  warning  project.json  tracks[0]  Unknown prop (unknown-prop)",
      ].join("\n"),
    );
  });

  it("lists a muted finding too, marked with its clip and reason (#15)", () => {
    const problems: Problem[] = [
      {
        severity: "warning",
        code: "unknown-prop",
        message: say`Unknown transform key "wobble"`,
        path: ["tracks", 0, "clips", 0, "transform", "wobble"],
        clipId: "c1",
        muted: { reason: "kept for the next version" },
      },
    ];
    expect(formatProblems(problems)).toBe(
      [
        "project.json",
        '  warning  project.json  tracks[0].clips[0].transform.wobble  Unknown transform key "wobble" (unknown-prop, muted for clip c1: "kept for the next version")',
      ].join("\n"),
    );
  });

  it("marks a suggestion muted for its component file with the file", () => {
    const problems: Problem[] = [
      {
        severity: "suggestion",
        code: "literal-in-draw",
        message: say`Title's draw uses the fixed color "#e11"`,
        path: [],
        file: "components/Title.ts",
        line: 4,
        column: 2,
        muted: { reason: "the brand red" },
      },
    ];
    expect(formatProblems(problems)).toContain(
      '(literal-in-draw, muted for file components/Title.ts: "the brand red")',
    );
  });

  it("says how to see all the places of a suggestion that names only the first few", () => {
    const of = (count: number) =>
      formatProblems([
        {
          severity: "suggestion",
          code: "literal-in-draw",
          message: say`Card has some`,
          path: [],
          file: "components/Card.ts",
          places: Array.from({ length: count }, (_, i) => ({ what: `number ${i}` })),
        },
      ]);
    expect(of(3)).toContain("Card has some (literal-in-draw)");
    expect(of(4)).toContain("Card has some. All of them: --json (literal-in-draw)");
  });

  it("puts suggestions after a file's errors", () => {
    const problems: Problem[] = [
      {
        severity: "suggestion",
        code: "literal-in-draw",
        message: say`Card's draw uses the fixed number 40.`,
        path: [],
        file: "components/Card.ts",
        line: 7,
        column: 3,
      },
      {
        severity: "error",
        code: "component-build",
        message: say`Unexpected ;`,
        path: [],
        file: "components/Card.ts",
        line: 1,
        column: 1,
      },
    ];
    expect(formatProblems(problems)).toBe(
      [
        "components/Card.ts",
        "  error    components/Card.ts:1:1  Unexpected ; (component-build)",
        "  suggestion  components/Card.ts:7:3  Card's draw uses the fixed number 40. (literal-in-draw)",
      ].join("\n"),
    );
  });
});

describe("the command table", () => {
  it("offers measure-sound as a read of the whole saved project", () => {
    const command = findCommand("measure-sound");
    assert.isDefined(command);
    expect(command.access).toBeUndefined();
    const help = commandHelp(command);
    expect(help).toContain("kinetic measure-sound <dir> [--json]");
    expect(help).toMatch(/LUFS.*dBTP/s);
    expect(parseArgs(["measure-sound", "p", "--json"])).toEqual({
      ok: true,
      command: "measure-sound",
      positionals: { dir: "p" },
      options: { json: true },
    });
    expect(parseArgs(["measure-sound"])).toMatchObject({
      ok: false,
      message: "measure-sound: missing <dir>",
    });
    expect(parseArgs(["measure-sound", "p", "--from", "4"])).toMatchObject({ ok: false });
  });

  it("drives the usage text and the generated reference", () => {
    const usage = usageText();
    const md = cliMarkdown();
    for (const c of CLI_COMMANDS) {
      expect(usage).toContain(c.usage);
      expect(md).toContain(`## ${c.name}\n`);
      expect(md).toContain(c.usage);
    }
    expect(EXIT).toEqual({
      ok: 0,
      problems: 1,
      usage: 2,
      crash: 70,
      hangup: 129,
      interrupted: 130,
      terminated: 143,
    });
  });
});

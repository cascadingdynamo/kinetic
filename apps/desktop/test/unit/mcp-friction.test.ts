/**
 * What development mode writes down about agents' calls, and above all what it never does. The
 * server here is the real one, spoken to over its streams (not on Windows, where it opens its own
 * input: mcp-server.test.ts has it as a process).
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { exampleProject } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Diagnostics } from "../../src/diagnostics/index.js";
import { runCli } from "../../src/main/cli.js";
import {
  Friction,
  frictionReport,
  frictionText,
  knownCode,
  knownField,
  MAX_LOG,
} from "../../src/main/mcp/friction.js";
import { listTools, toolProblems } from "../../src/main/mcp/registry.js";
import type { ToolAnswer } from "../../src/main/mcp/run-tool.js";
import { serveMcp } from "../../src/main/mcp/server.js";
import type { Tool } from "../../src/main/mcp/tool.js";
import { VERSION } from "../../src/main/mcp/version.js";
import type { RenderHost } from "../../src/main/render-host.js";
import { coreSettings } from "../../src/shared/settings/core.js";
import { agentWordProblems } from "../agent-words.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const at = vi.hoisted(() => ({ profile: "" }));
vi.mock("electron", () => ({ app: { getPath: () => at.profile } }));
vi.mock("../../src/main/render-host.js", () => ({
  RenderHost: {},
  RenderBlockedError: class extends Error {},
  NothingToExportError: class extends Error {},
}));

const MARK = "Zqxmark";
let base: string;
let profile: string;
beforeEach(() => {
  base = realTempDir(`kinetic-friction-${MARK}-`);
  profile = at.profile = join(base, "profile");
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(base, { recursive: true, force: true });
});
const logs = () =>
  existsSync(profile) ? readdirSync(profile).filter((n) => n.startsWith("mcp-friction")) : [];
const log = () =>
  logs()
    .map((n) => readFileSync(join(profile, n), "utf8"))
    .join("");
const lines = () =>
  log()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
const toolNamed = (name: string) => listTools().find((t) => t.name === name) as Tool;

interface Answer {
  result?: {
    instructions?: string;
    tools?: { name: string }[];
    isError?: boolean;
    content?: { text: string }[];
    structuredContent?: Record<string, unknown>;
  };
}
/** Runs the server on `project` while `talk` does, then closes its input. */
async function serving(
  o: { dev?: boolean; project: string; renderHost?: () => Promise<RenderHost> },
  talk: (
    call: (name: string, args: unknown) => Promise<Answer>,
    list: () => Promise<Answer>,
  ) => unknown,
) {
  const input = new PassThrough();
  const was = Object.getOwnPropertyDescriptor(process, "stdin") as PropertyDescriptor;
  const { write } = process.stdout;
  const answers = new Map<number, (a: Answer) => void>();
  let text = "";
  Object.defineProperty(process, "stdin", { value: input, configurable: true });
  process.stdout.write = ((chunk: unknown, _: unknown, done?: () => void) => {
    const rows = (text + String(chunk)).split("\n");
    text = rows.pop() ?? "";
    for (const row of rows) {
      const message = JSON.parse(row);
      answers.get(message.id)?.(message);
    }
    done?.();
    return true;
  }) as typeof process.stdout.write;
  try {
    const ended = serveMcp({
      projects: [o.project],
      userDataDir: profile,
      settings: coreSettings([]),
      diagnostics: { log: () => {}, reportCrash: async () => undefined } as unknown as Diagnostics,
      renderHost: o.renderHost ?? (() => Promise.reject(new Error(`${MARK} no window`))),
      fonts: () => "",
      stopSignals: [],
      ...(o.dev === undefined ? {} : { dev: o.dev }),
    });
    let next = 1;
    const send = (message: object) =>
      input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    const ask = (method: string, params: object) =>
      new Promise<Answer>((resolve) => {
        answers.set(next, resolve);
        send({ id: next++, method, params });
      });
    const hello = await ask("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: `${MARK} client`, version: "1" },
    });
    send({ method: "notifications/initialized" });
    await talk(
      (name, args) => ask("tools/call", { name, arguments: args }),
      () => ask("tools/list", {}),
    );
    input.end();
    await ended;
    expect(agentWordProblems(hello.result?.instructions), "MCP instructions").toEqual([]);
    // the client may keep the handshake's to itself (#401)
    expect(hello.result?.instructions).toContain(`Kinetic ${VERSION}`);
  } finally {
    process.stdout.write = write;
    Object.defineProperty(process, "stdin", was);
  }
}

/** A project in which every name, text, path and file is a marker. */
function marked(): string {
  const dir = join(base, `${MARK} project`);
  mkdirSync(join(dir, "components"), { recursive: true });
  const doc = JSON.parse(JSON.stringify(exampleProject()));
  doc.assets = [{ id: `${MARK}.asset`, type: "image", path: `${MARK}/logo.png` }];
  for (const [i, track] of doc.tracks.entries()) {
    track.id = `${MARK}.track${i}`;
    track.name = `${MARK} name`;
    track.clips = track.clips.filter((c: { component?: string }) => c.component === "Text");
    for (const [n, clip] of track.clips.entries()) {
      clip.id = `${MARK}.clip${i}${n}`;
      clip.name = `${MARK} clip`;
      clip.props = { ...clip.props, text: `${MARK} text` };
    }
  }
  writeFileSync(join(dir, "project.json"), JSON.stringify(doc));
  return dir;
}

describe.skipIf(process.platform === "win32")("the server", () => {
  it("records nothing and offers no other tool without --dev", async () => {
    const project = marked();
    for (const dev of [undefined, false]) {
      await serving({ project, ...(dev === undefined ? {} : { dev }) }, async (call, list) => {
        const names = (await list()).result?.tools?.map((t) => t.name);
        expect(names).toEqual(listTools().map((t) => t.name));
        const found = (await call("find", {})).result;
        expect(found?.isError).toBeUndefined();
        expect(found?.structuredContent?.kinetic_version).toBe(VERSION);
        expect((await call("find", { nonsense: 1 })).result?.isError).toBe(true);
      });
      expect(logs()).toEqual([]);
    }
  });

  it("writes no word of the project or the agent, whatever the call, the refusal or the error", async () => {
    const project = marked();
    const failing = Object.assign(new Error(`${MARK} broke`), { name: `${MARK}.error` });
    const tried = new Map<string, number>();
    await serving(
      {
        dev: true,
        project,
        renderHost: async () =>
          ({
            inspect: () => Promise.reject(failing),
            renderFrame: () => Promise.reject(failing),
            strip: () => Promise.reject(failing),
            componentTable: () => null,
            exportMp4: () => Promise.reject(failing),
          }) as unknown as RenderHost,
      },
      async (call, list) => {
        const found = (await call("find", { response_format: "detailed" })).result;
        expect(JSON.stringify(found)).toContain(MARK);
        const read_id = found?.structuredContent?.read_id;
        const edit = (type: string, payload: object) => ({
          read_id,
          request_id: MARK,
          label: MARK,
          calls: [{ type, payload }],
        });
        const own: Record<string, object[]> = {
          find: [{ query: MARK }, { clip: MARK }, { track: MARK }, { cursor: MARK }],
          learn: [{ topic: `technique:${MARK}` }, { topic: `operation:${MARK}` }, { query: MARK }],
          check: [{}, { from_frame: 0, to_frame: 1 }, { from_frame: 9, to_frame: 1 }],
          look: [
            { frames: [0] },
            { frames: [99999] },
            { frames: [0], follow_clip: MARK },
            { frames: [0], follow_clip: `${MARK}.clip00` },
            { frames: [0], only_clips: [MARK] },
            { frames: [0], hide_clips: [`${MARK}.clip00`, MARK] },
            { frames: [0], before: MARK },
          ],
          export: [
            { out_file: `${MARK}.mp4` },
            { out_file: `${MARK}.mov` },
            { out_file: `../${MARK}/a.mp4` },
            { out_file: `${MARK}/a.mp4` },
          ],
          edit: [
            edit("moveClip", { clip: `${MARK}.clip00`, from: 5 }),
            edit("moveClip", { clip: MARK, from: 5 }),
            edit("moveClip", { [MARK]: 1 }),
            edit("setProp", { clip: `${MARK}.clip00`, key: MARK, value: MARK }),
            edit(MARK, {}),
            edit(`${MARK}.refused`, {}),
            { ...edit("moveClip", { clip: MARK }), read_id: MARK },
          ],
          import: [
            { files: [`${MARK}.png`], request_id: MARK },
            { files: [`${MARK}.png`, `../${MARK}/a.png`], request_id: MARK },
            { files: [`${MARK}\0`], request_id: MARK },
          ],
          list_settings: [{}, { query: MARK }, { setting_id: MARK }, { cursor: MARK }],
          set_setting: [
            { setting_id: MARK, value: MARK },
            { setting_id: "kinetic.output.runsKept", value: MARK },
            { setting_id: "kinetic.output.runsKept", value: { [MARK]: MARK } },
            { setting_id: "kinetic.output.runsKept", value: 5 },
            { setting_id: "kinetic.output.runsKept", value: 5, reset: true },
            { setting_id: "kinetic.editing.editorCommand", value: MARK },
          ],
        };
        for (const { name } of (await list()).result?.tools ?? []) {
          const calls = [
            ...(own[name] ?? []),
            { project: MARK },
            { project: `/${MARK}/${MARK}` },
            { [MARK]: MARK },
            { [`calls.0.${MARK}`]: 1 },
            { calls: [{ type: MARK, [MARK]: 1 }] },
          ];
          for (const args of calls) await call(name, args);
          tried.set(name, calls.length);
          if (name !== "report_friction") expect(own, `try ${name} too`).toHaveProperty(name);
        }
        // the SDK answers these itself: they never reach a tool, nor the log
        for (const args of [MARK, [MARK]]) await call("find", args);
        await call(MARK, {});
      },
    );
    const text = log();
    expect(text.toLowerCase()).not.toContain(MARK.toLowerCase());
    expect(JSON.stringify(await frictionReport(profile))).not.toContain(MARK);
    // every call is there, and the ways to go wrong that matter were gone
    for (const [tool, n] of tried)
      expect(lines().filter((l) => l.tool === tool).length, tool).toBe(
        tool === "report_friction" ? 0 : tool === "find" ? n + 1 : n,
      );
    const codes = new Set(lines().map((l) => l.refused));
    for (const code of [
      "tool.failed",
      "arguments.unknown",
      "project.notReachable",
      "learn.unknownTopic",
      "export.notMp4",
      "agentAccess.ask",
      "operation.unknown",
      "clip.notFound",
      "read.expired",
      "look.noClip",
      "setting.valueOrReset",
      "setting.askFirst",
    ])
      expect([...codes]).toContain(code);
    expect([...codes]).not.toContain("other");
  });

  it("counts a retry after a refusal, and the calls to the first success", async () => {
    await serving({ dev: true, project: marked() }, async (call) => {
      await call("find", { kind: 5, limt: 3 });
      await call("learn", {});
      await call("find", { kind: 5 });
      await call("find", {});
      await call("find", {});
    });
    const version = expect.any(String);
    const ms = expect.any(Number);
    const wrong = { version, tool: "find", ms, refused: "arguments.badValue", fields: ["kind"] };
    expect(lines()).toEqual([
      { ...wrong, refused: expect.stringMatching(/^arguments\./) },
      { version, tool: "learn", ms, first: 1 },
      { ...wrong, refused: expect.stringMatching(/^arguments\./), retry: true },
      { version, tool: "find", ms, retry: true, first: 3 },
      { version, tool: "find", ms },
    ]);
    const [{ tools } = { tools: [] }] = await frictionReport(profile);
    expect(tools[0]).toMatchObject({
      tool: "find",
      calls: 4,
      refused: 2,
      retries: 2,
      median_calls_to_success: 3,
    });
  });

  it("takes an agent's note in development mode, and only that text", async () => {
    await serving({ dev: true, project: marked() }, async (call, list) => {
      const names = (await list()).result?.tools?.map((t) => t.name);
      expect(names).toEqual([...listTools().map((t) => t.name), "report_friction"]);
      const note = "The range\u001b[31m\nsurprised‮ me.";
      const kept = await call("report_friction", { tool: "find", kind: "confusing", note });
      expect(kept.result?.structuredContent).toEqual({ kept: true });
      await call("report_friction", { kind: "missing", note: "Nothing renames a file." });
      for (const bad of [
        { tool: MARK, kind: "slow", note: "a" },
        { kind: MARK, note: "a" },
        { kind: "slow", note: "x".repeat(501) },
        { kind: "slow", note: " " },
        { kind: "slow", note: "a", [MARK]: 1 },
      ])
        expect((await call("report_friction", bad)).result?.isError).toBe(true);
    });
    const version = expect.any(String);
    expect(lines()).toEqual([
      { version, tool: "find", kind: "confusing", note: "The range [31m surprised me." },
      { version, kind: "missing", note: "Nothing renames a file." },
    ]);
  });
});

const ok = async (): Promise<ToolAnswer> => ({ content: [] });

describe("the log", () => {
  it("never takes more than its limit, and keeps the newest", async () => {
    const friction = new Friction(profile, "1.0.0");
    const report = friction.tool(["find"]);
    const size = () => logs().reduce((n, f) => n + statSync(join(profile, f)).size, 0);
    const note = (text: string) =>
      report.run({ tool: "find", kind: "slow", note: text } as never, {} as never);
    mkdirSync(profile);
    const row = `${JSON.stringify({ version: "0.9.0", tool: "look", kind: "slow", note: "old" })}\n`;
    const full = row.repeat(Math.floor(MAX_LOG / 2 / row.length));
    writeFileSync(join(profile, "mcp-friction.jsonl"), full);
    await note("\u{1F600}".repeat(250));
    expect(logs()).toHaveLength(2);
    expect(size()).toBeLessThanOrEqual(MAX_LOG);
    writeFileSync(join(profile, "mcp-friction.jsonl"), full.replaceAll("0.9.0", "1.0.0"));
    await note("new");
    expect(size()).toBeLessThanOrEqual(MAX_LOG);
    const versions = await frictionReport(profile);
    expect(versions.map((v) => v.version)).toEqual(["1.0.0"]);
    expect(versions[0]?.tools.find((t) => t.tool === "find")?.notes).toEqual([
      { kind: "slow", note: "new" },
    ]);
  });

  it("keeps the next entry after a line that was cut off", async () => {
    mkdirSync(profile);
    writeFileSync(join(profile, "mcp-friction.jsonl"), '{"version":"1.0.0","to');
    const note = { kind: "slow", note: "kept" };
    const report = new Friction(profile, "1.0.0").tool(["find"]);
    expect(await report.run(note as never, {} as never)).toEqual({ kept: true });
    const [only] = await frictionReport(profile);
    expect(only?.tools.flatMap((t) => t.notes)).toEqual([note]);
  });

  // a link to a file and a pipe need more rights on Windows, or aren't there
  it.skipIf(process.platform === "win32").each([
    ["a link", (at: string) => symlinkSync(join(base, "elsewhere"), at)],
    ["a pipe", (at: string) => execFileSync("mkfifo", [at])],
  ])("writes to nothing but a plain file: %s in its place", async (_, put) => {
    mkdirSync(profile);
    writeFileSync(join(base, "elsewhere"), "mine");
    put(join(profile, "mcp-friction.jsonl"));
    const run = new Friction(profile, "1.0.0")
      .tool(["find"])
      .run({ kind: "slow", note: "a" } as never, {} as never);
    expect(await run).toEqual({ kept: false });
    expect(readFileSync(join(base, "elsewhere"), "utf8")).toBe("mine");
  });

  it("stops no call when it can't be written", async () => {
    writeFileSync(profile, "a file");
    const friction = new Friction(profile, "1.0.0");
    expect(await friction.watch(toolNamed("find"), ok)).toEqual({ content: [] });
    await friction.settled();
    const note = { kind: "slow", note: "a" };
    expect(await friction.tool(["find"]).run(note as never, {} as never)).toEqual({ kept: false });
  });

  it("notes a call that ends in a question once it is answered", async () => {
    const friction = new Friction(profile, "1.0.0");
    const asks = { question: { text: MARK, action: "", expires: 0 }, state: MARK };
    await friction.watch(toolNamed("edit"), async () => ({ content: [], asks }));
    await friction.settled();
    expect(logs()).toEqual([]);
    await friction.watch(toolNamed("edit"), ok);
    await friction.settled();
    expect(lines()).toEqual([{ version: "1.0.0", tool: "edit", ms: expect.any(Number), first: 1 }]);
  });
});

describe("what a line may hold", () => {
  it("keeps only codes of Kinetic's own", () => {
    const edit = toolNamed("edit");
    for (const code of ["moveClip.badPayload", "project.write.busy", "read.expired"])
      expect(knownCode(code, edit)).toBe(code);
    for (const code of [
      MARK,
      `${MARK}.refused`,
      `moveClip.${MARK}`,
      "moveClip.refused.x",
      "toString",
    ])
      expect(knownCode(code, edit)).toBe("other");
  });

  it("holds neither a code nor an argument that isn't known, whoever gives it", async () => {
    const friction = new Friction(profile, "1.0.0");
    await friction.watch(toolNamed("edit"), async (onRefusal) => {
      onRefusal({ code: `${MARK}.refused`, fields: [MARK, `calls.0.payload.${MARK}`, "read_id"] });
      return { content: [], isError: true };
    });
    await friction.settled();
    expect(lines()).toEqual([
      {
        version: "1.0.0",
        tool: "edit",
        ms: expect.any(Number),
        refused: "other",
        fields: ["calls.payload", "read_id"],
      },
    ]);
  });

  it("knows every refusal in the source", () => {
    const root = fileURLToPath(new URL("../../../../", import.meta.url));
    const main = join(root, "apps/desktop/src/main");
    const [project, mcp] = [join(root, "packages/project/src"), join(main, "mcp")].map((dir) =>
      readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".ts"))
        .map((f) => join(dir, f)),
    ) as [string[], string[]];
    // and the files of main that the server imports
    const used = mcp.flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/ from "(\.[^"]+)\.js"/g)]
        .map((m) => join(dirname(file), `${m[1]}.ts`))
        .filter((f) => dirname(f) === main),
    );
    expect(used).toContain(join(main, "export-checks.ts"));
    const codes = [...new Set([...project, ...mcp, ...used])].flatMap((file) =>
      [
        ...readFileSync(file, "utf8").matchAll(
          /(?:\bcode(?::|\s*=)|\b(?:notFound|whole)\()\s*"([a-z]\w*(?:\.\w+)+)"/g,
        ),
      ].map((m) => m[1] as string),
    );
    expect(new Set(codes).size).toBeGreaterThan(60);
    const unknown = codes.filter((c) => knownCode(c, toolNamed("edit")) === "other");
    expect([...new Set(unknown)], "add them to CODES in friction.ts").toEqual([]);
  });

  it("keeps only arguments a tool declares", () => {
    const edit = toolNamed("edit");
    expect(knownField("read_id", edit)).toBe("read_id");
    expect(knownField("calls.12.type", edit)).toBe("calls.type");
    expect(knownField(`calls.0.payload.${MARK}`, edit)).toBe("calls.payload");
    expect(knownField(`calls.0.${MARK}`, edit)).toBe("calls");
    for (const made of [MARK, "", "constructor", "0"]) expect(knownField(made, edit)).toBe("");
  });

  it("the note's tool breaks no rule but the eval task, which can't run it", () => {
    const tool = new Friction(profile, "1.0.0").tool(listTools().map((t) => t.name));
    expect(agentWordProblems(tool.description), tool.name).toEqual([]);
    expect(toolProblems(tool)).toEqual([expect.stringContaining("no eval task")]);
  });
});

describe("the report", () => {
  it("is by version and tool, and leaves out what isn't a line of the log", async () => {
    mkdirSync(profile);
    const of = (version: string) => ({ version, tool: "edit", ms: 10 });
    const rows = [
      { ...of("0.38.0"), refused: "read.expired", fields: ["read_id"] },
      { ...of("0.39.0"), refused: "moveClip.badPayload", fields: ["calls.payload"] },
      { ...of("0.39.0"), ms: 30, retry: true, first: 2 },
      { ...of("0.39.0"), tool: "look", first: 1 },
      { version: "0.39.0", tool: "edit", kind: "confusing", note: "It asked twice.\u009b" },
      { version: "0.39.0", kind: "missing", note: "No rename." },
      { ...of("0.39.0"), text: MARK },
      { ...of(`${MARK} \u001b`) },
    ];
    const text = `${rows.map((r) => JSON.stringify(r)).join("\n")}\n{"cut`;
    writeFileSync(join(profile, "mcp-friction.jsonl"), text);
    const report = await frictionReport(profile);
    expect(frictionText(report)).toBe(
      [
        "Where agents stumbled over Kinetic's tools. The text in quotes is the agents' own: read it before you share this.",
        "",
        "Kinetic 0.39.0",
        "  edit: 2 calls, 1 refused (50%), 1 retry, worked at call 2, 30 ms",
        "    1 x moveClip.badPayload (calls.payload)",
        '    confusing: "It asked twice."',
        "  look: 1 call, 0 refused (0%), 0 retries, worked at call 1, 10 ms",
        "  no tool",
        '    missing: "No rename."',
        "",
        "Kinetic 0.38.0",
        "  edit: 1 call, 1 refused (100%), 0 retries, never worked, 10 ms",
        "    1 x read.expired (read_id)",
      ].join("\n"),
    );
  });

  const textOf = async (rows: object[]) => {
    mkdirSync(profile, { recursive: true });
    const text = rows.map((r) => JSON.stringify({ tool: "edit", ms: 10, ...r })).join("\n");
    writeFileSync(join(profile, "mcp-friction.jsonl"), text);
    return frictionText(await frictionReport(profile));
  };

  it("says a tool never worked only when every call was refused", async () => {
    const refused = { version: "1.0.0", refused: "read.expired" };
    expect(await textOf([refused, refused])).toContain("0 retries, never worked, 10 ms");
    // the line with its first success went with the older half of the log
    const text = await textOf([refused, { version: "1.0.0" }]);
    expect(text).toContain("edit: 2 calls, 1 refused (50%), 0 retries, 10 ms");
  });

  it("has the newest version first, wherever its lines are", async () => {
    const versions = ["0.9.0", "0.40.0", "0.10.0", "0.40.0-beta.10", "0.40.0-beta.9", "0.9.1"];
    const text = await textOf(versions.map((version) => ({ version })));
    expect([...text.matchAll(/^Kinetic (.*)$/gm)].map((m) => m[1])).toEqual([
      "0.40.0",
      "0.40.0-beta.10",
      "0.40.0-beta.9",
      "0.10.0",
      "0.9.1",
      "0.9.0",
    ]);
  });

  it("is what kinetic friction prints, and --dev stays in the setup block", async () => {
    let printed = "";
    vi.spyOn(process.stdout, "write").mockImplementation(((text: unknown, done?: unknown) => {
      printed += String(text);
      if (typeof done === "function") done();
      return true;
    }) as typeof process.stdout.write);
    const diag = { log: () => {}, reportCrash: async () => undefined } as unknown as Diagnostics;
    const run = async (...args: string[]) => {
      printed = "";
      expect(await runCli(args, diag), printed).toBe(0);
      return printed;
    };
    const friction = new Friction(profile, "1.0.0");
    await friction.watch(toolNamed("find"), ok);
    await friction.settled();
    expect(await run("friction")).toContain("  find: 1 call, 0 refused");
    expect(JSON.parse(await run("friction", "--json"))).toMatchObject({
      ok: true,
      versions: [{ version: "1.0.0", tools: [{ tool: "find", calls: 1 }] }],
    });
    const args = async (...more: string[]) =>
      JSON.parse(await run("mcp", base, "--config", ...more)).mcpServers.kinetic.args;
    expect((await args("--dev")).slice(-2)).toEqual([base, "--dev"]);
    expect(await args()).not.toContain("--dev");
    rmSync(join(profile, "mcp-friction.jsonl"));
    mkdirSync(join(profile, "mcp-friction.jsonl"));
    expect(await runCli(["friction", "--json"], diag)).toBe(1);
  });

  it("says so when nothing is recorded", async () => {
    expect(frictionText(await frictionReport(profile))).toContain("Nothing is recorded");
  });
});

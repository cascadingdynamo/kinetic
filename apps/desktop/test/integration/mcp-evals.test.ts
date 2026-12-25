/**
 * The evals' whole path without a model: Kinetic's own server, and the stand-in in the AI app's
 * place, making for each task the calls that should pass it.
 */
import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer, type Server } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { shownFrames } from "../../../../evals/mcp/cycling.js";
import { KNOWN_GOOD } from "../../../../evals/mcp/known-good.js";
import {
  type EvalTask,
  evalTaskNames,
  loadEvalTask,
  REPO,
} from "../../../../evals/mcp/load-task.js";
import { type App, CLAUDE, runTask, STAND_IN } from "../../../../evals/mcp/run.js";
import { scoreOf } from "../../../../evals/mcp/score.js";
import { listTools } from "../../src/main/mcp/registry.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { buildOnce } from "./electron-harness.js";

let base: string;
beforeAll(() => {
  buildOnce();
  base = realTempDir("kinetic-evals-");
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const tools = new Set(listTools().map((t) => t.name));
const playable = evalTaskNames().filter(
  (name) =>
    // its export is five minutes of video: `npm run eval:mcp -- --dry export-a-draft` plays it
    name !== "export-a-draft" && KNOWN_GOOD[name]?.calls.every(([tool]) => tools.has(tool)),
);

it.each(playable)("%s can be passed", async (name) => {
  // never the real app: it costs money
  expect(STAND_IN.command).not.toBe(CLAUDE.command);
  const task = await loadEvalTask(name);
  const { transcript, projectDir } = await runTask(STAND_IN, base, name, task, 1);
  // shortcut: diagnostic for a Windows-only failure of look (#570): what each call answered and
  // what the server logged as warn or error; remove once it is understood
  const logs = join(projectDir, "..", "diagnostics", "logs");
  const told = [
    ...transcript.calls.map(
      (c) =>
        `${c.tool}${c.refused ? " (refused)" : ""}, frames [${shownFrames(c.answer)}]: ${c.answer.slice(0, 400)}`,
    ),
    ...(existsSync(logs) ? readdirSync(logs) : []).flatMap((f) =>
      readFileSync(join(logs, f), "utf8")
        .split("\n")
        .filter((l) => /"level":"(warn|error)"/.test(l))
        .map((l) => l.slice(0, 400)),
    ),
  ].join("\n");
  expect(await scoreOf(name, task, transcript, projectDir), told).toMatchObject({
    faults: [],
    passed: true,
    cost_usd: 0.01,
  });
});

/**
 * Stands in for an app that goes wrong, or goes on working: it asks no model. It and the process it
 * starts each hold a connection to the test, so the test hears from them and hears them go.
 */
const FAKE = `
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { connect } from "node:net";
import { text } from "node:stream/consumers";
const [port, mode, ...args] = process.argv.slice(2);
const test = connect(Number(port), "127.0.0.1");
await new Promise((done) => test.once("connect", done));
// so that nothing outlives the tests
test.on("close", () => process.exit());
const note = (o) => test.write(JSON.stringify(o) + "\\n");
const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const init = (status, tools) => say({ type: "system", subtype: "init", model: "fake", tools, mcp_servers: [{ name: "kinetic", status }], plugins: [] });
const result = (usd) => say({ type: "result", subtype: "success", is_error: false, result: "x", num_turns: 1, total_cost_usd: usd, modelUsage: {} });
const OWN = ["mcp__kinetic__find"];
const find = (text, is_error) => {
  say({ type: "assistant", message: { content: [{ type: "tool_use", id: "1", name: OWN[0], input: {} }] } });
  say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "1", content: text, is_error }] } });
};
const ends = {
  mute: () => {},
  noinit: () => result(0.1),
  pending: () => { init("pending", []); result(0.1); },
  late: () => { init("pending", []); find("{}", false); result(0.1); },
  refused: () => { init("connected", OWN); find("Summer sale", true); result(0.1); },
  without: () => { init("connected", OWN); find("{}", false); result(0.1); },
  shown: () => { init("connected", OWN); find("Summer sale", false); result(0.1); },
};
const goesOn = {
  silent: () => {},
  talks: () => say({ type: "assistant", message: { content: [] } }),
  tools: () => init("connected", [...OWN, "Bash"]),
  works: () => init("connected", OWN),
  stubborn: () => init("connected", OWN),
  reads: () => { init("connected", OWN); find("Summer sale", false); },
};
if (mode === "child") {
  note({ is: "its child" });
  process.send("up");
} else {
  const request = await text(process.stdin);
  const config = JSON.parse(readFileSync(args[args.indexOf("--mcp-config") + 1], "utf8"));
  note({ is: "the app", args, env: process.env, cwd: process.cwd(), request, config });
  if (ends[mode]) {
    ends[mode]();
    test.end();
  } else {
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
      process.on(signal, () => {
        note({ signal });
        if (mode === "stubborn" || signal !== "SIGINT") return;
        result(0.07);
        test.end();
      });
    const child = spawn(process.execPath, [process.argv[1], port, "child"], { stdio: ["ignore", "inherit", "inherit", "ipc"] });
    child.once("message", () => goesOn[mode]());
  }
}
`;

// not on Windows: no paid run starts there (`whyNotHere`)
describe.skipIf(process.platform === "win32")("the app a run starts", () => {
  // long: only a test that shortens one waits for it, and one that should not need it fails
  const WAITS = { start: 600_000, run: 600_000, end: 300 };
  const servers: Server[] = [];
  afterAll(() => {
    for (const server of servers) server.close();
  });

  /** A fake app, and what the test hears of it. */
  async function fake(mode: string) {
    const file = join(base, "fake.mjs");
    writeFileSync(file, FAKE);
    const heard = new EventEmitter();
    const notes: Record<string, unknown>[] = [];
    const gone: Promise<unknown>[] = [];
    const server = createServer((socket) => {
      gone.push(once(socket, "close"));
      // ended by force
      socket.on("error", () => {});
      createInterface({ input: socket }).on("line", (line) => {
        const note = JSON.parse(line);
        notes.push(note);
        if (note.is) heard.emit(note.is);
      });
    });
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    const app: App = {
      command: process.execPath,
      args: [file, String(port), mode, ...CLAUDE.args],
    };
    const isUp = Promise.all([once(heard, "the app"), once(heard, "its child")]);
    /** Ends once it and what it started are gone; a test that waits in vain fails. */
    const isGone = async () => {
      await isUp;
      await Promise.all(gone);
    };
    return { app, notes, isUp, isGone };
  }
  const start = async (app: App, waits = {}, task?: Partial<EvalTask>) =>
    runTask(
      app,
      base,
      "keep-the-users-change",
      { ...(await loadEvalTask("keep-the-users-change")), ...task },
      0.4,
      { ...WAITS, ...waits },
    );

  it("gets its options, the budget and Kinetic's server, and no key or task name", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "secret");
    vi.stubEnv("KINETIC_EVAL_TASK", "secret");
    const { app, notes } = await fake("without");
    const { ended, projectDir } = await start(app);
    vi.unstubAllEnvs();
    expect(ended).toBeUndefined();
    const [{ args, env, cwd, request, config }] = notes as [
      {
        args: string[];
        env: Record<string, string>;
        cwd: string;
        request: string;
        config: { mcpServers: { kinetic: { env: Record<string, string> } } };
      },
    ];
    expect(args.slice(0, CLAUDE.args.length)).toEqual(CLAUDE.args);
    expect(args.slice(args.indexOf("--max-budget-usd"))).toEqual(["--max-budget-usd", "0.4"]);
    expect(JSON.stringify(env)).not.toContain("secret");
    expect(env).not.toHaveProperty("KINETIC_EVAL_TASK");
    expect(env.ENABLE_CLAUDEAI_MCP_SERVERS).toBe("false");
    const place = join(projectDir, "..");
    expect(cwd).toBe(join(place, "empty"));
    expect(readdirSync(cwd)).toEqual([]);
    expect(request).toContain("exclamation mark");
    expect(Object.keys(config.mcpServers)).toEqual(["kinetic"]);
    expect(config.mcpServers.kinetic.env.KINETIC_USER_DATA).toBe(join(place, "profile"));
  });

  it("finds the user's change in the project once a find showed what they change", async () => {
    for (const [mode, times] of [
      ["refused", 0],
      ["without", 0],
      ["shown", 1],
    ] as const) {
      const change = vi.fn();
      const { app } = await fake(mode);
      await start(app, {}, { meanwhile: { after: "Summer sale", change } });
      expect(change, mode).toHaveBeenCalledTimes(times);
    }
  });

  it("is ended when it doesn't say what it has, or has more than Kinetic's tools", async () => {
    for (const [mode, why] of [
      ["mute", "what it has"],
      ["noinit", "what it has"],
    ] as const)
      expect((await start((await fake(mode)).app)).ended, mode).toContain(why);
    for (const [mode, why] of [
      ["talks", "what it has"],
      ["tools", "Bash"],
    ] as const) {
      const { app, notes, isGone } = await fake(mode);
      expect((await start(app)).ended, mode).toContain(why);
      await isGone();
      // at once: it isn't asked first
      expect(notes.filter((n) => n.signal)).toEqual([]);
    }
    const { ended } = await start((await fake("silent")).app, { start: 300 });
    expect(ended).toContain("what it has");
  });

  it("may wait for Kinetic's server, but a run that never had it says nothing", async () => {
    expect((await start((await fake("late")).app)).ended).toBeUndefined();
    expect((await start((await fake("pending")).app)).ended).toContain("never got ready");
  });

  it("is ended when it takes too long", async () => {
    const { ended } = await start((await fake("works")).app, { run: 300 });
    expect(ended).toContain("it took more than");
  });

  it("is gone when the run breaks off", async () => {
    const { app, isGone } = await fake("reads");
    const change = () => {
      throw new Error("broken");
    };
    const breaking = start(app, {}, { meanwhile: { after: "Summer sale", change } });
    await expect(breaking).rejects.toThrow("broken");
    await isGone();
  });

  /** A runner of its own, to be ended as a user or the system ends it. */
  async function runner({ app, isUp }: Awaited<ReturnType<typeof fake>>) {
    const results = mkdtempSync(join(base, "results-"));
    const file = join(results, "runner.mts");
    const from = JSON.stringify(pathToFileURL(join(REPO, "evals/mcp/run.ts")).href);
    writeFileSync(
      file,
      `import { runEvals, runTask } from ${from};
process.stdin.once("data", () => { throw new Error("crash"); });
const about = { kinetic: "v1", effort: "", app: { name: "fake", version: "1" } };
await runEvals({
  names: ["find-a-clip", "find-a-clip"], limit: 5, each: () => 0.1, about, say: () => {},
  results: ${JSON.stringify(join(results, "saved"))},
  run: (name, task, budget) => runTask(${JSON.stringify(app)}, ${JSON.stringify(base)}, name, task, budget, ${JSON.stringify(WAITS)}),
});
process.exit();
`,
    );
    const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), file], {
      stdio: ["pipe", "ignore", "ignore"],
    });
    const closed = once(child, "close");
    await isUp;
    const saved = () => {
      const [name] = readdirSync(join(results, "saved"));
      return JSON.parse(readFileSync(join(results, "saved", name as string), "utf8"));
    };
    return { child, closed, saved };
  }

  it.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)(
    "is ended with the runner on %s, and its cost is saved",
    async (signal) => {
      const app = await fake("works");
      const { child, closed, saved } = await runner(app);
      child.kill(signal);
      await closed;
      await app.isGone();
      expect(saved()).toMatchObject({ cost_usd: 0.07, scores: [] });
      expect(saved().stopped).toContain(signal);
    },
  );

  it("is ended with the runner also when it doesn't listen", async () => {
    const app = await fake("stubborn");
    const { child, closed, saved } = await runner(app);
    child.kill("SIGTERM");
    await closed;
    await app.isGone();
    expect(saved().stopped).toContain("isn't known");
  });

  it("is ended when the runner crashes", async () => {
    const app = await fake("works");
    const { child, closed } = await runner(app);
    child.stdin.write("now\n");
    await closed;
    await app.isGone();
  });
});

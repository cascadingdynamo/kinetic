/**
 * Smoke-tests `kinetic mcp` of one installed package as an AI app uses it: takes the setup block
 * that `--config` prints, starts what it names with nothing but the few variables a client passes
 * on and the block's own, lists the tools, reads a project, changes it, closes the input. The
 * project is in a folder with spaces and letters beyond ASCII. Run by smoke.sh (the .deb, the
 * AppImage, the Mac app) and smoke-windows.ps1. Plain Node with no packages: a smoke job installs
 * none.
 *
 * Usage: node scripts/package/smoke-mcp.mjs <new work folder> <launcher> [launcher args...]
 *
 * KINETIC_USER_DATA or XDG_CONFIG_HOME must name a profile for this run. It knows two tools, find
 * and edit; others may come and go. SMOKE_MCP_END_MS and SMOKE_MCP_ALL_MS (tests only): how long
 * the server may take to end once its input is closed, and the whole check.
 *
 * Its limit: a process the server leaves behind is noticed only while it holds that output open. On
 * Windows, Electron's helper processes may not. One that was detached from it is not looked for.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [work, ...launcher] = process.argv.slice(2);
const FIXTURE = fileURLToPath(new URL("../../apps/desktop/test/fixtures/ok", import.meta.url));
const ANSWER_MS = 60_000;
const END_MS = Number(process.env.SMOKE_MCP_END_MS ?? 5_000);
/** Less than smoke.sh gives the whole run (180 s), so that this says where it hung. */
const ALL_MS = Number(process.env.SMOKE_MCP_ALL_MS ?? 150_000);
let step = "the start";

/** What the MCP SDK's client (2.5.0) passes on to a server, besides the block's own `env`. */
const PASSED_ON =
  process.platform === "win32"
    ? "APPDATA COMSPEC HOMEDRIVE HOMEPATH LOCALAPPDATA PATH PATHEXT PROCESSOR_ARCHITECTURE PROGRAMDATA PROGRAMFILES PROGRAMFILES(X86) PROGRAMW6432 SYSTEMDRIVE SYSTEMROOT TEMP USERNAME USERPROFILE WINDIR"
    : "HOME LOGNAME PATH SHELL TERM USER";
const clientEnv = Object.fromEntries(
  PASSED_ON.split(" ").flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]])),
);

class Failure extends Error {}
const fail = (why) => {
  throw new Failure(why);
};

/** A started program, what it wrote, and its end. */
function start(command, args, env, cwd = tmpdir()) {
  const child = spawn(command, args, { env, cwd, stdio: "pipe" });
  const p = { child, out: "", err: "", ended: undefined, heard: () => {} };
  child.stdin.on("error", () => {});
  child.stdout.setEncoding("utf8").on("data", (d) => {
    p.out += d;
    p.heard();
  });
  child.stderr.setEncoding("utf8").on("data", (d) => {
    p.err += d;
  });
  // "close", not "exit": the processes it started hold its output open until they are gone too
  p.closed = new Promise((done) => {
    const end = (how) => {
      p.ended = how;
      p.heard();
      done();
    };
    child.on("error", (e) => end(`could not start: ${e.message}`));
    child.on("close", (code, signal) => end(`exit ${code ?? signal}`));
  });
  started.push(p);
  return p;
}
const started = [];

/** Waits until `p` has ended; false when it takes longer than `ms`. */
async function endsWithin(p, ms) {
  let timer;
  const late = new Promise((done) => {
    timer = setTimeout(() => done(false), ms);
  });
  const inTime = await Promise.race([p.closed.then(() => true), late]);
  clearTimeout(timer);
  return inTime;
}

/** Every whole line on standard output so far; each must be a message of the protocol. */
function messages(p) {
  return p.out
    .split("\n")
    .slice(0, -1)
    .map((line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {}
      return message?.jsonrpc === "2.0" ? message : notProtocol(line);
    });
}
const notProtocol = (text) =>
  fail(`not the protocol on standard output: ${JSON.stringify(text.slice(0, 300))}`);

let next = 1;
async function request(p, method, params = {}) {
  const id = next++;
  step = params.name ?? method;
  p.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  const deadline = Date.now() + ANSWER_MS;
  for (;;) {
    const answer = messages(p).find((m) => m.id === id);
    if (answer) return answer.result ?? fail(`${method}: ${JSON.stringify(answer.error)}`);
    if (p.ended) fail(`the server ended (${p.ended}) before it answered ${method}`);
    const left = deadline - Date.now();
    if (left <= 0) fail(`no answer to ${method} within ${ANSWER_MS / 1000} s`);
    await new Promise((go) => {
      const timer = setTimeout(go, left);
      p.heard = () => {
        clearTimeout(timer);
        go();
      };
    });
  }
}

async function call(p, name, args) {
  const result = await request(p, "tools/call", { name, arguments: args });
  if (result.isError) fail(`${name} was refused: ${result.content?.[0]?.text}`);
  return result.structuredContent ?? {};
}

async function main() {
  if (!work || launcher.length === 0) fail("usage: smoke-mcp.mjs <new work folder> <launcher> ...");
  if (existsSync(work)) fail(`${work} is there already`);
  const { KINETIC_USER_DATA, XDG_CONFIG_HOME } = process.env;
  const profile = KINETIC_USER_DATA || XDG_CONFIG_HOME;
  if (!profile) fail("set KINETIC_USER_DATA or XDG_CONFIG_HOME: it needs a profile of its own");
  const project = join(work, "Ünï cödé 日本 proj");
  // not cpSync: in Node 22 its native code garbles such a name on Windows
  await cp(FIXTURE, project, { recursive: true });
  const size = () =>
    JSON.parse(readFileSync(join(project, "project.json"), "utf8")).tracks[0].clips[0].props.size;

  // 1. the setup block, as the user makes it (docs/guide/mcp.md): in the project's folder
  const [given, ...before] = launcher;
  const program = /[\\/]/.test(given) ? resolve(given) : given;
  step = "--config";
  const printed = start(program, [...before, "mcp", ".", "--config"], process.env, project);
  if (!(await endsWithin(printed, ANSWER_MS))) fail("--config didn't end");
  if (printed.ended !== "exit 0") fail(`--config: ${printed.ended}`);
  const block = JSON.parse(printed.out).mcpServers.kinetic;
  console.log(`setup block: ${JSON.stringify(block)}`);
  // else the server would read the settings of whoever runs this
  if (!Object.values(block.env ?? {}).includes(profile))
    fail("the setup block doesn't name the test's own profile");

  // 2. a whole session
  const server = start(block.command, block.args, { ...clientEnv, ...block.env });
  await request(server, "initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "smoke test", version: "1" },
  });
  server.child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const { tools } = await request(server, "tools/list");
  for (const name of ["find", "edit"])
    if (!tools.some((t) => t.name === name)) fail(`no ${name} tool in the list`);
  const { read_id } = await call(server, "find", { response_format: "detailed" });
  await call(server, "edit", {
    read_id,
    request_id: "smoke",
    calls: [{ type: "setProp", payload: { clip: "c1", path: ["props", "size"], value: 160 } }],
  });
  if (size() !== 160) fail(`project.json holds size ${size()}, not 160`);
  step = "the server's end";
  server.child.stdin.end();
  if (!(await endsWithin(server, END_MS)))
    fail(`still running ${END_MS / 1000} s after its input was closed`);
  if (server.ended !== "exit 0") fail(`the server exited ${server.ended.replace("exit ", "")}`);
  messages(server);
  const rest = server.out.slice(server.out.lastIndexOf("\n") + 1);
  if (rest) notProtocol(rest);
  console.log(`mcp: ${tools.length} tools, read and wrote a project, ended cleanly`);

  // 3. on Linux, a block made before a new login, which can name a screen that is gone
  if (process.platform !== "linux") return;
  step = "the start with an old setup block";
  const { WAYLAND_DISPLAY: _, ...left } = block.env;
  const old = start(block.command, block.args, {
    ...clientEnv,
    ...left,
    DISPLAY: ":4242",
    XAUTHORITY: join(work, "gone"),
  });
  old.child.stdin.end();
  if (!(await endsWithin(old, ANSWER_MS)))
    fail("with an old setup block it neither works nor ends");
  if (!old.err.includes("mcp <folder> --config"))
    fail("with an old setup block it doesn't say how to make a new setup block");
  messages(old);
  console.log("an old setup block: says how to make a new one");
}

function stop(e) {
  console.error(`mcp smoke FAIL: ${e instanceof Failure ? e.message : e.stack}`);
  for (const p of started) {
    if (p.err) console.error(`--- its standard error (last part):\n${p.err.slice(-4000)}`);
    p.child.kill("SIGKILL");
  }
  process.exit(1);
}

setTimeout(
  () => stop(new Failure(`not done after ${ALL_MS / 1000} s, waiting for ${step}`)),
  ALL_MS,
).unref();
main().catch(stop);

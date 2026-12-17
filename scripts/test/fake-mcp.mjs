/**
 * Stands in for an installed Kinetic in smoke-mcp.test.ts and package-smoke.test.ts:
 * `node fake-mcp.mjs mcp <folder> [--config]`. Its setup block carries FAKE_MODE on, which says
 * what is wrong with the server it starts; without one it behaves.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const [, project, config] = process.argv.slice(2);
const mode = process.env.FAKE_MODE ?? "";
const say = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...o })}\n`);

if (config) {
  const { KINETIC_USER_DATA, XDG_CONFIG_HOME, DISPLAY } = process.env;
  const profile = mode === "no profile" ? {} : { KINETIC_USER_DATA, XDG_CONFIG_HOME };
  const env = { ...profile, DISPLAY, FAKE_MODE: mode };
  const args = [fileURLToPath(import.meta.url), "mcp", resolve(project)];
  console.log(
    JSON.stringify({ mcpServers: { kinetic: { command: process.execPath, args, env } } }),
  );
} else if (process.env.DISPLAY === ":4242") {
  // an old setup block: the screen it names is gone
  console.error(mode === "quiet about the screen" ? "Missing X server" : "mcp <folder> --config");
  process.exit(1);
} else {
  if (mode === "never starts") process.exit(0);
  if (mode === "blank line first") process.stdout.write("\n");
  // a client passes on only a few variables: what else the server needs must be in the block
  if (process.env.ONLY_IN_THE_SHELL) throw new Error("started with the shell's own variables");
  const lines = createInterface({ input: process.stdin });
  const file = join(project, "project.json");
  lines.on("line", (line) => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    if (mode === "logs to stdout") console.log("starting the renderer");
    if (method === "initialize") say({ id, result: { serverInfo: { name: "kinetic" } } });
    else if (method === "tools/list") {
      const names = mode === "no edit tool" ? ["find"] : ["find", "edit", "a_new_one"];
      say({ id, result: { tools: names.map((name) => ({ name })) } });
    } else if (mode === "never answers find") return;
    else if (params.name === "find")
      say({ id, result: { content: [], structuredContent: { read_id: "r1" } } });
    else if (mode === "refuses the edit")
      say({ id, result: { isError: true, content: [{ type: "text", text: "blocked by x" }] } });
    else {
      const [{ payload }] = params.arguments.calls;
      const json = JSON.parse(readFileSync(file, "utf8"));
      if (params.arguments.read_id === "r1") json.tracks[0].clips[0].props.size = payload.value;
      if (mode !== "writes nothing") writeFileSync(file, JSON.stringify(json));
      say({ id, result: { content: [], structuredContent: { applied: 1 } } });
    }
  });
  lines.on("close", () => {
    if (mode === "half a line last") process.stdout.write('{"jsonrpc":"2.0"}');
    if (mode === "stays open") {
      console.error(`pid ${process.pid}.`);
      setInterval(() => {}, 1000);
    }
    if (mode === "ends with 3") process.exitCode = 3;
  });
}

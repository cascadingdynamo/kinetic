/**
 * Takes the AI app's place in a dry run: the same options, the same output, Kinetic's real server,
 * and no model. It makes the calls known-good.ts has for the task, or one `find`.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { setTimeout as wait } from "node:timers/promises";
import { KNOWN_GOOD } from "./known-good.js";

const { argv, env } = process;
const tell = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`);

async function main() {
  await text(process.stdin);
  const config = readFileSync(argv[argv.indexOf("--mcp-config") + 1] as string, "utf8");
  const { kinetic } = JSON.parse(config).mcpServers;
  const server = spawn(kinetic.command, kinetic.args, {
    env: { ...env, ...kinetic.env },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const answers = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
  const send = (message: object) =>
    server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  let last = 0;
  const ask = async (method: string, params: object) => {
    const id = ++last;
    send({ id, method, params });
    for (;;) {
      const { value, done } = await answers.next();
      if (done) throw new Error("Kinetic's server ended");
      const message = JSON.parse(value);
      if (message.id === id) return message.result ?? { tools: [], content: [], isError: true };
    }
  };
  await ask("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "stand-in", version: "1" },
  });
  send({ method: "notifications/initialized" });
  const { tools } = await ask("tools/list", {});
  tell({
    type: "system",
    subtype: "init",
    model: "none",
    tools: tools.map((t: { name: string }) => `mcp__kinetic__${t.name}`),
    mcp_servers: [{ name: "kinetic", status: "connected" }],
    plugins: [],
  });
  const { calls, answer } = KNOWN_GOOD[env.KINETIC_EVAL_TASK ?? ""] ?? {
    calls: [["find", {}] as const],
    answer: "A dry run.",
  };
  let read = "";
  let asset = "";
  for (const [i, [name, input]] of calls.entries()) {
    const args = JSON.parse(
      JSON.stringify(input).replaceAll("<read>", read).replaceAll("<asset>", asset),
    );
    const id = `call-${i}`;
    tell({
      type: "assistant",
      message: { content: [{ type: "tool_use", id, name: `mcp__kinetic__${name}`, input: args }] },
    });
    const { content, isError, structuredContent } = await ask("tools/call", {
      name,
      arguments: args,
    });
    read = structuredContent?.read_id ?? read;
    asset ||= structuredContent?.assets?.[0]?.id ?? "";
    tell({
      type: "user",
      message: {
        content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError === true }],
      },
    });
    // a model takes longer to answer: time for what the user changes meanwhile
    await wait(500);
  }
  tell({
    type: "result",
    subtype: "success",
    is_error: false,
    result: answer,
    num_turns: calls.length + 1,
    total_cost_usd: 0.01,
    modelUsage: {},
  });
  server.stdin.end();
}

if (argv.includes("--version")) console.log("0 (stand-in)");
else await main();

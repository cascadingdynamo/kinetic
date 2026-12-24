/**
 * Runs `kinetic mcp` as an AI app does: the process its setup block names (`--config`), started with
 * only the variables an MCP client passes on and those the block sets, spoken to in JSON lines. Its
 * tools are Kinetic's and the tests' own (mcp-driver.ts).
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { assertTestDisplay } from "./display-guard.js";
import { buildOnce, envWith, removeTestDir } from "./electron-harness.js";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIST = join(desktop, "dist");
export const DRIVER = join(DIST, "test-mcp-driver.cjs");
export const BRIDGE = join(DIST, "mcp-bridge.cjs");
export const electron = createRequire(import.meta.url)("electron") as unknown as string;

/** What the MCP SDK's client (2.5.0) passes on to a server, besides the block's own `env`. */
const PASSED_ON =
  process.platform === "win32"
    ? "APPDATA COMSPEC HOMEDRIVE HOMEPATH LOCALAPPDATA PATH PATHEXT PROCESSOR_ARCHITECTURE PROGRAMDATA PROGRAMFILES PROGRAMFILES(X86) PROGRAMW6432 SYSTEMDRIVE SYSTEMROOT TEMP USERNAME USERPROFILE WINDIR"
    : "HOME LOGNAME PATH SHELL TERM USER";
export const clientEnv = () =>
  Object.fromEntries(
    PASSED_ON.split(" ").flatMap((k) =>
      process.env[k] === undefined ? [] : [[k, process.env[k]]],
    ),
  ) as Record<string, string>;

interface Message {
  id?: number;
  /** Only in what the server asks of the client. */
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown> & {
    tools?: { name: string; inputSchema: unknown }[];
    content?: { text: string }[];
  };
  error?: { code: number; message: string };
}

/** A process spoken to in lines. */
export class Peer {
  readonly child: ChildProcess;
  stderr = "";
  out = Buffer.alloc(0);
  private next = 1;
  private over = false;
  private waiting: (() => void)[] = [];
  readonly closed: Promise<[number | null, NodeJS.Signals | null]>;

  constructor(command: string, args: string[], env: Record<string, string>) {
    assertTestDisplay();
    this.child = spawn(command, args, { env, stdio: ["pipe", "pipe", "pipe"] });
    this.closed = once(this.child, "close") as typeof this.closed;
    this.child.stdin?.on("error", () => {});
    const tell = () => {
      for (const go of this.waiting.splice(0)) go();
    };
    this.child.stderr?.on("data", (d: Buffer) => {
      this.stderr += d;
      tell();
    });
    this.child.stdout?.on("data", (d: Buffer) => {
      this.out = Buffer.concat([this.out, d]);
      tell();
    });
    this.child.on("close", () => {
      this.over = true;
      tell();
    });
    peers.push(this);
  }

  /** Every whole line on standard output: each must be JSON, or the test fails here. */
  lines(): Message[] {
    const text = this.out.toString("utf8");
    return text
      .split("\n")
      .slice(0, -1)
      .map((line) => {
        try {
          return JSON.parse(line) as Message;
        } catch {
          throw new Error(`not protocol on standard output: ${JSON.stringify(line.slice(0, 300))}`);
        }
      });
  }

  /** What it told of how far its calls are, in percent. */
  progress(): number[] {
    return this.lines().flatMap((m) =>
      m.method === "notifications/progress" ? [Number(m.params?.progress ?? -1)] : [],
    );
  }

  send(message: object): void {
    this.child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  /** Resolves with what `find` gives once it gives something, asked at each output. */
  async until<T>(find: () => T | undefined | false): Promise<T> {
    for (;;) {
      const found = find();
      if (found) return found;
      if (this.over) throw new Error(`it ended first:\n${this.stderr}`);
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
  }

  async request(method: string, params: object = {}): Promise<Message> {
    const id = this.next++;
    this.send({ id, method, params });
    return this.until(() => this.lines().find((m) => m.id === id && m.method === undefined));
  }

  async hello(
    protocolVersion = "2025-11-25",
    name = "test client",
    capabilities: object = {},
  ): Promise<Message> {
    const answer = await this.request("initialize", {
      protocolVersion,
      capabilities,
      clientInfo: { name, version: "1" },
    });
    this.send({ method: "notifications/initialized" });
    return answer;
  }

  call(name: string, args: unknown = {}): Promise<Message> {
    return this.request("tools/call", { name, arguments: args });
  }

  /** The read id of an agent that has seen the whole project. */
  async look(): Promise<string> {
    const found = await this.call("find", { response_format: "detailed" });
    const { read_id } = (found.result?.structuredContent ?? {}) as { read_id?: string };
    if (read_id === undefined) throw new Error(textOf(found));
    return read_id;
  }

  /** An edit that sets the clip's size. */
  resize(read_id: string, value: number, request_id = "resize"): Promise<Message> {
    const payload = { clip: "c1", path: ["props", "size"], value };
    return this.call("edit", { read_id, request_id, calls: [{ type: "setProp", payload }] });
  }

  /** Closes the input, as a client that is done does, and waits for the end. */
  async end(): Promise<number | null> {
    this.child.stdin?.end();
    return (await this.closed)[0];
  }
}

const peers: Peer[] = [];

/** One test's project (a copy, in a folder with a difficult name) and empty profile. */
export class Place {
  readonly base = realTempDir("kinetic mcp ü 'q' ");
  readonly project = join(this.base, "my project");
  readonly profile = join(this.base, "profile");

  constructor() {
    buildOnce();
    cpSync(join(desktop, "test", "fixtures", "ok"), this.project, { recursive: true });
    mkdirSync(this.profile);
  }

  /** This run's variables, on the test's own profile. */
  env(): Record<string, string> {
    return envWith(process.env, {
      KINETIC_USER_DATA: this.profile,
      KINETIC_DIAGNOSTICS_DIR: join(this.base, "diagnostics"),
    });
  }

  /** What `kinetic mcp --config` prints. */
  async setup(...others: string[]): Promise<Setup> {
    const printed = new Peer(
      electron,
      [DRIVER, "mcp", this.project, ...others, "--config"],
      this.env(),
    );
    const code = await printed.end();
    if (code !== 0) throw new Error(`--config ended with ${code}:\n${printed.stderr}`);
    return JSON.parse(printed.out.toString("utf8")).mcpServers.kinetic as Setup;
  }

  /** The server, as a client starts it from that: on Windows Electron may print a blank line first, which only its bridge drops. */
  async serve(...others: string[]): Promise<Peer> {
    const { command, args, env } = await this.setup(...others);
    return new Peer(command, args, {
      ...clientEnv(),
      ...env,
      KINETIC_DIAGNOSTICS_DIR: join(this.base, "diagnostics"),
    });
  }

  /** Sets the user's choices as Settings does. */
  settings(values: Record<string, string>): void {
    writeFileSync(join(this.profile, "settings.json"), JSON.stringify({ version: 2, values }));
  }

  /** The size in project.json: the server answers an edit once it is written. */
  size(): number {
    const json = JSON.parse(readFileSync(join(this.project, "project.json"), "utf8"));
    return json.tracks[0].clips[0].props.size;
  }

  /** Ends every process the test started, then removes its folders. */
  async remove(): Promise<void> {
    // a go-between's app is found by this test's folder in its command, also once the go-between is
    // gone; first, as one that hangs holds its output open. Windows ends it with its go-between.
    // The name's end, "'q' " and six random characters: without a UTF-8 locale the ü may not match.
    if (process.platform !== "win32") spawnSync("pkill", ["-KILL", "-f", this.base.slice(-10)]);
    for (const { child, closed } of peers.splice(0)) {
      child.kill("SIGKILL");
      await closed;
    }
    removeTestDir(this.base);
  }
}

export interface Setup {
  command: string;
  args: string[];
  env?: Record<string, string>;
}
export const textOf = (m: Message) => m.result?.content?.[0]?.text ?? "";

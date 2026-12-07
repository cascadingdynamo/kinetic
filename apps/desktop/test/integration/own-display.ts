/**
 * A private display for this test file's apps (`ownDisplay`), started with the first of them and
 * ended with the file's process.
 *
 * Why: test files run at once, and on one display they share its window manager. A window an app
 * shows (Settings, a pop-out) takes the system's focus when it is mapped, and when the driver
 * focuses it for input, so it takes it from another file's app: that app's window is blurred, a
 * menu in it closes by itself (Menu.tsx closes on its window's blur), and keys meant for it are
 * lost. Seen as Settings losing the focus ~95 ms after a menu opened, under load and in plain
 * runs (the focus log, KINETIC_TEST_FOCUS_LOG, showed another app's window gaining it). On a
 * display of its own, a file's app has the focus a user's one has on their desktop.
 *
 * The runner says how to make one (scripts/test-integration.mjs: `KINETIC_VDISPLAY_KIND`, kwin or
 * xvfb, with `_TOOL` and `_SIZE`); without it (the real display, Windows) every app keeps the
 * run's display. Apps within one file run one after another, so they share the file's display;
 * a second launch of one test (`launchSecond`) is on it too.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { createConnection } from "node:net";
import { join } from "node:path";

export type OwnDisplayPlan =
  | { kind: "kwin"; command: string; args: string[]; socket: string }
  | { kind: "xvfb"; command: string; args: string[] };

/** How to start this process's display, from the runner's marks; null for none. Pure. */
export function ownDisplayPlan(
  env: Record<string, string | undefined>,
  pid: number,
): OwnDisplayPlan | null {
  const command = env.KINETIC_VDISPLAY_TOOL;
  const size = /^(\d+)x(\d+)$/.exec(env.KINETIC_VDISPLAY_SIZE ?? "");
  if (!command || !size) return null;
  const [, w = "", h = ""] = size;
  if (env.KINETIC_VDISPLAY_KIND === "kwin") {
    if (!env.WAYLAND_DISPLAY) return null;
    // named after the run's socket, so the run's own files stay apart from it
    const socket = `${env.WAYLAND_DISPLAY}-${pid}`;
    return {
      kind: "kwin",
      command,
      args: ["--virtual", "--socket", socket, "--width", w, "--height", h],
      socket,
    };
  }
  if (env.KINETIC_VDISPLAY_KIND === "xvfb")
    return {
      kind: "xvfb",
      command,
      // -displayfd: the server picks a free display and names it on fd 3; -noreset as the
      // run's (XVFB_SERVER_ARGS): a reset drops an app that is mid-connect
      args: ["-displayfd", "3", "-screen", "0", `${w}x${h}x24`, "-noreset", "-nolisten", "tcp"],
    };
  return null;
}

/** The apps' env for the started display (`said`: what Xvfb wrote on fd 3). Pure. */
export function ownDisplayEnv(plan: OwnDisplayPlan, said: string): Record<string, string> {
  return plan.kind === "kwin" ? { WAYLAND_DISPLAY: plan.socket } : { DISPLAY: `:${said.trim()}` };
}

/**
 * The display's command, run so that it ends with this process however that ends (pure). vitest
 * ends a file's worker without running its exit handlers, so a display started bare outlived its
 * file until the whole run ended (~70 MB each; 28 seen at once, and the out-of-memory killer then
 * ended test apps). A small shell holds the read end of a pipe from this process (its stdin):
 * when this process is gone, by any means, the pipe closes, and the shell ends the display and
 * removes `files` (its socket and lock, "" for none). Its own exit follows the display's.
 */
export function tiedToOwner(
  command: string,
  args: string[],
  files: string,
): { command: string; args: string[] } {
  const script = [
    "files=$1; shift",
    // a job started with & reads /dev/null, so the tie is kept on fd 4 for the watcher
    "exec 4<&0",
    '"$@" </dev/null 4<&- & d=$!',
    // the watcher; a display that ends first leaves its cat to the tie's end: Node closes a
    // child's stdin as the child (this shell) exits, so the cat reads its end and goes
    '(cat <&4 >/dev/null; kill "$d" 2>/dev/null) & w=$!',
    "exec 4<&-",
    'wait "$d"',
    'kill "$w" 2>/dev/null',
    'if [ -n "$files" ]; then rm -f -- "$files" "$files.lock"; fi',
  ].join("\n");
  return { command: "sh", args: ["-c", script, "sh", files, command, ...args] };
}

/** How long the display may take to start before the launch fails (a hang bound). */
const START_MS = 10_000;
/** How much of what the display says while starting is kept for a failure's message. */
const ERR_KEEP = 4_000;

/**
 * Text kept up to `limit` characters, and none after `stop()` (review m5: a display's stderr was
 * kept whole for as long as its file ran). Pure.
 */
export function keptUpTo(limit: number): { add(s: string): void; stop(): void; text(): string } {
  let kept = "";
  let stopped = false;
  return {
    add(s) {
      if (!stopped && kept.length < limit) kept += s.slice(0, limit - kept.length);
    },
    stop() {
      stopped = true;
    },
    text: () => kept,
  };
}

const connects = (path: string) =>
  new Promise<boolean>((resolve) => {
    const c = createConnection(path);
    c.once("connect", () => {
      c.destroy();
      resolve(true);
    });
    c.once("error", () => resolve(false));
  });

async function start(): Promise<Record<string, string>> {
  const plan = ownDisplayPlan(process.env, process.pid);
  if (!plan) return {};
  const runtime = process.env.XDG_RUNTIME_DIR ?? "";
  const tied = tiedToOwner(
    plan.command,
    plan.args,
    plan.kind === "kwin" ? join(runtime, plan.socket) : "",
  );
  // stdin: the tie (never written, closed when this process ends); fd 3: Xvfb's display number
  const child: ChildProcess = spawn(tied.command, tied.args, {
    stdio: ["pipe", "ignore", "pipe", ...(plan.kind === "xvfb" ? (["pipe"] as const) : [])],
  });
  // what it says while starting, for the failure; no longer kept once it is up
  const said = keptUpTo(ERR_KEEP);
  const collect = (d: Buffer) => said.add(d.toString());
  child.stderr?.on("data", collect);
  const up = (env: Record<string, string>) => {
    said.stop();
    child.stderr?.off("data", collect);
    child.stderr?.resume();
    return env;
  };
  let gone = false;
  child.once("exit", () => {
    gone = true;
  });
  child.once("error", (e) => {
    said.add(String(e));
    gone = true;
  });
  // it goes with this file's process: the tie closes when the process ends (tiedToOwner)
  const failed = () =>
    new Error(`this test file's own display did not start: ${said.text().trim()}`);
  if (plan.kind === "xvfb") {
    const fd3 = child.stdio[3];
    if (!fd3) throw failed();
    const said = await new Promise<string>((resolve, reject) => {
      let out = "";
      // timing-budget: a hang bound for a server that never starts, not a speed claim
      const t = setTimeout(() => {
        // the server never said its display: end it (its tie) rather than leave it starting
        child.stdin?.end();
        reject(failed());
      }, START_MS);
      fd3.on("data", (d: Buffer) => {
        out += d.toString();
        if (out.includes("\n")) {
          clearTimeout(t);
          resolve(out);
        }
      });
      child.once("exit", () => {
        clearTimeout(t);
        reject(failed());
      });
    });
    return up(ownDisplayEnv(plan, said));
  }
  const path = join(runtime, plan.socket);
  const until = Date.now() + START_MS;
  // timing-budget: a hang bound for a compositor that never starts, not a speed claim
  while (Date.now() < until && !gone) {
    if (await connects(path)) return up(ownDisplayEnv(plan, ""));
    await new Promise((r) => setTimeout(r, 50)); // wait-loop
  }
  child.stdin?.end();
  throw failed();
}

let started: Promise<Record<string, string>> | undefined;

/** The env that puts an app on this file's own display (started once, on the first call); {}
    when the run has none to give. */
export function ownDisplay(): Promise<Record<string, string>> {
  started ??= start();
  return started;
}

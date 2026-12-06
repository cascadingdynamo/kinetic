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
import { rmSync } from "node:fs";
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

/** How long the display may take to start before the launch fails (a hang bound). */
const START_MS = 10_000;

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
  const child: ChildProcess = spawn(plan.command, plan.args, {
    stdio: ["ignore", "ignore", "pipe", ...(plan.kind === "xvfb" ? (["pipe"] as const) : [])],
  });
  let err = "";
  child.stderr?.on("data", (d: Buffer) => {
    err += d.toString();
  });
  let gone = false;
  child.once("exit", () => {
    gone = true;
  });
  child.once("error", (e) => {
    err += String(e);
    gone = true;
  });
  // it goes with this file's process (and with the run's process group if that is killed)
  process.once("exit", () => {
    child.kill("SIGKILL");
    if (plan.kind === "kwin")
      for (const f of [plan.socket, `${plan.socket}.lock`])
        rmSync(join(runtime, f), { force: true });
  });
  const failed = () => new Error(`this test file's own display did not start: ${err.trim()}`);
  if (plan.kind === "xvfb") {
    const fd3 = child.stdio[3];
    if (!fd3) throw failed();
    const said = await new Promise<string>((resolve, reject) => {
      let out = "";
      // timing-budget: a hang bound for a server that never starts, not a speed claim
      const t = setTimeout(() => reject(failed()), START_MS);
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
    return ownDisplayEnv(plan, said);
  }
  const path = join(runtime, plan.socket);
  const until = Date.now() + START_MS;
  // timing-budget: a hang bound for a compositor that never starts, not a speed claim
  while (Date.now() < until && !gone) {
    if (await connects(path)) return ownDisplayEnv(plan, "");
    await new Promise((r) => setTimeout(r, 50)); // wait-loop
  }
  child.kill("SIGKILL");
  throw failed();
}

let started: Promise<Record<string, string>> | undefined;

/** The env that puts an app on this file's own display (started once, on the first call); {}
    when the run has none to give. */
export function ownDisplay(): Promise<Record<string, string>> {
  started ??= start();
  return started;
}

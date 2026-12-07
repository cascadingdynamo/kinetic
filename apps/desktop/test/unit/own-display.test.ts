/**
 * Each integration test file's apps get a private display of their own (own-display.ts): test
 * apps of files running at once never share a window manager, so one app's window can't take
 * the system's focus from another's (a menu in Settings closing by itself, keys lost).
 */
import { type ChildProcess, spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  keptUpTo,
  ownDisplayEnv,
  ownDisplayPlan,
  tiedToOwner,
} from "../integration/own-display.js";

const KWIN = {
  KINETIC_VDISPLAY_KIND: "kwin",
  KINETIC_VDISPLAY_TOOL: "/usr/bin/kwin_wayland",
  KINETIC_VDISPLAY_SIZE: "2600x1700",
  WAYLAND_DISPLAY: "kinetic-test-10-abc",
};

describe("a test file's own display", () => {
  it("kwin: a virtual kwin on a socket named after the run's and this process", () => {
    expect(ownDisplayPlan(KWIN, 42)).toEqual({
      kind: "kwin",
      command: "/usr/bin/kwin_wayland",
      args: [
        "--virtual",
        "--socket",
        "kinetic-test-10-abc-42",
        "--width",
        "2600",
        "--height",
        "1700",
      ],
      socket: "kinetic-test-10-abc-42",
    });
  });

  it("xvfb: an Xvfb that names its display on fd 3, the size and the run's server options", () => {
    const plan = ownDisplayPlan(
      {
        KINETIC_VDISPLAY_KIND: "xvfb",
        KINETIC_VDISPLAY_TOOL: "/usr/bin/Xvfb",
        KINETIC_VDISPLAY_SIZE: "2600x1700",
      },
      42,
    );
    expect(plan).toEqual({
      kind: "xvfb",
      command: "/usr/bin/Xvfb",
      args: ["-displayfd", "3", "-screen", "0", "2600x1700x24", "-noreset", "-nolisten", "tcp"],
    });
  });

  it("none on a real display, on Windows, or when the run says nothing of one", () => {
    expect(ownDisplayPlan({}, 42)).toBeNull();
    expect(ownDisplayPlan({ ...KWIN, KINETIC_VDISPLAY_SIZE: "big" }, 42)).toBeNull();
    expect(ownDisplayPlan({ ...KWIN, KINETIC_VDISPLAY_KIND: "other" }, 42)).toBeNull();
    expect(ownDisplayPlan({ ...KWIN, WAYLAND_DISPLAY: undefined }, 42)).toBeNull();
  });

  it("the apps' env points at it", () => {
    const kwin = ownDisplayPlan(KWIN, 42);
    if (!kwin) throw new Error("no plan");
    expect(ownDisplayEnv(kwin, "")).toEqual({ WAYLAND_DISPLAY: "kinetic-test-10-abc-42" });
    const xvfb = ownDisplayPlan(
      { KINETIC_VDISPLAY_KIND: "xvfb", KINETIC_VDISPLAY_TOOL: "/x", KINETIC_VDISPLAY_SIZE: "1x1" },
      1,
    );
    if (!xvfb) throw new Error("no plan");
    expect(ownDisplayEnv(xvfb, "7\n")).toEqual({ DISPLAY: ":7" });
  });
});

describe("what the display says while starting (review m5)", () => {
  it("is kept up to a bound, and nothing more once it is stopped", () => {
    const said = keptUpTo(10);
    said.add("12345");
    said.add("67890abc");
    expect(said.text()).toBe("1234567890");
    const more = keptUpTo(100);
    more.add("starting\n");
    more.stop();
    more.add("a line a minute for as long as the file runs\n");
    expect(more.text()).toBe("starting\n");
  });
});

/**
 * The display ends with the test file's process however that ends: vitest ends its workers
 * without running their exit handlers, and a display left running held ~70 MB each until the
 * whole run ended (seen: 28 at once, and the out-of-memory killer ending test apps).
 */
describe.skipIf(process.platform === "win32")("the display is tied to its owner", () => {
  // a stand-in display: notes its pid, says it is up (on stdout), then runs until it is ended
  const fake = (dir: string) => [
    "sh",
    "-c",
    `echo $$ > ${join(dir, "pid")}; echo up; exec sleep 300`,
  ];
  const dirs: string[] = [];
  const tempDir = () => {
    const d = mkdtempSync(join(tmpdir(), "own-display-"));
    dirs.push(d);
    return d;
  };
  // a failed test's processes are ended too (a stand-in ends with its tie)
  const started: ChildProcess[] = [];
  afterEach(() => {
    for (const c of started.splice(0)) c.kill("SIGKILL");
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  /** Resolves when every process holding the child's stdout (the stand-in among them) is gone. */
  const allGone = (out: NodeJS.ReadableStream | null) =>
    new Promise<void>((resolve) => out?.on("close", () => resolve()));

  it("ends, and its socket files go, when the owner closes the tie", async () => {
    const dir = tempDir();
    const socket = join(dir, "socket");
    writeFileSync(socket, "");
    writeFileSync(`${socket}.lock`, "");
    const [command = "", ...args] = fake(dir);
    const tied = tiedToOwner(command, args, socket);
    const child = spawn(tied.command, tied.args, { stdio: ["pipe", "pipe", "ignore"] });
    started.push(child);
    const gone = allGone(child.stdout);
    await new Promise<void>((r) => child.stdout.once("data", () => r()));
    child.stdout.resume();
    // up, and kept up while the tie is open: the shell's own end of it must not be /dev/null
    const pid = Number(readFileSync(join(dir, "pid"), "utf8"));
    await new Promise((r) => setTimeout(r, 200)); // the time is the point: it stays up
    expect(() => process.kill(pid, 0), "still running while the tie is open").not.toThrow();
    child.stdin.end();
    await gone;
    expect(existsSync(socket)).toBe(false);
    expect(existsSync(`${socket}.lock`)).toBe(false);
  });

  /** The processes that hold `link` (a "pipe:[n]" fd link) open, from /proc. */
  const holders = (link: string) => {
    const pids: number[] = [];
    for (const pid of readdirSync("/proc").filter((x) => /^\d+$/.test(x))) {
      let fds: string[] = [];
      try {
        fds = readdirSync(`/proc/${pid}/fd`);
      } catch {
        continue; // gone, or not ours to read
      }
      for (const fd of fds) {
        try {
          if (readlinkSync(`/proc/${pid}/fd/${fd}`) === link) {
            pids.push(Number(pid));
            break;
          }
        } catch {}
      }
    }
    return pids;
  };

  it.skipIf(!existsSync("/proc/self/fd"))(
    "a display that ends by itself leaves no watcher holding the tie (review m5)",
    async () => {
      // up long enough for the watcher to be reading the tie, then it ends by itself
      const tied = tiedToOwner("sh", ["-c", "sleep 0.5; echo up"], "");
      const child = spawn(tied.command, tied.args, { stdio: ["pipe", "pipe", "ignore"] });
      started.push(child);
      const tie = readlinkSync(`/proc/${child.pid}/fd/0`);
      child.stdout.resume();
      await new Promise<void>((r) => child.once("exit", () => r()));
      // the shell is gone; nothing it started still reads the tie (review m5 asked after its cat)
      await vi.waitFor(() => expect(holders(tie)).toEqual([]), { timeout: 2_000 });
    },
  );

  it("ends when the owner is killed outright (no exit handler runs)", async () => {
    const dir = tempDir();
    const [command = "", ...args] = fake(dir);
    const tied = tiedToOwner(command, args, "");
    // an owner that starts the tied display and is then killed with SIGKILL
    const owner = spawn(
      process.execPath,
      [
        "-e",
        `const { spawn } = require("node:child_process");
         const t = ${JSON.stringify(tied)};
         const c = spawn(t.command, t.args, { stdio: ["pipe", "inherit", "ignore"] });
         setInterval(() => {}, 1000);`,
      ],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    started.push(owner);
    const gone = allGone(owner.stdout);
    // the stand-in says it is up on the stdout it shares with the owner
    await new Promise<void>((r) => owner.stdout.once("data", () => r()));
    owner.stdout.resume();
    owner.kill("SIGKILL");
    await gone;
    const pid = Number(readFileSync(join(dir, "pid"), "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
  });
});

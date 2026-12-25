/**
 * Test-only Electron main entry (bundled to dist/test-app-driver.cjs by `node build.mjs --driver`).
 * Starts the real window app off-screen and answers JSON commands over Node IPC, so tests
 * evaluate JS in the UI window, send real input events and capture its pixels.
 */
import "./no-dock.js";
import { appendFileSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import v8 from "node:v8";
import vm from "node:vm";
import {
  BrowserWindow,
  clipboard,
  app as electronApp,
  ipcMain,
  type KeyboardInputEvent,
  Menu,
  type MouseInputEvent,
  type MouseWheelInputEvent,
  type WebContents,
} from "electron";
import { APP_NAME } from "../../src/main/app-identity.js";
import { SHELL_MOUNTED_CHANNEL } from "../../src/main/smoke.js";
import { ProjectSnapshots } from "../../src/main/snapshots.js";
import { StateStore } from "../../src/main/state.js";
import { TEST_HIDDEN_WAIT_MS } from "../../src/main/store-flush.js";
import { UI_URL } from "../../src/main/ui-window.js";
import { startWindowApp } from "../../src/main/window-app.js";
import { BARRIER_INPUT, barrierIds } from "../../src/ui/test-hooks.js";
import { type AXNode, auditNames } from "../helpers/accessible-names.js";
import {
  appPids,
  endWithTestRun,
  gpuPid,
  reportDriverStart,
  tellGpuExits,
} from "../helpers/driver-start.js";
import type { EditCommand, NativeMenu } from "./app-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import { snapshotWaits, trackMainWork, trackSnapshots, workTracker } from "./main-settled.js";
import { giveOwnClipboard } from "./own-clipboard.js";
import { rendererLoss } from "./renderer-loss.js";

// A developer's clipboard is theirs: on a Mac of theirs the test app has one of its own.
if (process.platform === "darwin" && process.env.GITHUB_ACTIONS !== "true")
  giveOwnClipboard(clipboard, (each) =>
    electronApp.on("web-contents-created", (_e, wc) => each(wc)),
  );

/** The text menu's items a test runs (text-menu.ts): what their roles run in the field. */
type TextRole = "paste" | "copy" | "cut" | "selectAll" | "undo";

type AppInput = MouseInputEvent | MouseWheelInputEvent | KeyboardInputEvent;

type Cmd =
  | { id: number; cmd: "eval"; js: string }
  | { id: number; cmd: "input"; ev: AppInput }
  | { id: number; cmd: "barrier"; timeoutMs: number; framesMs?: number }
  | { id: number; cmd: "handled"; timeoutMs: number }
  | { id: number; cmd: "idle"; timeoutMs: number; since: number }
  | { id: number; cmd: "capture"; rect?: { x: number; y: number; width: number; height: number } }
  | { id: number; cmd: "folders" }
  | { id: number; cmd: "restarts" }
  | { id: number; cmd: "errors" }
  | { id: number; cmd: "title" }
  | { id: number; cmd: "closeWindow" }
  | { id: number; cmd: "windowShown" }
  | { id: number; cmd: "zoom" }
  | { id: number; cmd: "minimumSize" }
  | { id: number; cmd: "clipboard" }
  | { id: number; cmd: "clipboardPicture" }
  | { id: number; cmd: "editCommand"; what: EditCommand }
  | { id: number; cmd: "nativeMenu" }
  | { id: number; cmd: "toFront" }
  | { id: number; cmd: "menuBar"; choose?: string }
  | { id: number; cmd: "textMenus" }
  | { id: number; cmd: "textMenuRun"; role: TextRole }
  | { id: number; cmd: "textMenuClose" }
  | { id: number; cmd: "desktopName" }
  | { id: number; cmd: "slowIoMs" }
  | { id: number; cmd: "holdWrites"; on: boolean; file?: string }
  | { id: number; cmd: "launchArrives"; folder?: string }
  | { id: number; cmd: "endingNotes" }
  | { id: number; cmd: "releaseLibraryReads" }
  | { id: number; cmd: "snapshotCount" }
  | { id: number; cmd: "snapshotsTaken"; timeoutMs: number }
  | {
      id: number;
      cmd: "dragFiles";
      phase: "dragEnter" | "dragOver" | "drop" | "dragCancel";
      files: string[];
      at: { x: number; y: number };
    }
  | { id: number; cmd: "pickFiles"; files: string[] }
  | { id: number; cmd: "emulateViewport"; width: number; height: number }
  | { id: number; cmd: "resize"; width: number; height: number }
  | { id: number; cmd: "reducedMotion"; on: boolean }
  | { id: number; cmd: "axNode"; selector: string }
  | { id: number; cmd: "axNames" }
  | { id: number; cmd: "ime"; compose?: string; commit?: string }
  | { id: number; cmd: "crashRenderer" }
  | { id: number; cmd: "focusMain" }
  | { id: number; cmd: "rendererPid" }
  | { id: number; cmd: "gpuPid"; from?: "outside" }
  | { id: number; cmd: "frames" }
  | { id: number; cmd: "pace" }
  | { id: number; cmd: "reload"; timeoutMs: number }
  | { id: number; cmd: "windows" }
  | { id: number; cmd: "allWindows" }
  | { id: number; cmd: "mainThrottling" }
  | { id: number; cmd: "win"; key: string; op: WinOp }
  | { id: number; cmd: "quit"; how?: "cleanup" };

/** What a test does to one extra window (`a.win(key)`, app-harness.ts). */
type WinOp =
  | { op: "own"; js: string }
  | { op: "input"; ev: AppInput }
  | { op: "capture"; rect?: { x: number; y: number; width: number; height: number } }
  | { op: "title" }
  | { op: "close" }
  | { op: "destroy" }
  | { op: "bounds" }
  | { op: "setBounds"; bounds: { x: number; y: number; width: number; height: number } }
  | { op: "contentSize" }
  | { op: "setContentSize"; size: { width: number; height: number } }
  | { op: "focused" }
  | { op: "url" }
  | { op: "prefs" }
  | { op: "zoom" }
  | { op: "axNode"; selector: string }
  | { op: "axNames" }
  | { op: "ime"; compose?: string; commit?: string }
  | { op: "edit"; what: EditCommand };

const send = (m: unknown) => process.send?.(m);
endWithTestRun();
reportDriverStart(send);
tellGpuExits(send);
/** The commands that act on the page the test built (refused once it is gone: see outsideLoss). */
const PAGE_STEPS = new Set<Cmd["cmd"]>([
  "eval",
  "barrier",
  "handled",
  "capture",
  "dragFiles",
  "reducedMotion",
  "axNode",
  "axNames",
  "ime",
  "reload",
]);
/** Available memory now, in MB (Linux; null elsewhere or unreadable). */
const availableMb = (): number | null => {
  try {
    const kb = /^MemAvailable:\s+(\d+) kB/m.exec(readFileSync("/proc/meminfo", "utf8"))?.[1];
    return kb ? Math.round(Number(kb) / 1024) : null;
  } catch {
    return null;
  }
};
/**
 * Notes a renderer loss the test did not cause for the integration runner's summary (one JSON
 * line in KINETIC_RENDERER_LOSSES, which the runner sets; #217). Never fails the step itself.
 */
const noteLoss = (reason: string, exitCode: number): void => {
  const file = process.env.KINETIC_RENDERER_LOSSES;
  if (!file) return;
  try {
    appendFileSync(
      file,
      `${JSON.stringify({ file: process.env.KINETIC_TEST_FILE || undefined, reason, exitCode, availableMb: availableMb() })}\n`,
    );
  } catch {}
};
/** How long `win(key).setBounds` waits for the window manager to give the size asked for, and
    how often it asks again meanwhile. */
const SET_BOUNDS_WAIT_MS = 5000;
const SET_BOUNDS_AGAIN_MS = 250;
/**
 * Resizes a window (`ask`) until `read` gives the size wanted, then returns what it reads. A
 * window manager applies a move or resize after the call returns, and a new window's late first
 * configure (Wayland, kwin under load) can put its opening size back; Electron says nothing when
 * it is done. So the size is asked for again, as a user would, until the window holds it: the
 * page then reads its new size and the move's save is due. A manager that gives another size:
 * what it gave, after SET_BOUNDS_WAIT_MS.
 */
async function resizedTo<B extends { width: number; height: number }>(
  read: () => B,
  ask: () => void,
  want: { width: number; height: number },
): Promise<B> {
  const until = Date.now() + SET_BOUNDS_WAIT_MS;
  let asked = 0;
  for (;;) {
    const b = read();
    if (b.width === want.width && b.height === want.height) return b;
    // timing-budget: a hang bound for a window manager that resizes otherwise, not a speed claim
    if (Date.now() > until) return b;
    // timing-budget: how often to ask again, not a speed claim
    if (Date.now() >= asked + SET_BOUNDS_AGAIN_MS) {
      ask();
      asked = Date.now();
    }
    await new Promise((r) => setTimeout(r, 10)); // wait-loop
  }
}
/** Attaches the DevTools protocol to the window's page once, for the commands that use it. */
const attachDebugger = (wc: Electron.WebContents) => {
  if (!wc.debugger.isAttached()) wc.debugger.attach("1.3");
};
/**
 * An input method's composition, as an IME (or a dictation tool typing through one) sends it to
 * the focused element of `wc`: `compose` updates the open composition's text, `commit` ends it
 * with that text.
 */
async function imeStep(wc: Electron.WebContents, c: { compose?: string; commit?: string }) {
  attachDebugger(wc);
  if (c.compose !== undefined)
    await wc.debugger.sendCommand("Input.imeSetComposition", {
      text: c.compose,
      selectionStart: c.compose.length,
      selectionEnd: c.compose.length,
    });
  if (c.commit !== undefined) await wc.debugger.sendCommand("Input.insertText", { text: c.commit });
  return { ok: true };
}
/**
 * The element at `selector` as the accessibility tree of `wc` has it (Chromium's own, through the
 * DevTools protocol): ignored, and why (an inert subtree behind a modal dialog, say), and its name.
 */
async function axNodeOf(wc: Electron.WebContents, selector: string) {
  attachDebugger(wc);
  const doc = (await wc.debugger.sendCommand("DOM.getDocument", { depth: 0 })) as {
    root: { nodeId: number };
  };
  const { nodeId } = (await wc.debugger.sendCommand("DOM.querySelector", {
    nodeId: doc.root.nodeId,
    selector,
  })) as { nodeId: number };
  if (!nodeId) return null;
  const { nodes } = (await wc.debugger.sendCommand("Accessibility.getPartialAXTree", {
    nodeId,
    fetchRelatives: false,
  })) as {
    nodes: {
      ignored: boolean;
      ignoredReasons?: { name: string }[];
      name?: { value?: unknown };
    }[];
  };
  const n = nodes[0];
  return n
    ? {
        ignored: n.ignored,
        reasons: (n.ignoredReasons ?? []).map((r) => r.name),
        name: n.name?.value ?? null,
      }
    : null;
}
/** Keep large trees in the driver. Only names and findings travel over test IPC. */
async function axNamesOf(wc: WebContents) {
  attachDebugger(wc);
  const { nodes } = (await wc.debugger.sendCommand("Accessibility.getFullAXTree")) as {
    nodes: AXNode[];
  };
  return auditNames(nodes);
}
const errInfo = (e: unknown) =>
  e instanceof Error
    ? { name: e.name, message: e.message }
    : { name: "unknown", message: String(e) };

const size = JSON.parse(process.env.KINETIC_WINDOW_SIZE ?? '{"width":1280,"height":800}') as {
  width: number;
  height: number;
};
const userDataDir = process.env.KINETIC_USER_DATA;
// macOS's own menu items and the About panel take the app's name, as start.ts sets it (the profile
// is the harness's own all the same)
if (process.platform === "darwin") electronApp.setName(APP_NAME);
const folder = process.env.KINETIC_FOLDER;
// Test-only: hand the launch folder over this much later, as a slow first open (the project's
// first bundle) would, so the harness's launch wait can be tested against a slow open.
const openDelayMs = Number(process.env.KINETIC_TEST_OPEN_DELAY_MS ?? 0);
const delayOpen = !!folder && openDelayMs > 0;

const folders: string[] = [];

/** `holdWrites`: while set, each settings file write (or only those of `file`; "snapshots" holds
    the snapshots' files instead, "imports" an import's copies) waits at this gate, as on a stalled disk. */
let writesHeld: { released: Promise<void>; release: () => void; file?: string } | undefined;

/**
 * "Restart now" in place of a real relaunch, which the test would lose: each step as it ran, and,
 * at the relaunch, what the files the next run reads held then (so a test sees the save came
 * first).
 */
const restarts: {
  step: "relaunch" | "exit";
  plan?: unknown;
  code?: number;
  files?: Record<string, unknown>;
}[] = [];
const readSaved = (name: string): unknown => readJson(join(userDataDir ?? "", name));
const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    return { unreadable: String(e) };
  }
};

/**
 * Every native popup menu the app opened (the text field's, text-menu.ts), in order: each item's
 * role (or label) and whether it is enabled. Recorded, never shown: a native menu would hold the
 * test until it closes, and synthetic input never reaches it.
 */
const textMenus: { role: string; enabled: boolean }[][] = [];
/** Closes the recorded menu that is "open" (its popup callback), as dismissing it does. */
let closeTextMenu: (() => void) | undefined;
Menu.prototype.popup = function (this: Menu, opts?: { callback?: () => void }) {
  closeTextMenu = opts?.callback;
  textMenus.push(
    this.items
      .filter((i) => i.type !== "separator")
      .map((i) => ({ role: i.role ?? i.label, enabled: i.enabled })),
  );
};

/**
 * The shell has mounted (its key handler and commands are live) this many times: once per page
 * load. The page renders only after its settings load, so did-finish-load comes before the
 * shell can take input; the driver says ready (and a reload ends) only after the mount. Listened
 * for before the app starts, so the first one can't be missed.
 */
let mounts = 0;
const mountWaiters = new Set<() => void>();
// Test of the harness only: ignore the mount signal, so the launch is reported as never mounted
// after this many ms (app-harness's `ignoreMountMs`).
const ignoreMountMs = Number(process.env.KINETIC_TEST_IGNORE_MOUNT_MS ?? 0);
ipcMain.on(SHELL_MOUNTED_CHANNEL, () => {
  if (ignoreMountMs > 0) return;
  mounts++;
  for (const w of [...mountWaiters]) w();
});
/** How long after the page has loaded the driver waits for the shell to mount. */
const NEVER_MOUNTED_MS = ignoreMountMs > 0 ? ignoreMountMs : 25_000;
/** How long the never-mounted report waits for the page to answer its probe. */
const PROBE_WAIT_MS = 2000;

/** "finished" or "failed", how the UI page's load ended (the window app's start resolves on either). */
let loadState = "unknown";

/**
 * What the UI page did on its way to the mount, for the never-mounted report: a load that failed,
 * a page process that died, console errors (an exception that stopped ui.js lands here). Kept
 * from the first web contents on, so nothing before the window app's start is missed.
 */
const pageEvents: string[] = [];
const notePage = (line: string) => {
  if (pageEvents.length < 20) pageEvents.push(line.slice(0, 500));
};
// Off-screen frames (#260): an off-screen page paints its frames into this process as images, and
// V8 does not count an image's pixels as memory, so dead frames stay until a collection comes
// for some other reason: up to a gigabyte at about 40 frames a second. So the driver counts the
// frames' bytes and collects once every FRAME_COLLECT_BYTES of them (a few ms on main's small
// heap). Measured on app-drag: the main process's peak went from 1066 MB to about 320 MB.
const FRAME_COLLECT_BYTES = 128 * 1024 * 1024;
v8.setFlagsFromString("--expose-gc");
const collect = vm.runInNewContext("gc") as () => void;
let framesPainted = 0;
let paintedBytes = 0;
let frameBytes = 0;
let peakMainMb = 0;
electronApp.on("web-contents-created", (_e, wc) => {
  if (!wc.isOffscreen()) return;
  wc.on("paint", (_ev, _dirty, image) => {
    framesPainted++;
    paintedAt?.push(performance.now());
    const { width, height } = image.getSize();
    paintedBytes += width * height * 4;
    frameBytes += width * height * 4;
    if (frameBytes >= FRAME_COLLECT_BYTES) {
      frameBytes = 0;
      collect();
    }
    peakMainMb = Math.max(peakMainMb, Math.round(process.memoryUsage.rss() / 1048576));
  });
});
electronApp.on("web-contents-created", (_e, wc) => {
  // the UI window's page only (the render host's page loads too)
  const ui = () => wc.getURL().startsWith(UI_URL);
  wc.on("did-finish-load", () => {
    if (ui()) loadState = "finished";
  });
  wc.on("did-fail-load", (_ev, code, desc, url, isMainFrame) => {
    if (!isMainFrame) return;
    notePage(`load failed: ${code} ${desc} (${url})`);
    if (url.startsWith(UI_URL)) loadState = "failed";
  });
  wc.on("render-process-gone", (_ev, d) => notePage(`page process gone: ${d.reason}`));
  wc.on("preload-error", (_ev, _path, err) => notePage(`preload failed: ${err.message}`));
  wc.on("console-message", (e) => {
    if (e.level === "error") notePage(`console error: ${e.message}`);
  });
});

/**
 * The page's own answer to "how far did you get" (or that it did not answer in PROBE_WAIT_MS,
 * a stalled page process), what it reported on the way, and which processes ran and how busy
 * they were: enough to tell a page that threw, a load that failed, a stalled renderer and an
 * idle app apart from the report alone.
 */
const mountReport = {
  send(wc: WebContents, report: (why: string) => void): void {
    let done = false;
    // an object's method: the timer below calls it as a member (work, for the no-sleep scan)
    const probe = {
      finish(page: string) {
        if (done) return;
        done = true;
        const procs = electronApp
          .getAppMetrics()
          .map((m) => `${m.type}:${m.pid} cpu ${m.cpu.percentCPUUsage.toFixed(1)}%`)
          .join(", ");
        const events = pageEvents.length > 0 ? pageEvents.join(" | ") : "none";
        report(
          `${page}; load: ${loadState}; page events: ${events}; processes: ${procs}; ${Math.round(process.uptime() * 1000)} ms after start`,
        );
      },
    };
    // the probe's own bound: a page that does not answer is itself the finding (work, not a sleep)
    const late = setTimeout(
      () => probe.finish(`page: no answer in ${PROBE_WAIT_MS} ms`),
      PROBE_WAIT_MS,
    );
    wc.executeJavaScript(
      `JSON.stringify({ readyState: document.readyState, bridge: typeof window.kinetic === "object", shell: !!document.getElementById("root")?.firstElementChild, uptimeMs: Math.round(performance.now()) })`,
    ).then(
      (answer: unknown) => {
        clearTimeout(late);
        probe.finish(`page: ${String(answer)}`);
      },
      (e: unknown) => {
        clearTimeout(late);
        probe.finish(`page: probe failed (${e instanceof Error ? e.message : String(e)})`);
      },
    );
  },
};

/**
 * Resolves once more than `seen` mounts have happened. Unbounded here: the harness gives up on a
 * launch that never says ready ("driver did not start", 30 s), and a reload runs in pageBound.
 */
const mountedAfter = (seen: number) =>
  new Promise<void>((resolve) => {
    const check = () => {
      if (mounts <= seen) return;
      mountWaiters.delete(check);
      resolve();
    };
    mountWaiters.add(check);
    check();
  });

/** How late main's event loop runs, and when each frame was painted (ms); both only from the first
    `pace` on. */
const mainLag = monitorEventLoopDelay({ resolution: 5 });
let paintedAt: number[] | undefined;

// Main's work in progress, for the harness's whenSettled(): counted from before the app starts.
const mainWork = workTracker();
trackMainWork(mainWork, ipcMain, StateStore);
// The project snapshots, apart: whenSettled() does not wait for them (snapshotsTaken() does).
const snapshotWork = workTracker();
trackSnapshots(snapshotWork, ProjectSnapshots);
const letGoOfSnapshots = snapshotWaits(ProjectSnapshots);

/** The Mac's menu bar as the app drew it (main/app-menu.ts): the commands' items, without macOS's
    own (roles). `choose`: picks that command's item first, as a click in its open menu does. */
function menuBar(choose?: string): NativeMenu[] {
  const menu = Menu.getApplicationMenu();
  if (choose !== undefined) {
    const item = menu?.getMenuItemById(choose);
    if (!menu || !item?.enabled || !item.visible)
      throw new Error(`menuBar: can't choose ${choose}`);
    menu.emit("menu-will-show");
    item.click();
    menu.emit("menu-will-close");
  }
  return (menu?.items ?? []).map((m) => ({
    title: m.label.replaceAll("&&", "&"),
    items: (m.submenu?.items ?? [])
      .filter((i) => i.id && !i.role && i.type !== "separator")
      .map((i) => ({
        id: i.id,
        label: i.label.replaceAll("&&", "&"),
        off: !i.enabled,
        ...(i.type === "checkbox" ? { checked: i.checked } : {}),
      })),
  }));
}

// Test-only: reads of the safe zones library answer later, as a slow disk would. A list of ms:
// the first read waits the first value, each later read the next, the last value repeats (the
// chooser's first open must still show the user's sets while the launch's read is out). "hold"
// in place of a number: that read waits until the test lets it go (`releaseLibraryReads`), so
// "while the launch's read is still out" never races how long the launch took.
// Installed after trackMainWork, so it wraps outermost: the delay counts as main's work, and
// whenSettled() waits it out.
const libraryDelays = (process.env.KINETIC_TEST_LIBRARY_DELAY_MS ?? "")
  .split(",")
  .filter((v) => v !== "")
  .map((v) => (v === "hold" ? "hold" : Number(v)));
let libraryReleased = false;
let releaseLibrary: () => void = () => {};
const libraryHeld = new Promise<void>((r) => {
  releaseLibrary = () => {
    libraryReleased = true;
    r();
  };
});
if (libraryDelays.length > 0) {
  let reads = 0;
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) =>
    handle(
      channel,
      channel !== "library:safeZones"
        ? listener
        : async (...args) => {
            const ms = libraryDelays[Math.min(reads++, libraryDelays.length - 1)] ?? 0;
            if (ms === "hold") {
              if (!libraryReleased) await libraryHeld;
            } else {
              await new Promise((r) => setTimeout(r, ms));
            }
            return await listener(...args);
          },
    );
}

startWindowApp({
  onFolder: (f) => folders.push(f),
  // KINETIC_WINDOW_MODE=hidden: a hidden normal window (GPU canvas, as the render host's), for
  // pixel comparisons with export; it gets no animation frames or input, unlike off-screen.
  ...(process.env.KINETIC_WINDOW_MODE === "hidden" ? { hidden: true } : { offscreen: true }),
  // On a private display (the runner's kwin or Xvfb) or GitHub's Windows or macOS runner, extra windows
  // are real windows: an off-screen extra window has no size in Electron 45 (no layout, input or
  // pixels). Anywhere else they stay off-screen, so nothing appears on anyone's screen.
  ...(realExtraWindows() ? { realExtraWindows: true } : {}),
  size,
  testHooks: process.env.KINETIC_TEST_HOOKS !== "0",
  ...(userDataDir ? { userDataDir } : {}),
  ...(folder && !delayOpen ? { folder } : {}),
  // a test's quit ends before the runner's timeouts (the harness's hang guards count on it)
  hiddenWaitBaseMs: TEST_HIDDEN_WAIT_MS,
  // the stores' file writes wait at a gate while held (`holdWrites`), so a test holds one at quit
  ioSeam: (io) => ({
    ...io,
    writeFile: async (path, data) => {
      // a store writes a temporary file beside its own (`<name>.<pid>.<n>.tmp`), then renames it
      const held = writesHeld;
      if (held && (held.file === undefined || basename(path).startsWith(`${held.file}.`)))
        await held.released;
      return await io.writeFile(path, data);
    },
    writeNew: async (path, data) => {
      if (writesHeld?.file === "snapshots" && path.includes(".partial-")) await writesHeld.released;
      return await io.writeNew(path, data);
    },
    open: async (path, how) => {
      if (writesHeld?.file === "imports" && how === "new") await writesHeld.released;
      return await io.open(path, how);
    },
  }),
  restartSeam: {
    relaunch: (plan) =>
      restarts.push({
        step: "relaunch",
        plan,
        files: (() => {
          const state = readSaved("state.json") as { lastProject?: unknown };
          const open = typeof state.lastProject === "string" ? state.lastProject : undefined;
          return {
            settings: readSaved("settings.json"),
            state,
            // the project to reopen, as it is on disk at the relaunch
            ...(open ? { project: readJson(join(open, "project.json")) } : {}),
          };
        })(),
      }),
    exit: (code) => restarts.push({ step: "exit", code }),
  },
  // the driver's own setting (from the harness), honoured by the app only with the test hooks
  ...(process.env.KINETIC_TEST_LOCALES_DIR
    ? { localesDir: process.env.KINETIC_TEST_LOCALES_DIR }
    : {}),
  ...(process.env.KINETIC_TEST_SETTINGS_FILE
    ? { settingsFile: process.env.KINETIC_TEST_SETTINGS_FILE }
    : {}),
}).then((app) => {
  if (delayOpen) {
    // the path a later launch's folder takes (the first instance's second-instance event)
    setTimeout(
      () => electronApp.emit("second-instance", {}, [], process.cwd(), { folder }),
      openDelayMs,
    );
  }
  const wc = app.window.webContents;
  // Console errors of the UI window, for the "no console errors" checks.
  const errors: string[] = [];
  wc.on("console-message", (e) => {
    if (e.level === "error") errors.push(e.message);
  });
  // KINETIC_WINDOW_MODE=shown: the off-screen window marked shown, so what acts only on a visible
  // window runs (the ending's hide, ending-window.ts); it still draws off-screen (on a Mac: no-dock.ts)
  if (process.env.KINETIC_WINDOW_MODE === "shown") app.window.show();
  // the window's hides (the ending hides it: `hideWindow` in end-run.ts), for `windowShown` and
  // the quit's answer. Counted at the call: macOS sends "hide" later, and never for this
  // off-screen window
  let hides = 0;
  const hide = app.window.hide.bind(app.window);
  app.window.hide = () => {
    hides++;
    hide();
  };
  // A shown window gets keyboard focus from the OS; the hidden off-screen one has to ask for it,
  // or the page never has focus and :focus / :focus-visible never match.
  app.window.focus();
  // KINETIC_TEST_FOCUS_LOG=<file>: every window's focus and blur, and who asked a window for the
  // focus (with the caller), for a focus race (flaky means bug: find who takes the focus)
  const focusLog = process.env.KINETIC_TEST_FOCUS_LOG;
  if (focusLog) {
    const name = (w: BrowserWindow) =>
      w === app.window
        ? "main"
        : (app.windows.keys().find((k) => app.windows.byKey(k) === w) ?? `#${w.id}`);
    const note = (s: string) => appendFileSync(focusLog, `${Date.now()} ${process.pid} ${s}\n`);
    const caller = () =>
      (new Error().stack ?? "")
        .split("\n")
        .slice(3, 7)
        .map((l) => l.trim())
        .join(" < ");
    electronApp.on("browser-window-focus", (_e, w) => note(`focus ${name(w)}`));
    electronApp.on("browser-window-blur", (_e, w) => note(`blur ${name(w)}`));
    for (const m of ["focus", "show", "moveTop", "restore"] as const) {
      const was = BrowserWindow.prototype[m];
      BrowserWindow.prototype[m] = function (this: BrowserWindow) {
        note(`${m}() ${name(this)} < ${caller()}`);
        return was.call(this);
      };
    }
  }
  // How long an odd answer from the page waits for Electron to report why (see pageBound).
  const LOSS_GRACE_MS = 2000;
  // Page loss, for pageBound: counted for the whole run, so a step that ends after a crash or a
  // navigation can tell, whichever of the event and the step's own answer comes first.
  let navigations = 0;
  let gone = 0;
  let goneReason = "";
  wc.on("did-start-navigation", (d) => {
    if (d.isMainFrame && !d.isSameDocument) navigations++;
  });
  // Renderer losses the test asked for (`crashRenderer`) not yet seen; any other loss is one the
  // test did not cause: a kill from outside (on the dev machine, earlyoom ending the renderer
  // under memory pressure from the whole machine, #197), noted for the run's summary, or the
  // renderer crashing by itself, named as a crash. The app's crash recovery then reloads the page, so the test's page
  // state is gone and every later page step fails with this, rather than as Electron's "Render
  // frame was disposed" or as a later wait that never comes true on the new page.
  let ownKills = 0;
  let outsideLoss: string | undefined;
  // first in line: the app's own crash recovery reloads from its listener, and that navigation
  // must find the crash already counted
  wc.prependListener("render-process-gone", (_e, d) => {
    gone++;
    goneReason = d.reason;
    if (ownKills > 0) ownKills--;
    else {
      const loss = rendererLoss(d.reason, d.exitCode, availableMb());
      outsideLoss ??= loss.message;
      if (loss.outside) noteLoss(d.reason, d.exitCode);
    }
  });
  /** An error that says the page itself went (crashed, navigated, failed to load). */
  const pageLost = (message: string) => Object.assign(new Error(message), { pageLost: true });
  /**
   * Runs one step that needs the page (a barrier, a reload) and fails it by name if the page's
   * renderer dies, its load fails, it navigates away (`navigation`), or `boundMs` passes first.
   * Without this a crash or a navigation mid-step rejects with Electron's own words, resolves
   * with nothing, or never answers, and settle() hangs until the test runner's timeout.
   */
  const pageBound = <T>(
    what: string,
    boundMs: number | null,
    navigation: boolean,
    step: () => Promise<T>,
    valid: (v: T) => boolean = () => true,
    isLoss: (e: Error) => boolean = () => true,
  ): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const nav0 = navigations;
      const gone0 = gone;
      const lost = () =>
        gone !== gone0 && outsideLoss
          ? pageLost(`${what}: ${outsideLoss}`)
          : gone !== gone0 || wc.isCrashed()
            ? pageLost(`${what}: the page's renderer is gone (${goneReason || "crashed"})`)
            : navigation && navigations !== nav0
              ? pageLost(`${what}: the page navigated away (a reload or a load) before it finished`)
              : null;
      let done = false;
      let grace: ReturnType<typeof setTimeout> | undefined;
      /** Ends the step once: false if it has already ended. */
      const stop = () => {
        if (done) return false;
        done = true;
        clearTimeout(timer);
        clearTimeout(grace);
        wc.off("render-process-gone", onLost);
        wc.off("did-start-navigation", onLost);
        wc.off("did-fail-load", onFail);
        return true;
      };
      const fail = (e: Error) => {
        if (stop()) reject(e);
      };
      const onLost = () => {
        const e = lost();
        if (e) fail(e);
      };
      const onFail = (
        _e: unknown,
        code: number,
        desc: string,
        _url: string,
        isMainFrame: boolean,
      ) => {
        if (isMainFrame) fail(pageLost(`${what}: the page failed to load (${code} ${desc})`));
      };
      // the bound: fails the step (a timer that rejects, not a sleep)
      const timer =
        boundMs === null
          ? undefined
          : setTimeout(() => {
              if (!done) fail(new Error(`${what}: no answer from the page in ${boundMs}ms`));
            }, boundMs);
      // after the counters' own listeners (added first), so lost() sees the event counted
      wc.on("render-process-gone", onLost);
      wc.on("did-start-navigation", onLost);
      wc.on("did-fail-load", onFail);
      // Electron can answer for a lost page (reject with "Render frame was disposed", or resolve
      // with nothing) before it reports the crash or the navigation: an odd ending waits a
      // moment for that report (or fails at once on it), so the error names what happened.
      const ended = (odd: Error | null, v?: T) => {
        const e = lost();
        if (e) fail(e);
        else if (!odd) {
          if (stop()) resolve(v as T);
        } else {
          grace = setTimeout(() => {
            if (!done) fail(lost() ?? odd);
          }, LOSS_GRACE_MS);
        }
      };
      step().then(
        (v) =>
          ended(valid(v) ? null : new Error(`${what}: the page answered ${JSON.stringify(v)}`), v),
        (err: unknown) => {
          const e = err instanceof Error ? err : new Error(String(err));
          // the page's own error (a script that throws) is the answer: no wait for a loss report
          if (isLoss(e)) ended(e);
          else fail(lost() ?? e);
        },
      );
    });
  // One barrier at a time; each waits for its own marker by number (see barrierIds), so a marker
  // that arrives after its barrier timed out cannot satisfy the next one.
  let barriers: Promise<unknown> = Promise.resolve();
  const ids = barrierIds();
  // The page's two waits have their own bounds: the marker seen within timeoutMs, then frames
  // drawn within framesMs (default timeoutMs). The driver's bound is past both, so the page's
  // own, more specific error comes first; it alone ends a page that never answers.
  //
  // `lenient` (the harness's "handled", before a read): no frame wait, and a page that is gone or
  // new, or has no test hooks, answers at once: the input went to a page that is not there any
  // more, so there is nothing to order a read after. A page that does not answer still fails.
  const barrier = (timeoutMs: number, framesMs: number | null = timeoutMs, lenient = false) =>
    pageBound(
      "settle",
      timeoutMs + (framesMs ?? 0) + 2000,
      true,
      async (): Promise<unknown> => {
        const state = (await wc.executeJavaScript(
          "(() => { const i = window.__kineticTest?.input; return i ? { page: i.page, markers: i.markers } : null; })()",
        )) as { page: string; markers: number } | null;
        if (!state) {
          if (lenient) return "no test hooks";
          throw new Error("settle needs test hooks (window.__kineticTest.input is missing)");
        }
        if (typeof state.page !== "string" || !/^[\w-]+$/.test(state.page)) {
          throw new Error(`settle: the page's token is not one it makes (${String(state.page)})`);
        }
        const n = ids.next(state);
        // The marker goes through the same input queue as every event sent before it (see
        // installTestInput in src/ui/test-hooks.ts for why it cannot overtake them).
        const marker = { keyCode: BARRIER_INPUT.keyCode, modifiers: [...BARRIER_INPUT.modifiers] };
        // raw-key: the settle marker, a key the page swallows (never a press)
        wc.sendInputEvent({ type: "keyDown", ...marker });
        wc.sendInputEvent({ type: "keyUp", ...marker });
        // Still the page whose count picked n? A reload in between sent the marker to a new page,
        // which counts it as its first, so marker n would never come.
        const seen = await wc.executeJavaScript(`(() => {
        const i = window.__kineticTest?.input;
        return i && i.page === ${JSON.stringify(state.page)} ? i.whenMarker(${n}, ${timeoutMs}, ${framesMs}) : "new page";
      })()`);
        if (seen === "new page") {
          if (lenient) return seen;
          throw new Error(
            `settle: the page was reloaded after marker ${n} was counted for it; the marker went to the new page`,
          );
        }
        return seen;
      },
      (seen) => typeof seen === "number" || (lenient && typeof seen === "string"),
    ).catch((e: unknown) => {
      if (lenient && (e as { pageLost?: boolean }).pageLost) return "page lost";
      throw e;
    });
  /** One step on an extra window (`a.win(key)`): its own page, its input, its pixels. */
  const winStep = async (key: string, o: WinOp): Promise<unknown> => {
    const w = app.windows.byKey(key) as BrowserWindow | undefined;
    if (!w || w.isDestroyed()) {
      // the rest of a key press whose key down closed the window (Escape in Settings): the
      // release goes nowhere, as a user's does. `press` sends its parts without waiting, so a
      // throw here would be an unhandled rejection after the test (Windows closes at once)
      if (o.op === "input" && (o.ev.type === "keyUp" || o.ev.type === "char"))
        return { ok: true, gone: true };
      throw new Error(`win(${key}): no such window`);
    }
    const cwc = w.webContents;
    switch (o.op) {
      case "own":
        // the window's own realm (not the opener's, where the page draws it)
        return await cwc.executeJavaScript(o.js);
      case "input":
        // an off-screen window never focused gets no real input (ADR 0016, answer 6)
        if (!cwc.isFocused()) {
          w.focus();
          cwc.focus();
        }
        cwc.sendInputEvent(o.ev);
        return { ok: true };
      case "capture": {
        const image = await cwc.capturePage(o.rect);
        // Electron 45: an off-screen extra window captures empty and sends no paint events
        // (ADR 0016, answer 6); a test reads its DOM instead
        if (image.isEmpty())
          throw new Error(
            `win(${key}).capture: the image is empty (an off-screen extra window can't be captured in Electron 45; read its DOM instead)`,
          );
        return image.toPNG().toString("base64");
      }
      case "title":
        return w.getTitle();
      case "close":
        // as the OS's close button does; a close the host holds leaves it open
        w.close();
        return { open: !w.isDestroyed() };
      case "destroy":
        // main closes it on its own (its close backstop, say): no unload runs, so no pagehide
        w.destroy();
        return { ok: true };
      case "bounds":
        return w.getBounds();
      case "setBounds":
        return await resizedTo(
          () => w.getBounds(),
          () => w.setBounds(o.bounds),
          o.bounds,
        );
      case "contentSize": {
        const b = w.getContentBounds();
        return { width: b.width, height: b.height };
      }
      case "setContentSize": {
        // the page area: the frame around it is the system's (Windows draws one, a Wayland or X
        // test display none), so a size meant for the page is asked as one
        const b = await resizedTo(
          () => w.getContentBounds(),
          () => w.setContentSize(o.size.width, o.size.height),
          o.size,
        );
        return { width: b.width, height: b.height };
      }
      case "focused":
        return w.isFocused() || cwc.isFocused();
      case "ime":
        // as `input`: an off-screen window never focused gets no real input
        if (!cwc.isFocused()) {
          w.focus();
          cwc.focus();
        }
        return await imeStep(cwc, o);
      case "edit":
        // what the native Edit menu's role runs in the focused window (app-menu.ts)
        await cwc[o.what](); // a promise with the test's own clipboard (own-clipboard.ts)
        return true;
      case "url":
        return cwc.getURL();
      case "prefs": {
        // not in Electron's typings, but there at run time (the spike read it the same way)
        const p =
          (
            cwc as unknown as {
              getLastWebPreferences?(): Electron.WebPreferences & { partition?: string };
            }
          ).getLastWebPreferences?.() ?? {};
        return {
          preload: p.preload ?? "",
          sandbox: p.sandbox,
          contextIsolation: p.contextIsolation,
          nodeIntegration: p.nodeIntegration,
          partition: p.partition,
          offscreen: cwc.isOffscreen(),
          sameSession: cwc.session === wc.session,
        };
      }
      case "zoom":
        return cwc.getZoomFactor();
      case "axNode":
        return await axNodeOf(cwc, o.selector);
      case "axNames":
        return await axNamesOf(cwc);
    }
  };
  const handle = async (c: Cmd): Promise<unknown> => {
    // the page the test built is gone (see outsideLoss): no page step can go on from it
    if (outsideLoss && PAGE_STEPS.has(c.cmd)) throw pageLost(`${c.cmd}: ${outsideLoss}`);
    switch (c.cmd) {
      case "eval":
        // in pageBound with no bound of its own (some evals are page waits with theirs): a crash
        // or an outside kill fails it by name, not as Electron's "Render frame was disposed"
        return await pageBound(
          "eval",
          null,
          false,
          async (): Promise<unknown> => {
            const logged = errors.length;
            try {
              return await wc.executeJavaScript(c.js);
            } catch (e) {
              // of a script that throws Electron says only that it did: the page's words are in its console
              if (!(e instanceof Error && e.message.startsWith("Script failed to execute")))
                throw e;
              const why = errors.slice(logged).join("; ") || e.message;
              throw new Error(`${why}, in the script ${c.js.slice(0, 200)}`);
            }
          },
          () => true,
          (e) => /^Render frame was disposed/.test(e.message),
        );
      case "input":
        wc.sendInputEvent(c.ev);
        return { ok: true };
      case "barrier": {
        const go = () => barrier(c.timeoutMs, c.framesMs);
        const run = barriers.then(go, go);
        barriers = run.catch(() => {});
        return await run;
      }
      case "handled": {
        // the input sent before it handled by the page, no frame wait (input-order.ts)
        const go = () => barrier(c.timeoutMs, null, true);
        const run = barriers.then(go, go);
        barriers = run.catch(() => {});
        return await run;
      }
      case "idle":
        // How much work had started once main was idle (the harness looks again if it grew), and
        // what started since its last look (`since`), to name it if main never stops.
        await mainWork.idle(c.timeoutMs);
        return { started: mainWork.started(), labels: mainWork.labelsSince(c.since) };
      case "capture":
        // what the page shows now, top layer included (a modal dialog, a popover): two frames
        // drawn first, so the picture is never the frame from before the dialog opened
        await framesDrawn(wc);
        return (await wc.capturePage(c.rect)).toPNG().toString("base64");
      case "emulateViewport": {
        const viewSize = { width: c.width, height: c.height };
        wc.enableDeviceEmulation({
          screenPosition: "desktop",
          screenSize: viewSize,
          viewSize,
          viewPosition: { x: 0, y: 0 },
          deviceScaleFactor: 0,
          scale: 1,
        });
        return { ok: true };
      }
      case "resize":
        app.window.setSize(c.width, c.height);
        return { ok: true };
      case "folders":
        return folders;
      case "restarts":
        return restarts;
      case "errors":
        return errors;
      case "clipboard":
        return clipboard.readText();
      case "clipboardPicture": {
        const item = (await clipboard.read()).find((i) => i.types.includes("image/png"));
        const png = await (await item?.getType("image/png"))?.arrayBuffer();
        return png ? Buffer.from(png).toString("base64") : null;
      }
      case "editCommand":
        // what the native Edit menu's role runs (app-menu.ts)
        await app.window.webContents[c.what](); // a promise with the test's own clipboard
        return true;
      case "title":
        return app.window.getTitle();
      case "windowShown":
        return { visible: app.window.isVisible(), hides };
      case "closeWindow":
        // the OS asking the window to close (its close button, Alt+F4); a held close stays open
        app.window.close();
        return { open: !app.window.isDestroyed() };
      case "zoom":
        return app.window.webContents.getZoomFactor();
      case "textMenus":
        return textMenus;
      case "textMenuRun": {
        // what the last menu's item runs (its role's own webContents method), when it is enabled
        const item = textMenus.at(-1)?.find((i) => i.role.toLowerCase() === c.role.toLowerCase());
        if (!item?.enabled) return false;
        await app.window.webContents[c.role](); // as for editCommand
        closeTextMenu?.();
        closeTextMenu = undefined;
        return true;
      }
      case "textMenuClose":
        closeTextMenu?.();
        closeTextMenu = undefined;
        return { ok: true };
      case "minimumSize":
        return app.window.getMinimumSize();
      case "nativeMenu":
        return Menu.getApplicationMenu() !== null || app.window.isMenuBarVisible();
      case "toFront":
        // real keys go to the app in front (app-mac-menu.test.ts)
        app.window.show();
        electronApp.focus({ steal: true });
        app.window.focus();
        wc.focus();
        return { pid: process.pid };
      case "menuBar":
        return menuBar(c.choose);
      case "holdWrites":
        if (c.on && !writesHeld) {
          let release: () => void = () => {};
          const released = new Promise<void>((r) => (release = r));
          writesHeld = { released, release, ...(c.file !== undefined ? { file: c.file } : {}) };
        } else if (!c.on) {
          writesHeld?.release();
          writesHeld = undefined;
        }
        return { ok: true };
      case "endingNotes":
        return app.endingNotes();
      case "releaseLibraryReads":
        releaseLibrary();
        return { ok: true };
      case "snapshotCount":
        return snapshotWork.running().length;
      case "snapshotsTaken":
        await snapshotWork.idle(c.timeoutMs);
        return { ok: true };
      // a second launch's hand-over as main hears it (the event a real one sends, at a moment the
      // test picks: app-shell and app-ending-window send real ones)
      case "launchArrives":
        electronApp.emit(
          "second-instance",
          { preventDefault() {} },
          [],
          process.cwd(),
          c.folder !== undefined ? { folder: c.folder } : null,
        );
        return { ok: true };
      case "slowIoMs":
        return app.slowIoMs;
      case "desktopName":
        // app.setDesktopName() writes it here, and Chromium takes the Wayland app_id and the X11
        // WM_CLASS from it (the name without ".desktop"). Electron has no getter.
        return process.env.CHROME_DESKTOP ?? null;
      case "dragFiles": {
        // A native drag of real files or folders, sent through the page's input pipeline.
        attachDebugger(wc);
        await wc.debugger.sendCommand("Input.dispatchDragEvent", {
          type: c.phase,
          ...c.at,
          data: { items: [], files: c.files, dragOperationsMask: 1 },
        });
        return { ok: true };
      }
      case "pickFiles":
        process.env.KINETIC_TEST_IMPORT_FILES = JSON.stringify(c.files);
        return { ok: true };
      case "reducedMotion": {
        // The page sees prefers-reduced-motion as the OS setting would give it.
        attachDebugger(wc);
        await wc.debugger.sendCommand("Emulation.setEmulatedMedia", {
          features: [{ name: "prefers-reduced-motion", value: c.on ? "reduce" : "no-preference" }],
        });
        return { ok: true };
      }
      case "ime":
        return await imeStep(wc, c);
      case "axNode":
        return await axNodeOf(wc, c.selector);
      case "axNames":
        return await axNamesOf(wc);
      case "reload": {
        // From main, as the app's own crash recovery does: the page's location.reload() is a
        // navigation, which the window refuses (will-navigate).
        return await pageBound("reload", c.timeoutMs, false, async () => {
          const loaded = new Promise<void>((r) => wc.once("did-finish-load", () => r()));
          const mounted = mountedAfter(mounts);
          // as the app's own reloads: the page's extra windows go first (window-host.ts)
          app.windows.closeAll();
          wc.reload();
          await loaded;
          // The new page starts without keyboard focus in the hidden off-screen window (a shown
          // one keeps it from the OS): ask again, as at launch, or :focus, focus events and
          // everything that follows them (a menu's hover preview) never happen on it.
          app.window.focus();
          wc.focus();
          await mounted;
          return { ok: true };
        });
      }
      case "focusMain":
        // Main gains the focus, as Alt+Tab or a click gives it. The test's main window is
        // off-screen: its page keeps the focus it was given at launch whatever window the system
        // focuses after, so it never hears a focus event of its own; it is sent the one the
        // system sends a shown window (the window layer's current window follows it, open.ts).
        app.window.focus();
        wc.focus();
        await wc.executeJavaScript("window.dispatchEvent(new FocusEvent('focus')), 0");
        return { ok: true };
      case "crashRenderer":
        // Killed from outside, as the OS or an out-of-memory killer would; forcefullyCrashRenderer
        // hangs here without ever reporting the process gone. Counted as the test's own loss.
        ownKills++;
        process.kill(wc.getOSProcessId(), "SIGKILL");
        return { ok: true };
      case "rendererPid":
        return wc.getOSProcessId();
      case "gpuPid":
        return gpuPid(c.from);
      case "windows":
        return app.windows.keys();
      case "allWindows":
        // every window of the app, extra ones and any the host should have refused
        return BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length;
      case "mainThrottling":
        return wc.getBackgroundThrottling();
      case "win":
        return await winStep(c.key, c.op);
      case "frames":
        return {
          painted: framesPainted,
          bytes: paintedBytes,
          mainMb: Math.round(process.memoryUsage.rss() / 1048576),
          peakMainMb,
        };
      case "pace": {
        const seen = { mainLag: mainLag.percentile(99) / 1e6, painted: paintedAt };
        mainLag.enable();
        mainLag.reset();
        paintedAt = [];
        return seen;
      }
      case "quit":
        throw new Error("quit is answered by the app's quit itself");
    }
  };
  process.on("message", (m: Cmd) => {
    if (m.cmd === "quit") {
      if (m.how === "cleanup") letGoOfSnapshots();
      // The app's one quit path: the last saves (bounded), then the answer, then the exit once
      // the answer has gone out. The harness's exit bound then covers only the process ending,
      // and it hears whether every settings write landed. Every process of this app goes with
      // it: they end after the browser process does, and on Windows they hold files in the
      // profile until then, so the harness waits for them before removing it.
      // A step that throws is answered as the error, and the app still exits (`exitAfterEnd`); if
      // even the answer fails, the error goes out once more and the app exits with 1.
      const answer = (reply: Record<string, unknown>) =>
        new Promise<void>((sent) => {
          process.send?.({ id: m.id, ...reply, pids: appPids() }, () => sent());
        });
      // only this quit's notes: an earlier ending (a quit a test turned back) logged its own
      const notesBefore = app.endingNotes().length;
      app
        .quit((written, error) =>
          answer(
            error === undefined
              ? {
                  result: {
                    ok: true,
                    written,
                    notes: app.endingNotes().slice(notesBefore),
                    windowHides: hides,
                    pids: appPids(),
                  },
                }
              : { error: errInfo(error) },
          ),
        )
        .catch(async (e: unknown) => {
          await answer({ error: errInfo(e) }).catch(() => {});
          electronApp.exit(1);
        });
      return;
    }
    // each reply carries the app's processes now: the harness waits for them all when it ends
    // the app, however it ends (`tearDown`)
    handle(m).then(
      (result) => send({ id: m.id, result, pids: appPids() }),
      (e: unknown) => send({ id: m.id, error: errInfo(e), pids: appPids() }),
    );
  });
  // A page that loads but never mounts its shell fails the launch by name, before the
  // harness's own 30 s bound ("driver did not start") would. A watchdog, not a sleep: it calls
  // `process.send?.` (a member call, which the no-sleep scan counts as work) because a bare
  // `send(…)` reads to the scan like a promise resolver, which would make this a sleep.
  const neverMounted = setTimeout(
    () =>
      mountReport.send(wc, (why) =>
        process.send?.({
          startError: `the page loaded but the shell never mounted (no project:listening) in ${NEVER_MOUNTED_MS} ms; ${why}`,
          pids: appPids(),
        }),
      ),
    NEVER_MOUNTED_MS,
  );
  void mountedAfter(0).then(() => {
    clearTimeout(neverMounted);
    send({ ready: true, pids: appPids() });
  });
});

/** Resolves once the page has drawn two frames since the call (at most ~1 s: a page that draws
    none, hidden or gone, is captured as it is). */
async function framesDrawn(wc: Electron.WebContents): Promise<void> {
  try {
    await wc.executeJavaScript(
      "new Promise((done) => { AbortSignal.timeout(1000).addEventListener('abort', () => done(0)); requestAnimationFrame(() => requestAnimationFrame(() => done(0))); })",
    );
  } catch {
    // no page to wait for: capture what there is
  }
}

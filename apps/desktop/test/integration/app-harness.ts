/**
 * Launches the real window app off-screen (see app-driver.ts) and drives it: evaluate JS, send
 * real pointer/keyboard input, capture pixels. Off-screen because on this machine automated
 * visible windows produce no animation frames, so pointer moves would never arrive.
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { KeyboardInputEvent, MouseInputEvent, MouseWheelInputEvent } from "electron";
import { startDriver } from "./electron-harness.js";

/**
 * A new, empty test profile (userData) folder. All of them live under one parent, so the
 * integration runner can remove the ones a killed run left behind (reapProfiles in
 * scripts/test-integration.mjs). The caller removes it when done.
 */
export function newProfileDir(): string {
  const parent = join(tmpdir(), "kinetic-test-profiles");
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  return mkdtempSync(join(parent, "profile-"));
}

/** A project folder to open at launch, for tests that need the editor (not the start screen). */
export const EXAMPLE_PROJECT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "examples",
  "hello-short",
);

export type AppInput = MouseInputEvent | MouseWheelInputEvent | KeyboardInputEvent;

/**
 * The bound on "the page has handled the input and drawn it": `waitFor`'s default, and the bound
 * on each of `settle()`'s two waits in turn (marker seen, then frames drawn), so one settle() can
 * take up to twice this before it fails. One number, so a settle() never gives up on a loaded
 * page sooner than the wait right after it would. 10 s: under CPU load a frame can take seconds;
 * a bound only decides how long a real failure takes to report.
 */
export const INPUT_WAIT_MS = 10_000;

/**
 * The bound on opening a project: `launchApp`'s wait for its launch folder, and a page reload.
 * Longer than INPUT_WAIT_MS because the first open bundles the project with esbuild, which
 * alone can take seconds on a loaded machine. Like INPUT_WAIT_MS, it only decides how long a
 * real failure takes to report.
 */
export const OPEN_WAIT_MS = 20_000;

/**
 * The bound on a launched page's first drawn frame: `launchApp` waits for it before it returns.
 * Until Chromium's GPU process is up, the page draws nothing (no animation frames, no resize
 * observers, no canvas commits) while its scripts and the DOM carry on. From a cold disk that
 * took 5 to 9 s on GitHub's Ubuntu runners, and over 10 s on a degraded one (issue #77), which
 * failed tests whose own bounds started counting inside the stall. 30 s, as the render host's
 * cold-start limit for the same wait (docs/guide/rendering.md). Like the others, it only decides
 * how long a real failure takes to report.
 */
export const FIRST_FRAME_WAIT_MS = 30_000;

/**
 * True once no animation or transition in the page is still running (infinite ones, such as a
 * spinner, never finish and are not counted): what a screenshot waits for instead of a delay.
 */
export const ANIMATIONS_DONE = `document.getAnimations().every((x) => x.playState !== "running" ||
  x.effect?.getComputedTiming().iterations === Infinity)`;

export interface WaitOptions {
  /** How long to poll before failing (default INPUT_WAIT_MS). */
  timeoutMs?: number;
  /** Fail at once if `js` is already true: the wait must be for the effect of what comes next. */
  mustStartFalse?: boolean;
  /** Names the effect in the error message. */
  label?: string;
}

export interface AppHarness {
  /** Evaluates JS in the UI window (a promise result is awaited). */
  ui(js: string): Promise<unknown>;
  /** Sends one input event without waiting for it (events stay in order; see `settle`). */
  input(ev: AppInput): void;
  /**
   * Resolves once every input sent before the call has been handled by the page and a frame has
   * been drawn since. A marker key goes through the same input queue; the page's test hook
   * swallows it, so the app never sees it. Needs test hooks.
   *
   * Cost: about 40-70 ms off-screen. In `mode: "hidden"` the never-shown window draws about one
   * frame a second, so each call takes about 2 s there. The frame wait is kept in that mode
   * anyway: it is what makes "the effect has rendered" true, and a hidden-mode test that skipped
   * it could read the DOM before a frame-driven update. Hidden-mode tests should settle rarely.
   */
  settle(): Promise<void>;
  /** Polls `ui(js)` until it is truthy; throws `waitFor(<label>): still false after Nms`. */
  waitFor(js: string, opts?: WaitOptions): Promise<void>;
  /**
   * Waits for `js` to become true and fails if it already is. Call it *before* sending the input:
   * `const done = app.expectChange(js); app.input(...); await done;`. Input sent meanwhile is held
   * until the first check has answered, so the check always sees the state before the input.
   * The first check also comes after every input sent before the call, handled (it settles first
   * if any input went out since the last barrier), so it never passes on an earlier input's
   * effect. Several may be in flight: each one's first check waits behind the input held before it.
   */
  expectChange(js: string, opts?: Omit<WaitOptions, "mustStartFalse">): Promise<void>;
  /** Presses at `from`, moves to `to` in `steps` moves, releases; returns after `settle()`. */
  drag(
    from: [number, number],
    to: [number, number],
    opts?: { steps?: number; esc?: boolean },
  ): Promise<void>;
  /** Resizes the window (outer size), as a user dragging its edge would. */
  resize(width: number, height: number): Promise<void>;
  /** The window as PNG, or only `rect` of it (page pixels). */
  capture(rect?: { x: number; y: number; width: number; height: number }): Promise<Buffer>;
  /** Makes the page see prefers-reduced-motion (as the OS setting would), so animations are instant. */
  reducedMotion(on: boolean): Promise<void>;
  /** Console errors the UI window has logged so far. */
  errors(): Promise<string[]>;
  /** Folders the running app was asked to open (its own launch folder, then later launches). */
  folders(): Promise<string[]>;
  /** What is on the system clipboard as text. */
  clipboardText(): Promise<string>;
  /** The native window's title. */
  title(): Promise<string>;
  /** True when Electron's own native menu bar exists or shows (it should not: the app draws its own). */
  nativeMenu(): Promise<boolean>;
  /** The app's Linux desktop name (CHROME_DESKTOP in the main process), or null. */
  desktopName(): Promise<string | null>;
  /** Sends one phase of a native drag of these files or folders over the window. */
  dragFiles(
    phase: "dragEnter" | "dragOver" | "drop" | "dragCancel",
    files: string[],
  ): Promise<void>;
  /** Reloads the UI window's page (from main) and returns once the new page has loaded. */
  reload(): Promise<void>;
  /** Makes the UI window's renderer process crash. */
  crashRenderer(): Promise<void>;
  /** Sends the app a signal (SIGTERM as at logout) and waits for it to exit. */
  signal(sig: NodeJS.Signals): Promise<void>;
  /** Kills the app without letting it quit (as a crash or a power cut would). */
  kill(): Promise<void>;
  quit(): Promise<void>;
  userDataDir: string;
  /** The diagnostics folder this launch writes to. */
  diagnosticsDir: string;
}

export async function launchApp(o: {
  size: [number, number];
  userDataDir?: string;
  /** Keeps reports across launches (default: a fresh folder per launch). */
  diagnosticsDir?: string;
  folder?: string;
  /**
   * "offscreen" (default): off-screen rendering, takes input and paints frames. "hidden": a never
   * shown normal window, whose canvases draw like the render host's (for comparing with export).
   */
  mode?: "offscreen" | "hidden";
  /** Exposes the window.__kinetic* handles (default true); false is a normal launch. */
  testHooks?: boolean;
  /** Extra command-line switches for Electron (e.g. "--no-sandbox"). */
  args?: string[];
  /** How long to wait for `folder` to be handled (default OPEN_WAIT_MS). */
  openTimeoutMs?: number;
  /** Test of the harness only: the app gets `folder` this much later, as a slow open would. */
  openDelayMs?: number;
  /** Test of the harness only: its GPU process is held this long at its start (Linux). */
  gpuHoldMs?: number;
}): Promise<AppHarness> {
  const ownDir = o.userDataDir === undefined;
  const userDataDir = o.userDataDir ?? newProfileDir();
  // A profile the harness made goes when the app has exited, however it ended.
  const dropOwnDir = () => {
    if (ownDir) rmSync(userDataDir, { recursive: true, force: true });
  };
  const driver = await startDriver({
    script: "test-app-driver.cjs",
    ...(o.args ? { args: o.args } : {}),
    ...(o.gpuHoldMs ? { gpuHoldMs: o.gpuHoldMs } : {}),
    env: {
      // golden shots must not move with the latest git tag (the status bar shows the version)
      KINETIC_TEST_APP_VERSION: "0.0.0-test",
      KINETIC_USER_DATA: userDataDir,
      ...(o.diagnosticsDir ? { KINETIC_DIAGNOSTICS_DIR: o.diagnosticsDir } : {}),
      KINETIC_WINDOW_SIZE: JSON.stringify({ width: o.size[0], height: o.size[1] }),
      ...(o.folder ? { KINETIC_FOLDER: o.folder } : {}),
      ...(o.testHooks === false ? { KINETIC_TEST_HOOKS: "0" } : {}),
      ...(o.mode === "hidden" ? { KINETIC_WINDOW_MODE: "hidden" } : {}),
      ...(o.openDelayMs ? { KINETIC_TEST_OPEN_DELAY_MS: String(o.openDelayMs) } : {}),
    },
  }).catch((e: unknown) => {
    dropOwnDir();
    throw e;
  });

  // Messages to the driver are ordered, so fire-and-forget keeps events in sequence. While an
  // `expectChange` makes its first check, input is queued behind it (in order) instead.
  let held: Promise<void> | null = null;
  const after = (step: () => unknown) => {
    const next = (held ?? Promise.resolve()).then(step).then(
      () => {},
      () => {},
    );
    held = next;
    void next.then(() => {
      if (held === next) held = null;
    });
  };
  // Has input gone out since the last barrier was sent? (A barrier covers only what came before.)
  let unsettled = false;
  const send = (ev: AppInput) => {
    unsettled = true;
    driver.call({ cmd: "input", ev }).catch(() => {});
  };
  const barrier = (timeoutMs = INPUT_WAIT_MS) => {
    unsettled = false;
    return driver.call({ cmd: "barrier", timeoutMs });
  };
  const input = (ev: AppInput) => {
    if (held) after(() => send(ev));
    else send(ev);
  };
  const evalUi = (js: string) => driver.call<unknown>({ cmd: "eval", js });
  const settle = async () => {
    while (held) await held;
    await barrier();
  };
  const waitFor = async (js: string, opts: WaitOptions = {}) => {
    const timeoutMs = opts.timeoutMs ?? INPUT_WAIT_MS;
    const label = opts.label ?? js;
    if (opts.mustStartFalse) {
      // Behind any input already held (another expectChange's), and after every input sent so
      // far has been handled; the caller's next input waits for this answer.
      const first = (held ?? Promise.resolve()).then(async () => {
        if (unsettled) await barrier();
        return await evalUi(js);
      });
      after(() => first);
      if (await first) throw new Error(`expectChange(${label}): already true before the input`);
    }
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (await evalUi(js)) return;
      if (Date.now() > deadline) {
        throw new Error(`waitFor(${label}): still false after ${timeoutMs}ms`);
      }
      await new Promise((r) => setTimeout(r, 10)); // wait-loop
    }
  };
  // The steps model a real pointer path; the page may coalesce them (as it would a real pointer's).
  const moveTo = (
    from: [number, number],
    to: [number, number],
    steps: number,
    modifiers: ("leftbuttondown" | "shift")[] = ["leftbuttondown"],
  ) => {
    for (let i = 1; i <= steps; i++) {
      input({
        type: "mouseMove",
        x: Math.round(from[0] + ((to[0] - from[0]) * i) / steps),
        y: Math.round(from[1] + ((to[1] - from[1]) * i) / steps),
        modifiers,
      });
    }
  };

  const harness: AppHarness = {
    userDataDir,
    diagnosticsDir: driver.diagDir,
    input,
    settle,
    waitFor,
    expectChange: (js, opts) => waitFor(js, { ...opts, mustStartFalse: true }),
    async ui(js) {
      // after any held input has gone out, so an eval never overtakes input sent before it
      while (held) await held;
      return await evalUi(js);
    },
    async drag(from, to, opts = {}) {
      input({ type: "mouseDown", x: from[0], y: from[1], button: "left", clickCount: 1 });
      moveTo(from, to, opts.steps ?? 10);
      if (opts.esc) {
        input({ type: "keyDown", keyCode: "Escape" });
        await settle();
      }
      input({ type: "mouseUp", x: to[0], y: to[1], button: "left", clickCount: 1 });
      await settle();
    },
    async errors() {
      return await driver.call<string[]>({ cmd: "errors" });
    },
    async folders() {
      return await driver.call<string[]>({ cmd: "folders" });
    },
    async clipboardText() {
      return await driver.call<string>({ cmd: "clipboard" });
    },
    async title() {
      return await driver.call<string>({ cmd: "title" });
    },
    async nativeMenu() {
      return await driver.call<boolean>({ cmd: "nativeMenu" });
    },
    async desktopName() {
      return await driver.call<string | null>({ cmd: "desktopName" });
    },
    async dragFiles(phase, files) {
      await driver.call({ cmd: "dragFiles", phase, files });
    },
    async resize(width, height) {
      await driver.call({ cmd: "resize", width, height });
    },
    async capture(rect) {
      return Buffer.from(
        await driver.call<string>({ cmd: "capture", ...(rect ? { rect } : {}) }),
        "base64",
      );
    },
    async reducedMotion(on) {
      await driver.call({ cmd: "reducedMotion", on });
    },
    async reload() {
      await driver.call({ cmd: "reload", timeoutMs: OPEN_WAIT_MS });
    },
    async crashRenderer() {
      await driver.call({ cmd: "crashRenderer" });
    },
    async signal(sig) {
      await driver.signal(sig);
      dropOwnDir();
    },
    async kill() {
      await driver.kill();
      dropOwnDir();
    },
    async quit() {
      await driver.quit();
      dropOwnDir();
    },
  };
  try {
    // The first frame, before anything else: until the GPU process is up the page draws
    // nothing, and every wait after this one assumes a page that draws (see FIRST_FRAME_WAIT_MS).
    // A launch without test hooks has no barrier; its tests only read the DOM.
    if (o.testHooks !== false) {
      await barrier(FIRST_FRAME_WAIT_MS).catch((e: unknown) => {
        throw new Error(
          `launch: the page drew no frame within ${FIRST_FRAME_WAIT_MS}ms (${(e as Error).message})`,
        );
      });
    }
    if (o.folder) {
      // The project opens a moment after the page loads; until then the start screen is up and
      // the editor behind it ignores input. A folder that cannot open leaves the start screen up,
      // with its error. Its own bound: the first open bundles the project (see OPEN_WAIT_MS).
      await harness.waitFor(
        "!document.querySelector('[data-start-screen]') || !!document.querySelector('[data-start-error]')",
        {
          label: "the launch folder handled (project open, or the start screen's error)",
          timeoutMs: o.openTimeoutMs ?? OPEN_WAIT_MS,
        },
      );
    }
  } catch (e) {
    // the caller never gets the harness, so nothing else would quit this app
    await harness.quit().catch(() => {});
    throw e;
  }
  return harness;
}

/**
 * Presses Tab until the keyboard focus is inside `selector` (the page's own menus and bars come
 * first in the tab order, so the count is not fixed). Waits for each press to land; fails if the
 * focus never gets there. Returns how many presses it took and the class of the first stop, so a
 * caller can pin the tab order before its target.
 */
export async function tabInto(
  app: AppHarness,
  selector: string,
  maxPresses = 60,
): Promise<{ presses: number; first: string }> {
  const inside = () =>
    app.ui(`!!document.activeElement?.closest(${JSON.stringify(selector)})`) as Promise<boolean>;
  // Which element has the focus, as an identity (not a description: sibling buttons look alike).
  const mark = () => app.ui("window.__tabMark = document.activeElement; true");
  let first = "";
  for (let i = 0; i < maxPresses; i++) {
    if (await inside()) return { presses: i, first };
    await mark();
    app.input({ type: "keyDown", keyCode: "Tab" });
    app.input({ type: "keyUp", keyCode: "Tab" });
    await app.waitFor("document.activeElement !== window.__tabMark", {
      label: `Tab press ${i + 1} moves the focus`,
    });
    if (i === 0) first = (await app.ui("document.activeElement?.className ?? ''")) as string;
  }
  if (!(await inside())) throw new Error(`Tab never reached ${selector}`);
  return { presses: maxPresses, first };
}

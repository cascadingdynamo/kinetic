/**
 * Launches the real window app off-screen (see app-driver.ts) and drives it: evaluate JS, send
 * real pointer/keyboard input, capture pixels. Off-screen because on this machine automated
 * visible windows produce no animation frames, so pointer moves would never arrive.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { KeyboardInputEvent, MouseInputEvent, MouseWheelInputEvent } from "electron";
import { startDriver } from "./electron-harness.js";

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

export interface AppHarness {
  /** Evaluates JS in the UI window (a promise result is awaited). */
  ui(js: string): Promise<unknown>;
  input(ev: AppInput): void;
  drag(
    from: [number, number],
    to: [number, number],
    opts?: { steps?: number; esc?: boolean; holdMs?: number },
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
}): Promise<AppHarness> {
  const ownDir = o.userDataDir === undefined;
  const userDataDir = o.userDataDir ?? mkdtempSync(join(tmpdir(), "kinetic-userdata-"));
  const driver = await startDriver({
    script: "test-app-driver.cjs",
    ...(o.args ? { args: o.args } : {}),
    env: {
      // golden shots must not move with the latest git tag (the status bar shows the version)
      KINETIC_TEST_APP_VERSION: "0.0.0-test",
      KINETIC_USER_DATA: userDataDir,
      ...(o.diagnosticsDir ? { KINETIC_DIAGNOSTICS_DIR: o.diagnosticsDir } : {}),
      KINETIC_WINDOW_SIZE: JSON.stringify({ width: o.size[0], height: o.size[1] }),
      ...(o.folder ? { KINETIC_FOLDER: o.folder } : {}),
      ...(o.testHooks === false ? { KINETIC_TEST_HOOKS: "0" } : {}),
      ...(o.mode === "hidden" ? { KINETIC_WINDOW_MODE: "hidden" } : {}),
    },
  });

  const input = (ev: AppInput) => {
    // Messages to the driver are ordered, so fire-and-forget keeps events in sequence.
    driver.call({ cmd: "input", ev }).catch(() => {});
  };
  const moveTo = async (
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
      await sleep(20);
    }
  };

  const harness: AppHarness = {
    userDataDir,
    diagnosticsDir: driver.diagDir,
    input,
    async ui(js) {
      return await driver.call<unknown>({ cmd: "eval", js });
    },
    async drag(from, to, opts = {}) {
      input({ type: "mouseDown", x: from[0], y: from[1], button: "left", clickCount: 1 });
      await moveTo(from, to, opts.steps ?? 10);
      if (opts.holdMs) await sleep(opts.holdMs);
      if (opts.esc) {
        input({ type: "keyDown", keyCode: "Escape" });
        await sleep(80);
      }
      input({ type: "mouseUp", x: to[0], y: to[1], button: "left", clickCount: 1 });
      await sleep(50);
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
    async crashRenderer() {
      await driver.call({ cmd: "crashRenderer" });
    },
    async signal(sig) {
      await driver.signal(sig);
    },
    async kill() {
      await driver.kill();
    },
    async quit() {
      await driver.quit();
      if (ownDir) rmSync(userDataDir, { recursive: true, force: true });
    },
  };
  if (o.folder) {
    // The project opens a moment after the page loads; until then the start screen is up and
    // the editor behind it ignores input.
    for (let i = 0; i < 100; i++) {
      if (await harness.ui("!document.querySelector('[data-start-screen]')")) break;
      await sleep(100);
    }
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
  const moved = () => app.ui("document.activeElement !== window.__tabMark") as Promise<boolean>;
  let first = "";
  for (let i = 0; i < maxPresses; i++) {
    if (await inside()) return { presses: i, first };
    await mark();
    app.input({ type: "keyDown", keyCode: "Tab" });
    app.input({ type: "keyUp", keyCode: "Tab" });
    // wait for the press to move the focus (a condition, not a delay)
    const deadline = Date.now() + 5000;
    while (!(await moved())) {
      if (Date.now() > deadline) throw new Error(`Tab press ${i + 1} did not move the focus`);
      await new Promise((r) => setTimeout(r, 10));
    }
    if (i === 0) first = (await app.ui("document.activeElement?.className ?? ''")) as string;
  }
  if (!(await inside())) throw new Error(`Tab never reached ${selector}`);
  return { presses: maxPresses, first };
}

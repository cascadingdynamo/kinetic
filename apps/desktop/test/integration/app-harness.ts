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
  capture(): Promise<Buffer>;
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
}): Promise<AppHarness> {
  const ownDir = o.userDataDir === undefined;
  const userDataDir = o.userDataDir ?? mkdtempSync(join(tmpdir(), "kinetic-userdata-"));
  const driver = await startDriver({
    script: "test-app-driver.cjs",
    env: {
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
    async dragFiles(phase, files) {
      await driver.call({ cmd: "dragFiles", phase, files });
    },
    async resize(width, height) {
      await driver.call({ cmd: "resize", width, height });
    },
    async capture() {
      return Buffer.from(await driver.call<string>({ cmd: "capture" }), "base64");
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

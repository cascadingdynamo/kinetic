/**
 * Test-only Electron main entry (bundled to dist/test-app-driver.cjs by `node build.mjs --driver`).
 * Starts the real window app off-screen and answers JSON commands over Node IPC, so tests
 * evaluate JS in the UI window, send real input events and capture its pixels.
 */
import {
  clipboard,
  type KeyboardInputEvent,
  Menu,
  type MouseInputEvent,
  type MouseWheelInputEvent,
} from "electron";
import { startWindowApp } from "../../src/main/window-app.js";
import { BARRIER_INPUT, barrierIds } from "../../src/ui/test-hooks.js";

type AppInput = MouseInputEvent | MouseWheelInputEvent | KeyboardInputEvent;

type Cmd =
  | { id: number; cmd: "eval"; js: string }
  | { id: number; cmd: "input"; ev: AppInput }
  | { id: number; cmd: "barrier"; timeoutMs: number }
  | { id: number; cmd: "capture"; rect?: { x: number; y: number; width: number; height: number } }
  | { id: number; cmd: "folders" }
  | { id: number; cmd: "errors" }
  | { id: number; cmd: "title" }
  | { id: number; cmd: "clipboard" }
  | { id: number; cmd: "nativeMenu" }
  | { id: number; cmd: "desktopName" }
  | {
      id: number;
      cmd: "dragFiles";
      phase: "dragEnter" | "dragOver" | "drop" | "dragCancel";
      files: string[];
    }
  | { id: number; cmd: "resize"; width: number; height: number }
  | { id: number; cmd: "reducedMotion"; on: boolean }
  | { id: number; cmd: "crashRenderer" }
  | { id: number; cmd: "reload" }
  | { id: number; cmd: "quit" };

const send = (m: unknown) => process.send?.(m);
const errInfo = (e: unknown) =>
  e instanceof Error
    ? { name: e.name, message: e.message }
    : { name: "unknown", message: String(e) };

const size = JSON.parse(process.env.KINETIC_WINDOW_SIZE ?? '{"width":1280,"height":800}') as {
  width: number;
  height: number;
};
const userDataDir = process.env.KINETIC_USER_DATA;
const folder = process.env.KINETIC_FOLDER;

const folders: string[] = [];

startWindowApp({
  onFolder: (f) => folders.push(f),
  // KINETIC_WINDOW_MODE=hidden: a hidden normal window (GPU canvas, as the render host's), for
  // pixel comparisons with export; it gets no animation frames or input, unlike off-screen.
  ...(process.env.KINETIC_WINDOW_MODE === "hidden" ? { hidden: true } : { offscreen: true }),
  size,
  testHooks: process.env.KINETIC_TEST_HOOKS !== "0",
  ...(userDataDir ? { userDataDir } : {}),
  ...(folder ? { folder } : {}),
}).then((app) => {
  const wc = app.window.webContents;
  // Console errors of the UI window, for the "no console errors" checks.
  const errors: string[] = [];
  wc.on("console-message", (e) => {
    if (e.level === "error") errors.push(e.message);
  });
  // A shown window gets keyboard focus from the OS; the hidden off-screen one has to ask for it,
  // or the page never has focus and :focus / :focus-visible never match.
  app.window.focus();
  // One barrier at a time; each waits for its own marker by number (see barrierIds), so a marker
  // that arrives after its barrier timed out cannot satisfy the next one.
  let barriers: Promise<unknown> = Promise.resolve();
  const ids = barrierIds();
  const barrier = async (timeoutMs: number) => {
    const state = (await wc.executeJavaScript(
      "(() => { const i = window.__kineticTest?.input; return i ? { page: i.page, markers: i.markers } : null; })()",
    )) as { page: string; markers: number } | null;
    if (!state) throw new Error("settle needs test hooks (window.__kineticTest.input is missing)");
    const n = ids.next(state);
    // The marker goes through the same input queue as every event sent before it (see
    // installTestInput in src/ui/test-hooks.ts for why it cannot overtake them).
    const marker = { keyCode: BARRIER_INPUT.keyCode, modifiers: [...BARRIER_INPUT.modifiers] };
    wc.sendInputEvent({ type: "keyDown", ...marker });
    wc.sendInputEvent({ type: "keyUp", ...marker });
    return await wc.executeJavaScript(`window.__kineticTest.input.whenMarker(${n}, ${timeoutMs})`);
  };
  const handle = async (c: Cmd): Promise<unknown> => {
    switch (c.cmd) {
      case "eval":
        return await wc.executeJavaScript(c.js);
      case "input":
        wc.sendInputEvent(c.ev);
        return { ok: true };
      case "barrier": {
        const go = () => barrier(c.timeoutMs);
        const run = barriers.then(go, go);
        barriers = run.catch(() => {});
        return await run;
      }
      case "capture":
        return (await wc.capturePage(c.rect)).toPNG().toString("base64");
      case "resize":
        app.window.setSize(c.width, c.height);
        return { ok: true };
      case "folders":
        return folders;
      case "errors":
        return errors;
      case "clipboard":
        return clipboard.readText();
      case "title":
        return app.window.getTitle();
      case "nativeMenu":
        return Menu.getApplicationMenu() !== null || app.window.isMenuBarVisible();
      case "desktopName":
        // app.setDesktopName() writes it here, and Chromium takes the Wayland app_id and the X11
        // WM_CLASS from it (the name without ".desktop"). Electron has no getter.
        return process.env.CHROME_DESKTOP ?? null;
      case "dragFiles": {
        // A native drag of real files or folders, sent through the page's input pipeline.
        if (!wc.debugger.isAttached()) wc.debugger.attach("1.3");
        await wc.debugger.sendCommand("Input.dispatchDragEvent", {
          type: c.phase,
          x: 400,
          y: 300,
          data: { items: [], files: c.files, dragOperationsMask: 1 },
        });
        return { ok: true };
      }
      case "reducedMotion": {
        // The page sees prefers-reduced-motion as the OS setting would give it.
        if (!wc.debugger.isAttached()) wc.debugger.attach("1.3");
        await wc.debugger.sendCommand("Emulation.setEmulatedMedia", {
          features: [{ name: "prefers-reduced-motion", value: c.on ? "reduce" : "no-preference" }],
        });
        return { ok: true };
      }
      case "reload": {
        // From main, as the app's own crash recovery does: the page's location.reload() is a
        // navigation, which the window refuses (will-navigate).
        const loaded = new Promise<void>((r) => wc.once("did-finish-load", () => r()));
        wc.reload();
        await loaded;
        return { ok: true };
      }
      case "crashRenderer":
        // Killed from outside, as the OS or an out-of-memory killer would; forcefullyCrashRenderer
        // hangs here without ever reporting the process gone.
        process.kill(wc.getOSProcessId(), "SIGKILL");
        return { ok: true };
      case "quit":
        setTimeout(() => void app.quit(), 50);
        return { ok: true };
    }
  };
  process.on("message", (m: Cmd) => {
    handle(m).then(
      (result) => send({ id: m.id, result }),
      (e: unknown) => send({ id: m.id, error: errInfo(e) }),
    );
  });
  send({ ready: true });
});

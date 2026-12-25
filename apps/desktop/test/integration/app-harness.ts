/**
 * Launches the real window app off-screen (see app-driver.ts) and drives it: evaluate JS, send
 * real pointer/keyboard input, capture pixels. Off-screen because on this machine automated
 * visible windows produce no animation frames, so pointer moves would never arrive.
 */
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { KeyboardInputEvent, MouseInputEvent, MouseWheelInputEvent } from "electron";
import { afterAll, beforeAll, expect, vi } from "vitest";
import { SNAPSHOT_STEPS } from "../../src/main/snapshots.js";
import type { auditNames } from "../helpers/accessible-names.js";
import { copyExample, removeExampleCopy } from "../helpers/example.js";
import { slowWritesMs } from "../helpers/test-timeouts.js";
import { type QuitAnswer, startDriver, withNotes } from "./electron-harness.js";
import { inputOrder } from "./input-order.js";
import { charOf, type KeyModifier, keyFor } from "./key-chars.js";
import { settledLoop } from "./settled-loop.js";
import { TABBABLE, tabFailure, tabLimit } from "./tab-limit.js";
import { assertTestLive } from "./test-gate.js";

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

/** A project folder to open at launch, for tests that need the editor (not the start screen):
    this test file's own copy of the example (`copyExample`), never the repo's, removed after the
    file. A test that changes it makes its own copy. */
export const EXAMPLE_PROJECT = join(
  tmpdir(),
  `kinetic-example-${process.pid}-${randomUUID().slice(0, 8)}`,
  "hello-short",
);
// made in beforeAll, not at import: a file whose tests all skip runs neither hook, so it would
// leave the copy behind (macOS skips whole files that need real extra windows)
beforeAll(() => {
  mkdirSync(dirname(EXAMPLE_PROJECT), { mode: 0o700 }); // private, as mkdtemp makes it
  copyExample(EXAMPLE_PROJECT);
});
afterAll(() => removeExampleCopy(EXAMPLE_PROJECT));

export type AppInput = MouseInputEvent | MouseWheelInputEvent | KeyboardInputEvent;

export { charOf, type KeyModifier } from "./key-chars.js";

/**
 * One key press as a real keyboard sends it: keyDown, then the char it types (if any: the
 * keypress), then keyUp. Every real-window test presses keys through this, so none can miss what
 * the keypress does (Enter in the palette opened Settings, and its keypress closed it at once).
 * Sending key events any other way needs a `// raw-key: <reason>` line above (a unit test checks).
 */
export function press(a: Pick<AppHarness, "input">, key: string, modifiers: KeyModifier[] = []) {
  // Electron names the arrows "Up", "Right"...: the DOM's "ArrowRight" would send a key with no
  // name (e.key ""), which no shortcut matches
  const keyCode = key.startsWith("Arrow") ? key.slice("Arrow".length) : key;
  a.input({ type: "keyDown", keyCode, modifiers });
  const ch = charOf(keyCode, modifiers);
  if (ch !== undefined) a.input({ type: "char", keyCode: ch, modifiers });
  a.input({ type: "keyUp", keyCode, modifiers });
}

/** A text field's own edit command, as the native Edit menu names it. */
export type EditCommand = "selectAll" | "copy" | "undo";
const EDIT_KEYS: Record<EditCommand, string> = { selectAll: "a", copy: "c", undo: "z" };

/**
 * Select All, Copy or Undo in the focused text field, as the user's keys do it. Elsewhere that is
 * Ctrl+A, Ctrl+C or Ctrl+Z. On macOS Cmd+A, Cmd+C and Cmd+Z in a field go through the native Edit
 * menu (app-menu.ts), which synthetic key events never reach, so the test runs what the menu item
 * runs, in the window `a` drives.
 */
export async function editKey(
  a: Pick<AppHarness, "input" | "editCommand">,
  what: EditCommand,
): Promise<void> {
  if (process.platform !== "darwin") return press(a, EDIT_KEYS[what], ["control"]);
  await a.editCommand(what);
}

/**
 * Moves the focused closed select that `js` finds one option up or down, as its arrow keys do on
 * Linux and Windows. On macOS the arrows open the select's native menu instead, which synthetic
 * keys never reach, so the test picks the option there as the menu does: one change event.
 */
export async function stepSelect(
  a: Pick<AppHarness, "input" | "ui">,
  js: string,
  key: "Up" | "Down",
): Promise<void> {
  if (process.platform !== "darwin") return press(a, key);
  const by = key === "Up" ? -1 : 1;
  await a.ui(`(() => {
    const s = ${js};
    const i = Math.min(Math.max(s.selectedIndex + ${by}, 0), s.options.length - 1);
    if (i === s.selectedIndex) return 0;
    s.selectedIndex = i;
    s.dispatchEvent(new Event("change", { bubbles: true }));
    return 0;
  })()`);
}

/** Closes the open project. On a slow disk a close may answer that it is still saving (its
    opening backup, say; Windows runners stall for seconds): asked again, as a user would. */
export async function closeProject(a: Pick<AppHarness, "ui">): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await a.ui("window.__kineticTest.api.runCommand('file.close').then(() => 0)");
    if (!(await a.ui("!!window.__kineticPreview.store.getState().project"))) return;
  }
  throw new Error("closeProject: the project is still open after 4 tries");
}

/** Types `text` one key press at a time (a space with the Space key, a capital or a symbol such
    as "!" with Shift, as a US keyboard does). */
export function typeText(a: Pick<AppHarness, "input">, text: string): void {
  for (const ch of text) {
    const { keyCode, shift } = keyFor(ch);
    press(a, keyCode, shift ? ["shift"] : []);
  }
}

/** What `clickOn` clicks: a CSS selector, or `{ js }` for an expression that gives the element. */
export type ClickTarget = string | { js: string };

/**
 * A real mouse click at the centre of an element, checked first: the element is scrolled into
 * view when its centre is outside the page (the Windows CI runner's 1024x768 screen shrinks the
 * window, and a control below the fold took the click nowhere, which failed later as "the focus is
 * not on the checkbox", #152), then `elementFromPoint` at the centre must give the element or
 * something inside it. When it does not, this fails at the click, naming what is there instead.
 * The page's coordinates are zoomed by Interface Size; the events take window coordinates, so the
 * point is multiplied by the zoom. Sends mouseMove, then press and release (`clickCount` presses
 * for a double click). Only sends input, as `input` does: `settle()` before reading its effect.
 * Every real-window test clicks an element through this; a click at a place that is no element's
 * centre (a drag, a backdrop, a point measured in a band) needs a `// raw-click: <reason>` line
 * above (a unit test checks).
 */
export async function clickOn(
  a: Pick<AppHarness, "ui" | "zoom" | "input">,
  target: ClickTarget,
  opts: {
    button?: "left" | "right" | "middle";
    clickCount?: number;
    /** Keys held through the click (an Alt+click). */
    modifiers?: KeyModifier[];
  } = {},
): Promise<void> {
  const { button = "left", clickCount = 1, modifiers = [] } = opts;
  const el =
    typeof target === "string"
      ? `document.querySelector(${JSON.stringify(target)})`
      : `(${target.js})`;
  const name = typeof target === "string" ? target : target.js;
  const m = (await a.ui(`(async () => {
    const el = ${el};
    if (!el) return { problem: "there is no such element" };
    const centre = () => { const r = el.getBoundingClientRect();
      return { r, x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
    // the mouse is hit-tested against the scroll position the compositor has drawn, which
    // trails the script's scroll by a frame: wait for two frames, then measure
    const drawn = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const hit = (c) => { const at = document.elementFromPoint(c.x, c.y);
      return at === el || el.contains(at); };
    let c = centre();
    if (c.x < 0 || c.y < 0 || c.x >= innerWidth || c.y >= innerHeight) {
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      await drawn();
      c = centre();
    } else if (c.r.width > 0 && c.r.height > 0 && !hit(c)) {
      // on the page but outside the visible part of a scrolling panel (a small window): scrolled
      // to only as far as it takes; an element already shown that something covers stays put
      el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      await drawn();
      c = centre();
    }
    if (c.r.width === 0 || c.r.height === 0)
      return { problem: "it has no size (" + c.r.width + "x" + c.r.height + ")" };
    const at = document.elementFromPoint(c.x, c.y);
    if (at !== el && !el.contains(at))
      return { problem: "a click at its centre (" + Math.round(c.x) + ", " + Math.round(c.y) +
        ") would land on " + (at ? at.outerHTML.slice(0, 100) : "nothing") + ", not on it" };
    return { x: c.x, y: c.y };
  })()`)) as { problem: string } | { x: number; y: number };
  if ("problem" in m) throw new Error(`clickOn(${name}): ${m.problem}`);
  const zoom = await a.zoom();
  const x = Math.round(m.x * zoom);
  const y = Math.round(m.y * zoom);
  a.input({ type: "mouseMove", x, y, modifiers });
  for (let n = 1; n <= clickCount; n++) {
    a.input({ type: "mouseDown", x, y, button, clickCount: n, modifiers });
    a.input({ type: "mouseUp", x, y, button, clickCount: n, modifiers });
  }
}

/**
 * Closes every open menu (`[role=menu]`) with Escape, one level at a time, and waits until none
 * is left. For an afterEach in a file whose tests share one window: a test that fails with a menu
 * open must not leave it over what the next test clicks or drags.
 */
export async function closeMenus(
  a: Pick<AppHarness, "ui" | "settle" | "waitFor" | "input">,
): Promise<void> {
  const OPEN = "!!document.querySelector('[role=menu]')";
  for (let i = 0; i < 5 && (await a.ui(OPEN)); i++) {
    press(a, "Escape");
    await a.settle();
  }
  await a.waitFor(`!(${OPEN})`, { label: "no menu left open" });
}

/** Ends the app's GPU process and returns once the app has a new one. */
export async function endGpu(
  a: Pick<AppHarness, "gpuPid">,
  from?: "outside",
  signal: NodeJS.Signals = "SIGKILL",
): Promise<void> {
  const pid = await a.gpuPid(from);
  if (!pid) throw new Error("the app has no GPU process");
  process.kill(pid, signal);
  await vi.waitFor(
    async () => {
      const now = await a.gpuPid(from);
      expect(now).not.toBeNull();
      expect(now).not.toBe(pid);
    },
    { timeout: OPEN_WAIT_MS },
  );
  await a.gpuPid("outside"); // the wait asked again: the next kill isn't the test's own
}

/**
 * The bound on "the page has handled the input and drawn it": `waitFor`'s default on a normal disk
 * (`defaultWaitMs`), and the bound on each of `settle()`'s two waits in turn (marker seen, then
 * frames drawn), so one settle() can take up to twice this before it fails. One number, so a settle() never gives up on a loaded
 * page sooner than the wait right after it would. 10 s: under CPU load a frame can take seconds;
 * a bound only decides how long a real failure takes to report.
 */
export const INPUT_WAIT_MS = 10_000;

/**
 * The bound on what follows an open, a relaunch or a renderer restart: `launchApp`'s wait for
 * its launch folder, a page reload, and the tests' waits for what such a step writes or shows
 * (a crash report on disk, `lastProject` saved, the crash dialog after a relaunch, the toast
 * after a renderer restart). Longer than INPUT_WAIT_MS because the first open bundles the
 * project with esbuild, and a relaunch starts a whole app, which alone can take seconds on a
 * loaded machine. Like INPUT_WAIT_MS, it only decides how long a real failure takes to report.
 */
export const OPEN_WAIT_MS = 20_000;

export { slowWritesMs };

/**
 * The default bound of `waitFor` and `whenSettled`: INPUT_WAIT_MS, plus the time one project save
 * takes in the slow-disk mode (`slowMs` each file step). A save takes about 8.5 s at 400 ms a
 * step, so a short stall of the machine failed a save that worked (#546).
 */
export const defaultWaitMs = (slowMs: number) => INPUT_WAIT_MS + slowWritesMs(1, slowMs);

/**
 * The bound on a launched page's first drawn frame: `launchApp` waits for it before it returns
 * (the barrier's marker still gets INPUT_WAIT_MS; only the frames wait gets this). A first frame
 * later than INPUT_WAIT_MS passes but is logged, so a slow start stays visible.
 * Until Chromium's GPU process is up, the page draws nothing (no animation frames, no resize
 * observers, no canvas commits) while its scripts and the DOM carry on. From a cold disk that
 * took 5 to 9 s on GitHub's Ubuntu runners, and over 10 s on a degraded one (issue #77), which
 * failed tests whose own bounds started counting inside the stall. 30 s, as the render host's
 * cold-start limit for the same wait (docs/guide/rendering.md). Like the others, it only decides
 * how long a real failure takes to report.
 */
export const FIRST_FRAME_WAIT_MS = 30_000;

/**
 * How long a test may wait for an off-screen page to paint a given amount of frames (#260's
 * regression test: 1.5 GB of them). Frame rates differ a lot by machine: about 40 a second on
 * the dev machine, perhaps under 10 on a 2-core CI runner with software drawing. 45 s leaves room
 * for that inside a test's 60 s timeout; it only decides how long a real failure takes to report.
 */
export const FRAMES_WAIT_MS = 45_000;

/** Writes a slow-start line to stderr, and to the GitHub step summary when there is one. */
function reportSlowStart(line: string): void {
  process.stderr.write(`${line}\n`);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `- ${line}\n`);
}

/**
 * True once no animation or transition in the page is still running (infinite ones, such as a
 * spinner, never finish and are not counted): what a screenshot waits for instead of a delay.
 */
export const ANIMATIONS_DONE = `document.getAnimations().every((x) => x.playState !== "running" ||
  x.effect?.getComputedTiming().iterations === Infinity)`;

/** The strip holding panel `id` as RECORD_STRIP writes one frame, read now (null: not found). */
export const STRIP_NOW = (id: string) => `(() => {
  const s = document.querySelector('[data-dock] .k-tab[data-panel="${id}"]')?.closest('.dv-tabs-container');
  if (!s) return null;
  const o = s.getBoundingClientRect().left;
  return [...s.querySelectorAll('.k-tab')].map((t) =>
    t.dataset.panel + '@' + Math.round(t.getBoundingClientRect().left - o)).join(' '); })()`;
/** Starts recording, on every frame, the tabs of the strip holding panel `id`: each tab's panel
    and its painted left edge within the strip (transforms included), as one string per frame.
    Stop it and read the frames with STRIP_FRAMES. */
export const RECORD_STRIP = (id: string) => `(() => {
  const frames = (window.__stripFrames = []);
  window.__stripRec = true;
  const tick = () => {
    const f = ${STRIP_NOW(id)};
    if (f !== null) frames.push(f);
    if (window.__stripRec && frames.length < 600) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return true; })()`;
/** Stops RECORD_STRIP and returns its frames (also safe to run when nothing records). */
export const STRIP_FRAMES = "(window.__stripRec = false, window.__stripFrames ?? [])";
/** The frames of a STRIP_FRAMES recording that show the tabs in the order of `last` (the settled
    strip) but not where `last` has them: a tab drawn away from its place, then moving to it. */
export function shiftedFrames(frames: string[], last: string): string[] {
  const order = (f: string) => f.replace(/@-?\d+/g, "");
  return frames.filter((f) => order(f) === order(last) && f !== last);
}

export interface WaitOptions {
  /** How long to poll before failing (default `defaultWaitMs`: INPUT_WAIT_MS on a normal disk). */
  timeoutMs?: number;
  /** Fail at once if `js` is already true: the wait must be for the effect of what comes next. */
  mustStartFalse?: boolean;
  /** Names the effect in the error message. */
  label?: string;
}

/** A key held through a drag's moves (see `moveHeld`). */
export type HeldModifier = "shift" | "control" | "meta";

/** One extra window of the app (ADR 0016), as `a.win(key)` drives it. */
export interface WindowDriver {
  /** Evaluates JS in the page's realm (one page draws every window) with `document` and `window`
      bound to this window's, once the main window's input sent before it is handled. */
  ui(js: string): Promise<unknown>;
  /** Polls `ui(js)` until it is truthy, as the harness's `waitFor` (false while the window is
      not open). */
  waitFor(js: string, opts?: WaitOptions): Promise<void>;
  /** The harness's `settle()`, then two of this window's frames: input sent to it is handled
      and drawn. */
  settle(): Promise<void>;
  /** Evaluates JS in the window's own realm (the empty window page's), not the page's. */
  own(js: string): Promise<unknown>;
  /** Sends one input event to this window (focused first: an off-screen window never focused
      gets no real input). */
  input(ev: AppInput): Promise<void>;
  /** The window as PNG, or only `rect` of it (page pixels). Rejects for an off-screen window:
      Electron 45 captures those empty (ADR 0016, answer 6). */
  capture(rect?: { x: number; y: number; width: number; height: number }): Promise<Buffer>;
  /** The native window's title. */
  title(): Promise<string>;
  /** Asks the window to close, as the OS's close button does; true when it is still open after. */
  closeWindow(): Promise<boolean>;
  /** Main destroys the window on its own (as its close backstop does): no unload, no pagehide. */
  destroy(): Promise<void>;
  bounds(): Promise<{ x: number; y: number; width: number; height: number }>;
  /** Moves and resizes the window, as a user would; resolves with its bounds after. */
  setBounds(b: { x: number; y: number; width: number; height: number }): Promise<{
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
  /** The page area's size (the window less the frame the system draws around it, if any). */
  contentSize(): Promise<{ width: number; height: number }>;
  /** Resizes the page area, the window's place kept, as a user would; resolves with its size
      after (another size when the window manager gave one). */
  setContentSize(size: { width: number; height: number }): Promise<{
    width: number;
    height: number;
  }>;
  focused(): Promise<boolean>;
  /** The URL its webContents shows. */
  url(): Promise<string>;
  /** What its webContents was made with (preload, sandbox, session) and whether off-screen. */
  prefs(): Promise<{
    preload: string;
    sandbox?: boolean;
    contextIsolation?: boolean;
    nodeIntegration?: boolean;
    offscreen: boolean;
    sameSession: boolean;
  }>;
  /** Its webContents' zoom factor. */
  zoom(): Promise<number>;
  /** As the harness's `axNode`, in this window's accessibility tree. */
  axNode(selector: string): Promise<{ ignored: boolean; reasons: string[]; name: unknown } | null>;
  axNames(): Promise<ReturnType<typeof auditNames>>;
  /** As the harness's `ime`, to this window's focused element. */
  ime(step: { compose: string } | { commit: string }): Promise<void>;
  /** As the harness's `editCommand`, in this window. */
  editCommand(what: EditCommand): Promise<boolean>;
}

/** What `frames()` gives: off-screen frames painted, their bytes, main's memory (MB) now and at
    its peak since the launch. */
export interface FrameStats {
  painted: number;
  bytes: number;
  mainMb: number;
  peakMainMb: number;
}

/** One menu of the Mac's menu bar: its commands' items. */
export interface NativeMenu {
  title: string;
  items: { id: string; label: string; off: boolean; checked?: boolean }[];
}

export interface AppHarness {
  /**
   * How long the page took to draw its first frame, from the app's start (ms), or null for a
   * launch without test hooks. Over INPUT_WAIT_MS it is also logged (see `launchApp`'s `log`).
   */
  readonly firstFrameMs: number | null;
  /**
   * Evaluates JS in the UI window (a promise result is awaited), once the page has handled every
   * input sent before the call (input-order.ts): a read straight after `press` sees what the
   * key's handlers did. An effect the page makes later (on a frame, a timer, an IPC answer) still
   * needs a wait (`waitFor`, `expectChange`, `settle`).
   */
  ui(js: string): Promise<unknown>;
  /** Sends one input event without waiting for it (events stay in order; see `settle`). A read
      after raw input needs a wait for its effect first (scripts/test/no-input-reads.test.ts). */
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
  /**
   * `settle()`, then resolves once the app has nothing left in progress (issue #26): no IPC call
   * or settings write in main (the recent list, the last project, an autosave), no delayed write
   * waiting in the page, no dock slide or finite animation running, no preview render owed; on
   * the page, two frames in a row. It looks at the page and main in turn until a look at main
   * finds no work started since the last one. Wait with it after input whose effect is a write
   * or a slide, before reading what was saved or measuring. Fails, naming what is still busy,
   * after `timeoutMs` (default `defaultWaitMs`: INPUT_WAIT_MS on a normal disk). Needs test hooks.
   */
  whenSettled(timeoutMs?: number): Promise<void>;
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
  /**
   * A drag in its phases, for tests that look or press keys between them: `press(at)` puts the
   * left button down, `moveHeld(to)` moves there in `steps` moves (default 1) from where the
   * pointer last was, and `release(at)` lets go. Each move always says the left button is held
   * (`leftbuttondown`, merged with `modifiers`): without it, a move may not reach the element
   * that captured the pointer. Each only sends input, as `input` does: `settle()` before reading.
   * Never "alt": Linux window managers take Alt+drag.
   */
  press(at: [number, number]): void;
  moveHeld(to: [number, number], opts?: { modifiers?: HeldModifier[]; steps?: number }): void;
  release(at: [number, number]): void;
  /** Presses at `from`, moves to `to` in `steps` moves, releases; returns after `settle()`. */
  drag(
    from: [number, number],
    to: [number, number],
    opts?: { steps?: number; esc?: boolean },
  ): Promise<void>;
  /** Resizes the window (outer size), as a user dragging its edge would. */
  resize(width: number, height: number): Promise<void>;
  /** Set an off-screen page size independently of the host desktop. */
  emulateViewport(width: number, height: number): Promise<void>;
  /** The window as PNG, or only `rect` of it (page pixels). */
  capture(rect?: { x: number; y: number; width: number; height: number }): Promise<Buffer>;
  /** Makes the page see prefers-reduced-motion (as the OS setting would), so animations are instant. */
  reducedMotion(on: boolean): Promise<void>;
  /** The first element matching `selector` in Chromium's accessibility tree: whether it is
      ignored (and why: "inertElement" behind a modal dialog, say) and its name; null if none. */
  axNode(selector: string): Promise<{ ignored: boolean; reasons: string[]; name: unknown } | null>;
  /** Focusable names and findings from the whole Chromium accessibility tree. */
  axNames(): Promise<ReturnType<typeof auditNames>>;
  /** An input method's step at the focused element, through the DevTools protocol: `compose`
      opens or updates a composition with that text, `commit` ends it with its text (an IME's or
      a dictation tool's). Resolves once sent; `settle()` before reading its effect. */
  ime(step: { compose: string } | { commit: string }): Promise<void>;
  /** Console errors the UI window has logged so far. */
  errors(): Promise<string[]>;
  /** Folders the running app was asked to open (its own launch folder, then later launches). */
  folders(): Promise<string[]>;
  /**
   * What "Restart now" did, in order: the driver replaces the relaunch and the exit (the app keeps
   * running), recording the relaunch plan and what settings.json and state.json held at the
   * relaunch, and the exit code.
   */
  restarts(): Promise<
    { step: "relaunch" | "exit"; plan?: unknown; code?: number; files?: Record<string, unknown> }[]
  >;
  /** The clipboard's text: the system's, on a developer's Mac the test's (own-clipboard.ts). */
  clipboardText(): Promise<string>;
  /** The clipboard's picture as PNG, null when it holds none. */
  clipboardPicture(): Promise<Buffer | null>;
  /** Runs a text field's edit command in the window as the native Edit menu does (macOS:
      `editKey`). */
  editCommand(what: EditCommand): Promise<boolean>;
  /** The native window's title. */
  title(): Promise<string>;
  /** Whether the window is visible (`mode: "shown"` launches it so) and how often it was hidden
      (the ending hides it first: `hideWindow` in end-run.ts). */
  windowShown(): Promise<{ visible: boolean; hides: number }>;
  /** Asks the window to close, as the OS's close button does; true when it is still open after. */
  closeWindow(): Promise<boolean>;
  /** The page's zoom factor (Interface Size). Input events take window coordinates: multiply a
      `getBoundingClientRect` point by it. */
  zoom(): Promise<number>;
  /** Every native text field menu opened so far (text-menu.ts), recorded instead of shown: each
      item's role and whether it is enabled. */
  textMenus(): Promise<{ role: string; enabled: boolean }[][]>;
  /** Runs an item of the last text menu as choosing it does; false when it is missing or greyed. */
  textMenuRun(role: "paste" | "copy" | "cut" | "selectAll" | "undo"): Promise<boolean>;
  /** Dismisses the open text menu (Escape or a click elsewhere); choosing an item closes it too. */
  textMenuClose(): Promise<void>;
  /** The main window's minimum size (outer, as Electron's `getMinimumSize`). */
  minimumSize(): Promise<[number, number]>;
  /** True when Electron's own native menu bar exists or shows (it should not: the app draws its own). */
  nativeMenu(): Promise<boolean>;
  /** Shows the window and puts the app in front, where the system's real keys go; its pid. */
  toFront(): Promise<{ pid: number }>;
  /** The menus in the Mac's menu bar, without macOS's own items; `choose` picks the command's item
      first, as a click in the open menu does. Tests use menu-bar.ts. */
  menuBar(choose?: string): Promise<NativeMenu[]>;
  /** The app's Linux desktop name (CHROME_DESKTOP in the main process), or null. */
  desktopName(): Promise<string | null>;
  /** How long the app's file steps wait first (its slow-disk mode, from KINETIC_SLOW_IO); 0 when off. */
  slowIoMs(): Promise<number>;
  /**
   * Resolves once every project snapshot asked for so far has ended (the open's own runs on after
   * the open; `whenSettled()` does not wait for it). Before a test
   * reads the snapshots folder or moves the project's folder (on Windows, open files hold it).
   * Bound: OPEN_WAIT_MS (what an open writes) plus, in the slow-disk mode, `SNAPSHOT_STEPS` slowed
   * steps.
   */
  snapshotsTaken(): Promise<void>;
  /**
   * Moves (renames) a project folder the app has opened, as a user would in the file manager:
   * first waits for main's work (`whenSettled()`: a write or read still running) and for the
   * snapshots (`snapshotsTaken()`), since on Windows a file the app still has open inside the
   * folder makes the rename fail with EPERM (#310: the open's snapshot, still copying into
   * `<project>/.kinetic/snapshots/`). The one way an integration test moves a folder
   * (scripts/test/no-bare-folder-move.test.ts). After a real close the app itself must
   * have drained its snapshots: rename immediately and check without waiting (#283).
   */
  moveFolder(from: string, to: string, state?: "closed"): Promise<void>;
  /** Lets go every safe zones library read `libraryDelayMs` holds ("hold"), and later ones. */
  releaseLibraryReads(): Promise<void>;
  /** On: every settings file write waits at a gate until off, as on a stalled disk (#182); for a
      test that holds a write at quit. `file` (settings.json, say): only that file's writes;
      "snapshots": the files of a project snapshot being made; "imports": the copies an import makes. */
  holdWrites(on: boolean, file?: string): Promise<void>;
  /** A second launch hands `folder` over now (main's `second-instance` event, sent by the driver). */
  launchArrives(folder?: string): Promise<void>;
  /** What the ending so far logged as going wrong or late (it answers during the ending too). */
  endingNotes(): Promise<string[]>;
  /** Sends one phase of a native drag of these files or folders over the window, at a place on
      the page (CSS pixels; default 400, 300). */
  dragFiles(
    phase: "dragEnter" | "dragOver" | "drop" | "dragCancel",
    files: string[],
    at?: { x: number; y: number },
  ): Promise<void>;
  /** What Import Files… and Find File… get from the file dialog from now on, as `pickedFiles`
      sets it for a launch; none cancels it. */
  pickFiles(files: string[]): Promise<void>;
  /** Reloads the UI window's page (from main) and returns once the new page has loaded. */
  reload(): Promise<void>;
  /** The main window gains the focus, as Alt+Tab or a click on it gives it (from an extra
      window: main's page then hears focus and is the current window). */
  focusMain(): Promise<void>;
  /** Makes the UI window's renderer process crash. */
  crashRenderer(): Promise<void>;
  /** The UI window's renderer process id, for a test that ends it from outside the app (as the
      out-of-memory killer does), unlike `crashRenderer`, which the driver knows about. */
  rendererPid(): Promise<number>;
  /** This app's own GPU process id, or null while none runs (Chromium starts another when it ends).
      The kill that follows counts as the test's own, or as one `from` outside, which fails the
      test (`endGpu`). */
  gpuPid(from?: "outside"): Promise<number | null>;
  /** The off-screen frames painted so far and their bytes, and the main process's memory now and
      at its peak while they were (#260: dead frames must not pile up there). */
  frames(): Promise<FrameStats>;
  /** Since the last call, in ms: how late main's event loop ran (99th percentile, with the 5 ms
      between looks at it), and when each off-screen frame was painted. The first call only starts it. */
  pace(): Promise<{ mainLag: number; painted: number[] }>;
  /** Sends the app a signal (SIGTERM as at logout) and waits for it to exit. */
  signal(sig: NodeJS.Signals): Promise<void>;
  /** Closes the window with no question open, as its close button does, and waits for the app
      to quit by itself (the last window gone quits it). */
  closeToQuit(): Promise<void>;
  /** Runs `act`, page code or a function (an act that should end the app: a question's Quit
      button), and waits for the app to exit by itself. */
  endsBy(act: string | (() => Promise<unknown>)): Promise<void>;
  /** Kills the app without letting it quit (as a crash or a power cut would). */
  kill(): Promise<void>;
  /** One extra window, by key (ADR 0016). */
  win(key: string): WindowDriver;
  /** The keys of the extra windows main's window host has now. */
  windows(): Promise<string[]>;
  /** How many windows the app has (the main one and every extra one, refused ones included). */
  allWindows(): Promise<number>;
  /** Whether Chromium throttles the main page while its window is hidden (it must not: every
      window's timers run in that page, ADR 0016). */
  mainThrottling(): Promise<boolean>;
  /** The app's own quit; resolves with how often the window was hidden by then (the ending
      hides it first, when it was shown). "cleanup": see `Driver.quit`. */
  quit(how?: "cleanup"): Promise<QuitAnswer>;
  userDataDir: string;
  /** The diagnostics folder this launch writes to. */
  diagnosticsDir: string;
}

/**
 * The slow-disk canary each launch runs: why a run that sets `KINETIC_SLOW_IO` has an app whose
 * file steps are not slowed (`appMs`, the app's own delay), or undefined. Such a run would pass
 * for the wrong reason, and in every shard of the slow-disk CI run, not only the one that holds
 * app-shell's canary test.
 */
export function slowDiskMismatch(env: NodeJS.ProcessEnv, appMs: number): string | undefined {
  const set = env.KINETIC_SLOW_IO;
  if (!set || !(Number(set) > 0) || appMs > 0) return undefined;
  return `launch: KINETIC_SLOW_IO=${set} is set but the app's file steps are not slowed`;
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
   * "shown": off-screen too, but the window is marked shown (`isVisible()` true), so what acts
   * only on a visible window runs, such as the ending's hide; nothing appears on a screen.
   */
  mode?: "offscreen" | "hidden" | "shown";
  /** Exposes the window.__kinetic* handles (default true); false is a normal launch. */
  testHooks?: boolean;
  /** Extra command-line switches for Electron (e.g. "--no-sandbox"). */
  args?: string[];
  /** How long to wait for `folder` to be handled (default OPEN_WAIT_MS). */
  openTimeoutMs?: number;
  /** Test of the harness only: the app gets `folder` this much later, as a slow open would. */
  openDelayMs?: number;
  /** The folder of `<code>.json` language files main reads instead of its own (test hooks only). */
  localesDir?: string;
  /** The file settings export and import use instead of a dialog (test hooks only). */
  settingsFile?: string;
  /** The project picker response in tests. An empty string cancels. */
  pickedProject?: string;
  /** What Import Files… gets from the file dialog (full paths; test hooks only). */
  pickedFiles?: string[];
  /** What Choose… in the Export Video dialog gets from the folder dialog; "" cancels (test hooks
      only). */
  pickedExportFolder?: string;
  /** The file Save Frame as Picture… gets from the save dialog; "" cancels (test hooks only). */
  pickedFrameFile?: string;
  /** What every update check answers (a `CheckResult`) instead of asking GitHub (test hooks
      only). */
  updateCheck?: unknown;
  /** The file every update download gets instead of GitHub's (test hooks only); it lands in the
      profile's `downloads` folder. */
  updateFile?: string;
  /** Reads of the safe zones library answer this much later (a slow disk): the first read waits
      the first value, each later one the next, the last repeating. "hold": that read waits until
      `releaseLibraryReads()`, however long the launch took. */
  libraryDelayMs?: (number | "hold")[];
  /** Test of the harness only: its GPU process is held this long at its start (Linux). */
  gpuHoldMs?: number;
  /** Test of the harness only: JS run in the page before the launch waits for its first frame. */
  beforeFirstFrame?: string;
  /**
   * Test of the harness only: the driver ignores the shell's mount signal and reports the launch
   * as never mounted after this many ms (instead of NEVER_MOUNTED_MS in app-driver.ts).
   */
  ignoreMountMs?: number;
  /** Where a slow start is reported (default: stderr, and the GitHub step summary in CI). */
  log?: (line: string) => void;
}): Promise<AppHarness> {
  const ownDir = o.userDataDir === undefined;
  const userDataDir = o.userDataDir ?? newProfileDir();
  const started = Date.now();
  let firstFrameMs: number | null = null;
  const driver = await startDriver({
    script: "test-app-driver.cjs",
    ...(o.args ? { args: o.args } : {}),
    ...(o.gpuHoldMs ? { gpuHoldMs: o.gpuHoldMs } : {}),
    // a profile the harness made goes with the app, however it ended (`tearDown`)
    ...(ownDir ? { ownedDirs: [userDataDir] } : {}),
    env: {
      // golden shots must not move with the latest git tag (the status bar shows the version)
      KINETIC_TEST_APP_VERSION: "0.0.0-test",
      // which file a renderer loss the test did not cause is noted under (app-driver.ts)
      KINETIC_TEST_FILE: basename(expect.getState().testPath ?? ""),
      KINETIC_USER_DATA: userDataDir,
      ...(o.diagnosticsDir ? { KINETIC_DIAGNOSTICS_DIR: o.diagnosticsDir } : {}),
      KINETIC_WINDOW_SIZE: JSON.stringify({ width: o.size[0], height: o.size[1] }),
      ...(o.folder ? { KINETIC_FOLDER: o.folder } : {}),
      ...(o.testHooks === false ? { KINETIC_TEST_HOOKS: "0" } : {}),
      ...(o.mode === "hidden" || o.mode === "shown" ? { KINETIC_WINDOW_MODE: o.mode } : {}),
      ...(o.openDelayMs ? { KINETIC_TEST_OPEN_DELAY_MS: String(o.openDelayMs) } : {}),
      ...(o.localesDir ? { KINETIC_TEST_LOCALES_DIR: o.localesDir } : {}),
      ...(o.pickedProject !== undefined ? { KINETIC_TEST_OPEN_FOLDER: o.pickedProject } : {}),
      ...(o.pickedFiles ? { KINETIC_TEST_IMPORT_FILES: JSON.stringify(o.pickedFiles) } : {}),
      ...(o.pickedExportFolder !== undefined
        ? { KINETIC_TEST_EXPORT_FOLDER: o.pickedExportFolder }
        : {}),
      ...(o.pickedFrameFile !== undefined ? { KINETIC_TEST_FRAME_FILE: o.pickedFrameFile } : {}),
      ...(o.settingsFile ? { KINETIC_TEST_SETTINGS_FILE: o.settingsFile } : {}),
      ...(o.updateCheck ? { KINETIC_TEST_UPDATE_CHECK: JSON.stringify(o.updateCheck) } : {}),
      ...(o.updateFile ? { KINETIC_TEST_UPDATE_FILE: o.updateFile } : {}),
      ...(o.ignoreMountMs ? { KINETIC_TEST_IGNORE_MOUNT_MS: String(o.ignoreMountMs) } : {}),
      ...(o.libraryDelayMs ? { KINETIC_TEST_LIBRARY_DELAY_MS: o.libraryDelayMs.join(",") } : {}),
    },
  });

  // Input is fire-and-forget; a read of the page waits until the page has handled the input sent
  // before it, and an expectChange's first check holds later input (input-order.ts).
  const barrier = (timeoutMs = INPUT_WAIT_MS, framesMs = timeoutMs) =>
    driver.call({ cmd: "barrier", timeoutMs, framesMs });
  const evalUi = (js: string) => driver.call<unknown>({ cmd: "eval", js });
  const order = inputOrder<AppInput>({
    send: (ev) => {
      driver.call({ cmd: "input", ev }).catch(() => {});
    },
    barrier: () => barrier(),
    handled: () => driver.call({ cmd: "handled", timeoutMs: INPUT_WAIT_MS }),
    evalUi,
  });
  const { settle } = order;
  // refuses input from a test that has ended (test-gate.ts)
  const input = (ev: AppInput) => {
    assertTestLive("input");
    order.input(ev);
  };
  // set once the launch has asked the app how slow its disk is, before any of these waits
  let waitMs = INPUT_WAIT_MS;
  const whenSettled = (timeoutMs = waitMs) =>
    settledLoop(
      {
        settle,
        page: async (ms) =>
          (await evalUi(
            `window.__kineticSettled?.whenSettled(${ms}) ?? { ok: false, busy: ["(no test hooks)"] }`,
          )) as { ok: boolean; busy?: string[] },
        idle: (ms, since) =>
          driver.call<{ started: number; labels: string[] }>({ cmd: "idle", timeoutMs: ms, since }),
      },
      timeoutMs,
    );
  const waitFor = async (js: string, opts: WaitOptions = {}) => {
    const timeoutMs = opts.timeoutMs ?? waitMs;
    const label = opts.label ?? js;
    if (opts.mustStartFalse && (await order.firstCheck(js)))
      throw new Error(`expectChange(${label}): already true before the input`);
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (await order.read(js)) return;
      // timing-budget: a hang bound, named (waitFor's timeoutMs), not a speed claim
      if (Date.now() > deadline) {
        throw new Error(`waitFor(${label}): still false after ${timeoutMs}ms`);
      }
      await new Promise((r) => setTimeout(r, 10)); // wait-loop
    }
  };
  // Where the pointer last went (press and moveHeld), for the next held move's path.
  let pointerAt: [number, number] = [0, 0];
  // The steps model a real pointer path; the page may coalesce them (as it would a real pointer's).
  const moveHeld = (
    to: [number, number],
    o: { modifiers?: HeldModifier[]; steps?: number } = {},
  ) => {
    const from = pointerAt;
    const steps = Math.max(1, o.steps ?? 1);
    const modifiers = ["leftbuttondown" as const, ...(o.modifiers ?? [])];
    for (let i = 1; i <= steps; i++) {
      input({
        type: "mouseMove",
        x: Math.round(from[0] + ((to[0] - from[0]) * i) / steps),
        y: Math.round(from[1] + ((to[1] - from[1]) * i) / steps),
        modifiers,
      });
    }
    pointerAt = to;
  };
  const press = (at: [number, number]) => {
    pointerAt = at;
    input({ type: "mouseDown", x: at[0], y: at[1], button: "left", clickCount: 1 });
  };
  const release = (at: [number, number]) => {
    pointerAt = at;
    input({ type: "mouseUp", x: at[0], y: at[1], button: "left", clickCount: 1 });
  };

  const harness: AppHarness = {
    get firstFrameMs() {
      return firstFrameMs;
    },
    userDataDir,
    diagnosticsDir: driver.diagDir,
    input,
    settle,
    whenSettled,
    waitFor,
    expectChange: (js, opts) => waitFor(js, { ...opts, mustStartFalse: true }),
    // once the page has handled the input sent before it: an eval never overtakes it
    ui: (js) => order.read(js),
    press,
    moveHeld,
    release,
    async drag(from, to, opts = {}) {
      press(from);
      moveHeld(to, { steps: opts.steps ?? 10 });
      if (opts.esc) {
        // raw-key: Escape goes down mid-drag, with the button still held
        input({ type: "keyDown", keyCode: "Escape" });
        await settle();
      }
      release(to);
      await settle();
    },
    errors: () => order.readOther(() => driver.call<string[]>({ cmd: "errors" })),
    folders: () => order.readOther(() => driver.call<string[]>({ cmd: "folders" })),
    restarts: () => order.readOther(() => driver.call({ cmd: "restarts" })),
    clipboardText: () => order.readOther(() => driver.call<string>({ cmd: "clipboard" })),
    clipboardPicture: async () => {
      const png = await order.readOther(() =>
        driver.call<string | null>({ cmd: "clipboardPicture" }),
      );
      return png === null ? null : Buffer.from(png, "base64");
    },
    editCommand: (what) =>
      order.readOther(() => driver.call<boolean>({ cmd: "editCommand", what })),
    title: () => order.readOther(() => driver.call<string>({ cmd: "title" })),
    async windowShown() {
      return await driver.call<{ visible: boolean; hides: number }>({ cmd: "windowShown" });
    },
    async closeWindow() {
      return (await driver.call<{ open: boolean }>({ cmd: "closeWindow" })).open;
    },
    zoom: () => order.readOther(() => driver.call<number>({ cmd: "zoom" })),
    minimumSize: () => order.readOther(() => driver.call<[number, number]>({ cmd: "minimumSize" })),
    nativeMenu: () => order.readOther(() => driver.call<boolean>({ cmd: "nativeMenu" })),
    toFront: () => order.readOther(() => driver.call<{ pid: number }>({ cmd: "toFront" })),
    menuBar: (choose) =>
      order.readOther(() =>
        driver.call<NativeMenu[]>({ cmd: "menuBar", ...(choose !== undefined ? { choose } : {}) }),
      ),
    textMenus: () => order.readOther(() => driver.call({ cmd: "textMenus" })),
    textMenuRun: (role) =>
      order.readOther(() => driver.call<boolean>({ cmd: "textMenuRun", role })),
    textMenuClose: async () => {
      await order.readOther(() => driver.call({ cmd: "textMenuClose" }));
    },
    async desktopName() {
      return await driver.call<string | null>({ cmd: "desktopName" });
    },
    async slowIoMs() {
      return await driver.call<number>({ cmd: "slowIoMs" });
    },
    async snapshotsTaken() {
      const timeoutMs =
        OPEN_WAIT_MS + SNAPSHOT_STEPS * (await driver.call<number>({ cmd: "slowIoMs" }));
      await driver.call({ cmd: "snapshotsTaken", timeoutMs });
    },
    async moveFolder(from, to, state) {
      if (state === "closed") {
        renameSync(from, to);
        if (await driver.call<number>({ cmd: "snapshotCount" }))
          throw new Error("Snapshot still running after Close Project");
        return;
      }
      await harness.whenSettled();
      await harness.snapshotsTaken();
      renameSync(from, to);
    },
    async releaseLibraryReads() {
      await driver.call({ cmd: "releaseLibraryReads" });
    },
    async holdWrites(on, file) {
      await driver.call({ cmd: "holdWrites", on, ...(file !== undefined ? { file } : {}) });
    },
    async launchArrives(folder) {
      await driver.call({ cmd: "launchArrives", ...(folder !== undefined ? { folder } : {}) });
    },
    async endingNotes() {
      return await driver.call<string[]>({ cmd: "endingNotes" });
    },
    async dragFiles(phase, files, at = { x: 400, y: 300 }) {
      await driver.call({ cmd: "dragFiles", phase, files, at });
    },
    async pickFiles(files) {
      await driver.call({ cmd: "pickFiles", files });
    },
    async emulateViewport(width, height) {
      await driver.call({ cmd: "emulateViewport", width, height });
    },
    async resize(width, height) {
      await driver.call({ cmd: "resize", width, height });
    },
    async capture(rect) {
      return Buffer.from(
        await order.readOther(() =>
          driver.call<string>({ cmd: "capture", ...(rect ? { rect } : {}) }),
        ),
        "base64",
      );
    },
    async reducedMotion(on) {
      await driver.call({ cmd: "reducedMotion", on });
    },
    async axNode(selector) {
      return await driver.call({ cmd: "axNode", selector });
    },
    axNames: () =>
      order.readOther(() => driver.call<ReturnType<typeof auditNames>>({ cmd: "axNames" })),
    async ime(step) {
      await driver.call({ cmd: "ime", ...step });
    },
    async reload() {
      await driver.call({ cmd: "reload", timeoutMs: OPEN_WAIT_MS });
    },
    async focusMain() {
      await driver.call({ cmd: "focusMain" });
    },
    async crashRenderer() {
      await driver.call({ cmd: "crashRenderer" });
    },
    async rendererPid() {
      return await driver.call<number>({ cmd: "rendererPid" });
    },
    async gpuPid(from) {
      return await driver.call<number | null>({ cmd: "gpuPid", from });
    },
    async frames() {
      return await driver.call<FrameStats>({ cmd: "frames" });
    },
    pace: () => driver.call({ cmd: "pace" }),
    async signal(sig) {
      await driver.signal(sig);
    },
    async closeToQuit() {
      await driver.closeToQuit();
    },
    async endsBy(act) {
      await driver.endsBy(typeof act === "string" ? () => evalUi(act) : act);
    },
    async kill() {
      await driver.kill();
    },
    async quit(how) {
      return await driver.quit(how);
    },
    win(key) {
      const step = <T>(op: Record<string, unknown>) =>
        order.readOther(() => driver.call<T>({ cmd: "win", key, op }));
      // `js` with `document` and `window` bound to this window's; `absent` runs when it is not open
      const inWin = (js: string, absent: string) =>
        `((w) => { if (!w) ${absent}; return ((document, window) => (${js}))(w.document, w); })(window.__kineticWindows?.get(${JSON.stringify(key)}))`;
      return {
        ui: (js) =>
          order.read(inWin(js, `throw new Error("win(${key}): the page has no such window")`)),
        waitFor: (js, opts = {}) =>
          waitFor(inWin(js, "return false"), { ...opts, label: opts.label ?? `${key}: ${js}` }),
        settle: async () => {
          await settle();
          await order.read(
            inWin(
              "new Promise((r) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => r(true))))",
              "return true",
            ),
          );
        },
        own: (js) => step({ op: "own", js }),
        input: async (ev) => {
          assertTestLive("input");
          await step({ op: "input", ev });
        },
        capture: async (rect) =>
          Buffer.from(await step<string>({ op: "capture", ...(rect ? { rect } : {}) }), "base64"),
        title: () => step({ op: "title" }),
        closeWindow: async () => (await step<{ open: boolean }>({ op: "close" })).open,
        destroy: async () => void (await step({ op: "destroy" })),
        bounds: () => step({ op: "bounds" }),
        setBounds: (bounds) => step({ op: "setBounds", bounds }),
        contentSize: () => step({ op: "contentSize" }),
        setContentSize: (size) => step({ op: "setContentSize", size }),
        focused: () => step({ op: "focused" }),
        url: () => step({ op: "url" }),
        prefs: () => step({ op: "prefs" }),
        zoom: () => step({ op: "zoom" }),
        axNode: (selector) => step({ op: "axNode", selector }),
        axNames: () => step({ op: "axNames" }),
        ime: async (s) => void (await step({ op: "ime", ...s })),
        editCommand: (what) => step({ op: "edit", what }),
      };
    },
    windows: () => order.readOther(() => driver.call<string[]>({ cmd: "windows" })),
    allWindows: () => order.readOther(() => driver.call<number>({ cmd: "allWindows" })),
    mainThrottling: () => driver.call<boolean>({ cmd: "mainThrottling" }),
  };
  try {
    // The first frame, before anything else: until the GPU process is up the page draws
    // nothing, and every wait after this one assumes a page that draws (see FIRST_FRAME_WAIT_MS).
    // A launch without test hooks has no barrier; its tests only read the DOM.
    // The marker gets INPUT_WAIT_MS (a page whose scripts do not answer is an app stall), the
    // frames FIRST_FRAME_WAIT_MS (the GPU process); the driver ends a page that never answers.
    if (o.testHooks !== false) {
      if (o.beforeFirstFrame) await evalUi(o.beforeFirstFrame);
      await barrier(INPUT_WAIT_MS, FIRST_FRAME_WAIT_MS).catch((e: unknown) => {
        throw new Error(
          `launch: no first frame (the page gets ${INPUT_WAIT_MS}ms to handle the barrier's marker, then ${FIRST_FRAME_WAIT_MS}ms to draw): ${(e as Error).message}`,
        );
      });
      firstFrameMs = Date.now() - started;
      // a slow start passes, but stays visible: it is the #77 stall coming back
      // timing-budget: a note in the output, never a failure
      if (firstFrameMs > INPUT_WAIT_MS) {
        (o.log ?? reportSlowStart)(
          `launch: first frame ${firstFrameMs} ms after start (over INPUT_WAIT_MS ${INPUT_WAIT_MS} ms; a cold GPU process, see FIRST_FRAME_WAIT_MS)`,
        );
      }
    }
    const slowMs = await harness.slowIoMs();
    const slowDisk = slowDiskMismatch(process.env, slowMs);
    if (slowDisk) throw new Error(slowDisk);
    waitMs = defaultWaitMs(slowMs);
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
    // the caller never gets the harness, so nothing else would quit this app; a quit that
    // fails is a note after the launch's own error, never in its place
    const notes: string[] = [];
    await harness.quit("cleanup").catch((q: unknown) => {
      notes.push(q instanceof Error ? q.message : String(q));
    });
    throw e instanceof Error ? withNotes(e, notes) : e;
  }
  return harness;
}

/**
 * Skips a test that needs its window at the size it asked for (`size`, window pixels) when the
 * window came out smaller: Windows fits a window to its screen, and the Windows CI runner's is
 * 1024x768, so a 1280x800 window there is narrower, and at Interface Size 2x half that again.
 * Linux tests run on a 2600x1700 virtual display: there a smaller window is a broken setup, so
 * the test goes on and fails by its own checks. Measured on the page (its CSS size times the
 * zoom), so it may be called at any Interface Size.
 */
export async function needsFullSize(
  a: Pick<AppHarness, "ui" | "zoom">,
  size: readonly [number, number],
  ctx: { skip: (note?: string) => void },
): Promise<void> {
  const zoom = await a.zoom();
  const inner = (await a.ui("[window.innerWidth, window.innerHeight]")) as [number, number];
  const got = inner.map((n) => Math.round(n * zoom));
  const shrunk = (got[0] ?? 0) < size[0] - 1 || (got[1] ?? 0) < size[1] - 1;
  if (shrunk && process.platform === "win32")
    ctx.skip(
      `the window came out ${got[0]}x${got[1]}, smaller than the ${size[0]}x${size[1]} asked for`,
    );
}

/**
 * Presses Tab until the keyboard focus is inside `selector` (the page's own menus and bars come
 * first in the tab order, so the count is not fixed). Waits for each press to land; fails if the
 * focus never gets there. Settles first: a panel just shown takes the focus on a frame, and one that
 * did so between two presses sent the walk round again. Returns how many presses it took and the
 * class of the first stop, so a caller can pin the tab order before its target.
 */
export async function tabInto(
  app: AppHarness,
  selector: string,
  maxPresses?: number,
): Promise<{ presses: number; first: string }> {
  const inside = () =>
    app.ui(`!!document.activeElement?.closest(${JSON.stringify(selector)})`) as Promise<boolean>;
  // Which element has the focus, as an identity (not a description: sibling buttons look alike).
  const mark = () => app.ui("window.__tabMark = document.activeElement; true");
  await app.settle();
  // One full cycle of the page's tabbable elements, counted once (tab-limit.ts).
  const tabbable = (await app.ui(
    `document.querySelectorAll(${JSON.stringify(TABBABLE)}).length`,
  )) as number;
  const limit = maxPresses ?? tabLimit(tabbable);
  let first = "";
  for (let i = 0; i < limit; i++) {
    if (await inside()) return { presses: i, first };
    await mark();
    press(app, "Tab");
    await app.waitFor("document.activeElement !== window.__tabMark", {
      label: `Tab press ${i + 1} moves the focus`,
    });
    if (i === 0) first = (await app.ui("document.activeElement?.className ?? ''")) as string;
  }
  if (!(await inside())) throw new Error(tabFailure(selector, limit, tabbable));
  return { presses: limit, first };
}

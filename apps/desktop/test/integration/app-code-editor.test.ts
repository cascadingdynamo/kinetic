/**
 * The Code Editor window (plan Task 48B) in the real app: Edit in Code Editor opens it with the
 * selected clip's file; typing saves after the pause, on close, never mid-composition (#249), one
 * history entry per save on your track; New, Rename and Delete are one entry each and undo; a
 * name outside components/ or project.json is refused under the field; Undo outside the code
 * shows the file's text in place, the cursor kept; the Code panel shows each save; a question in
 * the editor window blocks the main window; a quit saves the typing first. Review 48B: arrows keep
 * the keyboard in the tab strip; the tab's X, Go to File and Keep on Top are 24 px targets; tabs
 * with no room go into a More list; typing a save refused is never dropped unasked (a tab's close,
 * a delete, the quit, Close Project: one question each); a concurrent edit merges or offers
 * one Undo to recover the typing. The window is a real
 * one only on the private display or GitHub's Windows or macOS runner (extra-windows.ts); elsewhere these
 * skip.
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CODE_TAB_POSITION_ID } from "../../src/shared/settings/core.js";
import { GRACE_MS } from "../../src/ui/checks/grace.js";
import { SAVE_PAUSE_MS } from "../../src/ui/code/view/index.js";
import { copyExample } from "../helpers/example.js";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import {
  type AppHarness,
  clickOn,
  editKey,
  INPUT_WAIT_MS,
  launchApp,
  press,
  slowWritesMs,
  typeText,
  type WindowDriver,
} from "./app-harness.js";
import { editingSizes, verifyEditingSize } from "./editing-sizes.js";
import { removeTestDir } from "./electron-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import { MOD } from "./key-chars.js";
import { MENU_ROW, openMenu } from "./menu-bar.js";
import { previewCanvas, previewPixel } from "./preview-pixel.js";

/** The app's Ctrl as aria-keyshortcuts names it: Cmd (Meta) on macOS (key-names.ts). */
const CTRL_ARIA = process.platform === "darwin" ? "Meta" : "Control";

// The slow-disk lane delays each file step. A code change checks the path and hash,
// writes, then reloads the file. A merge can also retry a refused write.
const slow = Number(process.env.KINETIC_SLOW_IO || 0);
const fileTest = (writes: number) => ({
  timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(writes, slow),
});
const fileWait = (label: string, writes = 1) => ({
  label,
  timeoutMs: INPUT_WAIT_MS + slowWritesMs(writes, slow),
});

const TITLE = "components/TitleSlam.ts";
const KEY = "code-editor";
const OPEN = `window.__kineticWindows.keys().includes(${JSON.stringify(KEY)})`;
/** In the editor window: the code view's text (CodeMirror's link from its content element). */
const VIEW = `document.querySelector("[data-code-editor] .cm-content")?.cmTile?.root?.view`;
const DOC = `(${VIEW}?.state.doc.toString() ?? null)`;
const HEAD = `(${VIEW}?.state.selection.main.head ?? null)`;
const ACTIVE = `(document.querySelector('[data-code-editor] [role=tab][aria-selected=true]')?.title || document.querySelector('[data-code-editor] [role=tab][aria-selected=true] .k-filetab-name')?.textContent || null)`;
const SAVE = `(document.querySelector("[data-code-editor] [data-save]")?.dataset.save ?? null)`;
/** The open question's title in a window (null: none). */
const QUESTION = `(document.querySelector('dialog[open] .k-dialog-title')?.textContent ?? null)`;
/** How many questions are open in a window. */
const QUESTIONS = `document.querySelectorAll('dialog[open]').length`;
/** Clicks the open question's button named `name`. */
const answer = (name: string) =>
  `([...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)}).click(), 0)`;
/** Starts counting the code writes main makes (each save, create, rename, delete). */
const COUNT_WRITES = `(window.__codeWrites = [], window.__codeWatch ??= window.__kineticTest.history.onCodeApplied((c) => window.__codeWrites.push(c.kind + ":" + c.file)), 0)`;
const CODE_ENTRIES = `window.__kineticTest.history.entries().filter((e) => typeof e.target === "object")`;
/** Where to keep screenshots for the look review (unset: none kept). */
const SHOTS = process.env.KINETIC_SHOTS_DIR;

const temps: string[] = [];
afterAll(() => {
  for (const d of temps.splice(0)) removeTestDir(d);
});

/** Extra code files, for the tab strip's tests. */
const EXTRA = ["Alpha.ts", "Bravo.ts", "Charlie.ts", "Delta.ts"];

/** A fresh copy of the example project, with the extra code files. */
function project(extra = EXTRA): string {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-code-editor-"));
  temps.push(dir);
  const proj = join(dir, "hello-short");
  copyExample(proj);
  for (const name of extra) writeFileSync(join(proj, "components", name), `// ${name}\n`);
  return proj;
}

/** Starts a command that asks a question, without waiting for it (it ends with the answer). */
const start = (a: AppHarness, id: string) =>
  a.ui(`(window.__kineticTest.api.runCommand(${JSON.stringify(id)}), 0)`);
/** Runs a command, in the window that has the focus (the page's realm: `app.ui`). */
const run = (a: AppHarness, id: string) =>
  a.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(() => 0)`);

/** Selects the title clip and opens the Code Editor with its file, as Edit in Code Editor does. */
async function openEditor(a: AppHarness): Promise<WindowDriver> {
  await a.ui(
    `(window.__kineticPreview.store.setState({ selection: { clips: ["title"], keyframes: [] } }), 0)`,
  );
  await run(a, "code.edit");
  await a.waitFor(OPEN, { label: "the Code Editor window open" });
  await a.waitFor(`window.__kineticWindows.current() === ${JSON.stringify(KEY)}`, {
    label: "the Code Editor has the focus",
  });
  const s = a.win(KEY);
  await s.waitFor(`${DOC} !== null && ${DOC}.length > 0`, { label: "the code shown" });
  return s;
}

/** Opens a code file by its name through Go to File. */
async function goTo(s: WindowDriver, name: string): Promise<void> {
  // MOD: in the code on macOS Ctrl+P is the editor's line up; Cmd+P reaches the command
  press(s, "p", [MOD]);
  await s.waitFor(`!!document.querySelector('.k-menu--filter input')`, {
    label: "Go to File open",
  });
  typeText(s, name);
  await s.settle();
  press(s, "Enter");
  await s.waitFor(`${ACTIVE}?.includes(${JSON.stringify(name)})`, { label: `${name} shown` });
}

const onDisk = (proj: string, file: string) =>
  existsSync(join(proj, file)) ? readFileSync(join(proj, file), "utf8") : null;
/** `file`'s text once main's work is done (a save the page asked for is written), else null. */
async function settledText(a: AppHarness, proj: string, file: string): Promise<string | null> {
  await a.whenSettled();
  return onDisk(proj, file);
}
/** Waits for the typing in the shown file to be saved: Saving (the pause), then Saved. */
async function saved(s: WindowDriver): Promise<void> {
  await s.waitFor(`${SAVE} === "saving"`, { label: "saving shown" });
  await s.waitFor(`${SAVE} === "saved"`, fileWait("saved shown"));
}
const pastPageTimers = async (a: AppHarness, ms: number) => {
  await a.ui(`window.__past = false; setTimeout(() => { window.__past = true; }, ${ms}); true`);
  await a.waitFor("window.__past === true", { timeoutMs: 5000 });
};
/** Hold a page timer until released so the test can observe what precedes the pause,
 * independently of how long main takes to write. The code view uses the main page's timers. */
async function holdTimer(app: AppHarness, delay: number) {
  await app.ui(`(() => {
    const timer = window.setTimeout;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    window.setTimeout = function (fn, ms, ...args) {
      if (ms !== ${delay}) return timer(fn, ms, ...args);
      return timer(() => gate.then(() => fn(...args)), ms);
    };
    window.__restoreTimer = () => { window.setTimeout = timer; release(); delete window.__restoreTimer; };
    return 0;
  })()`);
  return () => app.ui("(window.__restoreTimer(), 0)");
}

const shoot = async (s: WindowDriver, name: string) => {
  if (SHOTS) writeFileSync(join(SHOTS, `${name}.png`), await s.capture());
};

async function undoFromTab(s: WindowDriver) {
  // the keyboard on the active tab: Ctrl+Z is the shared history's
  await s.ui(
    `(document.querySelector("[data-code-editor] [role=tab][aria-selected=true]").focus(), 0)`,
  );
  press(s, "z", ["control"]);
}

describe.skipIf(!realExtraWindows())("the Code Editor window (Task 48B)", () => {
  let app: AppHarness;
  let proj: string;
  let s: WindowDriver;
  let original: string;

  beforeAll(async () => {
    proj = project();
    original = readFileSync(join(proj, TITLE), "utf8");
    app = await launchApp({ size: [1280, 800], folder: proj });
    await app.waitFor("!!window.__kineticPreview.store.getState().project", {
      label: "the project opened",
    });
    // the Code panel, to see each save
    await run(app, "window.show.code");
    s = await openEditor(app);
  });
  afterAll(async () => {
    await app?.quit("cleanup");
  });

  it("opens with the selected clip's file, its tab active, saved", async () => {
    expect(await s.ui(DOC)).toBe(original);
    expect(await s.title()).toMatch(/Code Editor/);
    expect(await s.ui(SAVE)).toBe("saved");
    await shoot(s, "open");
  });

  it("typing, then the pause: one write and one entry on your track; the Code panel shows it", async () => {
    const before = (await app.ui(`${CODE_ENTRIES}.length`)) as number;
    await app.ui(COUNT_WRITES);
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "Home", [MOD]);
    typeText(s, "// a ");
    await s.waitFor(`${DOC}.startsWith("// a")`, { label: "typed" });
    // dirty until the pause: the tab's dot and the status bar's Saving
    await s.waitFor(`${SAVE} === "saving"`, { label: "saving shown" });
    await shoot(s, "dirty-tab");
    await s.waitFor(`${SAVE} === "saved"`, fileWait("saved shown"));
    expect(await settledText(app, proj, TITLE)).toBe(`// a ${original}`);
    // one write (entries of one file join within 10 s, so the writes are counted themselves)
    expect(await app.ui("window.__codeWrites")).toEqual([`write:${TITLE}`]);
    const entries = (await app.ui(CODE_ENTRIES)) as { by: string; track: string }[];
    expect(entries.length).toBe(before + 1);
    expect(entries.at(-1)).toMatchObject({ by: "you", track: "you", target: { file: TITLE } });
    // the Code panel (main window) shows the saved text
    await app.waitFor(
      `document.querySelector(".code-viewer .cm-content")?.cmTile?.root?.view?.state.doc.toString().startsWith("// a")`,
      { label: "the Code panel shows the save" },
    );
  });

  it("a composition is never saved half-way (#249)", async () => {
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "End", [MOD]);
    await s.settle();
    const was = await settledText(app, proj, TITLE);
    await app.ui(COUNT_WRITES);
    await s.ime({ compose: "か" });
    await s.ime({ compose: "かん" });
    // settle() and whenSettled() send a marker key to the main window. Keep input
    // with the editor throughout the composition, including while the pause passes.
    await s.waitFor(`${VIEW}.compositionStarted && ${DOC}.endsWith("かん")`, {
      label: "composing",
    });
    await pastPageTimers(app, SAVE_PAUSE_MS);
    expect(await s.ui(`${VIEW}.compositionStarted`)).toBe(true);
    expect(await app.ui("window.__codeWrites")).toEqual([]);
    await s.ime({ commit: "漢" });
    await saved(s);
    expect(await settledText(app, proj, TITLE)).toBe(`${was}漢`);
    expect(await app.ui("window.__codeWrites")).toEqual([`write:${TITLE}`]);
  });

  it("Undo outside the code shows the file's earlier text in place, the cursor kept", async () => {
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "Home", [MOD]);
    typeText(s, "zz");
    await saved(s);
    expect((await settledText(app, proj, TITLE))?.startsWith("zz")).toBe(true);
    // the cursor mid-file, below the line that changes: it stays at its place in the text (a
    // whole-document replace would put it at the end)
    await s.ui(
      `(${VIEW}.dispatch({ selection: { anchor: Math.floor(${DOC}.length / 2) } }), ${VIEW}.focus(), 0)`,
    );
    const mid = (await s.ui(HEAD)) as number;
    const after = (await s.ui(`${DOC}.slice(${mid})`)) as string;
    await undoFromTab(s);
    await s.waitFor(`!${DOC}.startsWith("zz")`, fileWait("the undone text shown", 2));
    // the same text after the cursor: it kept its place (the undo may take more than the zz:
    // saves of one file within 10 s join one entry)
    expect(await s.ui(`${DOC}.slice(${HEAD}, ${HEAD} + 200)`)).toBe(after.slice(0, 200));
    expect((await s.ui(HEAD)) as number).toBeLessThan(mid);
    expect(await s.ui(`${HEAD} < ${DOC}.length`)).toBe(true);
    expect((await settledText(app, proj, TITLE))?.startsWith("zz")).toBe(false);
  });

  it("New, Rename and Delete are one entry each, and each undoes", fileTest(6), async () => {
    const NEW = "components/Fresh.ts";
    const MOVED = "components/Moved.ts";
    // New Code File…: the name field starts in components/
    await run(app, "codeEditor.newFile");
    await s.waitFor(`!!document.querySelector("[data-name-dialog] input")`, { label: "asked" });
    typeText(s, "Fresh.ts");
    press(s, "Enter");
    await s.waitFor(`!document.querySelector("[data-name-dialog]")`, fileWait("dialog closed"));
    expect(await settledText(app, proj, NEW)).toBe("");
    // Rename Code File…: its path, all of it typed over
    await run(app, "codeEditor.renameFile");
    await s.waitFor(`!!document.querySelector("[data-name-dialog] input")`, { label: "asked" });
    // its own name selected: typing replaces it, the folder and the ending kept
    typeText(s, "Moved");
    // Enter confirms an IME candidate and Escape cancels it. Neither submits or dismisses
    // Rename, and the browser still gets to perform the composition's default action.
    for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
      for (const key of ["Enter", "Escape"]) {
        expect(
          await s.ui(`document.querySelector("[data-name-dialog] input").dispatchEvent(
            new KeyboardEvent("keydown", ${JSON.stringify({ key, bubbles: true, cancelable: true, ...init })})
          )`),
        ).toBe(true);
        await s.settle();
        expect(await s.ui('document.activeElement.matches("[data-name-dialog] input")')).toBe(true);
      }
    }
    expect(await settledText(app, proj, NEW)).toBe("");
    expect(onDisk(proj, MOVED)).toBeNull();
    press(s, "Enter");
    await s.waitFor(`!document.querySelector("[data-name-dialog]")`, fileWait("dialog closed"));
    expect(await settledText(app, proj, MOVED)).toBe("");
    expect(await settledText(app, proj, NEW)).toBeNull();
    await run(app, "codeEditor.deleteFile");
    expect(await settledText(app, proj, MOVED)).toBeNull();
    // one each: the create (its name), the rename and the delete (the new name); an undone
    // entry from before is dropped by the first new one (no redo past a new change)
    const entries = (await app.ui(CODE_ENTRIES)) as { target: { file: string } }[];
    expect(entries.map((e) => e.target.file).filter((f) => f === NEW || f === MOVED)).toEqual([
      NEW,
      MOVED,
      MOVED,
    ]);
    // each undoes: the delete, the rename, the create
    await app.ui("window.__kineticTest.history.undo().then(() => 0)");
    expect(await settledText(app, proj, MOVED)).toBe("");
    await app.ui("window.__kineticTest.history.undo().then(() => 0)");
    expect(await settledText(app, proj, NEW)).toBe("");
    await app.ui("window.__kineticTest.history.undo().then(() => 0)");
    expect(await settledText(app, proj, NEW)).toBeNull();
  });

  it("a name outside components/, or project.json, is refused under the field", async () => {
    const projectJson = await settledText(app, proj, "project.json");
    for (const name of ["../escape.ts", "project.json"]) {
      await run(app, "codeEditor.newFile");
      await s.waitFor(`!!document.querySelector("[data-name-dialog] input")`, { label: "asked" });
      await editKey(s, "selectAll");
      typeText(s, name);
      press(s, "Enter");
      await s.waitFor(
        `!!document.querySelector("[data-name-dialog] .k-field-error")?.textContent`,
        {
          label: `${name} refused`,
        },
      );
      press(s, "Escape");
      await s.waitFor(`!document.querySelector("[data-name-dialog]")`, { label: "dialog closed" });
    }
    // the Mac's menu bar heard the dialog go: its commands can be chosen again
    if (!MENU_ROW)
      expect(await openMenu(app, "File")).toContainEqual({ label: "New Code File…", off: false });
    expect(existsSync(join(proj, "..", "escape.ts"))).toBe(false);
    expect(await settledText(app, proj, "project.json")).toBe(projectJson);
  });

  it("Go to File lists the code files and opens one", async () => {
    press(s, "p", [MOD]);
    await s.waitFor(`!!document.querySelector('.k-menu--filter input')`, {
      label: "Go to File open",
    });
    typeText(s, "Bar");
    await s.settle();
    await shoot(s, "quick-open");
    press(s, "Enter");
    await s.waitFor(`${DOC}?.includes("BarChart") || ${ACTIVE}?.includes("BarChart")`, {
      label: "BarChart shown",
    });
    expect(await s.ui(`document.querySelectorAll("[data-code-editor] [role=tab]").length`)).toBe(2);
  });

  it("Keep on Top is off when it opens and follows its button", async () => {
    const pressed = `document.querySelector('[data-command="codeEditor.keepOnTop"]')?.getAttribute("aria-pressed")`;
    expect(await s.ui(pressed)).toBe("false");
    await run(app, "codeEditor.keepOnTop");
    await s.waitFor(`${pressed} === "true"`, { label: "kept on top" });
    // the pressed look painted (the shot shows it), not only the attribute
    await s.waitFor(
      `getComputedStyle(document.querySelector('[data-command="codeEditor.keepOnTop"]')).backgroundColor !== "rgba(0, 0, 0, 0)"`,
      { label: "the pressed look painted" },
    );
    await s.ui(
      "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))",
    );
    await shoot(s, "keep-on-top");
    await run(app, "codeEditor.keepOnTop");
    await s.waitFor(`${pressed} === "false"`, { label: "off again" });
  });

  it("the tab's X, Go to File and Keep on Top are 24 px targets; tabs announce Ctrl+W (I6)", async () => {
    const box = (sel: string) =>
      s.ui(
        `(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.width, r.height]; })()`,
      ) as Promise<[number, number]>;
    for (const sel of [
      "[data-code-editor] [role=tab][aria-selected=true] .k-filetab-x",
      "[data-code-editor] .k-ce-goto",
      '[data-code-editor] [data-command="codeEditor.keepOnTop"]',
    ]) {
      const [w, h] = await box(sel);
      expect(w, sel).toBeGreaterThanOrEqual(24);
      expect(h, sel).toBeGreaterThanOrEqual(24);
    }
    expect(
      await s.ui(
        `[...document.querySelectorAll("[data-code-editor] [role=tab]")].every((t) => t.getAttribute("aria-keyshortcuts") === "${CTRL_ARIA}+W")`,
      ),
    ).toBe(true);
    // The button announces its shortcut once. The visible key stays out of the name.
    const goToKey = 'document.querySelector("[data-code-editor] .k-ce-goto-key")';
    expect(await s.ui(`${goToKey}.innerText`)).toBe(
      process.platform === "darwin" ? "⌘+P" : "Ctrl+P",
    );
    expect(await s.ui(`${goToKey}.getAttribute("aria-hidden")`)).toBe("true");
    expect(
      await s.ui(
        `document.querySelector("[data-code-editor] .k-ce-goto").getAttribute("aria-keyshortcuts")`,
      ),
    ).toBe(`${CTRL_ARIA}+P`);
  });

  it("arrow keys keep the keyboard in the tab strip (I5)", async () => {
    await goTo(s, "Alpha");
    const tabs = `[...document.querySelectorAll("[data-code-editor] [role=tab]")]`;
    expect(await s.ui(`${tabs}.length`)).toBe(3);
    // the keyboard on the shown tab (the last), then Home: the first, the keyboard still there
    await s.ui(`(${tabs}[2].focus(), 0)`);
    press(s, "Home");
    await s.waitFor(`${tabs}[0].getAttribute("aria-selected") === "true"`, { label: "first" });
    await s.settle();
    expect(await s.ui(`document.activeElement === ${tabs}[0]`)).toBe(true);
    press(s, "ArrowRight");
    await s.waitFor(`${tabs}[1].getAttribute("aria-selected") === "true"`, { label: "second" });
    press(s, "ArrowRight");
    await s.waitFor(`${tabs}[2].getAttribute("aria-selected") === "true"`, { label: "third" });
    await s.settle();
    expect(await s.ui(`document.activeElement === ${tabs}[2]`)).toBe(true);
  });

  it("rename and Undo follow the active file's name and language without losing typing history", async () => {
    const named = async (file: string, language: string) => {
      await s.waitFor(
        `!!document.querySelector('[data-code-editor] .cm-content[aria-label="${file}"][data-language="${language}"]')`,
        { label: `${file} shown as ${language}` },
      );
    };
    const file = "components/Alpha.ts";
    await named(file, "typescript");
    const before = await s.ui(DOC);
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "Home", [MOD]);
    typeText(s, "// abc");
    await saved(s);
    const cursor = await s.ui(HEAD);
    await run(app, "codeEditor.renameFile");
    await s.waitFor(`!!document.querySelector("[data-name-dialog] input")`, { label: "asked" });
    await editKey(s, "selectAll");
    typeText(s, "components/Renamed.js");
    press(s, "Enter");
    await named("components/Renamed.js", "javascript");
    expect(await s.ui(HEAD)).toBe(cursor);
    await app.ui("window.__kineticTest.history.undo().then(() => 0)");
    await named(file, "typescript");
    expect(await s.ui(HEAD)).toBe(cursor);
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "z", [MOD]);
    await s.waitFor(`${DOC} === ${JSON.stringify(before)}`, {
      label: "local Undo restored typing",
    });
    await saved(s);
  });

  it("moves tabs to the left without shifting text and follows the visible axis (Task 49)", async () => {
    const strip = `document.querySelector("[data-code-editor] [role=tablist]")`;
    const current = `${strip}.querySelector('[aria-selected=true]')`;
    const orientation = `${strip}.getAttribute("aria-orientation")`;
    const position = () =>
      s.ui(`(() => {
        const view = ${VIEW};
        const { left, top } = view.coordsAtPos(view.state.selection.main.head);
        return [left, top, ${HEAD}, ${DOC}];
      })()`);
    const set = (edge: "top" | "left") =>
      app.ui(
        `window.__kineticTest.settings.setValue("${CODE_TAB_POSITION_ID}", "${edge}").then(() => 0)`,
      );
    await s.settle();
    expect(await s.ui(orientation)).toBe("horizontal");
    const before = await position();
    await set("left");
    await s.waitFor(`${orientation} === "vertical"`, { label: "left tabs" });
    await s.settle();
    expect(await position()).toEqual(before);
    expect(
      await s.ui(
        `${strip}.getBoundingClientRect().right <= document.querySelector(".k-ce-code").getBoundingClientRect().left`,
      ),
    ).toBe(true);
    await shoot(s, "tabs-left");
    await s.ui(`(${current}.focus(), 0)`);
    press(s, "ArrowUp");
    await s.waitFor(`${ACTIVE}?.includes("BarChart") && document.activeElement === ${current}`, {
      label: "previous file above",
    });
    press(s, "ArrowDown");
    await s.waitFor(`${ACTIVE}?.includes("Alpha") && document.activeElement === ${current}`, {
      label: "next file below",
    });

    // At the minimum height the hidden files must still be reachable above More.
    const was = await s.contentSize();
    await s.setContentSize({ width: was.width, height: 320 });
    const more = `document.querySelector(".k-filetabs-more")`;
    await s.waitFor(`!!${strip}.querySelector("[data-out]")`, { label: "vertical overflow" });
    expect(
      await s.ui(
        `${current}.getBoundingClientRect().bottom <= ${more}.getBoundingClientRect().top + 0.5`,
      ),
    ).toBe(true);
    for (const target of [`${current}.querySelector(".k-filetab-x")`, more])
      expect(
        await s.ui(`Math.min(${target}.offsetWidth, ${target}.offsetHeight)`),
      ).toBeGreaterThanOrEqual(24);
    expect(
      await s.ui(`(() => {
      const r = ${more}.getBoundingClientRect();
      return ${more}.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })()`),
    ).toBe(true);
    await clickOn(s, ".k-filetabs-more");
    await s.waitFor(`document.querySelector('.k-menu [role=menuitem]')?.offsetHeight >= 24`, {
      label: "hidden files above More",
    });
    await s.settle();
    expect(
      await s.ui(`(() => {
      const item = document.querySelector('.k-menu [role=menuitem]');
      const r = item.getBoundingClientRect();
      return item.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })()`),
    ).toBe(true);
    await shoot(s, "tabs-left-more");
    press(s, "Escape");
    await s.waitFor(`!document.querySelector(".k-menu")`, { label: "list closed" });
    await s.setContentSize(was);
    await set("top");
    await s.waitFor(`${orientation} === "horizontal"`, { label: "top tabs again" });
    await s.settle();
  });

  it("tabs with no room go into the More list; the shown one always shows (I4)", async () => {
    for (const name of ["Bravo", "Charlie", "Delta"]) await goTo(s, name);
    const tabs = `[...document.querySelectorAll("[data-code-editor] [role=tab]")]`;
    const out = `${tabs}.filter((t) => t.hasAttribute("data-out")).length`;
    const more = `document.querySelector("[data-code-editor] .k-filetabs-more")`;
    // Six tabs can overflow even at the original width. Wait for the strip to refit.
    const wide = (await s.ui(out)) as number;
    const was = await s.contentSize();
    await s.setContentSize({ width: 480, height: was.height });
    await s.waitFor(`${out} > ${wide}`, { label: "more tabs have no room" });
    const active = `${tabs}.find((t) => t.getAttribute("aria-selected") === "true")`;
    expect(await s.ui(`${active}.hasAttribute("data-out")`)).toBe(false);
    // the shown tab whole, inside the strip, clear of the button
    expect(
      await s.ui(
        `${active}.getBoundingClientRect().right <= ${more}.getBoundingClientRect().left + 0.5`,
      ),
    ).toBe(true);
    expect(await s.ui(`${more}.getAttribute("aria-label")`)).toMatch(/more file/);
    // the list: a hidden file shown from it, whole in the strip
    await s.ui(`(${more}.click(), 0)`);
    await s.waitFor(`!!document.querySelector('.k-menu [role=menuitem]')`, { label: "list open" });
    const name = (await s.ui(
      `document.querySelector('.k-menu [role=menuitem]').textContent.trim()`,
    )) as string;
    await s.ui(`(document.querySelector('.k-menu [role=menuitem]').click(), 0)`);
    await s.waitFor(`${active}?.textContent.includes(${JSON.stringify(name)})`, {
      label: "the listed file shown",
    });
    expect(await s.ui(`${active}.hasAttribute("data-out")`)).toBe(false);
    await shoot(s, "tab-overflow");
    await s.setContentSize(was);
    await s.waitFor(`${out} === ${wide}`, { label: "tabs back with the room" });
  });

  it("blur saves the typing at once, before the pause", async () => {
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "End", [MOD]);
    await app.ui(COUNT_WRITES);
    const release = await holdTimer(app, SAVE_PAUSE_MS);
    try {
      typeText(s, "//b");
      await s.waitFor(`${DOC}.endsWith("//b")`, { label: "typed" });
      expect(await app.ui("window.__codeWrites")).toEqual([]);
      await s.ui(
        `(document.querySelector("[data-code-editor] [role=tab][aria-selected=true]").focus(), 0)`,
      );
      await app.waitFor("window.__codeWrites.length === 1", fileWait("written on blur"));
      await s.waitFor(`${SAVE} === "saved"`, fileWait("saved shown"));
    } finally {
      await release();
    }
  });

  it("closing the window saves typing it hadn't saved yet", async () => {
    const name = (await s.ui(
      `document.querySelector("[data-code-editor] [role=tab][aria-selected=true] .k-filetab-name").textContent`,
    )) as string;
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "End", [MOD]);
    typeText(s, "//q");
    await s.waitFor(`${DOC}.endsWith("//q")`, { label: "typed" });
    await s.closeWindow();
    await app.waitFor(`!${OPEN}`, fileWait("closed"));
    expect((await settledText(app, proj, `components/${name}`))?.endsWith("//q")).toBe(true);
  });
});

function paintTitle(proj: string): string {
  const file = join(proj, TITLE);
  // Keep the example's props and bounds. A different colour on frame 1 distinguishes
  // rendering the last build from leaving a frozen picture on the canvas.
  const source = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  const draw = source.indexOf("  draw(ctx, props, time, h) {");
  expect(draw).toBeGreaterThan(0);
  const original = `function paint(ctx, props, time) {
//throw new Error("title paint failed");
  ctx.fillStyle = time.clipFrame === 0 ? "#ff0000" : "#00ff00";
  ctx.fillRect(0, 0, time.width, time.height);
}
${source.slice(0, draw)}  draw: paint,
});
`;
  writeFileSync(file, original);
  return original;
}

describe.skipIf(!realExtraWindows())("Code Editor rendering", () => {
  it.each(editingSizes)(
    "M3 acceptance $title: a saved code edit redraws Preview and Undo restores pixels and bytes",
    fileTest(3),
    async ({ size }) => {
      const proj = project([]);
      const original = paintTitle(proj);
      const app = await launchApp({ size, folder: proj });
      try {
        await verifyEditingSize(app, size);
        const pixel = previewPixel(0, 0);
        const red = `${previewCanvas}?.dataset.shown === "0" && ${pixel}.join() === "255,0,0,255"`;
        await app.waitFor(red, { label: "the original title is red" });
        const s = await openEditor(app);
        const at = original.indexOf("#ff0000") + 1;
        expect(at).toBeGreaterThan(0);
        await s.ui(
          `(${VIEW}.dispatch({selection:{anchor:${at},head:${at + 6}}}), ${VIEW}.focus(), 0)`,
        );
        typeText(s, "0000ff");
        // Step over the closing quote. Space must type in CodeMirror and leave Preview paused.
        press(s, "Right");
        press(s, "Space");
        const changed = original.replace('"#ff0000"', '"#0000ff" ');
        await saved(s);
        expect(await s.ui(DOC)).toBe(changed);
        expect(await app.ui("window.__kineticPreview.store.getState().playback")).toMatchObject({
          playing: false,
          frame: 0,
        });
        expect(await settledText(app, proj, TITLE)).toBe(changed);
        await app.waitFor(
          `${previewCanvas}?.dataset.shown === "0" && ${pixel}.join() === "0,0,255,255"`,
          fileWait("the compiled title is blue"),
        );
        await undoFromTab(s);
        await s.waitFor(
          `${DOC} === ${JSON.stringify(original)}`,
          fileWait("Undo restores the code", 2),
        );
        expect(await settledText(app, proj, TITLE)).toBe(original);
        await app.waitFor(red, fileWait("Undo restores the red title"));
      } finally {
        await app.quit("cleanup");
      }
    },
  );
});

describe.skipIf(!realExtraWindows())("Code diagnostics (Task 26C)", () => {
  let app: AppHarness;
  afterAll(async () => {
    await app?.quit("cleanup");
  });

  let original: string;
  let proj: string;
  beforeAll(() => {
    proj = project([]);
    original = paintTitle(proj);
  });

  it(
    "holds typed errors, marks both views, keeps drawing the last build and clears each fix",
    fileTest(4),
    async () => {
      app = await launchApp({ size: [1280, 800], folder: proj });
      const store = "window.__kineticPreview.store.getState()";
      const canvas = previewCanvas;
      const pixel = previewPixel(0, 0);
      await app.waitFor(`${canvas}?.dataset.shown === "0"`, { label: "title drawn" });
      expect(await app.ui(pixel)).toEqual([255, 0, 0, 255]);
      await run(app, "window.show.code");
      const s = await openEditor(app);
      const viewer =
        'document.querySelector(".code-viewer .cm-content")?.cmTile?.root?.view?.state.doc.toString()';
      const marker = (host: string) =>
        `document.querySelector("${host} .cm-lineNumbers .cm-codeError")`;
      const editorMark = marker("[data-code-editor]");
      const viewerMark = marker(".code-viewer");
      const build = 'document.querySelector("[data-check=component-build] button.k-check-row")';
      const thrown =
        'document.querySelector("[data-check-group=title] [data-check=draw-threw] button.k-check-row")';
      const count = "window.__kineticTest.api.checks.counts().errors";
      const check = async (row: string, line: number, where: string) => {
        await app.waitFor(
          `!!${row} && ${viewerMark}?.textContent === "${line}"`,
          fileWait(`Live Checks and viewer at ${where}`),
        );
        await s.waitFor(`${editorMark}?.textContent === "${line}"`, {
          label: `editor line ${line}`,
        });
        const message = (await s.ui(`${editorMark}.title`)) as string;
        expect(message).toBeTruthy();
        expect(await app.ui(`${viewerMark}.title`)).toBe(message);
        const name = await app.ui(`${row}.getAttribute("aria-label")`);
        expect(name).toContain("Error");
        expect(name).toContain(message);
        expect(name).toContain(where);
      };
      const cleared = async (row: string) => {
        await app.waitFor(
          `${count} === 0 && !${row} && !${viewerMark} && ${viewer} === ${JSON.stringify(original)}`,
          fileWait("Live Checks and the corrected viewer clear"),
        );
        await s.waitFor(
          `!${editorMark} && ${SAVE} === "saved" && ${DOC} === ${JSON.stringify(original)}`,
          fileWait("the corrected editor clear"),
        );
      };

      // Gate the grace callback in the main realm. A slow save/build can take longer
      // than the pause, so never race the timer to inspect the counted-but-quiet state.
      const release = await holdTimer(app, GRACE_MS);
      try {
        await s.ui(`(${VIEW}.focus(), 0)`);
        press(s, "Home", [MOD]);
        typeText(s, "]");
        await app.waitFor(
          `${count} === 1 && ${viewer}?.startsWith("]function")`,
          fileWait("the saved syntax error counted during grace"),
        );
        await s.settle();
        expect(await app.ui(`!${build} && !${viewerMark}`)).toBe(true);
        expect(await s.ui(`!${editorMark}`)).toBe(true);
      } finally {
        await release();
      }
      await check(build, 1, `${TITLE}:1:1`);
      await app.ui(`(${store}.setFrame(1), 0)`);
      await app.waitFor(`${canvas}?.dataset.shown === "1"`, { label: "last build draws frame 1" });
      expect(await app.ui(pixel)).toEqual([0, 255, 0, 255]);
      press(s, "Backspace");
      await cleared(build);

      // Uncomment the throw on line 2, then put the comment back.
      press(s, "ArrowDown");
      press(s, "Home");
      press(s, "Delete");
      press(s, "Delete");
      await check(thrown, 2, `${TITLE}:2:`);
      typeText(s, "//");
      await cleared(thrown);
      await app.waitFor(`${pixel}[1] === 255`, { label: "title drawing again" });
    },
  );
});

describe.skipIf(!realExtraWindows())("the Code Editor and the ending (Task 48B)", () => {
  let app: AppHarness | undefined;
  afterAll(async () => {
    await app?.quit();
  });

  it.skipIf(process.platform === "win32")(
    "a refused save is never dropped unasked: the window's close, a tab's close, a delete, Close Project and the quit each ask once (C1, C2)",
    async () => {
      // the folder read-only: the save (a new file renamed over the old) is refused (Linux;
      // Windows ignores the mode on folders)
      const proj = project();
      const a = await launchApp({ size: [1280, 800], folder: proj });
      app = a;
      await a.waitFor("!!window.__kineticPreview.store.getState().project", {
        label: "the project opened",
      });
      const s = await openEditor(a);
      const cancel = async (w: WindowDriver | AppHarness, title: string) => {
        await w.waitFor(`${QUESTION} === ${JSON.stringify(title)}`, { label: `asked: ${title}` });
        expect(await w.ui(QUESTIONS)).toBe(1);
        await w.ui(answer("Cancel"));
        await w.waitFor(`${QUESTIONS} === 0`, { label: "Cancel" });
      };
      chmodSync(join(proj, "components"), 0o555);
      try {
        await s.ui(`(${VIEW}.focus(), 0)`);
        typeText(s, "x");
        await s.waitFor(`${SAVE} === "failed"`, fileWait("the save refused"));
        // the window's X: asked in the editor window, which blocks the main window
        expect(await s.closeWindow()).toBe(true);
        await s.waitFor(`!!document.querySelector('[data-confirm-host] dialog[open]')`, {
          label: "asked in the editor window",
        });
        await a.waitFor(`!!document.querySelector("[data-blocked]")`, {
          label: "the main window blocked",
        });
        await cancel(s, "Close without saving?");
        expect(await a.ui(OPEN)).toBe(true);
        // Ctrl+W on the tab: asked, Cancel keeps the tab and its typing
        await s.ui(`(${VIEW}.focus(), 0)`);
        press(s, "w", ["control"]);
        await cancel(s, "Close “TitleSlam.ts” without saving?");
        expect(
          await s.ui(`document.querySelectorAll("[data-code-editor] [role=tab]").length`),
        ).toBe(1);
        expect((await s.ui(DOC)) as string).toMatch(/x/);
        // Delete Code File: asked, Cancel keeps the file
        await start(a, "codeEditor.deleteFile");
        await cancel(s, "Delete “TitleSlam.ts” without saving?");
        expect(existsSync(join(proj, TITLE))).toBe(true);
        // Close Project: the project's one question (no second one from the editor)
        await a.focusMain();
        await start(a, "file.close");
        await cancel(a, "Close without saving changes?");
        expect(await a.ui("!!window.__kineticPreview.store.getState().project")).toBe(true);
        // the user's quit (the main window's X): held, and the one question names the file
        expect(await a.closeWindow()).toBe(true);
        await a.waitFor(`${QUESTION} === "Quit without saving changes?"`, {
          label: "the quit asks",
        });
        expect(
          await a.ui(`document.querySelector("dialog[open]").textContent.includes("TitleSlam.ts")`),
        ).toBe(true);
        await a.ui(answer("Cancel"));
        await a.waitFor(`${QUESTIONS} === 0`, { label: "Cancel" });
        // an export would be made from the older code: it doesn't start, and says why
        await a.focusMain();
        await start(a, "file.export");
        await a.waitFor(`${QUESTION} === "Export Video"`, { label: "the export dialog" });
        press(a, "Enter");
        await a.waitFor(
          `!!document.querySelector('dialog[open] [data-export-said="export.codeNotSaved"]')`,
          fileWait("the export refused"),
        );
        await cancel(a, "Export Video");
        // the X on the tab, answered Close Without Saving: the tab goes, the file untouched
        const before = onDisk(proj, TITLE);
        await s.ui(`(${VIEW}.focus(), 0)`);
        press(s, "w", ["control"]);
        await s.waitFor(`${QUESTION} !== null`, { label: "asked" });
        await s.ui(answer("Close Without Saving"));
        await s.waitFor(`document.querySelectorAll("[data-code-editor] [role=tab]").length === 0`, {
          label: "the tab closed",
        });
        expect(onDisk(proj, TITLE)).toBe(before);
        // nothing typed is left: the keyboard is on the empty state's button, not in the code
        expect(await s.ui(`!!document.activeElement?.closest(".k-ce-over")`)).toBe(true);
      } finally {
        chmodSync(join(proj, "components"), 0o755);
      }
    },
    120_000,
  );

  it("a clean outside change reloads in place, and an overlap preserves typing in one Undo", async () => {
    await app?.quit();
    const proj = project();
    app = await launchApp({ size: [1280, 800], folder: proj });
    await app.waitFor("!!window.__kineticPreview.store.getState().project", {
      label: "the project opened",
    });
    const s = await openEditor(app);
    const file = join(proj, TITLE);
    const base = "// first\n// second\n";
    writeFileSync(file, base);
    await s.waitFor(`${DOC} === ${JSON.stringify(base)}`, fileWait("clean reload"));
    await app.waitFor(`${CODE_ENTRIES}.length === 1`, { label: "the outside change in history" });
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "Home", [MOD]);
    typeText(s, "mine");
    await s.waitFor(`${DOC}.startsWith("mine")`, { label: "typing" });
    const theirs = "// another editor\n// second\n";
    writeFileSync(file, theirs);
    await s.waitFor(`${DOC} === ${JSON.stringify(theirs)}`, fileWait("overlap shows disk"));
    expect(await settledText(app, proj, TITLE)).toBe(theirs);
    expect(await s.ui('document.body.textContent.includes("Undo to restore")')).toBe(true);
    await shoot(s, "outside-change");
    // The only remaining draft is in Undo. Closing the project would destroy it.
    await app.focusMain();
    await start(app, "file.close");
    await app.waitFor(`${QUESTION} === "Close without saving changes?"`, {
      label: "the pending draft protects project close",
    });
    expect(await app.ui(QUESTIONS)).toBe(1);
    await app.ui(answer("Cancel"));
    await app.waitFor(`${QUESTIONS} === 0`, { label: "Cancel" });
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "z", [MOD]);
    const recovered = `mine${base}`;
    await s.waitFor(`${DOC} === ${JSON.stringify(recovered)}`, {
      label: "one Undo restores typing",
    });
    await s.waitFor(`${SAVE} === "saved"`, fileWait("recovery saved"));
    expect(await settledText(app, proj, TITLE)).toBe(recovered);
  });

  it("different lines survive a concurrent save and the cursor stays with the typing", async () => {
    await app?.quit();
    const proj = project();
    app = await launchApp({ size: [1280, 800], folder: proj });
    await app.waitFor("!!window.__kineticPreview.store.getState().project", { label: "open" });
    const s = await openEditor(app);
    const base = await settledText(app, proj, TITLE);
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "Home", [MOD]);
    typeText(s, "mine");
    await s.waitFor(`${DOC}.startsWith("mine")`, { label: "typing" });
    const outside = `${base}// outside\n`;
    writeFileSync(join(proj, TITLE), outside);
    const merged = `mine${outside}`;
    await s.waitFor(
      `${DOC} === ${JSON.stringify(merged)} && ${SAVE} === "saved"`,
      fileWait("merged", 2),
    );
    expect(await s.ui(HEAD)).toBe(4);
    expect(await settledText(app, proj, TITLE)).toBe(merged);
  });

  it("quitting with typing not saved yet saves it first", async () => {
    await app?.quit();
    const proj = project();
    app = await launchApp({ size: [1280, 800], folder: proj });
    await app.waitFor("!!window.__kineticPreview.store.getState().project", {
      label: "the project opened",
    });
    const s = await openEditor(app);
    const was = await settledText(app, proj, TITLE);
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "End", [MOD]);
    typeText(s, "//end");
    await s.waitFor(`${DOC}.endsWith("//end")`, { label: "typed" });
    const a = app;
    app = undefined;
    await a.closeToQuit();
    expect(onDisk(proj, TITLE)).toBe(`${was}//end`);
  });
});

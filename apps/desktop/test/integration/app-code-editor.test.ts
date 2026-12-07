/**
 * The Code Editor window (plan Task 48B) in the real app: Edit in Code Editor opens it with the
 * selected clip's file; typing saves after the pause, on close, never mid-composition (#249), one
 * history entry per save on your track; New, Rename and Delete are one entry each and undo; a
 * name outside components/ or project.json is refused under the field; Undo outside the code
 * shows the file's text in place, the cursor kept; the Code panel shows each save; a question in
 * the editor window blocks the main window; a quit saves the typing first. The window is a real
 * one only on the private display or GitHub's Windows runner (extra-windows.ts); elsewhere these
 * skip.
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { copyExample } from "../helpers/example.js";
import { type AppHarness, launchApp, press, typeText, type WindowDriver } from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { realExtraWindows } from "./extra-windows.js";

const TITLE = "components/TitleSlam.ts";
const KEY = "code-editor";
const OPEN = `window.__kineticWindows.keys().includes(${JSON.stringify(KEY)})`;
/** In the editor window: the code view's text (CodeMirror's link from its content element). */
const VIEW = `document.querySelector("[data-code-editor] .cm-content")?.cmTile?.root?.view`;
const DOC = `(${VIEW}?.state.doc.toString() ?? null)`;
const HEAD = `(${VIEW}?.state.selection.main.head ?? null)`;
const ACTIVE = `(document.querySelector('[data-code-editor] [role=tab][aria-selected=true]')?.title || document.querySelector('[data-code-editor] [role=tab][aria-selected=true] .k-filetab-name')?.textContent || null)`;
const SAVE = `(document.querySelector("[data-code-editor] [data-save]")?.dataset.save ?? null)`;
const CODE_ENTRIES = `window.__kineticTest.history.entries().filter((e) => typeof e.target === "object")`;
/** Where to keep screenshots for the look review (unset: none kept). */
const SHOTS = process.env.KINETIC_SHOTS_DIR;

const temps: string[] = [];
afterAll(() => {
  for (const d of temps.splice(0)) removeTestDir(d);
});

/** A fresh copy of the example project. */
function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-code-editor-"));
  temps.push(dir);
  const proj = join(dir, "hello-short");
  copyExample(proj);
  return proj;
}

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
  await s.waitFor(`${SAVE} === "saved"`, { label: "saved shown" });
}
const pastPageTimers = async (a: AppHarness, ms: number) => {
  await a.ui(`window.__past = false; setTimeout(() => { window.__past = true; }, ${ms}); true`);
  await a.waitFor("window.__past === true", { timeoutMs: 5000 });
};
const shoot = async (s: WindowDriver, name: string) => {
  if (SHOTS) writeFileSync(join(SHOTS, `${name}.png`), await s.capture());
};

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
    await app?.quit();
  });

  it("opens with the selected clip's file, its tab active, saved", async () => {
    expect(await s.ui(DOC)).toBe(original);
    expect(await s.title()).toMatch(/Code Editor/);
    expect(await s.ui(SAVE)).toBe("saved");
    await shoot(s, "open");
  });

  it("typing, then the pause: one write and one entry on your track; the Code panel shows it", async () => {
    const before = (await app.ui(`${CODE_ENTRIES}.length`)) as number;
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "Home", ["control"]);
    typeText(s, "// a ");
    await s.waitFor(`${DOC}.startsWith("// a")`, { label: "typed" });
    // dirty until the pause: the tab's dot and the status bar's Saving
    await s.waitFor(`${SAVE} === "saving"`, { label: "saving shown" });
    await shoot(s, "dirty-tab");
    await s.waitFor(`${SAVE} === "saved"`, { label: "saved shown" });
    expect(await settledText(app, proj, TITLE)).toBe(`// a ${original}`);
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
    press(s, "End", ["control"]);
    await s.settle();
    const was = await settledText(app, proj, TITLE);
    await s.ime({ compose: "か" });
    await s.ime({ compose: "かん" });
    await s.settle();
    await pastPageTimers(app, 900);
    expect(await settledText(app, proj, TITLE)).toBe(was);
    await s.ime({ commit: "漢" });
    await saved(s);
    expect(await settledText(app, proj, TITLE)).toBe(`${was}漢`);
  });

  it("Undo outside the code shows the file's earlier text in place, the cursor kept", async () => {
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "Home", ["control"]);
    typeText(s, "zz");
    await saved(s);
    expect((await settledText(app, proj, TITLE))?.startsWith("zz")).toBe(true);
    // the cursor at the end: it stays there when the text above it changes
    press(s, "End", ["control"]);
    await s.settle();
    expect(await s.ui(`${HEAD} === ${DOC}.length`)).toBe(true);
    // the keyboard on the active tab: Ctrl+Z is the shared history's
    await s.ui(
      `(document.querySelector("[data-code-editor] [role=tab][aria-selected=true]").focus(), 0)`,
    );
    press(s, "z", ["control"]);
    await s.waitFor(`!${DOC}.startsWith("zz")`, { label: "the undone text shown" });
    expect(await s.ui(`${HEAD} === ${DOC}.length`)).toBe(true);
    expect((await settledText(app, proj, TITLE))?.startsWith("zz")).toBe(false);
  });

  it("New, Rename and Delete are one entry each, and each undoes", async () => {
    const NEW = "components/Fresh.ts";
    const MOVED = "components/Moved.ts";
    // New Code File…: the name field starts in components/
    await run(app, "codeEditor.newFile");
    await s.waitFor(`!!document.querySelector("[data-name-dialog] input")`, { label: "asked" });
    typeText(s, "Fresh.ts");
    press(s, "Enter");
    await s.waitFor(`!document.querySelector("[data-name-dialog]")`, { label: "dialog closed" });
    expect(await settledText(app, proj, NEW)).toBe("");
    // Rename Code File…: its path, all of it typed over
    await run(app, "codeEditor.renameFile");
    await s.waitFor(`!!document.querySelector("[data-name-dialog] input")`, { label: "asked" });
    // its own name selected: typing replaces it, the folder and the ending kept
    typeText(s, "Moved");
    press(s, "Enter");
    await s.waitFor(`!document.querySelector("[data-name-dialog]")`, { label: "dialog closed" });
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
      press(s, "a", ["control"]);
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
    expect(existsSync(join(proj, "..", "escape.ts"))).toBe(false);
    expect(await settledText(app, proj, "project.json")).toBe(projectJson);
  });

  it("Go to File lists the code files and opens one", async () => {
    press(s, "p", ["control"]);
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
    await shoot(s, "keep-on-top");
    await run(app, "codeEditor.keepOnTop");
    await s.waitFor(`${pressed} === "false"`, { label: "off again" });
  });

  it("closing the window saves typing it hadn't saved yet", async () => {
    await s.ui(`(${VIEW}.focus(), 0)`);
    press(s, "End", ["control"]);
    typeText(s, "//q");
    await s.waitFor(`${DOC}.endsWith("//q")`, { label: "typed" });
    await s.closeWindow();
    await app.waitFor(`!${OPEN}`, { label: "closed" });
    expect((await settledText(app, proj, "components/BarChart.ts"))?.endsWith("//q")).toBe(true);
  });
});

describe.skipIf(!realExtraWindows())("the Code Editor and the ending (Task 48B)", () => {
  let app: AppHarness | undefined;
  afterAll(async () => {
    await app?.quit();
  });

  it("a refused save asks in the editor window, and that question blocks the main window", async () => {
    const proj = project();
    app = await launchApp({ size: [1280, 800], folder: proj });
    await app.waitFor("!!window.__kineticPreview.store.getState().project", {
      label: "the project opened",
    });
    const s = await openEditor(app);
    // the folder read-only: the save (a new file renamed over the old) is refused (Linux;
    // Windows ignores the mode on folders)
    if (process.platform === "win32") return;
    chmodSync(join(proj, "components"), 0o555);
    try {
      await s.ui(`(${VIEW}.focus(), 0)`);
      typeText(s, "x");
      await s.waitFor(`${SAVE} === "failed"`, { label: "the save refused", timeoutMs: 8000 });
      expect(await s.closeWindow()).toBe(true);
      await s.waitFor(`!!document.querySelector('[data-confirm-host] dialog[open]')`, {
        label: "asked in the editor window",
      });
      await app.waitFor(`!!document.querySelector("[data-blocked]")`, {
        label: "the main window blocked",
      });
      press(s, "Escape");
      await s.waitFor(`!document.querySelector('[data-confirm-host] dialog[open]')`, {
        label: "Cancel",
      });
      expect(await app.ui(OPEN)).toBe(true);
    } finally {
      chmodSync(join(proj, "components"), 0o755);
    }
    // the disk writable again, the next pause saves
    await s.ui(`(${VIEW}.focus(), 0)`);
    typeText(s, "y");
    await s.waitFor(`${SAVE} === "saved"`, { label: "saved again", timeoutMs: 8000 });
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
    press(s, "End", ["control"]);
    typeText(s, "//end");
    await s.waitFor(`${DOC}.endsWith("//end")`, { label: "typed" });
    const a = app;
    app = undefined;
    await a.closeToQuit();
    expect(onDisk(proj, TITLE)).toBe(`${was}//end`);
  });
});

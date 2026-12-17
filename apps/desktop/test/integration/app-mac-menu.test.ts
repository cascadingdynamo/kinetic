/**
 * The Mac's menu bar with real keys and an accessibility press, on a real window (GitHub's Mac
 * only: real keys go to whatever app is in front). The page gets a key first and the menu only what
 * the page leaves; Kinetic runs an item only when it was chosen in an open menu (`chosenInMenu`,
 * app-menu.ts), so a key runs its command once.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { copyExample, removeExampleCopy } from "../helpers/example.js";
import { type AppHarness, launchApp, newProfileDir } from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import { menuTitles, openMenu } from "./menu-bar.js";

/** macOS's numbers for the keys pressed here (they are places on the keyboard). */
const KEY = { a: 0, b: 11, c: 8, w: 13, z: 6, f18: 79 };

const jxa = (body: string): string =>
  execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", body], {
    encoding: "utf8",
    timeout: 60_000,
  }).trim();

/** Presses keys through System Events: CGEventPost leaves Cmd held for the keys after it. */
const press = (...keys: (number | [number, "cmd"])[]) =>
  jxa(
    `const se = Application("System Events");
    ${keys.map((k) => (Array.isArray(k) ? `se.keyCode(${k[0]}, { using: ["command down"] });` : `se.keyCode(${k});`)).join("\n")}`,
  );

const H = "window.__kineticTest.history";
const DONE = `${H}.entries().filter((e) => e.done).length`;
const FIELD = "document.querySelector('#test-field')";

describe.runIf(process.platform === "darwin" && realExtraWindows())("the Mac's menu bar", () => {
  let app: AppHarness;
  let project: string;
  let pid = 0;

  beforeAll(async () => {
    project = copyExample();
    app = await launchApp({ size: [1000, 700], mode: "hidden", folder: project });
    await app.ui(`(() => {
      const i = document.createElement("input");
      i.id = "test-field";
      i.style.cssText = "position:fixed;top:0;left:0;z-index:9";
      document.body.append(i);
      window.__keys = [];
      window.addEventListener("keydown", (e) => window.__keys.push(e.code), true);
      return 0;
    })()`);
  });
  afterAll(async () => {
    try {
      await app?.quit("cleanup");
    } finally {
      removeExampleCopy(project);
    }
  });
  beforeEach(async () => {
    await app.ui(`(${FIELD}.value = "", ${FIELD}.blur(), 0)`);
    ({ pid } = await app.toFront());
  });

  /** A change of the project; `value` differs each time, so it is always a change. */
  let value = 0.3;
  const change = async () => {
    value += 0.05;
    await app.ui(
      `${H}.applyBatch([{ type: "setProp", payload: { clip: "title", path: ["transform", "opacity"], value: ${value} } }], { by: "you" }).then(() => 0)`,
    );
    return (await app.ui(DONE)) as number;
  };
  /** Waits until the page has F18, pressed last: every key before it has been through the page
      and, where the page left it, the menu. */
  const through = async () => {
    await app.ui("(window.__keys.length = 0)");
    press(KEY.f18);
    await app.waitFor("window.__keys.includes('F18')", { label: "the keys came through" });
  };
  /** Edit's Undo as the menu bar has it; none while a field has the focus (the field's own, a
      role, is there instead). */
  const undoItem = async () => (await openMenu(app, "Edit")).find((i) => i.label === "Undo");

  // its bold title and the Apple menu's Force Quit take the bundle's name: Electron's in a test
  it("names Kinetic, not Electron, in its app menu", async () => {
    expect((await menuTitles(app))[0]).toBe("Kinetic");
    const named = jxa(
      `Application("System Events").processes.whose({ unixId: ${pid} })[0].menuBars[0].menuBarItems[1]
        .menus[0].menuItems.name().filter((n) => n && /Kinetic|Electron/.test(n)).join("|")`,
    );
    expect(named).toBe("About Kinetic|Hide Kinetic|Quit Kinetic");
  });

  it("Cmd+Z outside a field undoes one change of the project", async () => {
    await change();
    const before = await change();
    expect(await undoItem()).toMatchObject({ off: false });
    press([KEY.z, "cmd"]);
    await through();
    await app.waitFor(`${DONE} < ${before}`, { label: "Cmd+Z undid a change" });
    expect(await app.ui(DONE)).toBe(before - 1);
  });

  it("Cmd+Z in a field undoes the field's last step, and no change of the project", async () => {
    const before = await change();
    await app.ui(`(${FIELD}.focus(), 0)`);
    expect(await undoItem()).toBeUndefined();
    // two steps in the field: typing "ab", then "c" over all of it (Select All goes through the
    // menu, after the page: it is waited for, or the c would come first)
    press(KEY.a, KEY.b, [KEY.a, "cmd"]);
    await app.waitFor(
      `${FIELD}.value === "ab" && ${FIELD}.selectionStart === 0 && ${FIELD}.selectionEnd === 2`,
      { label: "typed ab and selected it" },
    );
    press(KEY.c);
    await app.waitFor(`${FIELD}.value === "c"`, { label: "typed c over it" });
    press([KEY.z, "cmd"]);
    await through();
    await app.waitFor(`${FIELD}.value === "ab"`, { label: "Cmd+Z undid the c" });
    expect(await app.ui(DONE)).toBe(before);
  });

  it("an item pressed by accessibility, with no menu opened, runs once", async () => {
    await change();
    const before = await change();
    expect(await undoItem()).toMatchObject({ off: false });
    jxa(
      `Application("System Events").processes.whose({ unixId: ${pid} })[0].menuBars[0]
        .menuBarItems.byName("Edit").menus[0].menuItems.byName("Undo").actions.byName("AXPress").perform();`,
    );
    await app.waitFor(`${DONE} < ${before}`, { label: "Undo ran" });
    await through();
    expect(await app.ui(DONE)).toBe(before - 1);
  });
});

/* With the app's own menu: Close Window is the red button, so it asks and saves as that does. */
describe.runIf(process.platform === "darwin" && realExtraWindows())("Cmd+W", () => {
  const cmdW = () => press([KEY.w, "cmd"]);
  let app: AppHarness | undefined;
  const ends: (() => void)[] = [];
  afterEach(async () => {
    await app?.quit("cleanup");
    app = undefined;
    for (const end of ends.splice(0).reverse()) end();
  });

  /** The app in front, its own menus in the menu bar. */
  const launch = async (o: Partial<Parameters<typeof launchApp>[0]> = {}) => {
    const a = await launchApp({ size: [1000, 700], mode: "hidden", ...o });
    app = a;
    await a.whenSettled();
    expect(await menuTitles(a)).toContain("File");
    await a.toFront();
    return a;
  };
  const ASKING = "!!document.querySelector('[data-confirm-ok]')";
  const cancel = async (a: AppHarness) => {
    await a.ui("document.querySelector('[data-confirm-cancel]').click()");
    await a.waitFor(`!${ASKING}`, { label: "the question closed" });
  };

  it("keeps the window while a question is open", async () => {
    const a = await launch();
    await a.ui(
      'void window.__kineticTest.confirm({ title: "Keep working?", action: "Keep" }); true',
    );
    await a.waitFor(ASKING, { label: "the question open" });
    cmdW();
    await a.waitFor("window.__kineticWindows.closeBlocked.length > 0", {
      label: "the close was held",
    });
    expect(await a.ui(ASKING)).toBe(true);
    await cancel(a);
  });

  it("asks about an unsaved edit, and Cancel keeps it", async () => {
    const project = copyExample();
    ends.push(() => removeExampleCopy(project));
    const file = join(project, "project.json");
    const now = migrateText(readFileSync(file, "utf8"));
    if ("problem" in now) throw new Error(now.problem.message);
    writeFileSync(file, now.text);
    const a = await launch({ folder: project });
    chmodSync(file, 0o444);
    ends.push(() => chmodSync(file, 0o644));
    const H = "window.__kineticTest.history";
    await a.ui(
      `${H}.applyBatch([{ type: "setProjectPref", payload: { id: "test.close.n", value: 7 } }], { by: "you" })`,
    );
    await a.whenSettled();
    expect(await a.ui(`${H}.unsavedCount()`)).toBe(1);
    cmdW();
    await a.waitFor(
      `[...document.querySelectorAll('dialog[open]')].some((d) => d.textContent.includes("Quit without saving changes?"))`,
      { label: "the quit question" },
    );
    await cancel(a);
    expect(await a.ui(`${H}.unsavedCount()`)).toBe(1);
    // the file is read-only: the app can only end without saving
    cmdW();
    await a.waitFor(ASKING, { label: "asked again" });
    await a.endsBy(
      `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === "Quit Without Saving").click()`,
    );
    app = undefined;
  });

  it("saves what only the ending can write, and the app quits", async () => {
    const dir = newProfileDir();
    ends.push(() => removeTestDir(dir));
    const a = await launch({ userDataDir: dir });
    // the autosave is held, so only the ending's page save can write this
    await a.ui(
      '(window.__kineticLayout.holdAutosave(true), window.__kineticLayout.closePanel("inspector"))',
    );
    await a.endsBy(async () => cmdW());
    app = undefined;
    const saved = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as {
      layout?: { panels?: Record<string, unknown> };
    };
    expect(saved.layout?.panels).toBeDefined();
    expect(saved.layout?.panels?.inspector).toBeUndefined();
  });
});

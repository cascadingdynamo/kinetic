/**
 * What macOS does with a key that a native menu item shows, on a real window with real keys and
 * mouse presses (GitHub's Mac only: they go to whatever app is in front). The page gets a key
 * first; the menu hears only what the page leaves, and Kinetic runs an item only when it was
 * chosen in an open menu (`chosenInMenu`, app-menu.ts), so a key never runs a command twice.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { copyExample, removeExampleCopy } from "../helpers/example.js";
import { type AppHarness, INPUT_WAIT_MS, launchApp, newProfileDir } from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import type { MacMenuEvent } from "./mac-menu-probe.js";
import { menuTitles } from "./menu-bar.js";

/** macOS's numbers for the keys pressed here (they are places on the keyboard). */
const KEY = { z: 6, y: 16, j: 38, k: 40, a: 0, b: 11, left: 123, down: 125, space: 49, return: 36 };
const CMD = 1 << 20;
const SHIFT = 1 << 17;

const jxa = (body: string): string =>
  execFileSync(
    "/usr/bin/osascript",
    [
      "-l",
      "JavaScript",
      "-e",
      `ObjC.import("CoreGraphics");
      const post = (e) => $.CGEventPost($.kCGHIDEventTap, e);
      const key = (code, flags) => { for (const down of [true, false]) {
        const e = $.CGEventCreateKeyboardEvent($(), code, down); $.CGEventSetFlags(e, flags); post(e); } };
      const click = (x, y) => { for (const t of [$.kCGEventMouseMoved, $.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp])
        post($.CGEventCreateMouseEvent($(), t, { x, y }, $.kCGMouseButtonLeft)); };
      const middle = (el) => { const [x, y] = el.position(); const [w, h] = el.size(); return [x + w / 2, y + h / 2]; };
      const bar = (pid) => Application("System Events").processes.whose({ unixId: pid })[0].menuBars[0];
      ${body}`,
    ],
    { encoding: "utf8", timeout: 60_000 },
  ).trim();

const pressKey = (code: number, flags = 0) => jxa(`key(${code}, ${flags})`);

describe.runIf(process.platform === "darwin" && realExtraWindows())("a native menu's keys", () => {
  let app: AppHarness;
  let project: string;
  let pid = 0;

  beforeAll(async () => {
    project = copyExample();
    app = await launchApp({ size: [1000, 700], mode: "hidden", folder: project });
    await app.macMenu("install");
    ({ pid } = (await app.macMenu("front")) as { pid: number });
    console.log(
      `may post events: ${jxa("String($.CGPreflightPostEventAccess())")}, in front: ${jxa(
        'Application("System Events").processes.whose({ frontmost: true })[0].unixId()',
      )} (the app is ${pid})`,
    );
    await app.ui(`(() => {
      const i = document.createElement("input");
      i.id = "probe-field";
      i.style.cssText = "position:fixed;top:0;left:0;z-index:9";
      document.body.append(i);
      window.__keys = [];
      window.addEventListener("keydown", (e) => window.__keys.push([e.key, e.defaultPrevented]));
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

  const focusField = async (on: boolean) => {
    await app.ui(`(() => {
      const i = document.querySelector("#probe-field");
      i.value = "";
      ${on ? "i.focus()" : "i.blur()"};
      window.__keys.length = 0;
      return 0;
    })()`);
    await app.macMenu(on ? "editing" : "notEditing");
  };
  beforeEach(async () => {
    await focusField(false);
    await app.macMenu("log");
  });

  /** What the menu hears until a click reaches `item`. */
  const heardUntil = async (item: string, name: string): Promise<MacMenuEvent[]> => {
    const all: MacMenuEvent[] = [];
    await expect
      .poll(
        async () => {
          all.push(...((await app.macMenu("log")) as MacMenuEvent[]));
          return all.some((e) => e.item === item);
        },
        { timeout: INPUT_WAIT_MS, message: `${name}: a click on ${item}` },
      )
      .toBe(true);
    console.log(
      `${name}: menu ${JSON.stringify(all)}; page ${JSON.stringify(await app.ui("window.__keys"))}`,
    );
    return all;
  };
  /**
   * What the menu heard up to now. Cmd+Shift+Y, which no command has, goes last: once the menu has
   * heard it, every key before it has been through the page and the menu.
   */
  const heard = async (name: string): Promise<MacMenuEvent[]> => {
    pressKey(KEY.y, CMD | SHIFT);
    return await heardUntil("Unbound", name);
  };
  const clicks = (all: MacMenuEvent[], item: string) =>
    all.filter((e) => e.what === "click" && e.item === item);

  it("a key the page leaves reaches its item once, and isn't taken as chosen", async () => {
    const all = await heard("left key");
    expect(clicks(all, "Unbound").map((e) => e.chosen)).toEqual([false]);
  });

  it("a key the page handles never reaches its item", async () => {
    const palette = "!!document.querySelector('dialog[open]')";
    pressKey(KEY.k, CMD);
    await app.waitFor(palette, { label: "Cmd+K opened the palette" });
    expect(clicks(await heard("handled key"), "Handled")).toEqual([]);
    pressKey(KEY.k, CMD);
    await app.waitFor(`!(${palette})`, { label: "Cmd+K closed the palette" });
  });

  it("typing in a field types, and runs no item", async () => {
    await focusField(true);
    pressKey(KEY.j);
    pressKey(KEY.space);
    // twice to the start, then once more where there is nothing left to move over
    for (let i = 0; i < 3; i++) pressKey(KEY.left);
    const all = await heard("typing");
    expect(await app.ui("document.querySelector('#probe-field').value")).toBe("j ");
    expect(all.filter((e) => e.chosen)).toEqual([]);
    for (const [item, presses] of [
      ["PlainJ", 1],
      ["PlainSpace", 1],
      ["PlainLeft", 3],
    ] as const)
      expect(clicks(all, item).length, item).toBeLessThanOrEqual(presses);
  });

  it("an item chosen in the open menu runs once, by mouse and with Return", async () => {
    // asks until macOS says the menu is open (execFileSync's timeout bounds it)
    const open = `const item = bar(${pid}).menuBarItems.byName("Probe"); click(...middle(item)); while (!item.selected());`;
    const chosen = (all: MacMenuEvent[]) =>
      all.filter((e) => e.what === "click" && e.item !== "Unbound").map((e) => [e.item, e.chosen]);
    jxa(`${open} click(...middle(item.menus[0].menuItems.byName("Handled")));`);
    const mouse = await heardUntil("Handled", "mouse");
    expect(chosen([...mouse, ...(await heard("after the mouse"))])).toEqual([["Handled", true]]);
    jxa(`${open} key(${KEY.down}, 0); key(${KEY.down}, 0); key(${KEY.return}, 0);`);
    const byReturn = await heardUntil("Handled", "Return");
    expect(chosen([...byReturn, ...(await heard("after Return"))])).toEqual([["Handled", true]]);
  });

  it("records what a press by accessibility, with no menu opened, looks like", async () => {
    jxa(
      `bar(${pid}).menuBarItems.byName("Probe").menus[0].menuItems.byName("First").actions.byName("AXPress").perform();`,
    );
    // recorded, not decided: scripts press items this way, and the gate may have to let them
    expect(clicks(await heard("accessibility press"), "First").length).toBeLessThanOrEqual(1);
  });

  it("Cmd+Z undoes the typing in a field and the project's change elsewhere", async () => {
    const H = "window.__kineticTest.history";
    const done = `${H}.entries().map((e) => e.done).join()`;
    await app.ui(
      `${H}.applyBatch([{ type: "setProp", payload: { clip: "title", path: ["transform", "opacity"], value: 0.5 } }], { by: "you" }).then(() => 0)`,
    );
    expect(await app.ui(done)).toBe("true");

    await focusField(true);
    pressKey(KEY.a);
    pressKey(KEY.b);
    const value = "document.querySelector('#probe-field').value";
    await app.waitFor(`${value} === "ab"`, { label: "typed ab" });
    pressKey(KEY.z, CMD);
    await app.waitFor(`${value} === ""`, { label: "Cmd+Z undid the typing" });
    expect(await app.ui(done)).toBe("true");

    await focusField(false);
    pressKey(KEY.z, CMD);
    await app.waitFor(`${done} === "false"`, { label: "Cmd+Z undid the change" });
    expect(clicks(await heard("undo"), "AppUndo")).toEqual([]);
  });
});

/* With the app's own menu: Close Window is the red button, so it asks and saves as that does. */
describe.runIf(process.platform === "darwin" && realExtraWindows())("Cmd+W", () => {
  const KEY_W = 13;
  const cmdW = () => pressKey(KEY_W, CMD);
  let app: AppHarness | undefined;
  const ends: (() => void)[] = [];
  afterEach(async () => {
    await app?.quit("cleanup");
    app = undefined;
    for (const end of ends.splice(0).reverse()) end();
  });

  /** The app in front, its own menus in the menu bar. */
  const launch = async (o: Partial<Parameters<typeof launchApp>[0]> = {}) => {
    const a = await launchApp({ size: [1000, 700], mode: "shown", ...o });
    app = a;
    await a.whenSettled();
    expect(await menuTitles(a)).toContain("File");
    await a.macMenu("front");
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

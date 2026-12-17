/**
 * Commands, shortcuts, the palette and the menu bar in the real window. Set KINETIC_LOOK_SHOTS=<folder>
 * to save screenshots of the open palette and the shortcut list.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  launchApp,
  press,
  typeText,
} from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
});
const until = (a: AppHarness, js: string) => a.waitFor(js);
/** Two animation frames: a render, its layout effects and any queued scroll events have run. */
const frames = (a: AppHarness) =>
  a.ui("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))");
const LINES = "document.querySelectorAll('[data-output-line]').length";
const PALETTE = "!!document.querySelector('[data-palette]')";
const SHORTCUTS = "!!document.querySelector('[data-shortcut-list]')";
const shots = process.env.KINETIC_LOOK_SHOTS;
async function shot(a: AppHarness, name: string) {
  if (!shots) return;
  await a.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, name), await a.capture());
}

describe("commands", () => {
  it("Ctrl+K opens the palette; typing 'shortcut' + Enter opens the shortcut list", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, "K", ["control"]);
    await until(app, PALETTE);
    expect(await app.ui("document.activeElement?.tagName")).toBe("INPUT");
    await shot(app, "task-4-palette.png");
    typeText(app, "shortcut");
    await until(app, "document.querySelectorAll('[data-palette] [role=option]').length === 1");
    press(app, "Enter");
    await until(app, SHORTCUTS);
    expect(await app.ui(PALETTE)).toBe(false);
    await shot(app, "task-4-shortcuts.png");
    press(app, "Escape");
    await until(app, `!${SHORTCUTS}`);
  });

  const OK_PROJECT = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "ok");
  const OUTPUT_TEXT =
    "[...document.querySelectorAll('[data-output-line]')].map(l => l.textContent).join('|')";
  const STATUS = "document.querySelector('[data-status=output]')";
  /** The badge's words (its accessible label and tooltip); the face shows only an icon and "1". */
  const STATUS_WORDS = `(${STATUS}?.querySelector('button')?.getAttribute('aria-label') ?? '')`;
  async function openOk(): Promise<AppHarness> {
    const a = await launchApp({ size: [1280, 800], folder: OK_PROJECT });
    app = a;
    await until(a, "!!window.__kineticPreview?.store.getState().project");
    return a;
  }
  /** Registers a command that throws a project error, the way main's errors arrive. */
  async function registerFail(a: AppHarness, id = "test.fail", title = "Fail on purpose") {
    await a.ui(
      `window.__kineticTest.api.registerCommand({ id: '${id}', title: '${title}', category: 'View', run: () => { throw new Error('[project] on purpose') } }), 0`,
    );
  }
  async function runFromPalette(a: AppHarness, query: string) {
    press(a, "K", ["control"]);
    await until(a, PALETTE);
    typeText(a, query);
    await until(a, "document.querySelectorAll('[data-palette] [role=option]').length === 1");
    press(a, "Enter");
  }

  it("a failing command writes an error line to Output, shows '1 new error' in the status bar, and no toast", async () => {
    const a = await openOk();
    await registerFail(a);
    await runFromPalette(a, "fail on");
    await until(
      a,
      `${STATUS_WORDS} === '1 new error' && ${STATUS}.querySelector('[data-badge]')?.textContent === '1'`,
    );
    expect(await a.ui("document.querySelector('.k-toasts')?.textContent ?? ''")).not.toContain(
      "Fail on purpose",
    );
    await a.ui(
      `${STATUS}.querySelector('button').focus(); ${STATUS}.querySelector('button').click(); 0`,
    );
    await until(a, "!!document.querySelector('[data-panel-body=output]')");
    await until(a, `${OUTPUT_TEXT}.includes("on purpose")`);
    // The clicked badge is gone; the keyboard is in Output's log, not lost on the page.
    await until(a, "document.activeElement?.classList.contains('k-output-scroll')");
    // Source "Fail on purpose", text "on purpose": the title is not said twice.
    expect(await a.ui(OUTPUT_TEXT)).toContain("Fail on purposeon purpose");
    await until(a, `${STATUS}.dataset.count === '0' && !${STATUS}.querySelector('button')`);
  });

  it("an unexpected error in a command shows the internal-error toast and nothing in Output", async () => {
    const a = await openOk();
    await a.ui(
      "window.__kineticTest.api.registerCommand({ id: 'test.bug', title: 'Bug', category: 'View', run: () => { throw new TypeError('x is undefined') } }), 0",
    );
    await runFromPalette(a, "bug");
    await until(
      a,
      "(document.querySelector('.k-toasts')?.textContent ?? '').includes('Internal error. Choose “Show Diagnostics Folder” for the details.')",
    );
    expect(await a.ui(`${STATUS}.dataset.count`)).toBe("0");
  });

  it("new Output lines do not scroll the view while the user is reading older lines", async () => {
    const a = await openOk();
    await registerFail(a);
    await a.ui("window.__kineticTest.api.runCommand('window.show.output'), 0");
    await until(a, "!!document.querySelector('[data-panel-body=output]')");
    const run = (n: number) =>
      a.ui(
        `(async () => { for (let i = 0; i < ${n}; i++) await window.__kineticTest.api.runCommand('test.fail'); return 0 })()`,
      );
    await run(80);
    const SCROLL = "document.querySelector('.k-output-scroll')";
    await until(a, `${SCROLL}.scrollHeight > ${SCROLL}.clientHeight`);
    // At the bottom, the view follows new lines.
    await until(a, `${SCROLL}.scrollHeight - ${SCROLL}.scrollTop - ${SCROLL}.clientHeight < 9`);
    // The reader scrolls up: more lines arrive and the view stays where it is.
    await a.ui(`${SCROLL}.scrollTop = 0; 0`);
    await frames(a);
    const n = (await a.ui(LINES)) as number;
    await run(5);
    await until(a, `${LINES} === ${n + 5}`);
    await frames(a);
    expect(await a.ui(`${SCROLL}.scrollTop`)).toBe(0);
  });

  it("the status bar's version label does not move when the Output status appears or clears", async () => {
    const a = await openOk();
    await registerFail(a);
    // Everything beside the Output slot: the version label, the problem count and the slot itself.
    const LABEL =
      "[[...document.querySelectorAll('.k-statusbar-right .k-status-item')].pop(), document.querySelector('[data-status=output]'), document.querySelector('[data-status=checks]')].filter(Boolean).map(e => Math.round(e.getBoundingClientRect().left * 10) / 10)";
    const before = await a.ui(LABEL);
    await runFromPalette(a, "fail on");
    await until(
      a,
      `${STATUS_WORDS} === '1 new error' && ${STATUS}.querySelector('[data-badge]')?.textContent === '1'`,
    );
    expect(await a.ui(LABEL)).toEqual(before);
    await a.ui(`${STATUS}.querySelector('button').click()`);
    await until(a, `${STATUS}.dataset.count === '0' && !${STATUS}.querySelector('button')`);
    expect(await a.ui(LABEL)).toEqual(before);
  });

  it("opening Output from its tab or the Window menu clears '1 new error'", async () => {
    const a = await openOk();
    await registerFail(a);
    const run = (id: string) => a.ui(`window.__kineticTest.api.runCommand('${id}').then(() => 0)`);
    await run("window.show.output");
    await until(a, "!!document.querySelector('[data-panel-body=output]')");
    await run("window.show.timeline"); // Output is now a hidden tab
    await until(a, "!document.querySelector('[data-panel-body=output]')?.getClientRects().length");
    await runFromPalette(a, "fail on");
    await until(
      a,
      `${STATUS_WORDS} === '1 new error' && ${STATUS}.querySelector('[data-badge]')?.textContent === '1'`,
    );
    await run("window.show.output");
    await until(a, `${STATUS}.dataset.count === '0' && !${STATUS}.querySelector('button')`);
  });

  it("a hidden Output tab keeps the reader's place when it comes back and a line arrives", async () => {
    const a = await openOk();
    await registerFail(a);
    const run = (id: string) => a.ui(`window.__kineticTest.api.runCommand('${id}').then(() => 0)`);
    await run("window.show.output");
    await until(a, "!!document.querySelector('[data-panel-body=output]')");
    const fails = (n: number) =>
      a.ui(
        `(async () => { for (let i = 0; i < ${n}; i++) await window.__kineticTest.api.runCommand('test.fail'); return 0 })()`,
      );
    await fails(80);
    const SCROLL = "document.querySelector('.k-output-scroll')";
    await until(a, `${SCROLL}.scrollHeight > ${SCROLL}.clientHeight`);
    await a.ui(`${SCROLL}.scrollTop = 300; 0`);
    await frames(a);
    await run("window.show.timeline");
    await until(a, `!${SCROLL}?.isConnected`);
    await run("window.show.output");
    await until(a, `!!${SCROLL} && ${SCROLL}.clientHeight > 0`);
    await frames(a);
    expect(await a.ui(`${SCROLL}.scrollTop`)).toBe(300);
    const n = (await a.ui(LINES)) as number;
    await fails(1);
    await until(a, `${LINES} === ${n + 1}`);
    await frames(a);
    expect(await a.ui(`${SCROLL}.scrollTop`)).toBe(300);
  });

  it("a status item that throws stays in its own slot; the window keeps working", async () => {
    const a = await openOk();
    const version = "document.querySelector('.k-statusbar-right').lastElementChild.textContent";
    const before = await a.ui(version);
    await a.ui(
      "window.__kineticTest.api.registerStatusItem({ id: 'test.bad', side: 'right', order: 50, component: () => { throw new Error('status boom') } }), 0",
    );
    await until(a, "!!document.querySelector('[data-status-error=\"test.bad\"]')");
    expect(await a.ui(version)).toBe(before);
    expect(
      await a.ui(
        "!!document.querySelector('[data-dock] .k-tab') && !!document.querySelector('.k-menubar')",
      ),
    ).toBe(true);
    // Other status items still update.
    await registerFail(a);
    await a.ui("window.__kineticTest.api.runCommand('window.show.timeline').then(() => 0)");
    await runFromPalette(a, "fail on");
    await until(a, `${STATUS}?.dataset.count === '1'`);
  });

  it("a status item that crashes keeps its slot width", async () => {
    const a = await openOk();
    const VERSION = "document.querySelector('.k-statusbar-right').lastElementChild";
    const LEFT = `${VERSION}.getBoundingClientRect().left`;
    await a.ui(
      "(window.__off = window.__kineticTest.api.registerStatusItem({ id: 'test.wide', side: 'right', order: 50, component: () => { if (window.__boom) throw new Error('wide boom'); return 'WWWWWWWW' } }), 0)",
    );
    const SLOT = "document.querySelector('[data-status-slot=\"test.wide\"]')";
    await until(a, `!!${SLOT} && ${SLOT}.getBoundingClientRect().width > 40`);
    const left = await a.ui(LEFT);
    const width = await a.ui(`${SLOT}.getBoundingClientRect().width`);
    // Crash it on the next render (a neighbour re-registers, which re-renders the bar).
    await a.ui(
      "(window.__boom = true, window.__kineticTest.api.registerStatusItem({ id: 'test.near', side: 'right', order: 60, component: () => null })(), 0)",
    );
    await until(a, "!!document.querySelector('[data-status-error=\"test.wide\"]')");
    expect(await a.ui(LEFT)).toBe(left);
    expect(await a.ui(`${SLOT}.getBoundingClientRect().width`)).toBe(width);
    expect(await a.ui(`${SLOT}.dataset.statusError`)).toBe("test.wide");
  });

  it("a crashed status item's kept width still fits after an Interface Size change", async () => {
    // Interface Size is the page's zoom: CSS pixels scale, the root font size stays, so the kept
    // width (CSS px) keeps matching what the item drew at every size (#24 asked whether it goes
    // stale; it does not)
    const a = await openOk();
    const SLOT = "document.querySelector('[data-status-slot=\"test.wide\"]')";
    const WIDTH = `${SLOT}.getBoundingClientRect().width`;
    const zoom = async (f: number) => {
      const base = (await a.ui("window.devicePixelRatio / (window.__zoom ?? 1)")) as number;
      await a.ui(`window.kinetic.window.setZoom(${f}).then(() => (window.__zoom = ${f}, 0))`);
      await until(a, `Math.abs(window.devicePixelRatio - ${base * f}) < 0.01`);
      await frames(a);
    };
    await a.ui(
      "(window.__kineticTest.api.registerStatusItem({ id: 'test.wide', side: 'right', order: 50, component: () => { if (window.__boom) throw new Error('wide boom'); return 'WWWWWWWW' } }), 0)",
    );
    await until(a, `!!${SLOT} && ${WIDTH} > 40`);
    const live1 = (await a.ui(WIDTH)) as number;
    await zoom(1.5);
    const live15 = (await a.ui(WIDTH)) as number;
    await a.ui(
      "(window.__boom = true, window.__kineticTest.api.registerStatusItem({ id: 'test.near', side: 'right', order: 60, component: () => null })(), 0)",
    );
    await until(a, "!!document.querySelector('[data-status-error=\"test.wide\"]')");
    expect(Math.abs(((await a.ui(WIDTH)) as number) - live15)).toBeLessThan(0.5);
    await zoom(1);
    expect(Math.abs(((await a.ui(WIDTH)) as number) - live1)).toBeLessThan(0.5);
    await zoom(2);
    expect(Math.abs(((await a.ui(WIDTH)) as number) - live1)).toBeLessThan(0.5);
  });

  it("text in an Output row can be selected without toggling its details", async () => {
    const a = await openOk();
    await registerFail(a);
    await a.ui("window.__kineticTest.api.runCommand('test.fail').then(() => 0)");
    await a.ui("window.__kineticTest.api.runCommand('window.show.output').then(() => 0)");
    await until(a, "!!document.querySelector('[data-output-line]')");
    const BTN = "document.querySelector('[data-output-line] button[aria-expanded]')";
    expect(await a.ui(`${BTN}.getAttribute('aria-expanded')`)).toBe("false");
    // Collapsed, the button points at nothing (the details are not on the page).
    expect(await a.ui(`${BTN}.getAttribute('aria-controls')`)).toBeNull();
    expect(await a.ui(`${BTN}.getBoundingClientRect().width >= 24`)).toBe(true);
    // Clicking the text does nothing to the details.
    await a.ui("document.querySelector('.k-output-text').click(); 0");
    expect(await a.ui(`${BTN}.getAttribute('aria-expanded')`)).toBe("false");
    await a.ui(`${BTN}.click(); 0`);
    await until(a, "!!document.querySelector('.k-output-detail')");
    expect(
      await a.ui(`document.getElementById(${BTN}.getAttribute('aria-controls'))?.className`),
    ).toBe("k-output-detail");
    expect(
      await a.ui(`getComputedStyle(document.querySelector('.k-output-text')).userSelect`),
    ).not.toBe("none");
  });

  it("the palette lists no example command", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, "K", ["control"]);
    await until(app, PALETTE);
    await until(app, "document.querySelectorAll('[data-palette] [role=option]').length > 0");
    const titles = (await app.ui(
      "[...document.querySelectorAll('[data-palette] [role=option]')].map(o => o.textContent)",
    )) as string[];
    expect(titles.filter((t) => /example/i.test(t))).toEqual([]);
    typeText(app, "example");
    await until(app, "!!document.querySelector('.k-palette-empty')");
    expect(await app.ui("document.querySelectorAll('[data-palette] [role=option]').length")).toBe(
      0,
    );
  });

  it("Ctrl+K again closes the palette", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, "K", ["control"]);
    await until(app, PALETTE);
    press(app, "K", ["control"]);
    await until(app, `!${PALETTE}`);
  });

  it("? opens the shortcut list", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, "?", ["shift"]);
    await until(app, SHORTCUTS);
  });

  it("menu bar shows Kinetic first, then File, View, Playback, Layout, Window, Help", async () => {
    // with no project open the menus whose items wait for one stay, greyed (#174)
    app = await launchApp({ size: [1280, 800] });
    const labels = await app.ui(
      "[...document.querySelectorAll('.k-menubar-btn')].map(b => b.textContent)",
    );
    expect(labels).toEqual(["Kinetic", "File", "View", "Playback", "Layout", "Window", "Help"]);
  });

  it("Command Palette moves to the top, above Settings.", async () => {
    app = await launchApp({ size: [1280, 800] });
    // keyboard: focus the Kinetic title, Enter opens its menu
    await app.ui("document.querySelector('.k-menubar-btn').focus()");
    press(app, "Enter");
    await until(app, "!!document.querySelector('[role=menu][aria-label=Kinetic]')");
    const labels = (await app.ui(
      "[...document.querySelectorAll('[role=menu] .k-menu-label')].map(l => l.textContent)",
    )) as string[];
    expect(labels.slice(0, 2)).toEqual(["Command Palette", "Settings"]);
    press(app, "Escape");
    await until(app, "!document.querySelector('[role=menu]')");
    await app.ui(
      "[...document.querySelectorAll('.k-menubar-btn')].find(b => b.textContent === 'View').click()",
    );
    await until(app, "!!document.querySelector('[role=menu][aria-label=View]')");
    expect(
      await app.ui(
        "[...document.querySelectorAll('[role=menu] .k-menu-label')].some(l => l.textContent === 'Command Palette')",
      ),
    ).toBe(false);
    press(app, "Escape");
    await until(app, "!document.querySelector('[role=menu]')");
    press(app, "?", ["shift"]);
    await until(app, SHORTCUTS);
    // the shortcut list shows Ctrl+K under Settings
    expect(
      await app.ui(
        "(() => { const s = [...document.querySelectorAll('[data-shortcut-list] section')].find(x => x.querySelector('h3')?.textContent === 'Settings'); return [...(s?.querySelectorAll('li') ?? [])].map(li => li.textContent); })()",
      ),
    ).toEqual(expect.arrayContaining([expect.stringContaining("Command Palette")]));
  });

  it("with no project open, Layout's Save Layout Preset… is greyed and Help has no Sandbox Guide where the sandbox is on (#174)", async () => {
    // Owner (#174): "on open project screen, a lot of options under layout and window can
    // probably be disabled. i can click save layout currently for example without a project open"
    app = await launchApp({ size: [1280, 800] });
    const itemJs = (label: string) =>
      `[...document.querySelectorAll('[role=menu] [role^=menuitem]')].find((i) => i.querySelector('.k-menu-label')?.textContent === ${JSON.stringify(label)})`;
    const open = async (menu: string) => {
      await app?.ui(
        `[...document.querySelectorAll('.k-menubar-btn')].find(b => b.textContent === ${JSON.stringify(menu)}).click()`,
      );
      await until(
        app as AppHarness,
        `!!document.querySelector('[role=menu][aria-label=${JSON.stringify(menu)}]')`,
      );
    };
    await open("Layout");
    expect(await app.ui(`${itemJs("Save Layout Preset…")}?.getAttribute('aria-disabled')`)).toBe(
      "true",
    );
    // Owner (#174): "sandbox guide can probably be hidden on windows too"
    const facts = (await app.ui("window.kinetic.app.facts.sandbox")) as string;
    press(app, "Escape");
    await until(app, "!document.querySelector('[role=menu]')");
    await open("Help");
    expect(await app.ui(`!!${itemJs("Sandbox Guide")}`)).toBe(facts === "off");
  });

  it("a second click on a menu's title closes it, and a click after Escape opens it (r3 I3)", async () => {
    app = await launchApp({ size: [1280, 800] });
    const file = {
      js: "[...document.querySelectorAll('.k-menubar-btn')].find(b => b.textContent === 'File')",
    };
    const OPEN = "!!document.querySelector('[role=menu][aria-label=File]')";
    const SHUT = "!document.querySelector('[role=menu]')";
    await clickOn(app, file);
    await until(app, OPEN);
    await clickOn(app, file);
    await until(app, SHUT);
    await clickOn(app, file);
    await until(app, OPEN);
    press(app, "Escape");
    await until(app, SHUT);
    await clickOn(app, file);
    await until(app, OPEN);
  });

  it("a menu item runs its command", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui("[...document.querySelectorAll('.k-menubar-btn')].at(-1).click()");
    await until(app, "!!document.querySelector('[role=menu]')");
    await app.ui("document.querySelector('[role=menuitem]').click()");
    await until(app, SHORTCUTS);
  });

  it("F11 toggles full screen", async () => {
    app = await launchApp({ size: [1280, 800] });
    expect(await app.ui("window.kinetic.window.isFullScreen()")).toBe(false);
    press(app, "F11");
    await until(app, "window.kinetic.window.isFullScreen()");
    press(app, "F11");
    await until(app, "window.kinetic.window.isFullScreen().then(f => !f)");
  });
});

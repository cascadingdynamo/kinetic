/**
 * The shared look: design tokens, interface size (Electron zoom from settings), visible keyboard
 * focus, and the shell frame. Set KINETIC_LOOK_SHOTS=<folder> to also save screenshots of the
 * kit showcase (#kit) at 1280x800 and 4K, for reviewing the look.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  launchApp,
  newProfileDir,
  OPEN_WAIT_MS,
  tabInto,
} from "./app-harness.js";

let app: AppHarness | undefined;
const profiles: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  for (const d of profiles.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("look", () => {
  it("tokens are defined", async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    const accent = await app.ui(
      "getComputedStyle(document.documentElement).getPropertyValue('--k-accent').trim()",
    );
    expect(accent).not.toBe("");
    const names = [
      "--k-bg",
      "--k-panel",
      "--k-panel-2",
      "--k-line",
      "--k-text",
      "--k-dim",
      "--k-faint",
      "--k-accent-fill",
      "--k-ok",
      "--k-warn",
      "--k-bad",
      "--k-space-1",
      "--k-space-6",
      "--k-text-xs",
      "--k-text-xl",
      "--k-radius",
      "--k-focus",
      "--k-dur-fast",
      "--k-dur",
    ];
    const missing = await app.ui(
      `(${JSON.stringify(names)}).filter(n => !getComputedStyle(document.documentElement).getPropertyValue(n).trim())`,
    );
    expect(missing).toEqual([]);
  });

  it("interface size applies", async () => {
    const userDataDir = newProfileDir();
    try {
      const first = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800], userDataDir });
      let base: number;
      try {
        base = (await first.ui("window.devicePixelRatio")) as number;
        await first.ui("window.kinetic.settings.update({ uiScale: 1.5 })");
      } finally {
        await first.quit();
      }
      app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800], userDataDir });
      const scaled = (await app.ui("window.devicePixelRatio")) as number;
      expect(scaled / base).toBeCloseTo(1.5, 1);
    } finally {
      await app?.quit();
      app = undefined;
      rmSync(userDataDir, { recursive: true, force: true });
    }
  });

  it("setZoom changes the interface size at once", async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    const base = (await app.ui("window.devicePixelRatio")) as number;
    await app.ui("window.kinetic.window.setZoom(1.25)");
    await vi.waitFor(
      async () =>
        expect(((await app?.ui("window.devicePixelRatio")) as number) / base).toBeCloseTo(1.25, 1),
      { timeout: INPUT_WAIT_MS },
    );
    await expect(app.ui("window.kinetic.window.setZoom(9)")).rejects.toThrow();
  });

  it("focus ring visible", async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    app.input({ type: "keyDown", keyCode: "Tab" });
    app.input({ type: "keyUp", keyCode: "Tab" });
    await vi.waitFor(
      async () => expect(await app?.ui("document.activeElement?.tagName")).toBe("BUTTON"),
      { timeout: INPUT_WAIT_MS },
    );
    const ring = (await app.ui(
      "(() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle, s.outlineWidth]; })()",
    )) as [string, string];
    expect(ring).toEqual(["solid", "2px"]);
  });

  it("the shell frame has a menu bar slot, a dock area, a status bar and toasts", async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    const parts = await app.ui(
      "['.k-menubar', '.k-dock', '.k-statusbar', '.k-toasts'].map(s => !!document.querySelector(s))",
    );
    expect(parts).toEqual([true, true, true, true]);
  });

  it("tooltips show the shortcut", async () => {
    app = await launchApp({ size: [1280, 800] });
    // Focus the last menu bar button, then Tab moves on to the start screen's "Open project"
    // button, as a keyboard user would.
    await app.ui("[...document.querySelectorAll('.k-menubar-btn')].at(-1).focus()");
    app.input({ type: "keyDown", keyCode: "Tab" });
    app.input({ type: "keyUp", keyCode: "Tab" });
    await vi.waitFor(
      async () =>
        expect(await app?.ui("document.querySelector('[role=tooltip]')?.textContent")).toBe(
          "Open project (Ctrl+O)",
        ),
      { timeout: INPUT_WAIT_MS },
    );
  });
});

describe("kit behaviour", () => {
  const openKit = async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    await app.ui("location.hash = '#kit'");
    await vi.waitFor(
      async () =>
        expect(await app?.ui("!!document.querySelector('.k-dock [aria-haspopup=menu]')")).toBe(
          true,
        ),
      { timeout: INPUT_WAIT_MS },
    );
    return app;
  };
  const key = (a: AppHarness, keyCode: string) => {
    a.input({ type: "keyDown", keyCode });
    a.input({ type: "keyUp", keyCode });
  };
  const focused = (a: AppHarness) =>
    a.ui(
      "(() => { const e = document.activeElement; const s = getComputedStyle(e); return { role: e.getAttribute('role'), text: e.textContent, outline: s.outlineStyle + ' ' + s.outlineWidth }; })()",
    ) as Promise<{ role: string | null; text: string; outline: string }>;

  it("a menu opened from the keyboard focuses its first item; arrows move; Esc returns focus", async () => {
    const a = await openKit();
    await a.ui("document.querySelector('.k-dock [aria-haspopup=menu]').focus()");
    key(a, "Space");
    await vi.waitFor(async () => expect((await focused(a)).role).toBe("menuitem"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await focused(a)).toEqual({
      role: "menuitem",
      text: "Zoom to fitShift+Z",
      outline: "solid 2px",
    });
    key(a, "Down");
    await vi.waitFor(async () => expect((await focused(a)).text).toBe("Actual sizeCtrl+1"), {
      timeout: INPUT_WAIT_MS,
    });
    key(a, "Down");
    key(a, "Down"); // skips the disabled "Reset layout" and wraps
    await vi.waitFor(async () => expect((await focused(a)).text).toBe("Zoom to fitShift+Z"), {
      timeout: INPUT_WAIT_MS,
    });
    key(a, "Escape");
    await vi.waitFor(async () => expect((await focused(a)).text).toBe("View menu"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await a.ui("document.querySelectorAll('.k-menu:not(.k-menu--inline)').length")).toBe(0);
  });

  it("text on every surface meets 4.5:1 (focus ring and icons 3:1), as rendered", async () => {
    const a = await openKit();
    const S = [["--k-bg"], ["--k-panel"], ["--k-panel-2"]];
    const pairs: [string, string[][], number][] = [
      ["--k-text,--k-dim,--k-faint,--k-accent,--k-ok,--k-warn,--k-bad", S, 4.5],
      ["--k-text,--k-dim,--k-accent,--k-bad", [["--k-raised"]], 4.5], // menus, tooltips, toasts
      ["--k-text", [["--k-raised", "--k-press"]], 4.5], // highlighted menu item (shortcut too)
      ["--k-bad", [["--k-panel-2", "--k-bad-fill"]], 4.5], // danger button, hovered
      ["--k-on-accent", [["--k-accent"], ["--k-accent-hover"]], 4.5], // primary button
      ["--k-accent", [...S, ["--k-raised"]], 3], // focus ring
      ["--k-accent", [["--k-panel", "--k-accent-fill"]], 3], // pressed icon button
    ];
    const rows = (await a.ui(`(() => {
      const c = document.createElement('canvas'); c.width = c.height = 1;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      const probe = document.createElement('div'); document.body.append(probe);
      const col = (v) => { probe.style.color = 'var(' + v + ')'; return getComputedStyle(probe).color; };
      const px = (layers) => {
        ctx.clearRect(0, 0, 1, 1);
        for (const l of layers) { ctx.fillStyle = col(l); ctx.fillRect(0, 0, 1, 1); }
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const f = (x) => (x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      const lum = ([r, g, b]) => 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      const ratio = (p, q) => { const [x, y] = [lum(p), lum(q)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
      const out = [];
      for (const [fgs, bgs, min] of ${JSON.stringify(pairs)})
        for (const fg of fgs.split(','))
          for (const bg of bgs)
            out.push({ fg, bg: bg.join(' over '), ratio: Math.round(ratio(px([...bg, fg]), px(bg)) * 100) / 100, min });
      probe.remove();
      return out;
    })()`)) as { fg: string; bg: string; ratio: number; min: number }[];
    expect(rows.length).toBeGreaterThan(30);
    expect(rows.filter((r) => !(r.ratio >= r.min))).toEqual([]);
  });
});

describe("menu highlight", () => {
  const FIRST = `(() => { const b = document.querySelector('[role=menu] [role=menuitem]');
    return b ? { focused: document.activeElement === b, bg: getComputedStyle(b).backgroundColor } : null; })()`;
  // A fresh userData folder per launch (the harness's default), so no real profile leaks in. The
  // open project is added to "recent" a moment after it shows; wait for that, so the File menu is
  // the same on every machine and no longer changes while a test reads it.
  const open = async () => {
    const userDataDir = newProfileDir();
    profiles.push(userDataDir);
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800], userDataDir });
    await vi.waitFor(
      () => {
        const file = join(userDataDir, "settings.json");
        expect(existsSync(file) && JSON.parse(readFileSync(file, "utf8")).recent).toEqual([
          EXAMPLE_PROJECT,
        ]);
      },
      { timeout: OPEN_WAIT_MS },
    );
    return app;
  };
  /** The open menu's items, in order, as the user sees them. */
  const ITEMS = `[...document.querySelectorAll('[role=menu] [role=menuitem]')].map(b => ({ text: b.textContent, disabled: b.disabled }))`;
  type Item = { text: string; disabled: boolean };
  const shot = async (a: AppHarness, name: string) => {
    const dir = process.env.MENU_SHOTS;
    if (!dir) return;
    await a.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), await a.capture());
  };

  it("opened by click: focus moves into the menu, nothing is selected until hover", async () => {
    const a = await open();
    const c =
      (await a.ui(`(() => { const r = document.querySelector('.k-menubar-btn').getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`)) as number[];
    a.input({ type: "mouseMove", x: c[0] as number, y: c[1] as number });
    a.input({
      type: "mouseDown",
      x: c[0] as number,
      y: c[1] as number,
      button: "left",
      clickCount: 1,
    });
    a.input({
      type: "mouseUp",
      x: c[0] as number,
      y: c[1] as number,
      button: "left",
      clickCount: 1,
    });
    await vi.waitFor(
      async () => expect(await a.ui("document.activeElement?.getAttribute('role')")).toBe("menu"),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await a.ui(FIRST)).toEqual({ focused: false, bg: "rgba(0, 0, 0, 0)" });
    // The pointer is on the title, not an item: hovering an item still highlights it.
    await shot(a, "after-menu-click.png");
    const r =
      (await a.ui(`(() => { const r = document.querySelector('[role=menu] [role=menuitem]').getBoundingClientRect();
      return [Math.round(r.left + 20), Math.round(r.top + r.height / 2)]; })()`)) as number[];
    a.input({ type: "mouseMove", x: r[0] as number, y: r[1] as number });
    await vi.waitFor(
      async () => expect(await a.ui(FIRST)).not.toMatchObject({ bg: "rgba(0, 0, 0, 0)" }),
      { timeout: INPUT_WAIT_MS },
    );
  });

  const clickFile = async (a: AppHarness) => {
    const c =
      (await a.ui(`(() => { const r = document.querySelector('.k-menubar-btn').getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`)) as number[];
    const [x, y] = [c[0] as number, c[1] as number];
    a.input({ type: "mouseMove", x, y });
    a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    await vi.waitFor(
      async () => expect(await a.ui("document.activeElement?.getAttribute('role')")).toBe("menu"),
      { timeout: INPUT_WAIT_MS },
    );
  };
  const press = (a: AppHarness, keyCode: string) => {
    a.input({ type: "keyDown", keyCode });
    a.input({ type: "keyUp", keyCode });
  };
  const ACTIVE = "document.activeElement?.textContent";

  it("opened by click, ArrowDown selects the first enabled item", async () => {
    const a = await open();
    await clickFile(a);
    const items = (await a.ui(ITEMS)) as Item[];
    const first = items.find((i) => !i.disabled);
    expect(first).toBeDefined();
    press(a, "Down");
    await vi.waitFor(async () => expect(await a.ui(ACTIVE)).toBe(first?.text), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await a.ui(FIRST)).toMatchObject({ focused: true });
  });

  it("opened by click, ArrowUp selects the last item", async () => {
    const a = await open();
    await clickFile(a);
    const items = (await a.ui(ITEMS)) as Item[];
    const last = items.filter((i) => !i.disabled).at(-1);
    expect(last).toBeDefined();
    press(a, "Up");
    await vi.waitFor(async () => expect(await a.ui(ACTIVE)).toBe(last?.text), {
      timeout: INPUT_WAIT_MS,
    });
  });

  it("opened by click, Enter and Space do nothing", async () => {
    const a = await open();
    await clickFile(a);
    press(a, "Enter");
    press(a, "Space");
    await a.settle(); // both keys handled, and whatever they did has rendered
    expect(await a.ui("document.querySelectorAll('[role=menu]').length")).toBe(1);
    expect(await a.ui("document.activeElement?.getAttribute('role')")).toBe("menu");
    expect(await a.ui("!!document.querySelector('[data-settings], .k-settings')")).toBe(false);
  });

  it("hover moves the selection; the arrow keys go on from the hovered item", async () => {
    const a = await open();
    await clickFile(a);
    // Hover the first enabled item that is not the first and is followed by another enabled item.
    const items = (await a.ui(ITEMS)) as Item[];
    const at = items.findIndex(
      (it, i) => i > 0 && !it.disabled && items[i + 1]?.disabled === false,
    );
    expect(at).toBeGreaterThan(0);
    const p =
      (await a.ui(`(() => { const b = document.querySelectorAll('[role=menu] [role=menuitem]')[${at}].getBoundingClientRect();
      return [Math.round(b.left + 20), Math.round(b.top + b.height / 2)]; })()`)) as number[];
    a.input({ type: "mouseMove", x: (p[0] as number) + 1, y: p[1] as number });
    a.input({ type: "mouseMove", x: p[0] as number, y: p[1] as number });
    await vi.waitFor(async () => expect(await a.ui(ACTIVE)).toBe(items[at]?.text), {
      timeout: INPUT_WAIT_MS,
    });
    press(a, "Down");
    await vi.waitFor(async () => expect(await a.ui(ACTIVE)).toBe(items[at + 1]?.text), {
      timeout: INPUT_WAIT_MS,
    });
    // The pointer still rests on the hovered item, but only the focused (next) one looks selected.
    const bgs = (await a.ui(
      "[...document.querySelectorAll('[role=menu] [role=menuitem]')].map(b => getComputedStyle(b).backgroundColor)",
    )) as string[];
    expect(bgs.filter((c) => c !== "rgba(0, 0, 0, 0)")).toHaveLength(1);
    expect(bgs[at + 1]).not.toBe("rgba(0, 0, 0, 0)");
  });

  it("opened by keyboard: the first item is highlighted", async () => {
    const a = await open();
    await a.ui("document.querySelector('.k-menubar-btn').focus()");
    a.input({ type: "keyDown", keyCode: "Space" });
    a.input({ type: "keyUp", keyCode: "Space" });
    await vi.waitFor(async () => expect(await a.ui(FIRST)).toMatchObject({ focused: true }), {
      timeout: INPUT_WAIT_MS,
    });
    const lit = (await a.ui(FIRST)) as { bg: string };
    expect(lit.bg).not.toBe("rgba(0, 0, 0, 0)");
    await shot(a, "after-menu-keyboard.png");
  });
});

const shots = process.env.KINETIC_LOOK_SHOTS;
describe.skipIf(!shots).each([
  [1280, 800, 1],
  [2259, 1271, 1], // a 4K screen at the OS's 1.7 scale
  [2259, 1271, 1.7], // the same, with the interface size at 170%
] as const)("kit showcase screenshot at %ix%i, interface size %d", (width, height, scale) => {
  it("captures", async () => {
    const userDataDir = newProfileDir();
    try {
      const first = await launchApp({
        folder: EXAMPLE_PROJECT,
        size: [width, height],
        userDataDir,
      });
      await first.ui(`window.kinetic.settings.update({ uiScale: ${scale} })`);
      await first.quit();
      app = await launchApp({ folder: EXAMPLE_PROJECT, size: [width, height], userDataDir });
      await app.ui("location.hash = '#kit'");
      await vi.waitFor(
        async () => expect(await app?.ui("!!document.querySelector('.k-kit')")).toBe(true),
        { timeout: INPUT_WAIT_MS },
      );
      // Keyboard focus on the first control of the showcase (Play; the menu bar comes before it): shows the focus ring and its tooltip.
      await tabInto(app, ".k-kit");
      await vi.waitFor(
        async () => expect(await app?.ui("!!document.querySelector('[role=tooltip]')")).toBe(true),
        { timeout: INPUT_WAIT_MS },
      );
      await app.waitFor(ANIMATIONS_DONE, { label: "the tooltip's fade finished" });
      mkdirSync(shots as string, { recursive: true });
      writeFileSync(
        join(
          shots as string,
          `kit-${width}x${height}${scale === 1 ? "" : `-interface-${Math.round(scale * 100)}`}.png`,
        ),
        await app.capture(),
      );
    } finally {
      await app?.quit();
      app = undefined;
      rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});

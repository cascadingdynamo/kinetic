/**
 * Extra windows in the real app (ADR 0016, plan Tasks 2 and 3): the page's window registry opens
 * a window of a kind (test kinds through the hook `__kineticWindows`), dresses it as the main
 * document and mounts the kind in it; main's window host decides what the window may be, where
 * it goes and what its close means.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AppHarness,
  charOf,
  clickOn,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  type KeyModifier,
  launchApp,
  newProfileDir,
  OPEN_WAIT_MS,
  press,
  tabInto,
  type WindowDriver,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import { FIRST_CONTROL } from "./menu-bar.js";
import { px } from "./png-measure.js";

let app: AppHarness | undefined;
const profiles: string[] = [];
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
  for (const d of profiles.splice(0)) removeTestDir(d);
});

const W = "window.__kineticWindows";
/** Opens an empty test window with this key, through the window registry (test kinds). */
const open = async (a: AppHarness, key: string, o: { remember?: "state"; held?: true } = {}) =>
  expect(await a.ui(`${W}.openBlank(${JSON.stringify(key)}, ${JSON.stringify(o)})`)).toBe(true);

// tests that need an extra window's layout or pixels skip where extra windows are off-screen
// (Electron 45 gives them a 0x0 viewport: extra-windows.ts)
describe("extra windows", () => {
  it.skipIf(!realExtraWindows())(
    "a prepared window opens, is listed, draws what the page puts in it and is captured",
    async () => {
      app = await launchApp({ size: [800, 600] });
      await open(app, "test.one");
      expect(await app.windows()).toEqual(["test.one"]);
      expect(await app.allWindows()).toBe(2);
      expect(await app.win("test.one").title()).toBe("test.one");
      expect(await app.win("test.one").url()).toBe("kinetic-ui://app/window.html#test.one");
      // the page draws into it (one page, many windows): a red block, read back from its pixels
      await app.win("test.one").ui(`(() => {
      document.body.style.margin = "0";
      const d = document.createElement("div");
      d.id = "block";
      d.style.cssText = "width:100px;height:100px;background:#ff0000";
      document.body.prepend(d);
      return true;
    })()`);
      // drawn: two of the window's own frames after the change
      await app
        .win("test.one")
        .ui(
          "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))",
        );
      // what is drawn there is the page's: the block is at the window's top left, red
      expect(
        await app.win("test.one").ui(`(() => {
        const at = document.elementFromPoint(50, 50);
        return at?.id === "block" && window.getComputedStyle(at).backgroundColor;
      })()`),
      ).toBe("rgb(255, 0, 0)");
      // its pixels, where the window can be captured (an off-screen one can't: ADR 0016, answer 6)
      const shot = await app
        .win("test.one")
        .capture({ x: 0, y: 0, width: 50, height: 50 })
        .catch((e: unknown) => e as Error);
      if (shot instanceof Error) expect(shot.message).toMatch(/off-screen extra window/);
      else {
        const png = PNG.sync.read(shot);
        expect(px(png, Math.floor(png.width / 2), Math.floor(png.height / 2))).toEqual([
          255, 0, 0, 255,
        ]);
      }
    },
  );

  it("the window has no bridge, no preload, our session and sandbox", async () => {
    app = await launchApp({ size: [800, 600] });
    await open(app, "test.one");
    const w = app.win("test.one");
    expect(await w.own("typeof window.kinetic")).toBe("undefined");
    expect(await w.own("typeof require")).toBe("undefined");
    expect(await w.prefs()).toMatchObject({
      preload: "",
      sandbox: true,
      contextIsolation: true,
      sameSession: true,
    });
  });

  it("a page that is not the main window's opens nothing: a window, a link or a navigation", async () => {
    app = await launchApp({ size: [800, 600] });
    await open(app, "test.one");
    const w = app.win("test.one");
    // the window's own realm opens nothing (even a window page with a key)
    expect(
      await w.own(`window.open("kinetic-ui://app/window.html#test.two", "test.two") === null`),
    ).toBe(true);
    // a target=_blank link in it opens nothing either
    await w.ui(`(() => {
      const a = document.createElement("a");
      a.href = "kinetic-ui://app/window.html#test.three";
      a.target = "_blank";
      document.body.append(a);
      a.click();
      return true;
    })()`);
    // nor does an unprepared key from the main page itself
    expect(
      await app.ui(`window.open("kinetic-ui://app/window.html#test.four", "test.four") === null`),
    ).toBe(true);
    // a plain link does not take the window anywhere (a second app page, say)
    await w.ui(`(() => {
      const a = document.createElement("a");
      a.href = "kinetic-ui://app/index.html";
      document.body.append(a);
      a.click();
      return true;
    })()`);
    await app.whenSettled();
    expect(await app.allWindows()).toBe(2);
    expect(await app.windows()).toEqual(["test.one"]);
    expect(await w.url()).toBe("kinetic-ui://app/window.html#test.one");
    expect(await w.own("typeof window.kinetic")).toBe("undefined");
  });

  it("its X asks the page; a kind with its own answer keeps it until the page closes it", async () => {
    app = await launchApp({ size: [800, 600] });
    await open(app, "test.one", { held: true });
    expect(await app.win("test.one").closeWindow()).toBe(true);
    await app.waitFor(`${W}.closeRequests.includes("test.one")`);
    expect(await app.windows()).toEqual(["test.one"]);
    await app.ui(`${W}.close("test.one")`);
    await vi.waitFor(async () => expect(await app?.windows()).toEqual([]), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await app.allWindows()).toBe(1);
  });

  it("while a question holds, its X is held and the page hears which window", async () => {
    app = await launchApp({ size: [800, 600] });
    await open(app, "test.one");
    await app.focusMain();
    // a real question: main holds every window's close for it, and the page keeps the window.
    // It shows in the window current when it is asked, read in the same call: a window manager
    // may give test.one the focus it mapped it with after focusMain (seen under load)
    const at = await app.ui(
      `(void window.__kineticTest.confirm({ title: "Keep working?", action: "Keep" }), ${W}.current())`,
    );
    const ASKING = "!!document.querySelector('dialog[open] [data-confirm-ok]')";
    const one = app.win("test.one");
    const asker = at === "test.one" ? one : app;
    await asker.waitFor(ASKING);
    // test.one's X is held wherever the question is
    expect(await one.closeWindow()).toBe(true);
    await app.waitFor(`${W}.closeBlocked.includes("test.one")`);
    expect(await app.ui(`${W}.closeRequests.length`)).toBe(0);
    expect(await app.windows()).toEqual(["test.one"]);
    if (asker === app) press(app, "Escape");
    else await pressIn(one, "Escape");
    await asker.waitFor("!document.querySelector('dialog[open] [data-confirm-ok]')");
  });

  it("a navigation main cancels (a script's, a link's) closes nothing and keeps a held close held", async () => {
    app = await launchApp({ size: [800, 600] });
    await open(app, "test.one");
    await app.ui("window.kinetic.window.setCloseHeld(true)");
    // both start a navigation of the main page, which main's will-navigate cancels
    await app.ui(`(() => {
      location.href = "kinetic-ui://app/index.html?x";
      const a = document.createElement("a");
      a.href = "kinetic-ui://app/index.html?y";
      document.body.append(a);
      a.click();
      a.remove();
      return true;
    })()`);
    await app.whenSettled();
    expect(await app.windows()).toEqual(["test.one"]);
    expect(await app.allWindows()).toBe(2);
    // the page that drew it is the same page: the window is still its, and so is the hold
    expect(await app.win("test.one").ui("document.readyState")).toBe("complete");
    expect(await app.win("test.one").closeWindow()).toBe(true);
    await app.waitFor(`${W}.closeBlocked.includes("test.one")`);
    await app.ui("window.kinetic.window.setCloseHeld(false)");
  });

  it("a page reload closes its windows", async () => {
    app = await launchApp({ size: [800, 600] });
    await open(app, "test.one");
    await open(app, "test.two");
    await app.reload();
    expect(await app.windows()).toEqual([]);
    expect(await app.allWindows()).toBe(1);
  });

  it("a renderer crash closes its windows, and the reloaded page can open them again", async () => {
    app = await launchApp({ size: [800, 600] });
    await open(app, "test.one");
    await app.whenSettled(OPEN_WAIT_MS); // the page's own writes are done before the crash
    await app.crashRenderer();
    await vi.waitFor(async () => expect(await app?.allWindows()).toBe(1), {
      timeout: OPEN_WAIT_MS,
    });
    expect(await app.windows()).toEqual([]);
    await app.waitFor(`!!${W}`, { timeoutMs: 20_000 });
    await open(app, "test.one");
    expect(await app.windows()).toEqual(["test.one"]);
  });

  it("a window opened after Interface Size changed leaves main's zoom alone and follows it", async () => {
    app = await launchApp({ size: [800, 600] });
    await app.ui("window.kinetic.window.setZoom(1.25)");
    await open(app, "test.one");
    await app.whenSettled();
    expect(await app.zoom()).toBe(1.25);
    expect(await app.win("test.one").zoom()).toBe(1.25);
  });

  it("a main-realm timer keeps time while the main window is hidden", async () => {
    app = await launchApp({ size: [800, 600], mode: "hidden" });
    await open(app, "test.one");
    // the main page is never throttled, minimised or hidden
    expect(await app.mainThrottling()).toBe(false);
    // The timing itself needs a hidden main page, which a headless run can't always give: an
    // off-screen or never-shown window's page reports itself visible (kwin's virtual display),
    // and Xvfb has no window manager to minimise one. Where the page is hidden, it is checked.
    if ((await app.ui("document.visibilityState")) !== "hidden") return;
    // several in a row: a throttled page aligns them to a second each
    const took = (await app.ui(`new Promise((resolve) => {
      const out = [];
      let t0 = performance.now();
      const tick = () => {
        out.push(performance.now() - t0);
        if (out.length === 3) return resolve(out);
        t0 = performance.now();
        setTimeout(tick, 100);
      };
      setTimeout(tick, 100);
    })`)) as number[];
    // timing-budget: throttled timers take about 1000 ms; on time is 100 ms plus a busy machine
    for (const ms of took) expect(ms).toBeLessThan(400);
  });

  it.skipIf(!realExtraWindows())(
    "remember:state windows come back where they were on the next launch (same profile)",
    async () => {
      const profile = newProfileDir();
      profiles.push(profile);
      app = await launchApp({ size: [800, 600], userDataDir: profile });
      const system = (await app.ui("window.kinetic.app.facts.windowPlace")) === "system";
      // two windows: the ending saves every place in one go, and none may be lost
      const to = {
        "test.place": { x: 40, y: 50, width: 520, height: 410 },
        "test.place2": { x: 90, y: 70, width: 460, height: 380 },
      };
      /** Sets the window's size until it holds: Wayland's first configure of a new window can
          come late (seen under full-suite load even after the window had drawn) and put the
          opening size back; Electron 45 says nothing when it is done, so a size is set again,
          as a user would, until it holds. */
      const sizeUntilHeld = (
        key: string,
        b: { x: number; y: number; width: number; height: number },
      ) =>
        vi.waitFor(
          async () => {
            const w = app?.win(key);
            const now = await w?.bounds();
            if (now?.width !== b.width || now?.height !== b.height) await w?.setBounds(b);
            expect(now).toMatchObject({ width: b.width, height: b.height });
          },
          { timeout: INPUT_WAIT_MS },
        );
      for (const [key, b] of Object.entries(to)) {
        await open(app, key, { remember: "state" });
        await app.win(key).setBounds(b);
        await sizeUntilHeld(key, b);
      }
      // both still hold just before the ending saves them (a late configure of the first window
      // can land while the second opens)
      for (const [key, b] of Object.entries(to)) await sizeUntilHeld(key, b);
      // the ending saves every window's place; read it once the app has quit
      await app.quit();
      const saved = (
        JSON.parse(readFileSync(join(profile, "state.json"), "utf8")) as {
          windows?: Record<string, { width: number; height: number; x?: number }>;
        }
      ).windows;
      for (const [key, b] of Object.entries(to)) {
        expect(saved?.[key], key).toMatchObject({ width: b.width, height: b.height });
        // Wayland: no position is ever saved
        if (system) expect(saved?.[key]?.x).toBeUndefined();
      }
      app = await launchApp({ size: [800, 600], userDataDir: profile });
      for (const [key, b] of Object.entries(to)) {
        await open(app, key, { remember: "state" });
        const back = await app.win(key).bounds();
        expect(back, key).toMatchObject({ width: b.width, height: b.height });
        if (!system) expect(back, key).toMatchObject({ x: b.x, y: b.y });
      }
    },
  );
});

describe("the window registry", () => {
  const attrs = (w: ReturnType<AppHarness["win"]>) =>
    w.ui(
      "[document.documentElement.lang, document.documentElement.dir, document.documentElement.dataset.theme ?? null]",
    );

  it("a single kind opened twice gives one window, named by its kind's title", async () => {
    app = await launchApp({ size: [800, 600] });
    await app.ui(`${W}.registerKind({ id: "test.solo", single: true, title: "Solo window" })`);
    expect(await app.ui(`Promise.all([${W}.open("test.solo"), ${W}.open("test.solo")])`)).toEqual([
      "test.solo",
      "test.solo",
    ]);
    expect(await app.ui(`${W}.open("test.solo")`)).toBe("test.solo");
    expect(await app.windows()).toEqual(["test.solo"]);
    expect(await app.allWindows()).toBe(2);
    expect(await app.win("test.solo").ui("document.title")).toBe("Solo window");
    await vi.waitFor(async () => expect(await app?.win("test.solo").title()).toBe("Solo window"), {
      timeout: INPUT_WAIT_MS,
    });
  });

  it("it carries the main document's lang, dir and theme attributes, and keeps them in step", async () => {
    app = await launchApp({ size: [800, 600] });
    await app.ui(`(() => {
      document.documentElement.dir = "ltr";
      document.documentElement.dataset.theme = "test-theme";
      return true;
    })()`);
    await open(app, "test.one");
    const w = app.win("test.one");
    expect(await attrs(w)).toEqual(["en", "ltr", "test-theme"]);
    await app.ui(`(() => {
      document.documentElement.lang = "de";
      delete document.documentElement.dataset.theme;
      return true;
    })()`);
    await vi.waitFor(async () => expect(await attrs(w)).toEqual(["de", "ltr", null]), {
      timeout: INPUT_WAIT_MS,
    });
  });

  it("it has the main window's stylesheets, loaded and applied", async () => {
    app = await launchApp({ size: [800, 600] });
    await open(app, "test.one");
    const w = app.win("test.one");
    const sheets = "document.styleSheets.length";
    expect(await app.ui(sheets)).toBeGreaterThan(0);
    expect(await w.ui(sheets)).toBe(await app.ui(sheets));
    // the kit's body look reaches it: the same background as the main window's
    const bg = "window.getComputedStyle(document.body).backgroundColor";
    expect(await w.ui(bg)).toBe(await app.ui(bg));
    expect(await w.ui(`document.querySelector(".k-window")?.dataset.chrome`)).toBe("tool");
  });

  it("it zooms with the main window when Interface Size changes after it opened", async () => {
    app = await launchApp({ size: [800, 600] });
    await open(app, "test.one");
    await app.ui("window.kinetic.window.setZoom(1.25)");
    await vi.waitFor(async () => expect(await app?.win("test.one").zoom()).toBe(1.25), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await app.zoom()).toBe(1.25);
  });

  it("the X of a kind with no answer of its own closes it", async () => {
    app = await launchApp({ size: [800, 600] });
    await open(app, "test.one");
    // main stops the OS's close and asks the page, which closes it
    expect(await app.win("test.one").closeWindow()).toBe(true);
    await vi.waitFor(async () => expect(await app?.windows()).toEqual([]), {
      timeout: INPUT_WAIT_MS,
    });
    await app.waitFor(`${W}.keys().length === 0`, { label: "page registry empty" });
    expect(await app.allWindows()).toBe(1);
  });

  it("a window main closes on its own is gone for the page, and its kind opens again", async () => {
    app = await launchApp({ size: [800, 600] });
    await app.ui(`${W}.registerKind({ id: "test.solo", single: true, title: "Solo window" })`);
    await app.ui(`${W}.open("test.solo")`);
    await app.win("test.solo").destroy();
    expect(await app.windows()).toEqual([]);
    // Main has closed the window, but windows:closed can reach the page after this eval.
    await app.waitFor(`${W}.keys().length === 0`, { label: "page registry empty" });
    expect(await app.ui(`${W}.open("test.solo")`)).toBe("test.solo");
    expect(await app.windows()).toEqual(["test.solo"]);
    expect(await app.win("test.solo").ui("document.title")).toBe("Solo window");
  });

  it("removing a kind closes its windows without asking it", async () => {
    app = await launchApp({ size: [800, 600] });
    await app.ui(`${W}.registerKind({ id: "test.gone", held: true })`);
    await app.ui(`${W}.open("test.gone")`);
    await app.ui(`${W}.open("test.gone")`);
    expect(await app.windows()).toEqual(["test.gone:1", "test.gone:2"]);
    await app.ui(`${W}.unregisterKind("test.gone")`);
    await vi.waitFor(async () => expect(await app?.windows()).toEqual([]), {
      timeout: INPUT_WAIT_MS,
    });
    await app.waitFor(`${W}.keys().length === 0`, { label: "page registry empty" });
    expect(await app.ui(`${W}.closeRequests.length`)).toBe(0);
  });

  it.skipIf(!realExtraWindows())("the current window follows the focus", async () => {
    app = await launchApp({ size: [800, 600] });
    expect(await app.ui(`${W}.current()`)).toBe("main");
    await open(app, "test.one");
    // input focuses the window first, as the user's click would
    // raw-key: a lone Shift sent to the extra window (press() drives the main window's page)
    await app.win("test.one").input({ type: "keyDown", keyCode: "Shift" });
    await app.win("test.one").input({ type: "keyUp", keyCode: "Shift" });
    await app.waitFor(`${W}.current() === "test.one"`);
  });
});

/** One key press in an extra window, as `press` sends one to the main window. */
async function pressIn(w: WindowDriver, keyCode: string, modifiers: KeyModifier[] = []) {
  const ch = charOf(keyCode, modifiers);
  // raw-key: `press` drives the main window's page; this is the same press, sent to another window
  await w.input({ type: "keyDown", keyCode, modifiers });
  if (ch !== undefined) await w.input({ type: "char", keyCode: ch, modifiers });
  await w.input({ type: "keyUp", keyCode, modifiers });
}

/** Opens a test window and gives it the focus (it is the current window then). */
async function openFocused(a: AppHarness, key: string) {
  await open(a, key);
  // A child window can draw two frames before React runs WindowFrame's key handler effect.
  await a.waitFor(`${W}.mounted(${JSON.stringify(key)})`, { label: `${key} mounted` });
  // raw-key: a lone Shift sent to the extra window focuses it, as the user's click would
  await a.win(key).input({ type: "keyDown", keyCode: "Shift" });
  await a.win(key).input({ type: "keyUp", keyCode: "Shift" });
  await a.waitFor(`${W}.current() === ${JSON.stringify(key)}`);
}

const PALETTE_OPEN = "!!document.querySelector('[data-palette] input')";
const BLOCKED = "!!document.querySelector('[data-blocked]')";
const STORE = "window.__kineticPreview.store.getState()";

// keys, overlays, toasts and questions are each window's own (plan Task 5); input reaches an
// extra window only where it is a real one
describe.skipIf(!realExtraWindows())("each window's keys, overlays, toasts and questions", () => {
  it("Ctrl+K in a pop-out opens the palette there and not in main; Escape closes it there", async () => {
    app = await launchApp({ size: [800, 600] });
    await openFocused(app, "test.one");
    const w = app.win("test.one");
    await pressIn(w, "K", ["control"]);
    await vi.waitFor(async () => expect(await w.ui(PALETTE_OPEN)).toBe(true), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await app.ui(PALETTE_OPEN)).toBe(false);
    // the field took the keyboard in that window
    expect(await w.ui("document.activeElement?.matches('[data-palette] input') ?? false")).toBe(
      true,
    );
    await pressIn(w, "Escape");
    await vi.waitFor(async () => expect(await w.ui(PALETTE_OPEN)).toBe(false), {
      timeout: INPUT_WAIT_MS,
    });
    // Ctrl+K in main is main's own
    press(app, "K", ["control"]);
    await app.waitFor(PALETTE_OPEN);
    expect(await w.ui(PALETTE_OPEN)).toBe(false);
  });

  it("a question in Settings holds the main window's close and its keys", async () => {
    app = await launchApp({ size: [1000, 700], folder: EXAMPLE_PROJECT });
    await app.waitFor(`${STORE}.project?.name === "hello-short"`, {
      timeoutMs: 15000,
      label: "the project loaded",
    });
    await openFocused(app, "settings.test");
    const w = app.win("settings.test");
    // asked while the test window is current: it shows there
    await app.ui(
      "void window.__kineticTest.confirm({ title: 'Discard?', action: 'Discard' }).then((y) => { window.__answer = y; }); true",
    );
    await vi.waitFor(
      async () =>
        expect(await w.ui("!!document.querySelector('dialog[open] [data-confirm-cancel]')")).toBe(
          true,
        ),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await app.ui("!!document.querySelector('[data-confirm-cancel]')")).toBe(false);
    // main is blocked: a dim layer, its content inert
    await app.waitFor(BLOCKED);
    expect(await app.ui("document.querySelector('.k-app').inert")).toBe(true);
    expect(await w.ui(BLOCKED)).toBe(false);
    // Ctrl+K and Space in main do nothing
    press(app, "K", ["control"]);
    press(app, "Space");
    await app.settle();
    expect(await app.ui(PALETTE_OPEN)).toBe(false);
    expect(await app.ui(`${STORE}.playback.playing`)).toBe(false);
    // main's X is held, and the question comes forward in its window
    expect(await app.closeWindow()).toBe(true);
    await app.waitFor(`${W}.closeBlocked.length > 0`);
    await vi.waitFor(async () => expect(await w.focused()).toBe(true), { timeout: INPUT_WAIT_MS });
    // a click on main's layer brings the question's window forward, the focus in the question
    await clickOn(app, "[data-blocked]");
    await vi.waitFor(async () => expect(await w.focused()).toBe(true), { timeout: INPUT_WAIT_MS });
    expect(await w.ui("document.activeElement?.hasAttribute('data-confirm-cancel') ?? false")).toBe(
      true,
    );
    // answered: main is free again
    await w.ui("document.querySelector('[data-confirm-cancel]').click()");
    await app.waitFor("window.__answer === false");
    await app.waitFor(`!${BLOCKED}`);
    expect(await app.ui("document.querySelector('.k-app').inert")).toBe(false);
  });

  it("a blocked window sends its focus to the question, and gets its own back after (F2)", async () => {
    app = await launchApp({ size: [1000, 700] });
    // a control in main, reached by the keyboard
    await tabInto(app, FIRST_CONTROL);
    await app.ui("window.__mark = document.activeElement; true");
    await openFocused(app, "test.one");
    const w = app.win("test.one");
    await app.ui(
      "void window.__kineticTest.confirm({ title: 'Discard?', action: 'Discard' }).then((y) => { window.__answer = y; }); true",
    );
    await vi.waitFor(
      async () =>
        expect(await w.ui("!!document.querySelector('dialog[open] [data-confirm-cancel]')")).toBe(
          true,
        ),
      { timeout: INPUT_WAIT_MS },
    );
    await app.waitFor(BLOCKED);
    // main gains the focus (Alt+Tab, the taskbar): it goes on to the question
    await app.ui("window.focus(); true");
    await vi.waitFor(async () => expect(await w.focused()).toBe(true), { timeout: INPUT_WAIT_MS });
    await vi.waitFor(
      async () =>
        expect(
          await w.ui("document.activeElement?.hasAttribute('data-confirm-cancel') ?? false"),
        ).toBe(true),
      { timeout: INPUT_WAIT_MS },
    );
    // answered: main's focus is where it was
    await w.ui("document.querySelector('[data-confirm-cancel]').click()");
    await app.waitFor("window.__answer === false");
    await app.waitFor(`!${BLOCKED}`);
    await app.waitFor("document.activeElement === window.__mark", {
      label: "main's focus came back",
    });
    // without raising main: the window the user answered in keeps the OS focus (review M2)
    expect(await w.focused()).toBe(true);
  });

  it("a blocked window whose focused control went away meanwhile gets its fallback (M2)", async () => {
    app = await launchApp({ size: [1000, 700] });
    // a control of main's that a test can take away (none of the app's own may vanish mid-test)
    await app.ui(`(() => {
      const b = document.createElement("button");
      b.id = "t-gone";
      document.querySelector(".k-app").append(b);
      b.focus();
      return document.activeElement === b;
    })()`);
    await openFocused(app, "test.one");
    const w = app.win("test.one");
    await app.ui(
      "void window.__kineticTest.confirm({ title: 'Discard?', action: 'Discard' }).then((y) => { window.__answer = y; }); true",
    );
    await app.waitFor(BLOCKED);
    await app.ui("document.getElementById('t-gone').remove(); true");
    await vi.waitFor(
      async () =>
        expect(await w.ui("!!document.querySelector('dialog[open] [data-confirm-cancel]')")).toBe(
          true,
        ),
      { timeout: INPUT_WAIT_MS },
    );
    await w.ui("document.querySelector('[data-confirm-cancel]').click()");
    await app.waitFor("window.__answer === false");
    await app.waitFor(`!${BLOCKED}`);
    // main's own fallback took it: never the page's body, never the pop-out's focus
    await app.waitFor(
      "!!document.activeElement && document.activeElement !== document.body && document.querySelector('.k-app').contains(document.activeElement)",
      { label: "main's fallback took the focus" },
    );
    expect(await w.focused()).toBe(true);
  });

  it("a toast raised by a command run in a pop-out shows there, and goes with it; background toasts show in main", async () => {
    app = await launchApp({ size: [800, 600] });
    await app.ui(`window.__kineticTest.commands.registerCommand({
      id: "test.toast",
      title: "Toast",
      category: "View",
      shortcut: "Ctrl+Alt+T",
      run: () => window.__kineticPreview.store.getState().toast("From the pop-out"),
    }); true`);
    await openFocused(app, "test.one");
    const w = app.win("test.one");
    const TOAST = "[...document.querySelectorAll('.k-toast-text')].map((t) => t.textContent)";
    await pressIn(w, "T", ["control", "alt"]);
    await vi.waitFor(async () => expect(await w.ui(TOAST)).toEqual(["From the pop-out"]), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await app.ui(TOAST)).toEqual([]);
    // background work (not a command run in a window) toasts in main, though the pop-out has
    // the focus (owner, review G2)
    expect(await w.focused()).toBe(true);
    await app.ui(`(window.__kineticPreview.store.getState().toast("Saved"), 0)`);
    await app.waitFor(`${TOAST}.includes("Saved")`, { label: "the background toast in main" });
    expect(await w.ui(TOAST)).toEqual(["From the pop-out"]);
    // closing the window drops its toasts; none moves to main
    await app.ui(`${W}.close("test.one")`);
    await vi.waitFor(async () => expect(await app?.windows()).toEqual([]), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await app.ui(`${STORE}.toasts.map((t) => t.text)`)).toEqual(["Saved"]);
    await app.settle();
    expect(await app.ui(TOAST)).toEqual(["Saved"]);
  });
});

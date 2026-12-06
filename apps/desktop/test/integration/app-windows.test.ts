/**
 * Extra windows in the real app (ADR 0016, plan Task 2): the page prepares a window with main and
 * opens it (the test hook `__kineticWindows.openBlank`, until the window registry lands), and
 * main's window host decides what it may be, where it goes and what its close means.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AppHarness,
  INPUT_WAIT_MS,
  launchApp,
  newProfileDir,
  OPEN_WAIT_MS,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import { px } from "./png-measure.js";

let app: AppHarness | undefined;
const profiles: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  for (const d of profiles.splice(0)) removeTestDir(d);
});

const W = "window.__kineticWindows";
const open = async (a: AppHarness, key: string, o: Record<string, unknown> = {}) =>
  expect(
    await a.ui(
      `${W}.openBlank(${JSON.stringify(key)}, ${JSON.stringify({ ...o, loadMs: OPEN_WAIT_MS })})`,
    ),
  ).toBe(true);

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
      document.body.append(d);
      return true;
    })()`);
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

  it("its X asks the page and the window stays until the page closes it", async () => {
    app = await launchApp({ size: [800, 600] });
    await open(app, "test.one");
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
    await app.ui("window.kinetic.window.setCloseHeld(true)");
    expect(await app.win("test.one").closeWindow()).toBe(true);
    await app.waitFor(`${W}.closeBlocked.includes("test.one")`);
    expect(await app.ui(`${W}.closeRequests.length`)).toBe(0);
    await app.ui("window.kinetic.window.setCloseHeld(false)");
    expect(await app.windows()).toEqual(["test.one"]);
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
      for (const [key, b] of Object.entries(to)) {
        await open(app, key, { remember: "state" });
        const w = app.win(key);
        await w.setBounds(b);
        // Wayland: the compositor's first configure of a new window can land after this resize
        // and put the opening size back. A user's resize comes later, so set it again until it holds.
        await vi.waitFor(
          async () => {
            const now = await w.bounds();
            if (now.width !== b.width || now.height !== b.height) await w.setBounds(b);
            expect(now).toMatchObject({ width: b.width, height: b.height });
          },
          { timeout: INPUT_WAIT_MS },
        );
      }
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

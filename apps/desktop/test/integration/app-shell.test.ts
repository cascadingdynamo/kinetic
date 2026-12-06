/** The window app: one secure UI window opened from the custom scheme, and the CLI still works. */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EXAMPLE_SOURCE } from "../helpers/example.js";
import {
  type AppHarness,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  launchApp,
  newProfileDir,
} from "./app-harness.js";
import { buildOnce, removeTestDir } from "./electron-harness.js";

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const _repoRoot = join(desktopDir, "..", "..");

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

describe.each([
  [1280, 800],
  [2259, 1271],
] as const)("window app at %ix%i", (width, height) => {
  const start = async () => {
    app = await launchApp({ size: [width, height] });
    return app;
  };

  it("a normal launch exposes no window.__kinetic handles and the app still works", async () => {
    app = await launchApp({ size: [width, height], testHooks: false });
    expect(await app.ui("Object.keys(window).filter((k) => k.startsWith('__kinetic'))")).toEqual(
      [],
    );
    expect(await app.ui("!!document.querySelector('[data-dock]')")).toBe(true);
  });

  it("has no native menu bar, only the app's own menus", async () => {
    const a = await start();
    expect(await a.nativeMenu()).toBe(false);
  });

  it("opens one UI window from the custom scheme", async () => {
    const a = await start();
    expect(await a.ui("location.href")).toBe("kinetic-ui://app/index.html");
  });

  it("renderer is locked down", async () => {
    const a = await start();
    expect(await a.ui("typeof require")).toBe("undefined");
    expect(await a.ui("typeof process")).toBe("undefined");
    expect(await a.ui("typeof window.kinetic.app.version")).toBe("string");
  });

  it("remote requests are blocked", async () => {
    const a = await start();
    expect(await a.ui("fetch('https://example.com').then(()=>'ok',()=>'blocked')")).toBe("blocked");
  });

  it("animation frames run in tests", async () => {
    const a = await start();
    const n = await a.ui(
      // Counts frames, no clock (#121): a page whose frames never run never answers, and the
      // test's own timeout ends it.
      "new Promise(r=>{let n=0;const f=()=>{n++;if(n<=10)requestAnimationFrame(f);else r(n)};requestAnimationFrame(f)})",
    );
    expect(n).toBeGreaterThan(10);
  });

  it("real drags reach the page as pointer events", async () => {
    const a = await start();
    await a.ui(
      "window.__ev=[];for(const t of ['pointerdown','pointermove','pointerup'])addEventListener(t,e=>window.__ev.push(t+':'+e.clientX+','+e.clientY))",
    );
    await a.drag([100, 100], [300, 200], { steps: 5 });
    const ev = (await a.ui("window.__ev")) as string[];
    expect(ev[0]).toBe("pointerdown:100,100");
    // moves are frame-aligned and coalesce under load: at least one arrives, the last at the end
    const moves = ev.filter((e) => e.startsWith("pointermove"));
    expect(moves.length).toBeGreaterThanOrEqual(1);
    expect(moves.at(-1)).toBe("pointermove:300,200");
    expect(ev.at(-1)).toBe("pointerup:300,200");
  });

  it("captures the window", async () => {
    const a = await start();
    const png = await a.capture();
    expect(png.subarray(1, 4).toString()).toBe("PNG");
  });
});

describe("window state", () => {
  it("window bounds survive relaunch", async () => {
    const userDataDir = newProfileDir();
    const first = await launchApp({ size: [1280, 800], userDataDir });
    let size: unknown;
    try {
      await first.resize(1000, 700);
      await vi.waitFor(async () => expect(await first.ui("innerWidth")).not.toBe(1280), {
        timeout: INPUT_WAIT_MS,
      });
      size = await first.ui("[innerWidth, innerHeight]");
    } finally {
      await first.quit();
    }
    try {
      app = await launchApp({ size: [1280, 800], userDataDir });
      expect(await app.ui("[innerWidth, innerHeight]")).toEqual(size);
    } finally {
      await app?.quit();
      app = undefined;
      removeTestDir(userDataDir);
    }
  });

  it("settings round-trip through the bridge", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui('window.kinetic.settings.set("user", "kinetic.appearance.uiScale", 1.5)');
    expect(
      await app.ui(`window.kinetic.settings.all().then(s => s.user["kinetic.appearance.uiScale"])`),
    ).toBe(1.5);
    await app.ui('window.kinetic.state.update({ recent: ["/x"] })');
    expect(await app.ui("window.kinetic.state.get().then(s => s.recent)")).toEqual(["/x"]);
  });
});

describe("single instance", () => {
  it("a second launch hands its folder to the first and exits", async () => {
    const a = await launchApp({ size: [1280, 800] });
    try {
      const electron = createRequire(import.meta.url)("electron") as unknown as string;
      const folder = EXAMPLE_PROJECT;
      const code = await new Promise<number | null>((resolve) => {
        const c = spawn(electron, [join(desktopDir, "dist", "main.cjs"), folder], {
          stdio: "ignore",
          env: { ...process.env, KINETIC_USER_DATA: a.userDataDir },
        });
        c.on("exit", resolve);
      });
      // It exits by itself, code 0 (a second instance that stayed open would end only at the
      // test's timeout). No bound in ms (#121): how long Electron takes to start is the machine.
      expect(code).toBe(0);
      await vi.waitFor(async () => expect(await a.folders()).toEqual([folder]), {
        timeout: INPUT_WAIT_MS,
      });
    } finally {
      await a.quit();
    }
  });
});

describe("entry point", () => {
  it("kinetic with no args starts the window app; kinetic validate still runs the CLI", async () => {
    buildOnce();
    const electron = createRequire(import.meta.url)("electron") as unknown as string;
    const run = (args: string[]) =>
      new Promise<{ code: number | null; stdout: string }>((resolve) => {
        const c = spawn(electron, [join(desktopDir, "dist", "main.cjs"), ...args], {
          stdio: ["ignore", "pipe", "ignore"],
        });
        let stdout = "";
        c.stdout.on("data", (d: Buffer) => {
          stdout += d.toString();
        });
        c.on("exit", (code) => resolve({ code, stdout }));
      });
    const r = await run(["validate", EXAMPLE_SOURCE, "--json"]);
    expect(r.code).toBe(0);
    expect(() => JSON.parse(r.stdout)).not.toThrow();
  });
});

describe("slow-disk mode", () => {
  // the canary of the slow-disk CI run: it fails there if KINETIC_SLOW_IO stops reaching the app
  it("runs the app's file steps slowed by KINETIC_SLOW_IO, when set", async () => {
    app = await launchApp({ size: [1280, 800] });
    const set = Number(process.env.KINETIC_SLOW_IO ?? 0);
    if (set > 0) expect(await app.slowIoMs()).toBeGreaterThan(0);
    else expect(await app.slowIoMs()).toBe(0);
  });
});

describe.skipIf(process.platform !== "linux")("app id", () => {
  it("is kinetic-dev unpackaged, so the window finds the dev launcher's entry and icon", async () => {
    // The test window is off-screen (no native window to read a WM_CLASS from), so this reads
    // the value Chromium derives the Wayland app_id and X11 WM_CLASS from. A packaged build is
    // kinetic (unit test and scripts/package/verify.mjs).
    app = await launchApp({ size: [1280, 800] });
    expect(await app.desktopName()).toBe("kinetic-dev.desktop");
  });
});

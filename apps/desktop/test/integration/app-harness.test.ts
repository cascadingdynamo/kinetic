/**
 * The harness itself: `settle()` is a real barrier (it returns only after the page has handled
 * every input sent before it), its marker never reaches the app, and `waitFor` / `expectChange`
 * fail loudly instead of passing on a state that was already there; `whenSettled()` returns only
 * once what the app was writing is written.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { failOnGpuExits } from "../helpers/gpu-exit.js";
import { PROCESSES_GONE_MS } from "../helpers/hang-guards.js";
import { INTEGRATION_HOOK_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import {
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  endGpu,
  FIRST_FRAME_WAIT_MS,
  FRAMES_WAIT_MS,
  INPUT_WAIT_MS,
  launchApp,
  OPEN_WAIT_MS,
  press,
  slowDiskMismatch,
  typeText,
} from "./app-harness.js";
import { verifyEditingSize } from "./editing-sizes.js";
import {
  buildOnce,
  envWith,
  gpuHoldMs,
  processesGone,
  removeTestDir,
  tearDown,
} from "./electron-harness.js";
import { electron } from "./mcp-peer.js";
import { ownDisplay } from "./own-display.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
});

const start = async () => {
  app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
  return app;
};

it("children launched outside the harness inherit a temporary profile and diagnostics", () => {
  const profile = process.env.KINETIC_USER_DATA ?? "";
  expect(dirname(profile)).toBe(tmpdir());
  expect(process.env.KINETIC_DIAGNOSTICS_DIR).toBe(join(profile, "diagnostics"));
});

it.each(["test-driver.cjs", "test-app-driver.cjs"])(
  "an app whose test run was killed ends by itself (%s)",
  async (script) => {
    buildOnce();
    const root = mkdtempSync(join(tmpdir(), "kinetic-killed-run-"));
    // the test run: starts the app as the harness does and says which processes it has
    const code = `
      const [electron, script] = process.argv.slice(1);
      const app = require("node:child_process").spawn(electron, [script, "--mute-audio"], {
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
      app.on("message", (m) => m.ready && console.log(JSON.stringify([...new Set([app.pid, ...m.pids])])));
      app.on("exit", (code) => process.exit(code ?? 1));`;
    const runChild = spawn(
      process.execPath,
      ["-e", code, electron, join(import.meta.dirname, "..", "..", "dist", script)],
      {
        stdio: ["ignore", "pipe", "inherit"],
        env: envWith(process.env, {
          ...(await ownDisplay()),
          KINETIC_USER_DATA: join(root, "profile"),
          KINETIC_DIAGNOSTICS_DIR: join(root, "diagnostics"),
        }),
      },
    );
    // also when the app never says ready
    onTestFinished(() => void runChild.kill("SIGKILL"));
    const closed = once(runChild, "close");
    const endedFirst = closed.then(([code]) => {
      throw new Error(`the app ended before it was ready (exit code ${code})`);
    });
    const [said] = await Promise.race([once(runChild.stdout, "data"), endedFirst]);
    const pids: number[] = JSON.parse(String(said));
    const notes = await tearDown({
      stop: async () => {
        runChild.kill("SIGKILL");
        await closed;
        return undefined;
      },
      pids: () => pids,
      gone: (left) => processesGone(left, PROCESSES_GONE_MS),
      remove: removeTestDir,
      dirs: [root],
    });
    // one that is still there must not stay behind
    try {
      if (notes.length > 0 && pids[0]) process.kill(pids[0], "SIGKILL");
    } catch {
      // it ended meanwhile: the notes say what went wrong
    }
    expect(notes).toEqual([]);
  },
);

it("an emulated editor viewport accepts pointer input beyond the host window", async () => {
  app = await launchApp({ size: [1024, 768] });
  await verifyEditingSize(app, [2259, 1271]);
  await app.ui(`(() => {
    const button = document.createElement('button');
    button.id = 'far-button';
    button.style.cssText = 'position:fixed;right:40px;bottom:100px;width:80px;height:40px;z-index:99999';
    button.onclick = () => button.dataset.clicked = 'yes';
    document.body.append(button);
    return true;
  })()`);
  await clickOn(app, "#far-button");
  expect(await app.ui("document.querySelector('#far-button').dataset.clicked")).toBe("yes");
});

/** 30 hover moves along a line, sent without waiting; returns the last point. */
function moves(a: AppHarness, n = 30): [number, number] {
  let last: [number, number] = [0, 0];
  for (let i = 1; i <= n; i++) {
    last = [100 + i * 10, 200 + i * 5];
    a.input({ type: "mouseMove", x: last[0], y: last[1] });
  }
  return last;
}

const PALETTE = "!!document.querySelector('[data-palette]')";

/**
 * Makes the page's barrier wait never answer, as a page stuck before the marker would, and
 * notes when a barrier has reached it (`STALLED`).
 */
const STALL_MARKER = `(() => {
  window.__kineticTest.input.whenMarker = () => { window.__stalled = true; return new Promise(() => {}); };
  return true; })()`;
const STALLED = "window.__stalled === true";

/** Settles, and gives back how it failed (null if it did not). What ended it is in the message
    (a crash, a reload, or the bound's "no answer from the page"), so no test times it (#121). */
async function settleOutcome(a: AppHarness) {
  const error = await a.settle().then(
    () => null,
    (e: unknown) => (e instanceof Error ? e.message : String(e)),
  );
  return { error };
}

describe("slowDiskMismatch: the slow-disk canary every launch runs", () => {
  it("fails a launch whose app ignores a KINETIC_SLOW_IO that was set", () => {
    expect(slowDiskMismatch({ KINETIC_SLOW_IO: "400" }, 0)).toMatch(
      /KINETIC_SLOW_IO=400 is set but the app's file steps are not slowed/,
    );
  });
  it("passes a slowed app, and any app when it isn't set", () => {
    expect(slowDiskMismatch({ KINETIC_SLOW_IO: "400" }, 400)).toBeUndefined();
    expect(slowDiskMismatch({}, 0)).toBeUndefined();
    expect(slowDiskMismatch({ KINETIC_SLOW_IO: "" }, 0)).toBeUndefined();
  });
});

describe("off-screen frames (#260)", () => {
  it("a page that paints all the time does not pile its dead frames up in the main process", async () => {
    // the largest window the tests use: the bigger the frame, the faster dead ones pile up
    app = await launchApp({ size: [2259, 1271] });
    // a full-window change every frame: each frame is a whole 2259x1271 image (11 MB)
    await app.ui(`(() => {
      const d = document.createElement("div");
      d.style.cssText = "position:fixed;inset:0;z-index:99999;pointer-events:none;background:#808080";
      document.body.append(d);
      d.animate([{ opacity: 0.1 }, { opacity: 0.2 }], { duration: 500, iterations: Infinity });
      return true;
    })()`);
    const start = await app.frames();
    // 1.5 GB of frames (about 135 at this size): three times the growth that failed before the
    // fix, by bytes painted, not frames or time, so a slow machine only takes longer
    const enough = 1.5 * 1024 ** 3;
    await vi.waitFor(
      async () => {
        const bytes = (await app?.frames())?.bytes ?? 0;
        if (bytes - start.bytes < enough)
          throw new Error(`${Math.round((bytes - start.bytes) / 1048576)} MB of frames painted`);
      },
      { timeout: FRAMES_WAIT_MS, interval: 250 },
    );
    const { peakMainMb } = await app.frames();
    // main's growth over where it was when the painting started, the same measure on every OS
    // (Windows reads the working set, Linux the resident set, from different baselines): at most
    // one collection's 128 MB of frames, and room for what else main does. Measured on Linux:
    // 65 MB with the collection, 306 to 360 MB without it.
    expect(peakMainMb - start.mainMb).toBeLessThan(200);
  });
});

describe("app harness", () => {
  it("settle waits for coalesced moves", async () => {
    const a = await start();
    const last = moves(a);
    await a.settle();
    expect(await a.ui("window.__kineticTest.lastPointer")).toEqual({ x: last[0], y: last[1] });
    // Not just "by the time the frames ran": the last move had landed when the marker was handled.
    expect(await a.ui("window.__kineticTest.input.pointerAtMarker")).toEqual({
      x: last[0],
      y: last[1],
    });
  });

  it("settle waits for moves queued while the page is busy", async () => {
    // The page's main thread is blocked while the moves and the marker are sent, so they all
    // queue up (and the moves coalesce) before any is handled. The marker must still come last.
    const a = await start();
    await a.ui(
      "setTimeout(() => { const t = performance.now(); while (performance.now() - t < 300); }, 0); true",
    );
    await a.ui("window.__moves = 0; addEventListener('pointermove', () => window.__moves++); true");
    const last = moves(a);
    await a.settle();
    expect(await a.ui("window.__kineticTest.input.pointerAtMarker")).toEqual({
      x: last[0],
      y: last[1],
    });
    // the moves really were queued together (coalesced), not handled one by one
    expect(await a.ui("window.__moves")).toBeLessThan(30);
  });

  it("the marker never reaches the app", async () => {
    const a = await start();
    press(a, "K", ["control"]);
    await a.waitFor(
      `${PALETTE} && document.activeElement === document.querySelector('[data-palette] input')`,
      { label: "palette open with its field focused" },
    );
    typeText(a, "ab");
    await a.waitFor("document.querySelector('[data-palette] input').value === 'ab'", {
      label: "typed into the palette",
    });
    // Listeners the app could have: on window and document, either phase, and on the field.
    await a.ui(`(() => {
      window.__seen = [];
      const note = (where) => (e) => window.__seen.push(where + ":" + e.type + ":" + e.key);
      for (const t of ["keydown", "keyup", "keypress"]) {
        window.addEventListener(t, note("window-capture"), true);
        window.addEventListener(t, note("window"));
        document.addEventListener(t, note("document-capture"), true);
        document.addEventListener(t, note("document"));
        document.querySelector("[data-palette] input").addEventListener(t, note("field"));
      }
      window.__focused = document.activeElement;
      return true;
    })()`);
    for (let i = 0; i < 5; i++) await a.settle();
    expect(await a.ui("window.__seen")).toEqual([]);
    expect(await a.ui("document.querySelector('[data-palette] input').value")).toBe("ab");
    expect(await a.ui(PALETTE)).toBe(true);
    expect(await a.ui("document.activeElement === window.__focused")).toBe(true);
  });

  it("the marker leaves no trace: no user activation, no focus ring after a click", async () => {
    // A key press would grant the page user activation and make a later programmatic focus show
    // its ring (the focus-visible heuristic); the marker must do neither.
    const a = await start();
    await a.settle();
    expect(await a.ui("navigator.userActivation.hasBeenActive")).toBe(false);
    // raw-click: a click on empty page, no element: the marker's effect on focus is under test
    a.input({ type: "mouseDown", x: 640, y: 400, button: "left", clickCount: 1 });
    a.input({ type: "mouseUp", x: 640, y: 400, button: "left", clickCount: 1 });
    await a.settle();
    const ring = `(() => {
      const b = document.createElement("button");
      document.body.append(b);
      b.focus();
      const ring = b.matches(":focus-visible");
      b.remove();
      return ring;
    })()`;
    expect(await a.ui(ring)).toBe(false);
    for (let i = 0; i < 3; i++) await a.settle();
    expect(await a.ui(ring)).toBe(false);
  });

  it("a read straight after keys sees what their handlers did (no wait needed, issue #149)", async () => {
    const a = await start();
    press(a, "K", ["control"]);
    await a.waitFor(
      `${PALETTE} && document.activeElement === document.querySelector('[data-palette] input')`,
      { label: "palette open with its field focused" },
    );
    for (const text of ["a", "bc", "def"]) {
      typeText(a, text);
      // read at once: the harness has the page handle the keys before it evaluates this
      expect(await a.ui("document.querySelector('[data-palette] input').value")).toMatch(
        new RegExp(`${text}$`),
      );
    }
    expect(await a.ui("document.querySelector('[data-palette] input').value")).toBe("abcdef");
  });

  it("a read after input sent to a page that then went away does not wait for it", async () => {
    // the input's page is gone (a reload): nothing to order the read after, and it reads the new
    // page instead of failing or hanging
    const a = await start();
    a.input({ type: "mouseMove", x: 10, y: 10 });
    await a.reload();
    // input-read: the point of the test: the page that got the input is gone
    expect(await a.ui("document.readyState")).toBe("complete");
  });

  it("expectChange resolves on the change the input causes", async () => {
    const a = await start();
    const opened = a.expectChange(PALETTE, { label: "palette opens" });
    press(a, "K", ["control"]);
    await opened;
    expect(await a.ui(PALETTE)).toBe(true);
  });

  it("a second expectChange's first check sees the input held before it", async () => {
    // a holds e1 until its first check answers; b is started meanwhile. b's first check must see
    // the page after e1, or b would pass on e1's effect instead of e2's.
    const a = await start();
    const at = (x: number) => `window.__kineticTest.lastPointer?.x === ${x}`;
    // (>= so it stays true once e2 has moved the pointer on)
    const first = a.expectChange("window.__kineticTest.lastPointer?.x >= 101", {
      label: "e1 lands",
    });
    a.input({ type: "mouseMove", x: 101, y: 101 });
    const second = a.expectChange(`window.__kineticTest.lastPointer?.y === 101`, {
      label: "e1's y, already true",
    });
    // handled from the start: it can fail while first is still awaited
    const secondFails = expect(second).rejects.toThrow(
      /expectChange\(e1's y, already true\): already true/,
    );
    a.input({ type: "mouseMove", x: 202, y: 202 });
    await expect(first).resolves.toBeUndefined();
    await secondFails;
    // and the ordinary chained case still works
    const third = a.expectChange(at(150), { label: "third", timeoutMs: 300 });
    // its failure is expected: handled from the start, so it is never an unhandled rejection
    // while fourth is still awaited (it can fail first, 300 ms on)
    const thirdFails = expect(third).rejects.toThrow(/waitFor\(third\): still false/);
    const fourth = a.expectChange(at(303), { label: "fourth" });
    a.input({ type: "mouseMove", x: 303, y: 303 });
    // third never comes true (the pointer skips 150), fourth does
    await expect(fourth).resolves.toBeUndefined();
    await thirdFails;
  });

  it("expectChange's first check sees input sent before it, even unsettled", async () => {
    const a = await start();
    a.input({ type: "mouseMove", x: 111, y: 111 });
    await expect(
      a.expectChange("window.__kineticTest.lastPointer?.x === 111", { label: "sent before" }),
    ).rejects.toThrow(/already true before the input/);
  });

  it("expectChange throws when already true", async () => {
    const a = await start();
    await expect(a.expectChange("true", { label: "y" })).rejects.toThrow(
      /expectChange\(y\): already true before the input/,
    );
  });

  it("waitFor times out loudly", async () => {
    const a = await start();
    await expect(a.waitFor("false", { timeoutMs: 200, label: "x" })).rejects.toThrow(
      /waitFor\(x\): still false after 200ms/,
    );
  });

  it("a script that throws fails with the page's own words and the script's start", async () => {
    const a = await start();
    const js = `document.querySelector("#nothing-here").offsetTop /* ${"x".repeat(300)} */`;
    const e = (await a.ui(js).catch((x: unknown) => x)) as Error;
    expect(e.message).toMatch(/Cannot read properties of null \(reading 'offsetTop'\)/);
    expect(e.message).toContain("nothing-here");
    expect(e.message).not.toContain("x".repeat(200));
  });

  it("reload makes a new page, and settle works on it (its marker count starts again)", async () => {
    const a = await start();
    await a.settle();
    await a.settle();
    const page = await a.ui("window.__kineticTest.input.page");
    await a.reload();
    await a.waitFor(`window.__kineticTest?.input?.page !== ${JSON.stringify(page)}`, {
      label: "a new page",
    });
    expect(await a.ui("window.__kineticTest.input.markers")).toBe(0);
    const last = moves(a, 5);
    await a.settle();
    expect(await a.ui("window.__kineticTest.input.pointerAtMarker")).toEqual({
      x: last[0],
      y: last[1],
    });
    expect(await a.ui("window.__kineticTest.input.markers")).toBe(1);
  });

  it("settle bounds its marker and frame waits by the harness's one wait bound", async () => {
    // A wait after settle() allows INPUT_WAIT_MS for the effect; settle itself must not give up
    // sooner on the same loaded page (each of "marker seen" and "frame drawn" gets the bound).
    const a = await start();
    await a.ui(`(() => {
      const i = window.__kineticTest.input, real = i.whenMarker.bind(i);
      window.__bounds = [];
      i.whenMarker = (n, ms, frames) => { window.__bounds.push([ms, frames]); return real(n, ms, frames); };
      return true; })()`);
    await a.settle();
    expect(await a.ui("window.__bounds")).toEqual([[INPUT_WAIT_MS, INPUT_WAIT_MS]]);
  });

  it("the launch's barrier gives the marker INPUT_WAIT_MS and the first frame FIRST_FRAME_WAIT_MS", async () => {
    // A page whose scripts do not answer is an app stall, not a cold GPU: only the frames wait
    // (the GPU process) gets the longer bound.
    app = await launchApp({
      size: [1280, 800],
      beforeFirstFrame: `(() => {
        const i = window.__kineticTest.input, real = i.whenMarker.bind(i);
        window.__bounds = [];
        i.whenMarker = (n, ms, frames) => { window.__bounds.push([ms, frames]); return real(n, ms, frames); };
        return true; })()`,
    });
    expect(await app.ui("window.__bounds")).toEqual([[INPUT_WAIT_MS, FIRST_FRAME_WAIT_MS]]);
  });

  it("a page that never answers the launch's barrier fails the launch by name, before the test runner's timeout", async () => {
    const lines: string[] = [];
    const error = await launchApp({
      size: [1280, 800],
      beforeFirstFrame: STALL_MARKER,
      log: (l) => lines.push(l),
    }).then(
      () => "launched",
      (e: unknown) => (e instanceof Error ? e.message : String(e)),
    );
    // the message names the launch, the real bounds, and the step's own failure
    expect(error).toMatch(
      new RegExp(
        `^launch: no first frame \\(the page gets ${INPUT_WAIT_MS}ms to handle the barrier's marker, then ${FIRST_FRAME_WAIT_MS}ms to draw\\): .*settle: no answer from the page in ${INPUT_WAIT_MS + FIRST_FRAME_WAIT_MS + 2000}ms`,
      ),
    );
    // Those bounds end before vitest's hookTimeout for integration tests (test-timeouts.ts, which
    // vitest.config.ts reads), so a launch in a hook fails by name. Checked on the bounds, not
    // the clock (#121): how long the launch took before its barrier is the machine's load.
    expect(INPUT_WAIT_MS + FIRST_FRAME_WAIT_MS + 2000).toBeLessThan(INTEGRATION_HOOK_TIMEOUT_MS);
    expect(lines).toEqual([]);
  }, 90_000);

  // A full run once failed every launch for three minutes with only "never mounted" and no clue
  // why: the report now says how the page loaded, what it answers and which processes ran.
  it("a page that never mounts its shell fails the launch by name, saying what the page did", async () => {
    const error = await launchApp({ size: [1280, 800], ignoreMountMs: 1000 }).then(
      async (a) => {
        await a.quit();
        return "launched";
      },
      (e: unknown) => (e instanceof Error ? e.message : String(e)),
    );
    expect(error).toMatch(/^driver did not start: the page loaded but the shell never mounted/);
    expect(error).toMatch(/load: finished/);
    // this page did mount (only the signal was ignored), and its answer says so
    expect(error).toMatch(/page: \{"readyState":"complete","bridge":true,"shell":true/);
    expect(error).toMatch(/processes: .*Browser/);
  });

  it("a launch logs its first-frame time only when it is over INPUT_WAIT_MS", async () => {
    const lines: string[] = [];
    app = await launchApp({ size: [1280, 800], log: (l) => lines.push(l) });
    expect(app.firstFrameMs).toBeGreaterThan(0);
    expect(lines.length).toBe((app.firstFrameMs ?? 0) > INPUT_WAIT_MS ? 1 : 0);
  });

  const saved = (a: AppHarness) =>
    JSON.parse(readFileSync(join(a.userDataDir, "state.json"), "utf8")) as {
      recent: string[];
      lastProject?: string;
      layout?: unknown;
    };

  it("whenSettled: after a launch with a folder, main has saved it as recent and last project", async () => {
    const a = await start();
    await a.whenSettled();
    expect(saved(a).recent).toEqual([EXAMPLE_PROJECT]);
    expect(saved(a).lastProject).toBe(EXAMPLE_PROJECT);
  });

  it("whenSettled: a layout change is in state.json once it returns (the delayed autosave)", async () => {
    const a = await start();
    await a.whenSettled();
    await a.ui('window.__kineticLayout.closePanel("checks"); 0');
    await a.whenSettled();
    const now = await a.ui("JSON.stringify(window.__kineticLayout.serialize())");
    expect(JSON.stringify(saved(a).layout)).toBe(now);
    expect(now).not.toContain('"checks"');
  });

  it("whenSettled waits out a running animation, and fails naming it when it outlasts the bound", async () => {
    const a = await start();
    await a.ui("document.body.animate([{ opacity: 1 }, { opacity: 0.99 }], { duration: 300 }); 0");
    await a.whenSettled();
    expect(await a.ui("document.body.getAnimations().length")).toBe(0);
    await a.ui(
      "document.body.animate([{ opacity: 1 }, { opacity: 0.99 }], { duration: 60000, id: 'long' }); 0",
    );
    await expect(a.whenSettled(500)).rejects.toThrow(
      /the page is still busy: animation long \(bound 500ms, \d+ms in all\)/,
    );
  });

  it("whenSettled fails naming the work when main keeps starting more", async () => {
    const a = await start();
    // the start's own work first (its layout save takes a while on a slow disk): the churn is
    // then the only thing left to name
    await a.whenSettled();
    // Each call starts as the one before it answers, so a new one is always out before the
    // harness's next look at the page comes back. (A timer left gaps: Windows' ~15.6 ms timer
    // granularity made a 20 ms interval fire about once per look, and a look with no new call
    // is, rightly, settled.)
    await a.ui(`window.__churn = true;
      (function go() { if (window.__churn) window.kinetic.library.safeZones().then(go); })(); 0`);
    await expect(a.whenSettled(1000)).rejects.toThrow(
      /main kept starting work: library:safeZones.* \(bound 1000ms, \d+ms in all\)/,
    );
    await a.ui("window.__churn = false; 0");
  });

  it("a normal launch has no barrier listener, and settle says why", async () => {
    app = await launchApp({ size: [1280, 800], testHooks: false });
    await expect(app.settle()).rejects.toThrow(/test hooks/);
  });
  it("a launch folder that opens after the input bound still opens, within the open bound", async () => {
    // The first open bundles the project (esbuild), which can take longer than an input's
    // effect: the launch-folder wait has its own bound, OPEN_WAIT_MS, not INPUT_WAIT_MS.
    expect(OPEN_WAIT_MS).toBeGreaterThan(INPUT_WAIT_MS + 2000);
    app = await launchApp({
      size: [1280, 800],
      folder: EXAMPLE_PROJECT,
      openDelayMs: INPUT_WAIT_MS + 1000,
    });
    expect(await app.ui("!!document.querySelector('[data-start-screen]')")).toBe(false);
  }, 90_000);

  it("the open bound is per launch, and a launch past it fails by name and leaves nothing running", async () => {
    await expect(
      launchApp({
        size: [1280, 800],
        folder: EXAMPLE_PROJECT,
        // past the launch's first-frame wait, which a held GPU process (--gpu-delay) stretches
        openDelayMs: 4000 + gpuHoldMs(process.env),
        openTimeoutMs: 500,
      }),
    ).rejects.toThrow(/waitFor\(the launch folder handled .*\): still false after 500ms/);
  });

  // Issue #77: on a CI runner whose cold disk kept the GPU process waiting, the page drew no frame
  // for over 10 s after launch, and the first waits of three files failed inside that stall
  // ("barrier marker 1 was handled but no frame was drawn within 10000ms"). Held longer than
  // INPUT_WAIT_MS, as there: the launch must not return before the page draws.
  it.skipIf(process.platform !== "linux")(
    "launch returns a page that draws, even when the GPU process is held past INPUT_WAIT_MS",
    async () => {
      const hold = INPUT_WAIT_MS + 2000;
      const lines: string[] = [];
      const t = Date.now();
      app = await launchApp({
        size: [1280, 800],
        folder: EXAMPLE_PROJECT,
        gpuHoldMs: hold,
        log: (l) => lines.push(l),
      });
      // timing-budget: a lower bound the code itself makes (the GPU start is held this long)
      expect(Date.now() - t).toBeGreaterThanOrEqual(hold); // it waited for the first frame
      // and said so: a slow start stays visible in the run's output
      expect(app.firstFrameMs).toBeGreaterThanOrEqual(hold);
      expect(lines).toEqual([
        expect.stringMatching(
          new RegExp(
            `^launch: first frame ${app.firstFrameMs} ms after start \\(over INPUT_WAIT_MS\\b`,
          ),
        ),
      ]);
      // and the page it returned answers and draws: settle fails by name if it does not (#121:
      // not timed; settle's own bounds decide, as everywhere else)
      await app.settle();
    },
  );

  it("an exit of the GPU process that the test didn't cause fails it, by name", async () => {
    const a = await start();
    await endGpu(a);
    expect(failOnGpuExits).not.toThrow();
    await endGpu(a, "outside");
    expect(failOnGpuExits).toThrow(/not by this test:\n.*killed, code \d+/);
  });

  // Chromium ends an app at the third exit of its GPU process, unless told not to.
  it.skipIf(process.platform !== "linux")(
    "Linux only: an app outlives four exits of its GPU process and draws",
    async () => {
      const a = await start();
      for (let i = 0; i < 4; i++) await endGpu(a);
      const { painted } = await a.frames();
      await a.ui("(document.body.style.opacity = '0.5', 0)");
      await vi.waitFor(async () => expect((await a.frames()).painted).toBeGreaterThan(painted), {
        timeout: INPUT_WAIT_MS,
      });
      await a.settle();
    },
  );

  // SIGTRAP is how that fault ends it; the rule needs its exit code and the window's own event
  it.skipIf(process.platform !== "linux")(
    "Linux only: Electron's own crash after a change of size prints its line and fails nothing",
    async () => {
      const a = await start();
      // not into the log: the lines there are counted
      const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
      onTestFinished(() => write.mockRestore());
      await a.resize(1000, 700);
      await endGpu(a, "outside", "SIGTRAP");
      expect(failOnGpuExits).not.toThrow();
      expect(write).toHaveBeenCalledWith(expect.stringMatching(/^gpu exit: .*code 133/));
    },
  );

  it("a renderer crash during settle fails it by name, and later settles still work", async () => {
    const a = await start();
    await a.ui(STALL_MARKER);
    const outcome = settleOutcome(a);
    await a.waitFor(STALLED, { label: "the barrier is waiting in the page" });
    await a.crashRenderer();
    const { error } = await outcome;
    // the crash ended it, not the bound (that one says "no answer from the page")
    expect(error).toMatch(/settle: the page's renderer is gone \(\w+\)/);
    // the app's crash recovery reloads the page; the barrier chain is not wedged
    await a.waitFor("!!window.__kineticTest?.input", {
      timeoutMs: OPEN_WAIT_MS,
      label: "the page is back after the crash",
    });
    await a.settle();
  });

  // #197: under machine-wide memory pressure the OOM killer (earlyoom, on the dev machine) ends a
  // test app's renderer; the app reloads the page, and the read in flight used to fail with
  // Electron's own "Render frame was disposed", and later reads on the new page timed out.
  it.skipIf(process.platform === "win32")(
    "a renderer ended from outside the test fails the read in flight by name, and every later page step",
    async () => {
      // the loss goes to this test's own note file, not the run's: the run's summary must name
      // only losses no test caused (#217)
      const notesDir = mkdtempSync(join(tmpdir(), "kinetic-losses-"));
      const notes = join(notesDir, "losses.jsonl");
      const runNotes = process.env.KINETIC_RENDERER_LOSSES;
      process.env.KINETIC_RENDERER_LOSSES = notes;
      try {
        const a = await start();
        if (runNotes === undefined) delete process.env.KINETIC_RENDERER_LOSSES;
        else process.env.KINETIC_RENDERER_LOSSES = runNotes;
        const reading = a.ui("new Promise(() => { window.__reading = true; })").then(
          () => "answered",
          (e: unknown) => (e instanceof Error ? e.message : String(e)),
        );
        await a.waitFor("window.__reading === true", { label: "the read is running in the page" });
        process.kill(await a.rendererPid(), "SIGTERM"); // what earlyoom sends first
        const outside =
          /the page's renderer was ended from outside the test \(\w+, exit code -?\d+/;
        expect(await reading).toMatch(new RegExp(`eval: ${outside.source}`));
        // the app's crash recovery reloads the page, but the test's state went with the old one
        await expect(a.ui("1")).rejects.toThrow(outside);
        await expect(a.settle()).rejects.toThrow(outside);
        // noted for the integration runner's summary, under this file's name
        const noted = readFileSync(notes, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l));
        expect(noted).toEqual([
          expect.objectContaining({ file: "app-harness.test.ts", reason: "killed" }),
        ]);
        // A quit straight away, while that reload is still loading the page: the page is not
        // asked to save (it has nothing yet, and can't hear the ask), so the quit neither waits
        // out its bound nor reports the save as missed ("settings writes still running at quit").
        app = undefined;
        await a.quit();
      } finally {
        if (runNotes === undefined) delete process.env.KINETIC_RENDERER_LOSSES;
        else process.env.KINETIC_RENDERER_LOSSES = runNotes;
        await app?.quit("cleanup");
        app = undefined;
        rmSync(notesDir, { recursive: true, force: true });
      }
    },
  );

  it("a reload during settle fails it by name, and later settles still work", async () => {
    const a = await start();
    await a.ui(STALL_MARKER);
    const outcome = settleOutcome(a);
    await a.waitFor(STALLED, { label: "the barrier is waiting in the page" });
    await a.reload();
    const { error } = await outcome;
    expect(error).toMatch(/settle: the page navigated away/);
    await a.settle();
  });

  it("a reload between the marker count read and the marker fails settle by name", async () => {
    // The page token reads as a new page the second time only: as if a reload landed after
    // the barrier read the count, so its marker went to a page that counts from 0.
    const a = await start();
    await a.ui(`(() => {
      const i = window.__kineticTest.input, real = i.page;
      let reads = 0;
      Object.defineProperty(i, "page", { get: () => (++reads === 2 ? "a-new-page" : real) });
      return true; })()`);
    const { error } = await settleOutcome(a);
    expect(error).toMatch(/settle: the page was reloaded after marker \d+ was counted/);
    await a.settle();
  });
});

describe("input from a test that has ended", () => {
  let shared: AppHarness;
  let letGo: () => void = () => {};
  const held = new Promise<void>((r) => {
    letGo = r;
  });
  let bodyDone: () => void = () => {};
  const finished = new Promise<void>((r) => {
    bodyDone = r;
  });
  let late: unknown = "not yet";
  beforeAll(async () => {
    shared = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
  });
  afterAll(async () => {
    await shared?.quit("cleanup");
  });

  // it.fails: the timeout is this test's expected end; its body runs on until the next test
  // lets it go
  it.fails("a body that outlives its timeout keeps running", { timeout: 100 }, async () => {
    await held;
    try {
      press(shared, "a"); // after the timeout: this test is over
      late = undefined;
    } catch (e) {
      late = e;
    }
    bodyDone();
  });

  it("its late input is refused and never reaches the next test", async () => {
    letGo();
    await finished;
    expect(late).toBeInstanceOf(Error);
    expect((late as Error).message).toMatch(/input after the test ended/);
    shared.input({ type: "mouseMove", x: 5, y: 5 }); // this test's own input still goes through
    await shared.settle();
  });
});

describe("clickOn", () => {
  /** A button at (x, y) that counts its clicks in `window.__hits`. */
  const BUTTON = (id: string, x: number, y: number) => `(() => {
    window.__hits = window.__hits ?? {};
    const b = document.createElement("button");
    b.id = ${JSON.stringify(id)};
    b.textContent = ${JSON.stringify(id)};
    b.style.cssText = "position:fixed;z-index:99999;width:80px;height:30px;left:${x}px;top:${y}px";
    b.addEventListener("click", () => { window.__hits[${JSON.stringify(id)}] = (window.__hits[${JSON.stringify(id)}] ?? 0) + 1; });
    document.body.append(b);
    return true; })()`;
  const HITS = "JSON.stringify(window.__hits ?? {})";

  it("clicks the centre of an element, by selector or by expression, with the right button and twice", async () => {
    const a = await start();
    await a.ui(BUTTON("one", 300, 300));
    await a.ui(`(() => { const b = document.getElementById("one");
      b.addEventListener("contextmenu", () => { window.__hits.right = 1; });
      b.addEventListener("dblclick", () => { window.__hits.dbl = 1; }); return true; })()`);
    await clickOn(a, "#one");
    await clickOn(a, { js: 'document.getElementById("one")' }, { button: "right" });
    await clickOn(a, "#one", { clickCount: 2 });
    await a.settle();
    expect(JSON.parse((await a.ui(HITS)) as string)).toEqual({ one: 3, right: 1, dbl: 1 });
  });

  it("scrolls an element below the fold into view first", async () => {
    const a = await start();
    // a button far down inside a scrolling box: its centre is off the page until scrolled to
    await a.ui(`(() => { const box = document.createElement("div");
      box.style.cssText = "position:fixed;z-index:99998;left:500px;top:100px;width:200px;height:200px;overflow:auto";
      box.innerHTML = '<div style="height:1000px"></div><button id="deep" style="height:30px">deep</button>';
      document.body.append(box);
      window.__hits = window.__hits ?? {};
      document.getElementById("deep").addEventListener("click", () => { window.__hits.deep = 1; });
      return true; })()`);
    await clickOn(a, "#deep");
    await a.settle();
    expect(JSON.parse((await a.ui(HITS)) as string).deep).toBe(1);
  });

  it("scrolls an element a scrolling box clips, though on the page, into view first", async () => {
    const a = await start();
    // the button's centre is inside the window but below the box's visible part (a short panel)
    await a.ui(`(() => { const box = document.createElement("div");
      box.style.cssText = "position:fixed;z-index:99998;left:500px;top:100px;width:200px;height:200px;overflow:auto";
      box.innerHTML = '<div style="height:250px"></div><button id="clipped" style="height:30px">clipped</button>';
      document.body.append(box);
      window.__hits = window.__hits ?? {};
      document.getElementById("clipped").addEventListener("click", () => { window.__hits.clipped = 1; });
      return true; })()`);
    expect(
      await a.ui("document.getElementById('clipped').getBoundingClientRect().bottom < innerHeight"),
    ).toBe(true);
    await clickOn(a, "#clipped");
    await a.settle();
    expect(JSON.parse((await a.ui(HITS)) as string).clipped).toBe(1);
  });

  it("fails at the click, naming what is there instead, when something covers the centre", async () => {
    const a = await start();
    await a.ui(BUTTON("under", 300, 300));
    await a.ui(`(() => { const cover = document.createElement("div");
      cover.id = "cover";
      cover.style.cssText = "position:fixed;z-index:100000;left:290px;top:290px;width:120px;height:60px";
      document.body.append(cover); return true; })()`);
    await expect(clickOn(a, "#under")).rejects.toThrow(
      /clickOn\(#under\).*would land on <div id="cover"/,
    );
    await expect(clickOn(a, "#nothing-here")).rejects.toThrow(/there is no such element/);
    await a.settle();
    expect(JSON.parse((await a.ui(HITS)) as string)).toEqual({});
  });
});

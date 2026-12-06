/**
 * Main's half of "Restart now" (`main/restart.ts`): how Kinetic starts again on each system and
 * build, and that it ends through the session's one ending (`endRun` strict) before the relaunch.
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs script without types
import { RESTART_EXIT as WRAPPER_RESTART_EXIT } from "../../bin/restart-exit.mjs";
import { REAL_IO, slowIo } from "../../src/main/atomic-file.js";
import { markCleanExit, markRunning } from "../../src/main/crash-marker.js";
import { makeEndRun } from "../../src/main/end-run.js";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";
import { createRestart, RESTART_EXIT, relaunchPlan } from "../../src/main/restart.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import { StateStore } from "../../src/main/state.js";
import { finishQuitWrites } from "../../src/main/store-flush.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const base = {
  execPath: "/opt/Kinetic/kinetic",
  defaultApp: false,
  isPackaged: true,
  env: {} as NodeJS.ProcessEnv,
  platform: "linux" as NodeJS.Platform,
};

describe("relaunchPlan", () => {
  it("a packaged build starts its own executable again, without the project folder it got", () => {
    expect(relaunchPlan({ ...base, argv: ["/opt/Kinetic/kinetic", "/home/me/clip"] })).toEqual({
      by: "self",
      execPath: "/opt/Kinetic/kinetic",
      args: [],
    });
  });

  it("keeps the --no-sandbox switch a launcher put in front of the arguments", () => {
    expect(
      relaunchPlan({ ...base, argv: ["/opt/Kinetic/kinetic", "--no-sandbox", "/home/me/clip"] }),
    ).toEqual({ by: "self", execPath: "/opt/Kinetic/kinetic", args: ["--no-sandbox"] });
  });

  it("an AppImage starts the AppImage file again (its mount goes away when this one quits)", () => {
    const plan = relaunchPlan({
      ...base,
      env: { APPIMAGE: "/home/me/Kinetic.AppImage" },
      argv: ["/tmp/.mount_x/kinetic", "--no-sandbox"],
    });
    // AppRun adds --no-sandbox again itself where it is needed
    expect(plan).toEqual({ by: "self", execPath: "/home/me/Kinetic.AppImage", args: [] });
  });

  it("APPIMAGE means nothing on Windows", () => {
    const plan = relaunchPlan({
      ...base,
      platform: "win32",
      execPath: "C:\\Kinetic\\Kinetic.exe",
      env: { APPIMAGE: "x" },
      argv: ["C:\\Kinetic\\Kinetic.exe"],
    });
    expect(plan).toEqual({ by: "self", execPath: "C:\\Kinetic\\Kinetic.exe", args: [] });
  });

  it("a dev build run as `electron main.cjs` keeps the script path", () => {
    const plan = relaunchPlan({
      ...base,
      isPackaged: false,
      defaultApp: true,
      execPath: "/repo/node_modules/electron/dist/electron",
      argv: ["/repo/node_modules/electron/dist/electron", "/repo/apps/desktop/dist/main.cjs", "/p"],
    });
    expect(plan).toEqual({
      by: "self",
      execPath: "/repo/node_modules/electron/dist/electron",
      args: ["/repo/apps/desktop/dist/main.cjs"],
    });
  });

  it("a dev build keeps a switch given before the script, and one after it", () => {
    const plan = relaunchPlan({
      ...base,
      isPackaged: false,
      defaultApp: true,
      execPath: "electron",
      argv: ["electron", "--no-sandbox", "main.cjs", "--no-sandbox", "/p"],
    });
    expect(plan).toEqual({
      by: "self",
      execPath: "electron",
      args: ["--no-sandbox", "main.cjs", "--no-sandbox"],
    });
  });

  it("under `npm run desktop:dev` the wrapper starts it again (it is waiting on this process)", () => {
    const plan = relaunchPlan({
      ...base,
      isPackaged: false,
      defaultApp: true,
      env: { KINETIC_RESTART_BY_PARENT: "1" },
      argv: ["electron", "main.cjs"],
    });
    expect(plan).toEqual({ by: "parent" });
  });

  it("a packaged build ignores the wrapper's variable", () => {
    const plan = relaunchPlan({
      ...base,
      env: { KINETIC_RESTART_BY_PARENT: "1" },
      argv: ["/opt/Kinetic/kinetic"],
    });
    expect(plan.by).toBe("self");
  });

  it("the wrapper and main agree on the restart exit code", () => {
    expect(WRAPPER_RESTART_EXIT).toBe(RESTART_EXIT);
  });
});

describe("createRestart", () => {
  /** A restart whose ending is the real `makeEndRun`, each step noting itself in `calls`. */
  const deps = (
    calls: string[],
    o: {
      prepare?: () => Promise<void>;
      written?: () => boolean;
      settle?: () => Promise<void>;
      relaunch?: () => void;
    } = {},
  ) => ({
    prepare:
      o.prepare ??
      (async () => {
        await Promise.resolve();
        calls.push("prepare");
      }),
    endRun: makeEndRun({
      boundMs: 5000,
      stopAgents: async () => void calls.push("agents"),
      savePage: async () => {
        calls.push("page");
        return true;
      },
      finishWrites: async ({ strict }) => {
        calls.push(strict ? "writes (strict)" : "writes");
        return o.written?.() ?? true;
      },
      flushLog: async () => void calls.push("log"),
      markClean: () => void calls.push("clean"),
      // the ending turned back: the session runs on
      resumed: () => void calls.push("resume"),
    }),
    settle: o.settle ?? (async () => void calls.push("settle")),
    relaunch: o.relaunch ?? (() => void calls.push("relaunch")),
    exit: () => void calls.push("exit"),
    // a later step failed after the ending passed: the app runs on
    resume: () => void calls.push("resume after"),
  });

  it("prepares, then runs the one ending strict, then relaunches and exits", async () => {
    const calls: string[] = [];
    await createRestart(deps(calls))();
    expect(calls).toEqual([
      "prepare",
      "agents",
      "page",
      "writes (strict)",
      "log",
      "clean",
      "settle",
      "relaunch",
      "exit",
    ]);
  });

  it("a failed save stops it: no relaunch, the session marked running again, the error goes back", async () => {
    const calls: string[] = [];
    const restart = createRestart(deps(calls, { written: () => false }));
    await expect(restart()).rejects.toThrow("settings not all saved at the end");
    expect(calls).toEqual([
      "prepare",
      "agents",
      "page",
      "writes (strict)",
      "log",
      "clean",
      "resume",
    ]);
  });

  it("cancelled before the ending (preparing failed): nothing is ended, nothing to resume", async () => {
    const calls: string[] = [];
    const restart = createRestart(
      deps(calls, {
        prepare: async () => {
          throw new Error("disk full");
        },
      }),
    );
    await expect(restart()).rejects.toThrow("disk full");
    expect(calls).toEqual([]);
  });

  it.each([
    ["the settle", { settle: async () => Promise.reject(new Error("disk full")) }],
    [
      "the relaunch",
      {
        relaunch: () => {
          throw new Error("no executable");
        },
      },
    ],
  ])("fails after its ending (%s): it turns back, so the app runs on; no exit", async (_, o) => {
    const calls: string[] = [];
    await expect(createRestart(deps(calls, o))()).rejects.toThrow();
    expect(calls).toContain("clean");
    expect(calls.at(-1)).toBe("resume after");
    expect(calls).not.toContain("exit");
  });

  it("a failed restart can be tried again", async () => {
    const calls: string[] = [];
    let fail = true;
    const restart = createRestart(deps(calls, { written: () => !fail }));
    await expect(restart()).rejects.toThrow();
    fail = false;
    calls.length = 0;
    await restart();
    expect(calls.slice(-2)).toEqual(["relaunch", "exit"]);
  });

  it("runs once: a second ask while the first runs gets the same restart", async () => {
    const calls: string[] = [];
    const restart = createRestart(deps(calls));
    await Promise.all([restart(), restart()]);
    expect(calls.filter((c) => c === "relaunch")).toEqual(["relaunch"]);
  });
});

describe("a restart with the window session's real ending (endRun strict)", () => {
  const temps: string[] = [];
  afterEach(async () => {
    await whenBackupsWritten();
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  /** The session's ending as window-app.ts builds it, over a real user-data folder. */
  const session = async (io = REAL_IO) => {
    const dir = realTempDir("kinetic-restart-end-");
    temps.push(dir);
    const settings = new SettingsService(await SettingsStores.load(dir, io));
    markRunning(dir);
    const calls: string[] = [];
    let restRefused = false;
    let endingStarted: () => void = () => {};
    const started = new Promise<void>((r) => (endingStarted = r));
    const endRun = makeEndRun({
      boundMs: 5000,
      stopAgents: async () => {},
      savePage: async () => {
        endingStarted();
        return true;
      },
      finishWrites: ({ strict }) =>
        finishQuitWrites({
          saveBounds: () => {},
          waits: [() => settings.whenWritten()],
          saveRest: () => {
            calls.push("rest saved");
            if (restRefused) throw new Error("Couldn't save state.json");
            settings.flushOrThrow();
          },
          strict,
          log: () => {},
        }),
      flushLog: async () => {},
      markClean: () => markCleanExit(dir),
      resumed: () => markRunning(dir),
    });
    const restart = createRestart({
      prepare: () => settings.state.update({ lastProject: "/p/open" }),
      endRun,
      settle: async () => {},
      relaunch: () => void calls.push("relaunch"),
      exit: () => void calls.push("exit"),
      resume: () => markRunning(dir),
    });
    const marker = () => JSON.parse(readFileSync(join(dir, "session.marker"), "utf8")).state;
    const refuseRest = () => {
      restRefused = true;
    };
    return { dir, settings, calls, restart, endRun, started, marker, refuseRest };
  };

  it("finishes the pending writes and flushes the stores before the relaunch", async () => {
    const s = await session(slowIo(REAL_IO, 20));
    void s.settings.set("user", "kinetic.output.runsKept", 20); // still on its way to the disk
    await s.restart();
    expect(s.calls).toEqual(["rest saved", "relaunch", "exit"]);
    const read = (name: string) => JSON.parse(readFileSync(join(s.dir, name), "utf8"));
    expect(read("settings.json").values["kinetic.output.runsKept"]).toBe(20);
    expect(read("state.json").lastProject).toBe("/p/open");
    expect(s.marker()).toBe("clean");
  });

  it("a restart and a quit at the same time run one ending; a failed restart then still ends clean (no false crash)", async () => {
    const s = await session(slowIo(REAL_IO, 20));
    void s.settings.set("user", "kinetic.output.runsKept", 20);
    s.refuseRest();
    const restart = s.restart();
    // A quit while the restart's ending runs: the quit hold waits on the same ending
    await s.started;
    const quit = s.endRun();
    await expect(restart).rejects.toThrow("settings not all saved at the end");
    expect(await quit).toBe(false);
    expect(s.calls).toEqual(["rest saved"]); // one ending, no relaunch
    expect(s.marker()).toBe("clean");
  });

  it("a failed save resets the ending: the session stays running, not marked clean, and can restart later", async () => {
    const s = await session();
    s.refuseRest();
    await expect(s.restart()).rejects.toThrow("settings not all saved at the end");
    expect(s.calls).toEqual(["rest saved"]);
    expect(s.marker()).toBe("running");
  });
});

describe("SettingsService.flushOrThrow (a restart's save)", () => {
  const noChmod = process.platform === "win32" || process.getuid?.() === 0;
  const temps: string[] = [];
  afterEach(async () => {
    await whenBackupsWritten();
    for (const d of temps.splice(0)) {
      chmodSync(d, 0o755);
      rmSync(d, { recursive: true, force: true });
    }
  });
  const service = async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-restart-"));
    temps.push(dir);
    return { dir, s: new SettingsService(await SettingsStores.load(dir)) };
  };

  it("writes the state patch, and the settings, and returns", async () => {
    const { dir, s } = await service();
    await s.set("user", "kinetic.output.runsKept", 20);
    s.flushOrThrow({ lastProject: "/p" });
    expect(JSON.parse(readFileSync(join(dir, "state.json"), "utf8")).lastProject).toBe("/p");
    expect(
      JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")).values[
        "kinetic.output.runsKept"
      ],
    ).toBe(20);
  });

  it.skipIf(noChmod)(
    "throws, naming the file, when it can't be written; flushSync never throws",
    async () => {
      const { dir, s } = await service();
      await s.set("user", "kinetic.output.runsKept", 20);
      await whenBackupsWritten();
      chmodSync(dir, 0o555);
      expect(() => s.flushOrThrow({ lastProject: "/p" })).toThrow("Couldn't save state.json");
      expect(() => s.flushSync({ lastProject: "/p" })).not.toThrow();
      // what was saved before stays
      expect(
        JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")).values[
          "kinetic.output.runsKept"
        ],
      ).toBe(20);
    },
  );

  it.skipIf(noChmod)(
    "a memory-only state: fine with nothing to save, an error once it holds a change",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "kinetic-restart-"));
      temps.push(dir);
      writeFileSync(join(dir, "state.json"), "{}");
      chmodSync(join(dir, "state.json"), 0o000);
      try {
        const { store } = await StateStore.load(dir);
        expect(store.flushSync()).toBe(true);
        await store.update({ lastProject: "/p" });
        expect(store.flushSync()).toBe(false);
        expect(store.flushSync({ lastProject: "/q" })).toBe(false);
      } finally {
        chmodSync(join(dir, "state.json"), 0o644);
      }
    },
  );
});

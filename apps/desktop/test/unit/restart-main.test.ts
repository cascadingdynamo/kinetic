/**
 * Main's half of "Restart now" (`main/restart.ts`): how Kinetic starts again on each system and
 * build, and that everything is saved before the relaunch.
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs script without types
import { RESTART_EXIT as WRAPPER_RESTART_EXIT } from "../../bin/restart-exit.mjs";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";
import { createRestart, RESTART_EXIT, relaunchPlan } from "../../src/main/restart.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import { StateStore } from "../../src/main/state.js";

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
  const deps = (calls: string[], save?: () => Promise<void>) => ({
    save:
      save ??
      (async () => {
        await Promise.resolve();
        calls.push("save");
      }),
    relaunch: () => calls.push("relaunch"),
    exit: () => calls.push("exit"),
  });

  it("saves, then relaunches, then exits", async () => {
    const calls: string[] = [];
    await createRestart(deps(calls))();
    expect(calls).toEqual(["save", "relaunch", "exit"]);
  });

  it("does not relaunch when saving fails: the app keeps running and the error goes back", async () => {
    const calls: string[] = [];
    const restart = createRestart(
      deps(calls, async () => {
        throw new Error("disk full");
      }),
    );
    await expect(restart()).rejects.toThrow("disk full");
    expect(calls).toEqual([]);
  });

  it("a failed restart can be tried again", async () => {
    const calls: string[] = [];
    let fail = true;
    const restart = createRestart(
      deps(calls, async () => {
        if (fail) throw new Error("busy");
        calls.push("save");
      }),
    );
    await expect(restart()).rejects.toThrow("busy");
    fail = false;
    await restart();
    expect(calls).toEqual(["save", "relaunch", "exit"]);
  });

  it("runs once: a second ask while the first runs gets the same restart", async () => {
    const calls: string[] = [];
    const restart = createRestart(deps(calls));
    await Promise.all([restart(), restart()]);
    expect(calls).toEqual(["save", "relaunch", "exit"]);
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

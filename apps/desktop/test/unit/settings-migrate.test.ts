import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rename as realRename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LegacySettingsView, SettingsStores } from "../../src/main/settings.js";
import { migrateV1, runMigrationIfNeeded } from "../../src/main/settings-migrate.js";

const FIXTURE = join(__dirname, "../fixtures/settings/v1-full.json");
const fixtureText = readFileSync(FIXTURE, "utf8");
const v1 = JSON.parse(fixtureText);

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-migrate-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const readJson = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));

/** Every value of the fixture, in the home the migration gives it. */
function expectEveryValueInItsHome(): void {
  expect(readJson("settings.json")).toEqual({
    version: 2,
    values: {
      "kinetic.appearance.uiScale": v1.uiScale,
      "kinetic.layout.presets": v1.userPresets,
      futureThing: v1.futureThing,
    },
  });
  expect(readJson("machine.json")).toEqual({
    version: 2,
    values: { "kinetic.editing.editorCommand": v1.editorCommand },
  });
  expect(readJson("state.json")).toEqual({
    version: 1,
    window: v1.window,
    recent: v1.recent,
    lastProject: v1.lastProject,
    layout: v1.layout,
    dismissedCompactHint: v1.dismissedCompactHint,
    safeZonesShowOptional: v1.safeZonesShowOptional,
  });
  expect(readFileSync(join(dir, "settings.v1.json"), "utf8")).toBe(fixtureText);
}

describe("migrateV1", () => {
  it("gives every v1 key its new home, unknown keys kept in user values", () => {
    expect(migrateV1(v1)).toEqual({
      user: {
        "kinetic.appearance.uiScale": 1.25,
        "kinetic.layout.presets": v1.userPresets,
        futureThing: { a: 1 },
      },
      machine: { "kinetic.editing.editorCommand": "kate --line {line} {file}" },
      state: {
        window: v1.window,
        recent: v1.recent,
        lastProject: v1.lastProject,
        layout: v1.layout,
        dismissedCompactHint: true,
        safeZonesShowOptional: false,
      },
    });
  });

  it("moves only the keys that are there, and copies values as they are", () => {
    expect(migrateV1({ version: 1, uiScale: 5 })).toEqual({
      user: { "kinetic.appearance.uiScale": 5 },
      machine: {},
      state: {},
    });
  });
});

describe("the v1 migration, with a real v0.6.0 file", () => {
  it("loses nothing, keeps a byte copy, and runs once", async () => {
    writeFileSync(join(dir, "settings.json"), fixtureText);
    const r = await SettingsStores.load(dir);
    expect(r.notices).toEqual([]);
    expect(r.badIds).toEqual([]);
    expectEveryValueInItsHome();
    expect(r.user.values().futureThing).toEqual({ a: 1 });
    expect(r.state.get()).toMatchObject({
      window: v1.window,
      recent: v1.recent,
      lastProject: v1.lastProject,
      safeZonesShowOptional: false,
    });
    expect(await runMigrationIfNeeded(dir)).toBe("none");
    await SettingsStores.load(dir);
    expectEveryValueInItsHome();
  });

  it("a crash before the final rename migrates again from scratch, with the same result", async () => {
    writeFileSync(join(dir, "settings.json"), fixtureText);
    const crash = {
      rename: async (from: string, to: string) => {
        if (/[\\/]settings\.json$/.test(to)) throw new Error("crash");
        await realRename(from, to);
      },
    };
    await expect(runMigrationIfNeeded(dir, crash)).rejects.toThrow("crash");
    // the old file is still v1, untouched
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(fixtureText);
    expect(await runMigrationIfNeeded(dir)).toBe("migrated");
    expectEveryValueInItsHome();
  });

  for (const at of ["machine.json", "state.json"]) {
    it(`a crash at the ${at} rename leaves the v1 file, and a retry converges (I4)`, async () => {
      writeFileSync(join(dir, "settings.json"), fixtureText);
      const crash = {
        rename: async (from: string, to: string) => {
          if (to.endsWith(at)) throw new Error("crash");
          await realRename(from, to);
        },
      };
      await expect(runMigrationIfNeeded(dir, crash)).rejects.toThrow("crash");
      expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(fixtureText);
      expect(await runMigrationIfNeeded(dir)).toBe("migrated");
      expectEveryValueInItsHome();
    });
  }

  it("a failed write of the v1 copy changes nothing, and a retry converges", async () => {
    writeFileSync(join(dir, "settings.json"), fixtureText);
    const io = {
      writeFile: async (path: string) => {
        if (path.endsWith("settings.v1.json")) throw new Error("disk full");
      },
    };
    await expect(runMigrationIfNeeded(dir, io)).rejects.toThrow("disk full");
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(fixtureText);
    expect(existsSync(join(dir, "machine.json"))).toBe(false);
    expect(await runMigrationIfNeeded(dir)).toBe("migrated");
    expectEveryValueInItsHome();
  });

  it("merges into files a crashed run left: their unknown ids and fields kept, migrated values win", async () => {
    writeFileSync(join(dir, "settings.json"), fixtureText);
    writeFileSync(
      join(dir, "machine.json"),
      JSON.stringify({
        version: 3,
        profile: "p",
        values: { "acme.x.y": 1, "kinetic.editing.editorCommand": "old {file}" },
      }),
    );
    writeFileSync(
      join(dir, "state.json"),
      JSON.stringify({ version: 1, lastProject: "/old", extraState: true }),
    );
    expect(await runMigrationIfNeeded(dir)).toBe("migrated");
    expect(readJson("machine.json")).toEqual({
      version: 3,
      profile: "p",
      values: { "acme.x.y": 1, "kinetic.editing.editorCommand": v1.editorCommand },
    });
    expect(readJson("state.json")).toMatchObject({
      version: 1,
      extraState: true,
      lastProject: v1.lastProject,
      recent: v1.recent,
    });
  });

  it("only a real v1 shape counts as v1 (M12)", async () => {
    const halfV2 = JSON.stringify({ values: { "kinetic.output.runsKept": 5 } });
    writeFileSync(join(dir, "settings.json"), halfV2);
    expect(await runMigrationIfNeeded(dir)).toBe("none");
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ version: 4, uiScale: 1.5 }));
    expect(await runMigrationIfNeeded(dir)).toBe("none");
  });

  it("keeps keys named like Object members as they are (M3)", () => {
    const odd = JSON.parse('{"version":1,"__proto__":{"x":1},"constructor":2,"toString":3}');
    const { user } = migrateV1(odd);
    expect(Object.keys(user).sort()).toEqual(["__proto__", "constructor", "toString"]);
    expect(Object.getOwnPropertyDescriptor(user, "__proto__")?.value).toEqual({ x: 1 });
    expect(JSON.parse(JSON.stringify({ values: user })).values.constructor).toBe(2);
  });

  it("a migration that can't write keeps the values for this session and the file as it was", async () => {
    writeFileSync(join(dir, "settings.json"), fixtureText);
    const r = await SettingsStores.load(dir, {
      rename: async () => {
        throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      },
    });
    expect(r.notices).toEqual([
      "Settings couldn't be updated (the disk is full). Changes last until you quit",
    ]);
    expect(r.user.values()["kinetic.appearance.uiScale"]).toBe(1.25);
    expect(r.state.get().recent).toEqual(v1.recent);
    await r.user.set("kinetic.output.runsKept", 5);
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(fixtureText);
  });

  it("a bad uiScale keeps the other values, resolves to 1, and stays in the file", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 1, uiScale: 5, recent: ["/a"], editorCommand: "kate {file}" }),
    );
    const r = await SettingsStores.load(dir);
    expect(r.badIds).toEqual(["kinetic.appearance.uiScale"]);
    expect(r.state.get().recent).toEqual(["/a"]);
    expect(r.machine.values()["kinetic.editing.editorCommand"]).toBe("kate {file}");
    expect(new LegacySettingsView(r).get().uiScale).toBe(1);
    await r.user.set("kinetic.output.runsKept", 5);
    expect(readJson("settings.json").values["kinetic.appearance.uiScale"]).toBe(5);
  });

  it("keeps a size v0.6 saved from a typed percent, and accepts another (I1)", async () => {
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ version: 1, uiScale: 1.23 }));
    const r = await SettingsStores.load(dir);
    expect(r.badIds).toEqual([]);
    expect(r.notices).toEqual([]);
    const view = new LegacySettingsView(r);
    expect(view.get().uiScale).toBe(1.23);
    await view.update({ uiScale: 1.37 });
    expect(readJson("settings.json").values["kinetic.appearance.uiScale"]).toBe(1.37);
  });

  it("a v1 file with one odd state field keeps every other value (I2)", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ ...v1, recent: "oops", window: { ...v1.window, width: 0 } }),
    );
    const r = await SettingsStores.load(dir);
    expect(r.notices).toEqual([]);
    expect(r.state.get()).toMatchObject({
      lastProject: v1.lastProject,
      layout: v1.layout,
      dismissedCompactHint: true,
      safeZonesShowOptional: false,
      recent: [],
    });
    expect(readJson("state.json").recent).toBe("oops");
  });

  it("a v1 file with corrupt JSON keeps today's behaviour: .bad copy, defaults, notice", async () => {
    writeFileSync(join(dir, "settings.json"), "{ not json");
    const r = await SettingsStores.load(dir);
    expect(r.notices).toEqual(["Settings were unreadable and were reset"]);
    expect(r.user.values()).toEqual({});
    expect(readFileSync(join(dir, "settings.json.bad"), "utf8")).toBe("{ not json");
    expect(existsSync(join(dir, "settings.v1.json"))).toBe(false);
  });

  it("a missing file has nothing to migrate", async () => {
    expect(await runMigrationIfNeeded(dir)).toBe("none");
  });
});

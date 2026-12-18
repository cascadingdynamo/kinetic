import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { rename as realRename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_JSON_DEPTH } from "@kinetic/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storedUserSettings } from "../../src/main/agent-access.js";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import { migrateV1, runMigrationIfNeeded } from "../../src/main/settings-migrate.js";
import { StateStore } from "../../src/main/state.js";
import { agentAccess, chooseAgain } from "../../src/shared/agent-access.js";
import { noticeText } from "../../src/shared/notices.js";
import { MAX_RECENT } from "../../src/shared/recent-projects.js";
import { coreSetting } from "../../src/shared/settings/core.js";

/** After a repair of settings.json the user must choose again what agents may do (#103):
    agent-access-repair.test.ts. */
const CHOOSE = { key: "settings.notice.agentsChoose" };
const UNSET = chooseAgain({});

/** SettingsStores.load, then its backup writes (a load doesn't wait for them), so a test that
    lists the folder sees them. */
async function loadSettled(...args: Parameters<typeof SettingsStores.load>) {
  const r = await SettingsStores.load(...args);
  await whenBackupsWritten();
  return r;
}
const FIXTURE = join(__dirname, "../fixtures/settings/v1-full.json");
const fixtureText = readFileSync(FIXTURE, "utf8");
const v1 = JSON.parse(fixtureText);
const retained = v1.recent.slice(0, MAX_RECENT);

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-migrate-"));
});
afterEach(async () => {
  await whenBackupsWritten();
  rmSync(dir, { recursive: true, force: true });
});

const readJson = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));

/** Every value of the fixture, in the home the migration gives it. */
function expectEveryValueInItsHome(recent = v1.recent): void {
  expect(readJson("settings.json")).toEqual({
    version: 2,
    values: {
      "kinetic.appearance.uiScale": v1.uiScale,
      "kinetic.layout.presets": v1.userPresets,
      [SHOW_OPTIONAL]: v1.safeZonesShowOptional,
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
    recent,
    lastProject: v1.lastProject,
    layout: v1.layout,
    dismissedCompactHint: v1.dismissedCompactHint,
  });
  expect(readFileSync(join(dir, "settings.v1.json"), "utf8")).toBe(fixtureText);
  // a crash retry finds its own backup: no second copy
  expect(existsSync(join(dir, "settings.v1.2.json"))).toBe(false);
}

const UI_SCALE_ID = "kinetic.appearance.uiScale";
const SHOW_OPTIONAL = "kinetic.preview.safeZones.showOptional";

describe("migrateV1", () => {
  it("gives every v1 key its new home, unknown keys kept in user values", () => {
    expect(migrateV1(v1)).toEqual({
      user: {
        "kinetic.appearance.uiScale": 1.25,
        "kinetic.layout.presets": v1.userPresets,
        [SHOW_OPTIONAL]: false,
        futureThing: { a: 1 },
      },
      machine: { "kinetic.editing.editorCommand": "kate --line {line} {file}" },
      state: {
        window: v1.window,
        recent: v1.recent,
        lastProject: v1.lastProject,
        layout: v1.layout,
        dismissedCompactHint: true,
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
    const r = await loadSettled(dir);
    expect(r.notices).toEqual([]);
    expect(r.badIds).toEqual([]);
    expectEveryValueInItsHome();
    expect(r.user.values().futureThing).toEqual({ a: 1 });
    expect(r.state.get()).toMatchObject({
      window: v1.window,
      recent: retained,
      lastProject: v1.lastProject,
    });
    expect(r.state.get()).not.toHaveProperty("safeZonesShowOptional");
    expect(r.user.values()[SHOW_OPTIONAL]).toBe(false);
    expect(await runMigrationIfNeeded(dir)).toBe("none");
    await loadSettled(dir);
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
    // The retry merges the already written state, applying the current limit.
    expectEveryValueInItsHome(retained);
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

  it("a crash part way through the v1 backup leaves no partial copy, and a retry writes one whole (R2)", async () => {
    writeFileSync(join(dir, "settings.json"), fixtureText);
    const io = {
      writeFile: async (path: string, data: string | Uint8Array) => {
        if (path.includes("settings.v1")) {
          writeFileSync(path, Buffer.from(data).subarray(0, 10));
          throw new Error("power cut");
        }
        writeFileSync(path, data);
      },
    };
    await expect(runMigrationIfNeeded(dir, io)).rejects.toThrow("power cut");
    expect(existsSync(join(dir, "settings.v1.json"))).toBe(false);
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(fixtureText);
    expect(await runMigrationIfNeeded(dir)).toBe("migrated");
    expectEveryValueInItsHome();
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("the v1 backup's rename is retried while a scanner holds it (I5)", async () => {
    writeFileSync(join(dir, "settings.json"), fixtureText);
    const busy = Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    const rename = vi.fn(realRename).mockRejectedValueOnce(busy);
    expect(await runMigrationIfNeeded(dir, { rename })).toBe("migrated");
    expectEveryValueInItsHome();
  });

  it("a failed write of the v1 copy changes nothing, and a retry converges", async () => {
    writeFileSync(join(dir, "settings.json"), fixtureText);
    const io = {
      writeFile: async (path: string, data: string | Uint8Array) => {
        if (path.includes("settings.v1.json")) throw new Error("disk full");
        writeFileSync(path, data);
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

  it("loading never throws: a failed migration beside a set-aside entry that can't be looked at", async () => {
    writeFileSync(join(dir, "settings.json"), fixtureText);
    // a dangling link: stat fails on it
    symlinkSync(join(dir, "gone"), join(dir, "settings.json.bad"));
    const r = await loadSettled(dir, {
      rename: async () => {
        throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      },
    });
    expect(r.notices.map((n) => n.key)).toEqual(["settings.notice.notUpdated"]);
    expect(r.user.values()["kinetic.appearance.uiScale"]).toBe(1.25);
  });

  it("a migration that can't write keeps the values for this session and the file as it was", async () => {
    writeFileSync(join(dir, "settings.json"), fixtureText);
    const r = await loadSettled(dir, {
      rename: async () => {
        throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      },
    });
    expect(r.notices).toEqual([{ key: "settings.notice.notUpdated", reason: "the disk is full" }]);
    expect(r.user.values()["kinetic.appearance.uiScale"]).toBe(1.25);
    expect(r.state.get().recent).toEqual(retained);
    await r.user.set("kinetic.output.runsKept", 5);
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(fixtureText);
  });

  it("a bad uiScale keeps the other values, resolves to 1, and stays in the file", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 1, uiScale: 5, recent: ["/a"], editorCommand: "kate {file}" }),
    );
    const r = await loadSettled(dir);
    expect(r.badIds).toEqual(["kinetic.appearance.uiScale"]);
    expect(r.state.get().recent).toEqual(["/a"]);
    expect(r.machine.values()["kinetic.editing.editorCommand"]).toBe("kate {file}");
    expect(new SettingsService(r).value(coreSetting(UI_SCALE_ID, "number"))).toBe(1);
    await r.user.set("kinetic.output.runsKept", 5);
    expect(readJson("settings.json").values["kinetic.appearance.uiScale"]).toBe(5);
  });

  it("keeps a size v0.6 saved from a typed percent, and accepts another (I1)", async () => {
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ version: 1, uiScale: 1.23 }));
    const r = await loadSettled(dir);
    expect(r.badIds).toEqual([]);
    expect(r.notices).toEqual([]);
    const service = new SettingsService(r);
    expect(service.value(coreSetting(UI_SCALE_ID, "number"))).toBe(1.23);
    await service.set("user", UI_SCALE_ID, 1.37);
    expect(readJson("settings.json").values["kinetic.appearance.uiScale"]).toBe(1.37);
  });

  it("a v1 file with one odd state field keeps every other value (I2)", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ ...v1, recent: "oops", window: { ...v1.window, width: 0 } }),
    );
    const r = await loadSettled(dir);
    expect(r.notices).toEqual([]);
    expect(r.state.get()).toMatchObject({
      lastProject: v1.lastProject,
      layout: v1.layout,
      dismissedCompactHint: true,
      recent: [],
    });
    expect(r.user.values()[SHOW_OPTIONAL]).toBe(false);
    expect(readJson("state.json").recent).toBe("oops");
  });

  it("a v1 file with corrupt JSON keeps today's behaviour: .corrupt copy, defaults, notice", async () => {
    writeFileSync(join(dir, "settings.json"), "{ not json");
    const r = await loadSettled(dir);
    expect(r.notices).toEqual([expect.objectContaining({ key: "settings.notice.reset" }), CHOOSE]);
    expect(r.user.values()).toEqual(UNSET);
    expect(readFileSync(join(dir, "settings.json.corrupt"), "utf8")).toBe("{ not json");
    expect(existsSync(join(dir, "settings.v1.json"))).toBe(false);
  });

  it("a missing file has nothing to migrate", async () => {
    expect(await runMigrationIfNeeded(dir)).toBe("none");
  });
});

describe("v1 values at the nesting limit (#266)", () => {
  const nested = (n: number) => JSON.parse("[".repeat(n) + "]".repeat(n)) as unknown;

  it("keeps the migrated file readable when indentation alone would exceed the read limit", async () => {
    // About 68 KB compact. Two spaces per level put these 34 values over 64 MiB.
    const fits = nested(MAX_JSON_DEPTH - 2);
    const values = Object.fromEntries(Array.from({ length: 34 }, (_, i) => [`valid${i}`, fits]));
    const bytes = JSON.stringify({
      version: 1,
      uiScale: 1.25,
      future: nested(MAX_JSON_DEPTH - 1),
      ...values,
    });
    writeFileSync(join(dir, "settings.json"), bytes);
    const first = await loadSettled(dir);
    expect(first.user.values()[UI_SCALE_ID]).toBe(1.25);
    expect(readFileSync(join(dir, "settings.v1.json"), "utf8")).toBe(bytes);
    const reopened = await loadSettled(dir);
    expect(reopened.notices).toEqual([]);
    expect(reopened.user.values()[UI_SCALE_ID]).toBe(1.25);
    const stored = await storedUserSettings(dir);
    if ("problem" in stored) throw new Error(stored.problem);
    const expected = JSON.stringify(fits);
    for (const id of Object.keys(values)) {
      expect(JSON.stringify(stored.values[id])).toBe(expected);
    }
  });

  it("sets aside only settings that cannot fit under values and names the actual backup once", async () => {
    const deepest = nested(MAX_JSON_DEPTH - 1);
    const fits = nested(MAX_JSON_DEPTH - 2);
    const bytes = JSON.stringify({
      version: 1,
      uiScale: 1.25,
      editorCommand: deepest,
      future: deepest,
      allowed: fits,
      layout: deepest,
    });
    writeFileSync(join(dir, "settings.v1.json"), "earlier copy");
    writeFileSync(join(dir, "settings.json"), bytes);

    const first = await loadSettled(dir);
    expect(first.notices).toEqual([
      { key: "settings.notice.skipped", count: 2, kept: "settings.v1.2.json" },
    ]);
    expect(first.notices.map(noticeText)).toEqual([
      "2 settings left in settings.v1.2.json during upgrade",
    ]);
    expect(readFileSync(join(dir, "settings.v1.json"), "utf8")).toBe("earlier copy");
    expect(readFileSync(join(dir, "settings.v1.2.json"), "utf8")).toBe(bytes);
    expect(readJson("settings.json").version).toBe(2);
    expect(readJson("state.json").layout).toEqual(deepest);
    expect(first.user.values()).toEqual({ [UI_SCALE_ID]: 1.25, allowed: fits });
    expect(first.machine.values()).toEqual({});
    await first.user.set(UI_SCALE_ID, 1.5);
    expect(await runMigrationIfNeeded(dir)).toBe("none");
    const second = await loadSettled(dir);
    expect(second.notices).toEqual([]);
    expect(second.user.values()).toEqual({ [UI_SCALE_ID]: 1.5, allowed: fits });
  });

  it("reports a backup only after the migration succeeds", async () => {
    const bytes = JSON.stringify({ version: 1, future: nested(MAX_JSON_DEPTH - 1), uiScale: 1.25 });
    writeFileSync(join(dir, "settings.json"), bytes);
    const failed = await loadSettled(dir, {
      rename: async () => {
        throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      },
    });
    expect(failed.notices.map((n) => n.key)).toEqual(["settings.notice.notUpdated"]);
    expect(failed.user.values()[UI_SCALE_ID]).toBe(1.25);
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(bytes);
    expect(existsSync(join(dir, "settings.v1.json"))).toBe(false);
    const retry = await loadSettled(dir);
    expect(retry.notices.map(noticeText)).toEqual([
      "1 setting left in settings.v1.json during upgrade",
    ]);
    expect(readFileSync(join(dir, "settings.v1.json"), "utf8")).toBe(bytes);
  });

  it("preserves earlier settings and keeps an unreadable access choice blocked before and after migration", async () => {
    const deepest = nested(MAX_JSON_DEPTH - 1);
    const previous = { [UI_SCALE_ID]: 1.25, "kinetic.agents.editing": "allowed" };
    writeFileSync(join(dir, "settings.json.bad"), JSON.stringify({ version: 2, values: previous }));
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 1, uiScale: deepest, "kinetic.agents.editing": deepest }),
    );
    expect(agentAccess("editing", await storedUserSettings(dir)).access).toBe("blocked");
    const first = await loadSettled(dir);
    expect(first.user.values()[UI_SCALE_ID]).toBe(1.25);
    expect(first.notices).toContainEqual(CHOOSE);
    expect(agentAccess("editing", await storedUserSettings(dir)).access).toBe("blocked");
    expect(agentAccess("exporting", await storedUserSettings(dir)).access).toBe("allowed");
  });
});

describe("a re-upgrade after a downgrade (new → v0.6 → new) keeps everything", () => {
  /** What v0.6 does with a v2 settings.json: keeps it as .bad, then writes a v1 file of its
      defaults plus what that session changed. It never reads machine.json or state.json. */
  function runV06(changes: Record<string, unknown>): string {
    const v2 = readFileSync(join(dir, "settings.json"));
    writeFileSync(join(dir, "settings.json.bad"), v2);
    rmSync(join(dir, "settings.json"));
    const text = `${JSON.stringify(
      {
        version: 1,
        window: { width: 1280, height: 800, maximized: false },
        recent: [],
        uiScale: 1,
        userPresets: [],
        dismissedCompactHint: false,
        ...changes,
      },
      null,
      2,
    )}\n`;
    writeFileSync(join(dir, "settings.json"), text);
    return text;
  }

  async function upgradeThenUse(): Promise<void> {
    writeFileSync(join(dir, "settings.json"), fixtureText);
    const r = await loadSettled(dir);
    await r.user.set("kinetic.output.runsKept", 42);
    await r.state.update({ recent: ["/new/a", "/new/b"] });
  }

  it("brings back v2-only values, keeps v2 values v0.6 only had as defaults, merges recent", async () => {
    await upgradeThenUse();
    const v06Text = runV06({ recent: ["/old/x", "/new/b"] });
    const r = await loadSettled(dir);
    expect(r.notices).toEqual([]);
    // both backups, byte for byte; the first is never overwritten
    expect(readFileSync(join(dir, "settings.v1.json"), "utf8")).toBe(fixtureText);
    expect(readFileSync(join(dir, "settings.v1.2.json"), "utf8")).toBe(v06Text);
    expect(r.user.values()).toEqual({
      "kinetic.appearance.uiScale": v1.uiScale,
      "kinetic.layout.presets": v1.userPresets,
      "kinetic.output.runsKept": 42,
      [SHOW_OPTIONAL]: false,
      futureThing: { a: 1 },
    });
    expect(r.machine.values()["kinetic.editing.editorCommand"]).toBe(v1.editorCommand);
    expect(r.state.get()).toMatchObject({
      recent: ["/old/x", "/new/b", "/new/a"],
      lastProject: v1.lastProject,
      window: v1.window,
      layout: v1.layout,
      dismissedCompactHint: true,
    });
  });

  it("lets what the old app changed win, since it is the most recent", async () => {
    await upgradeThenUse();
    runV06({ uiScale: 1.5, lastProject: "/old/x", editorCommand: "code -g {file}" });
    const r = await loadSettled(dir);
    expect(r.user.values()["kinetic.appearance.uiScale"]).toBe(1.5);
    expect(r.user.values()["kinetic.output.runsKept"]).toBe(42);
    expect(r.machine.values()["kinetic.editing.editorCommand"]).toBe("code -g {file}");
    expect(r.state.get().lastProject).toBe("/old/x");
  });

  it("keeps the user's safe-zone toggle over v0.7's default (v0.7 writes it on every save)", async () => {
    await upgradeThenUse();
    expect(readJson("settings.json").values[SHOW_OPTIONAL]).toBe(false);
    // v0.7.0 is v0.6 plus this one default in its v1 file
    runV06({ safeZonesShowOptional: true });
    const r = await loadSettled(dir);
    expect(r.user.values()[SHOW_OPTIONAL]).toBe(false);
    expect(r.state.get()).not.toHaveProperty("safeZonesShowOptional");
    expect(readJson("state.json")).not.toHaveProperty("safeZonesShowOptional");
  });

  it("lets v0.7 turning the safe-zone toggle off win over the newer build's on", async () => {
    await upgradeThenUse();
    const r1 = await loadSettled(dir);
    await r1.user.set(SHOW_OPTIONAL, true);
    runV06({ safeZonesShowOptional: false });
    const r = await loadSettled(dir);
    expect(r.user.values()[SHOW_OPTIONAL]).toBe(false);
  });

  it("keeps unknown ids and extra fields of both, and the newer version", async () => {
    writeFileSync(
      join(dir, "settings.json.bad"),
      JSON.stringify({
        version: 3,
        profile: "p",
        values: { "acme.x.y": 1, "kinetic.output.runsKept": 7 },
      }),
    );
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ version: 1, oldThing: true }));
    await loadSettled(dir);
    expect(readJson("settings.json")).toEqual({
      version: 3,
      profile: "p",
      values: { "acme.x.y": 1, "kinetic.output.runsKept": 7, oldThing: true },
    });
  });

  it("restores the set-aside v2 file when v0.6 quit without writing (R1, probe P-d)", async () => {
    await upgradeThenUse();
    // v0.6 opens, sets the v2 file aside, and quits without a change: no settings.json at all
    const v2 = readFileSync(join(dir, "settings.json"));
    writeFileSync(join(dir, "settings.json.bad"), v2);
    rmSync(join(dir, "settings.json"));
    const r = await loadSettled(dir);
    expect(r.notices).toEqual([]);
    expect(r.user.values()["kinetic.output.runsKept"]).toBe(42);
    expect(r.user.values()["kinetic.appearance.uiScale"]).toBe(v1.uiScale);
    expect(readFileSync(join(dir, "settings.json")).equals(v2)).toBe(true);
    // the used set-aside is retired as a backup v0.6 can't overwrite and a restore won't reuse
    expect(readFileSync(join(dir, "settings.v2.json")).equals(v2)).toBe(true);
    expect(readdirSync(dir).filter((f) => f.startsWith("settings.json.bad"))).toEqual([]);
    // idempotent: a second start changes nothing
    const files = readdirSync(dir).sort();
    await loadSettled(dir);
    expect(readdirSync(dir).sort()).toEqual(files);
  });

  /** v0.6 opened and quit without writing: the v2 file set aside, no settings.json. */
  function runV06NoWrite(): Buffer {
    const v2 = readFileSync(join(dir, "settings.json"));
    writeFileSync(join(dir, "settings.json.bad"), v2);
    rmSync(join(dir, "settings.json"));
    return v2;
  }

  it("a reset after a restore stays a reset: deleting settings.json gives defaults (R7, S1)", async () => {
    await upgradeThenUse();
    runV06NoWrite();
    const r = await loadSettled(dir);
    await r.user.set("kinetic.output.runsKept", 7);
    rmSync(join(dir, "settings.json"));
    const again = await loadSettled(dir);
    expect(again.user.values()).toEqual({});
    expect(existsSync(join(dir, "settings.json"))).toBe(false);
  });

  it("an announced reset isn't undone by a later start (R7, S2)", async () => {
    await upgradeThenUse();
    runV06NoWrite();
    const r = await loadSettled(dir);
    await r.user.set("kinetic.output.runsKept", 7);
    // no backup to fall back on (that case: settings.test.ts), so this is a reset
    rmSync(join(dir, "settings.json.backup"));
    writeFileSync(join(dir, "settings.json"), "{ not json");
    const reset = await loadSettled(dir);
    expect(reset.notices).toEqual([
      expect.objectContaining({ key: "settings.notice.reset" }),
      CHOOSE,
    ]);
    expect(reset.user.values()).toEqual(UNSET);
    // a session that writes no user setting, then a restart
    const next = await loadSettled(dir);
    expect(next.notices).toEqual([CHOOSE]);
    expect(next.user.values()).toEqual(UNSET);
  });

  it("retires the set-aside a re-upgrade used, and never overwrites a retired one", async () => {
    await upgradeThenUse();
    const first = readFileSync(join(dir, "settings.json"));
    runV06({});
    await loadSettled(dir);
    expect(readFileSync(join(dir, "settings.v2.json")).equals(first)).toBe(true);
    const r = await loadSettled(dir);
    await r.user.set("kinetic.output.runsKept", 9);
    const second = readFileSync(join(dir, "settings.json"));
    runV06({});
    await loadSettled(dir);
    expect(readFileSync(join(dir, "settings.v2.json")).equals(first)).toBe(true);
    expect(readFileSync(join(dir, "settings.v2.2.json")).equals(second)).toBe(true);
    expect(readdirSync(dir).filter((f) => f.startsWith("settings.json.bad"))).toEqual([]);
  });

  const epermOnRetire = {
    rename: async (from: string, to: string) => {
      if (to.includes("settings.v2")) throw Object.assign(new Error("busy"), { code: "EPERM" });
      await realRename(from, to);
    },
  };

  it("a cleanup that fails never fails the start; the next start finishes it (R8, F1)", async () => {
    await upgradeThenUse();
    runV06NoWrite();
    const log = vi.fn();
    const r = await loadSettled(dir, epermOnRetire, log);
    expect(r.notices).toEqual([]);
    expect(log).toHaveBeenCalledWith("Could not retire a set-aside settings file", {
      file: "settings.json.bad",
      error: expect.stringContaining("busy"),
    });
    expect(r.user.values()["kinetic.output.runsKept"]).toBe(42);
    await r.user.set("kinetic.output.runsKept", 43);
    expect(readJson("settings.json").values["kinetic.output.runsKept"]).toBe(43);
    expect(existsSync(join(dir, "settings.json.bad"))).toBe(true);
    await loadSettled(dir);
    expect(existsSync(join(dir, "settings.json.bad"))).toBe(false);
    expect(existsSync(join(dir, "settings.v2.json"))).toBe(true);
  });

  it("after a migration whose cleanup failed, memory matches the disk (R8, F2)", async () => {
    await upgradeThenUse();
    runV06({ uiScale: 1.5 });
    const r = await loadSettled(dir, epermOnRetire);
    expect(r.notices).toEqual([]);
    expect(r.user.values()["kinetic.appearance.uiScale"]).toBe(1.5);
    expect(readJson("settings.json").values["kinetic.appearance.uiScale"]).toBe(1.5);
  });

  it("a folder at the backup name is skipped, never making starts memory-only (R8, F3)", async () => {
    await upgradeThenUse();
    const v2 = runV06NoWrite();
    mkdirSync(join(dir, "settings.v2.json"));
    const r = await loadSettled(dir);
    expect(r.notices).toEqual([]);
    await r.user.set("kinetic.output.runsKept", 44);
    expect(readJson("settings.json").values["kinetic.output.runsKept"]).toBe(44);
    expect(readFileSync(join(dir, "settings.v2.2.json")).equals(v2)).toBe(true);
  });

  it("a session that can't write merges the same way, in memory (R4, probe P-k)", async () => {
    await upgradeThenUse();
    runV06({ recent: ["/old/x"] });
    const r = await loadSettled(dir, {
      rename: async () => {
        throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      },
    });
    expect(r.notices).toEqual([{ key: "settings.notice.notUpdated", reason: "the disk is full" }]);
    expect(r.user.values()["kinetic.output.runsKept"]).toBe(42);
    expect(r.user.values()["kinetic.appearance.uiScale"]).toBe(v1.uiScale);
    expect(r.machine.values()["kinetic.editing.editorCommand"]).toBe(v1.editorCommand);
    expect(r.state.get().recent).toEqual(["/old/x", "/new/a", "/new/b"]);
  });

  it("caps merged recent projects at the shared limit (M21)", async () => {
    await upgradeThenUse();
    const many = (p: string) =>
      Array.from({ length: Math.floor(MAX_RECENT / 2) + 1 }, (_, i) => `/${p}/${i}`);
    const { store } = await StateStore.load(dir);
    await store.update({ recent: many("new") });
    runV06({ recent: many("old") });
    await loadSettled(dir);
    expect(readJson("state.json").recent).toEqual(
      [...many("old"), ...many("new")].slice(0, MAX_RECENT),
    );
  });

  it("a v1 value that only looks like a default in part still wins (M26)", async () => {
    await upgradeThenUse();
    runV06({ window: {} });
    await loadSettled(dir);
    expect(readJson("state.json").window).toEqual({});
  });

  it("is idempotent, and a crash retry writes no second backup", async () => {
    await upgradeThenUse();
    runV06({});
    await loadSettled(dir);
    const files = readdirSync(dir).sort();
    const settings = readFileSync(join(dir, "settings.json"), "utf8");
    const state = readFileSync(join(dir, "state.json"), "utf8");
    expect(await runMigrationIfNeeded(dir)).toBe("none");
    await loadSettled(dir);
    expect(readdirSync(dir).sort()).toEqual(files);
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(settings);
    expect(readFileSync(join(dir, "state.json"), "utf8")).toBe(state);
    expect(files.filter((f) => f.startsWith("settings.v1"))).toEqual([
      "settings.v1.2.json",
      "settings.v1.json",
    ]);
  });
});

describe("the safe-zone toggle moves from state.json to its setting (Task 18)", () => {
  const STATE = {
    version: 1,
    window: { width: 900, height: 700, maximized: false },
    recent: ["/a"],
    dismissedCompactHint: true,
    safeZonesShowOptional: false,
    newerThing: { b: 2 },
  };
  const user = (values: Record<string, unknown>) =>
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values, extra: "kept" }),
    );

  it("a state file's value becomes the user setting and leaves state; a second load changes nothing", async () => {
    writeFileSync(join(dir, "state.json"), JSON.stringify(STATE));
    user({ [UI_SCALE_ID]: 1.5 });
    const r = await loadSettled(dir);
    expect(r.notices).toEqual([]);
    expect(r.user.values()).toEqual({ [UI_SCALE_ID]: 1.5, [SHOW_OPTIONAL]: false });
    expect(r.state.get()).not.toHaveProperty("safeZonesShowOptional");
    const { safeZonesShowOptional: _moved, ...rest } = STATE;
    expect(readJson("state.json")).toEqual(rest);
    expect(readJson("settings.json")).toEqual({
      version: 2,
      values: { [UI_SCALE_ID]: 1.5, [SHOW_OPTIONAL]: false },
      extra: "kept",
    });
    const settings = readFileSync(join(dir, "settings.json"), "utf8");
    const state = readFileSync(join(dir, "state.json"), "utf8");
    const files = readdirSync(dir).sort();
    const again = await loadSettled(dir);
    expect(again.user.values()[SHOW_OPTIONAL]).toBe(false);
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(settings);
    expect(readFileSync(join(dir, "state.json"), "utf8")).toBe(state);
    expect(readdirSync(dir).sort()).toEqual(files);
  });

  it("with no settings.json yet, makes one holding only the setting", async () => {
    writeFileSync(join(dir, "state.json"), JSON.stringify(STATE));
    const r = await loadSettled(dir);
    expect(r.notices).toEqual([]);
    expect(readJson("settings.json")).toEqual({ version: 2, values: { [SHOW_OPTIONAL]: false } });
    expect(readJson("state.json")).not.toHaveProperty("safeZonesShowOptional");
  });

  it("a state value that is only the old default never overwrites the setting", async () => {
    writeFileSync(
      join(dir, "state.json"),
      JSON.stringify({ ...STATE, safeZonesShowOptional: true }),
    );
    user({ [SHOW_OPTIONAL]: false });
    const r = await loadSettled(dir);
    expect(r.user.values()[SHOW_OPTIONAL]).toBe(false);
    expect(readJson("state.json")).not.toHaveProperty("safeZonesShowOptional");
  });

  it("once settings.json holds the setting, a state value left by a failed move never overwrites it", async () => {
    writeFileSync(join(dir, "state.json"), JSON.stringify(STATE));
    user({});
    // the settings write lands, the state write fails: state keeps its old false
    const stateFails = {
      rename: async (from: string, to: string) => {
        if (/[\\/]state\.json$/.test(to)) throw new Error("busy");
        await realRename(from, to);
      },
    };
    const r = await loadSettled(dir, stateFails);
    expect(r.user.values()[SHOW_OPTIONAL]).toBe(false);
    expect(readJson("state.json").safeZonesShowOptional).toBe(false);
    // the user turns it on; the next start finishes the move without undoing that
    await r.user.set(SHOW_OPTIONAL, true);
    const again = await loadSettled(dir);
    expect(again.user.values()[SHOW_OPTIONAL]).toBe(true);
    expect(readJson("state.json")).not.toHaveProperty("safeZonesShowOptional");
  });

  it("moves only a boolean: anything else leaves state quietly and the setting keeps its default", async () => {
    writeFileSync(
      join(dir, "state.json"),
      JSON.stringify({ ...STATE, safeZonesShowOptional: "no" }),
    );
    user({});
    const r = await loadSettled(dir);
    expect(r.notices).toEqual([]);
    expect(r.badIds).toEqual([]);
    expect(r.user.values()).toEqual({});
    expect(readJson("state.json")).not.toHaveProperty("safeZonesShowOptional");
  });

  it("a broken settings.json is left to the loader: the state value waits for the next start", async () => {
    writeFileSync(join(dir, "state.json"), JSON.stringify(STATE));
    writeFileSync(join(dir, "settings.json"), "{ not json");
    const r = await loadSettled(dir);
    expect(r.notices).toEqual([expect.objectContaining({ key: "settings.notice.reset" }), CHOOSE]);
    expect(readJson("state.json").safeZonesShowOptional).toBe(false);
    // the next start finds a fresh settings.json and moves it
    const again = await loadSettled(dir);
    expect(again.user.values()[SHOW_OPTIONAL]).toBe(false);
    expect(readJson("state.json")).not.toHaveProperty("safeZonesShowOptional");
  });

  it("a write that fails never stops the start; the next start moves it", async () => {
    writeFileSync(join(dir, "state.json"), JSON.stringify(STATE));
    user({});
    const failing = {
      rename: async (from: string, to: string) => {
        if (/[\\/]settings\.json$/.test(to)) throw new Error("disk full");
        await realRename(from, to);
      },
    };
    const r = await loadSettled(dir, failing);
    expect(r.user.values()).toEqual({});
    expect(readJson("state.json").safeZonesShowOptional).toBe(false);
    const again = await loadSettled(dir);
    expect(again.user.values()[SHOW_OPTIONAL]).toBe(false);
    expect(readJson("state.json")).not.toHaveProperty("safeZonesShowOptional");
  });
});

describe("every reader of the migration is BOM-safe and never writes over a file it couldn't use (C1, I1)", () => {
  const BOM = "﻿";
  const asRoot = typeof process.getuid === "function" && process.getuid() === 0;

  it("a BOM'd v1 file migrates (it is not reset as corrupt), its backup byte for byte", async () => {
    writeFileSync(join(dir, "settings.json"), BOM + fixtureText);
    const r = await loadSettled(dir);
    expect(r.notices).toEqual([]);
    expect(r.machine.values()["kinetic.editing.editorCommand"]).toBe(v1.editorCommand);
    expect(r.user.values()[UI_SCALE_ID]).toBe(v1.uiScale);
    expect(readFileSync(join(dir, "settings.v1.json"), "utf8")).toBe(BOM + fixtureText);
  });

  it("a BOM'd machine.json a crashed run left keeps its values under the migrated ones", async () => {
    writeFileSync(
      join(dir, "machine.json"),
      `${BOM}{ "version": 2, "values": { "acme.paths.cache": "/c" } }`,
    );
    writeFileSync(join(dir, "settings.json"), fixtureText);
    await runMigrationIfNeeded(dir);
    expect(readJson("machine.json").values).toEqual({
      "acme.paths.cache": "/c",
      "kinetic.editing.editorCommand": v1.editorCommand,
    });
  });

  it("a corrupt state.json is set aside before the migrated state is written over it", async () => {
    writeFileSync(join(dir, "state.json"), "{ nope");
    writeFileSync(join(dir, "settings.json"), fixtureText);
    await runMigrationIfNeeded(dir);
    expect(readFileSync(join(dir, "state.json.corrupt"), "utf8")).toBe("{ nope");
    expect(readJson("state.json").recent).toEqual(v1.recent);
  });

  it("a corrupt file the migration merges into starts from its backup instead (M3)", async () => {
    writeFileSync(join(dir, "machine.json"), "[1,");
    writeFileSync(
      join(dir, "machine.json.backup"),
      JSON.stringify({ version: 2, values: { "acme.tool.path": "/opt/acme" } }),
    );
    writeFileSync(join(dir, "settings.json"), fixtureText);
    await runMigrationIfNeeded(dir);
    expect(readFileSync(join(dir, "machine.json.corrupt"), "utf8")).toBe("[1,");
    expect(readJson("machine.json").values).toEqual({
      "acme.tool.path": "/opt/acme",
      "kinetic.editing.editorCommand": v1.editorCommand,
    });
  });

  it("a corrupt machine.json is set aside too; a second corrupt one never overwrites the first copy", async () => {
    writeFileSync(join(dir, "machine.json.corrupt"), "older");
    writeFileSync(join(dir, "machine.json"), "[1,");
    writeFileSync(join(dir, "settings.json"), fixtureText);
    await runMigrationIfNeeded(dir);
    expect(readFileSync(join(dir, "machine.json.corrupt"), "utf8")).toBe("older");
    expect(readFileSync(join(dir, "machine.json.corrupt.2"), "utf8")).toBe("[1,");
    expect(readJson("machine.json").values).toEqual({
      "kinetic.editing.editorCommand": v1.editorCommand,
    });
  });

  it.skipIf(process.platform === "win32" || asRoot)(
    "an unreadable machine.json (EACCES) is never written: the migration stops, the session runs in memory",
    async () => {
      writeFileSync(join(dir, "machine.json"), '{ "version": 2, "values": { "a.b.c": 1 } }');
      chmodSync(join(dir, "machine.json"), 0o000);
      writeFileSync(join(dir, "settings.json"), fixtureText);
      try {
        await expect(runMigrationIfNeeded(dir)).rejects.toThrow();
        const r = await loadSettled(dir);
        expect(r.notices.map((n) => n.key)).toEqual(["settings.notice.notUpdated"]);
        expect(r.machine.values()["kinetic.editing.editorCommand"]).toBe(v1.editorCommand);
        expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(fixtureText);
      } finally {
        chmodSync(join(dir, "machine.json"), 0o600);
      }
      expect(readJson("machine.json")).toEqual({ version: 2, values: { "a.b.c": 1 } });
    },
  );

  it("a BOM'd v2 file an old build set aside is restored, then retired", async () => {
    const v2 = `${BOM}{ "version": 2, "values": { "kinetic.output.runsKept": 42 } }`;
    writeFileSync(join(dir, "settings.json.bad"), v2);
    const r = await loadSettled(dir);
    expect(r.user.values()["kinetic.output.runsKept"]).toBe(42);
    expect(readFileSync(join(dir, "settings.v2.json"), "utf8")).toBe(v2);
    expect(existsSync(join(dir, "settings.json.bad"))).toBe(false);
  });

  it("a BOM'd set-aside v2 file is the base of a re-upgrade", async () => {
    writeFileSync(
      join(dir, "settings.json.bad"),
      `${BOM}{ "version": 2, "values": { "kinetic.output.runsKept": 42 } }`,
    );
    writeFileSync(join(dir, "settings.json"), fixtureText);
    await runMigrationIfNeeded(dir);
    expect(readJson("settings.json").values["kinetic.output.runsKept"]).toBe(42);
  });
});

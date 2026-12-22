/**
 * The settings and state bridge calls (plan Task 6), main side: the handlers `ipc.ts` registers,
 * called with a fake event as the UI window would send it.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";
import { STANDARD_ITEMS } from "../../src/shared/system-menu.js";

type Handler = (e: unknown, ...args: unknown[]) => unknown;
const handlers = new Map<string, Handler>();
/** The caller's window, for the calls that act on it. */
let win: { close(): void; destroy(): void } | undefined;

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => handlers.set(channel, fn),
    removeHandler: (channel: string) => handlers.delete(channel),
    on: () => {},
    removeAllListeners: () => {},
  },
  BrowserWindow: { fromWebContents: () => win },
  clipboard: { writeText: () => {} },
  dialog: {},
  shell: {},
}));

const { registerBridgeHandlers } = await import("../../src/main/ipc.js");
const {
  MAX_CORE_VALUE_BYTES,
  MAX_ID_LENGTH,
  MAX_STATE_PATCH_BYTES,
  SettingsService,
  SettingsStores,
} = await import("../../src/main/settings.js");

let dir: string;
let sent: unknown[][];
let dispose: () => void;
let service: InstanceType<typeof SettingsService>;
const mainFrame = {};
const wc = {
  mainFrame,
  isDestroyed: () => false,
  send: (...args: unknown[]) => sent.push(args),
  setZoomFactor: vi.fn(),
};
/** An event from the UI window's main frame; `other` is any other page. */
const ui = { sender: wc, senderFrame: mainFrame };
const other = { sender: { ...wc }, senderFrame: {} };
const call = (channel: string, e: unknown, ...args: unknown[]) => {
  const h = handlers.get(channel);
  if (!h) throw new Error(`no handler ${channel}`);
  return Promise.resolve().then(() => h(e, ...args));
};
const readJson = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));
const changes = () => sent.filter((m) => m[0] === "settings:changed");

/** Chooses the picker's file and imports it: the plan, then its apply. */
async function importFile() {
  const plan = (await call("settings:importPlan", ui)) as { token: string };
  return await call("settings:importApply", ui, plan.token);
}

async function start(
  notices: Parameters<typeof registerBridgeHandlers>[0]["settingsNotices"],
  io: Parameters<typeof SettingsStores.load>[1] = {},
  extra: Partial<Parameters<typeof registerBridgeHandlers>[0]> = {},
) {
  service = new SettingsService(await SettingsStores.load(dir, io));
  const h = registerBridgeHandlers({
    ...extra,
    settings: service,
    settingsNotices: notices,
    getWindow: () => ({ isDestroyed: () => false, webContents: wc }) as never,
  });
  dispose = () => h.dispose();
  return h;
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-settings-ipc-"));
  sent = [];
  handlers.clear();
  win = undefined;
});
afterEach(async () => {
  dispose();
  await whenBackupsWritten();
  rmSync(dir, { recursive: true, force: true });
});

describe("recent project folders", () => {
  it("keeps an unavailable folder and an existing folder without a project on failed opens", async () => {
    await start([]);
    const gone = join(dir, "gone");
    const recent = [gone, dir];
    await service.state.update({ recent });
    expect(await call("project:missingRecents", ui)).toEqual([gone]);
    expect(await call("project:open", ui, gone)).toMatchObject({ ok: false, cause: "missing" });
    expect(await call("project:open", ui, dir, gone)).toMatchObject({
      ok: false,
      cause: "noProjectJson",
    });
    expect(service.state.get().recent).toEqual(recent);
    mkdirSync(gone);
    expect(await call("project:missingRecents", ui)).toEqual([]);
  });

  it.each(["EACCES", "EIO", "ENODEV", "ESTALE", "ENOTCONN"])(
    "%s does not mark a folder missing",
    async (code) => {
      const { REAL_IO } = await import("../../src/main/atomic-file.js");
      const denied = Object.assign(new Error("denied"), { code, path: dir });
      await start(
        [],
        {},
        {
          io: {
            ...REAL_IO,
            realpath: async () => {
              throw denied;
            },
          },
        },
      );
      await service.state.update({ recent: [dir] });
      expect(await call("project:missingRecents", ui)).toEqual([]);
      expect(await call("project:open", ui, dir)).toMatchObject({ ok: false, cause: "unreadable" });
    },
  );

  it("forgetting the last shortcut after a crash also stops automatic reopening", async () => {
    await start([]);
    await service.state.update({ recent: [dir], lastProject: dir });
    await call("project:removeRecent", ui, dir);
    expect(readJson("state.json")).not.toHaveProperty("lastProject");
    expect(service.state.get().recent).toEqual([]);
  });

  it("two quick removals forget only those shortcuts and preserve project files", async () => {
    await start([]);
    const a = join(dir, "a");
    const b = join(dir, "b");
    mkdirSync(a);
    writeFileSync(join(a, "project.json"), "unchanged");
    await service.state.update({ recent: [a, b, dir], lastProject: dir });
    await Promise.all([a, b].map((path) => call("project:removeRecent", ui, path)));
    expect(readJson("state.json")).toMatchObject({ recent: [dir], lastProject: dir });
    expect(readFileSync(join(a, "project.json"), "utf8")).toBe("unchanged");
  });

  it("refuses malformed requests and other frames", async () => {
    await start([]);
    await service.state.update({ recent: [dir] });
    await expect(call("project:removeRecent", ui, {})).rejects.toThrow(/folder/);
    await expect(call("project:open", ui, dir, {})).rejects.toThrow(/folder/);
    await expect(call("project:removeRecent", other, dir)).rejects.toThrow(/Kinetic window/);
    await expect(call("project:missingRecents", other)).rejects.toThrow(/Kinetic window/);
    await expect(call("project:open", other, dir, dir)).rejects.toThrow(/Kinetic window/);
    expect(service.state.get().recent).toEqual([dir]);
  });
});

describe("settings:set", () => {
  it("stores uiScale 1.5 in user scope", async () => {
    await start([]);
    await call("settings:set", ui, "user", "kinetic.appearance.uiScale", 1.5);
    expect(readJson("settings.json").values["kinetic.appearance.uiScale"]).toBe(1.5);
    expect(await call("settings:all", ui)).toEqual({
      user: { "kinetic.appearance.uiScale": 1.5 },
      machine: {},
    });
  });

  it("settings:reset puts the Show Time Ruler setting back to off (#178)", async () => {
    await start([]);
    const id = "kinetic.preview.scrubBar.show";
    await call("settings:set", ui, "user", id, true);
    expect(readJson("settings.json").values[id]).toBe(true);
    await call("settings:reset", ui, "user", id);
    expect(readJson("settings.json").values).toEqual({});
  });

  it("settings:set and settings:reset resolve only once the file is on disk", async () => {
    const { rename } = await import("node:fs/promises");
    const id = "kinetic.appearance.uiScale";
    let hold: () => Promise<void>;
    await start([], {
      rename: async (from, to) => {
        if (to.endsWith("settings.json")) await hold();
        await rename(from, to);
      },
    });
    async function checkWrite(channel: string, ...args: unknown[]) {
      const reached = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      hold = () => {
        reached.resolve();
        return release.promise;
      };
      const write = call(channel, ui, "user", id, ...args);
      try {
        const first = await Promise.race([
          reached.promise.then(() => "rename"),
          write.then(() => "resolved"),
        ]);
        expect(first).toBe("rename");
      } finally {
        release.resolve();
        await write;
      }
    }
    await checkWrite("settings:set", 1.5);
    expect(readJson("settings.json").values[id]).toBe(1.5);
    await checkWrite("settings:reset");
    expect(readJson("settings.json").values).toEqual({});
  });

  it("refuses a core setting in the wrong scope", async () => {
    await start([]);
    await expect(
      call("settings:set", ui, "machine", "kinetic.appearance.uiScale", 1.5),
    ).rejects.toThrow("user setting");
    await expect(call("settings:set", ui, "project", "acme.a.b", 1)).rejects.toThrow("scope");
  });

  it("refuses a kinetic id that isn't core, and an id that isn't <owner>.<section>.<name>", async () => {
    await start([]);
    await expect(call("settings:set", ui, "user", "kinetic.nope.x", 1)).rejects.toThrow(
      "no Kinetic setting",
    );
    await expect(call("settings:set", ui, "user", "futureThing", 1)).rejects.toThrow(
      "<owner>.<section>.<name>",
    );
    await expect(call("settings:set", ui, "user", 42, 1)).rejects.toThrow();
  });

  it("refuses an extension value over 64 KiB, or one that isn't plain JSON", async () => {
    await start([]);
    await expect(
      call("settings:set", ui, "user", "acme.a.b", "x".repeat(70 * 1024)),
    ).rejects.toThrow("64 KiB");
    await expect(call("settings:set", ui, "user", "acme.a.b", Number.NaN)).rejects.toThrow(
      "plain JSON",
    );
    await expect(call("settings:set", ui, "user", "acme.a.b", undefined)).rejects.toThrow(
      "plain JSON",
    );
    await call("settings:set", ui, "user", "acme.a.b", { on: true, list: [1, "two"] });
    expect(readJson("settings.json").values["acme.a.b"]).toEqual({ on: true, list: [1, "two"] });
  });

  it("refuses an editor command without {file}, with the check's strings key", async () => {
    await start([]);
    await expect(
      call("settings:set", ui, "machine", "kinetic.editing.editorCommand", "code"),
    ).rejects.toThrow("settings.editing.editorCommand.fileMissing");
    await call("settings:set", ui, "machine", "kinetic.editing.editorCommand", "kate {file}");
    expect(readJson("machine.json").values).toEqual({
      "kinetic.editing.editorCommand": "kate {file}",
    });
  });

  it("refuses a value its kind refuses, and stores nothing", async () => {
    await start([]);
    await expect(
      call("settings:set", ui, "user", "kinetic.appearance.uiScale", 3),
    ).rejects.toThrow();
    expect(service.all().user).toEqual({});
    expect(changes()).toEqual([]);
  });

  it("is only for the UI window", async () => {
    await start([]);
    await expect(
      call("settings:set", other, "user", "kinetic.appearance.uiScale", 1.5),
    ).rejects.toThrow("only available to the Kinetic window");
    await expect(
      call("settings:reset", other, "user", "kinetic.appearance.uiScale"),
    ).rejects.toThrow("only available to the Kinetic window");
    await expect(call("state:update", other, { recent: [] })).rejects.toThrow(
      "only available to the Kinetic window",
    );
  });

  it("keeps bare v1 keys and unknown ids when another id is set", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { futureThing: { a: 1 }, "acme.x.y": 2 } }),
    );
    await start([]);
    await call("settings:set", ui, "user", "kinetic.output.runsKept", 3);
    expect(readJson("settings.json").values).toEqual({
      futureThing: { a: 1 },
      "acme.x.y": 2,
      "kinetic.output.runsKept": 3,
    });
  });
});

describe("settings:changed", () => {
  it("fires once per accepted set or reset, and never for a refused one", async () => {
    await start([]);
    await call("settings:set", ui, "user", "kinetic.appearance.uiScale", 1.5);
    await expect(
      call("settings:set", ui, "user", "kinetic.appearance.uiScale", 9),
    ).rejects.toThrow();
    await call("settings:reset", ui, "user", "kinetic.appearance.uiScale");
    expect(changes()).toEqual([
      ["settings:changed", "user", "kinetic.appearance.uiScale"],
      ["settings:changed", "user", "kinetic.appearance.uiScale"],
    ]);
    expect(readJson("settings.json").values).toEqual({});
  });
});

describe("state:get and state:update", () => {
  it("reads and writes state.json", async () => {
    await start([]);
    await call("state:update", ui, { recent: ["/a"], dismissedCompactHint: true });
    expect(readJson("state.json")).toMatchObject({ recent: ["/a"], dismissedCompactHint: true });
    expect(await call("state:get", ui)).toMatchObject({ recent: ["/a"] });
  });

  it("refuses an unknown field, the version and a bad value", async () => {
    await start([]);
    await expect(call("state:update", ui, { uiScale: 1.5 })).rejects.toThrow("unknown field");
    await expect(call("state:update", ui, { version: 9 })).rejects.toThrow("unknown field");
    const updateChecks = { nextAt: 1, retryAt: 1 };
    await expect(call("state:update", ui, { updateChecks })).rejects.toThrow("unknown field");
    // paths that main writes to, or cleans up at
    for (const patch of [{ exporting: { out: "/x", pid: 1 } }, { exportPlaces: [] }])
      await expect(call("state:update", ui, patch)).rejects.toThrow("unknown field");
    await expect(call("state:update", ui, { recent: "x" })).rejects.toThrow();
    await expect(call("state:update", ui, null)).rejects.toThrow("expects an object");
  });
});

describe("a value nested so deep its file wouldn't load again (#263 review)", () => {
  /** An array nested `n` levels. */
  const nested = (n: number) => JSON.parse(`${"[".repeat(n)}${"]".repeat(n)}`) as unknown;

  it("is refused, and the files read back with every other value intact", async () => {
    await start([]);
    await call("settings:set", ui, "user", "kinetic.appearance.uiScale", 1.5);
    await call("state:update", ui, { recent: ["/a"] });
    await expect(call("settings:set", ui, "user", "acme.a.deep", nested(1010))).rejects.toThrow(
      /nested too deep/,
    );
    await expect(call("state:update", ui, { layout: nested(1010) })).rejects.toThrow(
      /nested too deep/,
    );
    // the deepest allowed still loads: a value sits two levels into its file (values.<id>, and
    // set.<field> in a pending file), so 998 levels under it reach the 1000 a file may hold
    await expect(call("state:update", ui, { layout: nested(999) })).rejects.toThrow(/too deep/);
    await call("settings:set", ui, "user", "acme.a.deepest", nested(998));
    await call("state:update", ui, { layout: nested(998) });
    await whenBackupsWritten();
    const stores = await SettingsStores.load(dir);
    expect(stores.user.values()).toMatchObject({
      "kinetic.appearance.uiScale": 1.5,
      "acme.a.deepest": nested(998),
    });
    expect(stores.state.get()).toMatchObject({ recent: ["/a"], layout: nested(998) });
  });
});

describe("settings:notice", () => {
  it("hands out each notice once, as a key, then null", async () => {
    const reset = {
      key: "settings.notice.reset",
      file: "settings.json",
      kept: "settings.json.corrupt",
    } as const;
    const h = await start([reset, { key: "settings.notice.badValues", count: 2 }]);
    h.queueNotice(reset); // already waiting: not twice
    h.queueNotice({ key: "app.notice.restarted" });
    expect(await call("settings:notice", ui)).toEqual(reset);
    expect(await call("settings:notice", ui)).toEqual({
      key: "settings.notice.badValues",
      count: 2,
    });
    expect(await call("settings:notice", ui)).toEqual({ key: "app.notice.restarted" });
    expect(await call("settings:notice", ui)).toBeNull();
  });
});

describe("window:setZoom", () => {
  it("takes the interface size setting's range", async () => {
    await start([]);
    await call("window:setZoom", ui, 1.25);
    expect(wc.setZoomFactor).toHaveBeenCalledWith(1.25);
    await expect(call("window:setZoom", ui, 2.5)).rejects.toThrow("0.8 to 2");
    await expect(call("window:setZoom", ui, "1")).rejects.toThrow("0.8 to 2");
  });
});

it("window:close closes the window as its X does, for the app's own page only", async () => {
  await start([]);
  win = { close: vi.fn(), destroy: vi.fn() };
  await expect(call("window:close", other)).rejects.toThrow();
  expect(win.close).not.toHaveBeenCalled();
  await call("window:close", ui);
  expect(win.close).toHaveBeenCalledOnce();
  // it would skip the close event, and so the quit
  expect(win.destroy).not.toHaveBeenCalled();
});

describe("every write is plain JSON within its cap (review M1)", () => {
  const PRESETS = "kinetic.layout.presets";
  const preset = (layout: unknown) => [{ name: "A", layout }];

  it.each([
    ["undefined", { a: undefined }],
    ["NaN", { a: Number.NaN }],
    ["a Date", { at: new Date(0) }],
    ["a BigInt", { n: BigInt(1) }],
  ])(
    "refuses %s inside a core value, storing nothing and using up no save-failed notice",
    async (_, layout) => {
      await start([]);
      const failed = vi.fn();
      service.onSaveFailed = failed;
      await expect(call("settings:set", ui, "user", PRESETS, preset(layout))).rejects.toThrow(
        "plain JSON",
      );
      expect(service.all().user).toEqual({});
      expect(changes()).toEqual([]);
      expect(failed).not.toHaveBeenCalled();
    },
  );

  it("refuses a core value over its cap", async () => {
    await start([]);
    const big = preset({ blob: "x".repeat(MAX_CORE_VALUE_BYTES) });
    await expect(call("settings:set", ui, "user", PRESETS, big)).rejects.toThrow("KiB");
    expect(service.all().user).toEqual({});
  });

  it("refuses an id longer than the cap", async () => {
    await start([]);
    const id = `acme.a.${"b".repeat(MAX_ID_LENGTH)}`;
    await expect(call("settings:set", ui, "user", id, 1)).rejects.toThrow("too long");
    await expect(call("settings:reset", ui, "user", id)).rejects.toThrow("too long");
  });

  it("refuses a state patch over its cap, or one that isn't plain JSON", async () => {
    await start([]);
    await expect(
      call("state:update", ui, { layout: { blob: "x".repeat(MAX_STATE_PATCH_BYTES) } }),
    ).rejects.toThrow("KiB");
    await expect(call("state:update", ui, { layout: { at: new Date(0) } })).rejects.toThrow(
      "plain JSON",
    );
    await expect(call("state:update", ui, { layout: { n: BigInt(1) } })).rejects.toThrow(
      "plain JSON",
    );
    expect(service.state.get().layout).toBeUndefined();
  });
});

describe("bridge promises, pinned (review M6)", () => {
  it("stores a __proto__ key in a value as data, and pollutes nothing", async () => {
    await start([]);
    const value = JSON.parse('{"__proto__": {"polluted": true}, "ok": 1}');
    await call("settings:set", ui, "user", "acme.a.b", value);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const stored = (await call("settings:all", ui)) as { user: Record<string, unknown> };
    expect(Object.hasOwn(stored.user["acme.a.b"] as object, "__proto__")).toBe(true);
    expect(readJson("settings.json").values["acme.a.b"]).toEqual(value);
  });

  it("refuses __proto__ and constructor as an id or a state field", async () => {
    await start([]);
    for (const id of ["__proto__", "constructor", "acme.__proto__.x"])
      await expect(call("settings:set", ui, "user", id, 1)).rejects.toThrow();
    for (const key of ["__proto__", "constructor", "toString"])
      await expect(
        call("state:update", ui, JSON.parse(`{"${key}": {"recent": ["/x"]}}`)),
      ).rejects.toThrow("unknown field");
    expect(({} as Record<string, unknown>).recent).toBeUndefined();
    expect(service.state.get().recent).toEqual([]);
  });

  it("refuses a subframe of the UI window", async () => {
    await start([]);
    const subframe = { sender: wc, senderFrame: {} };
    await expect(
      call("settings:set", subframe, "user", "kinetic.appearance.uiScale", 1.5),
    ).rejects.toThrow("only available to the Kinetic window");
    await expect(call("state:update", subframe, { recent: [] })).rejects.toThrow(
      "only available to the Kinetic window",
    );
  });

  it("refuses to reset a bare v1 key, and keeps it", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 2, values: { futureThing: { a: 1 } } }),
    );
    await start([]);
    await expect(call("settings:reset", ui, "user", "futureThing")).rejects.toThrow(
      "<owner>.<section>.<name>",
    );
    expect(service.all().user).toEqual({ futureThing: { a: 1 } });
  });

  it("a failed save over IPC rejects, stores nothing and announces nothing", async () => {
    const rename = vi.fn().mockRejectedValue(new Error("disk full"));
    await start([], { rename });
    await expect(
      call("settings:set", ui, "user", "kinetic.appearance.uiScale", 1.5),
    ).rejects.toThrow("disk full");
    expect(await call("settings:all", ui)).toEqual({ user: {}, machine: {} });
    expect(changes()).toEqual([]);
  });
});

describe("the language setting and the locale files (plan Task 8)", () => {
  const LANGUAGE = "kinetic.appearance.language";
  const FIXTURES = join(__dirname, "../fixtures/locales");

  async function startWithLocales(stored: Record<string, unknown> = {}) {
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ version: 2, values: stored }));
    const { coreSettings } = await import("../../src/shared/settings/core.js");
    const { listLocales } = await import("../../src/main/locales.js");
    const loaded = await SettingsStores.load(
      dir,
      {},
      () => {},
      coreSettings(await listLocales(FIXTURES)),
    );
    service = new SettingsService(loaded);
    const h = registerBridgeHandlers({
      settings: service,
      localesDir: FIXTURES,
      getWindow: () => ({ isDestroyed: () => false, webContents: wc }) as never,
    });
    dispose = () => h.dispose();
    return loaded;
  }

  it("lists and loads the locale files", async () => {
    await startWithLocales();
    expect(await call("strings:locales", ui)).toEqual(["en", "xx"]);
    const table = (await call("strings:load", ui, "xx")) as Record<string, string>;
    expect(table["settings.section.appearance"]).toBe("Xx Àppéàràncé");
    expect(await call("strings:load", ui, "../locales/xx")).toBeNull();
    expect(await call("strings:load", ui, 42)).toBeNull();
    expect(await call("strings:load", ui, "zz")).toBeNull();
  });

  it("accepts a language this build has a file for, and refuses one it hasn't", async () => {
    await startWithLocales();
    await call("settings:set", ui, "user", LANGUAGE, "xx");
    expect(readJson("settings.json").values[LANGUAGE]).toBe("xx");
    await expect(call("settings:set", ui, "user", LANGUAGE, "zz")).rejects.toThrow();
  });

  it("a stored language with a file is not a bad value", async () => {
    const loaded = await startWithLocales({ [LANGUAGE]: "xx" });
    expect(loaded.badIds).toEqual([]);
    expect(loaded.notices).toEqual([]);
  });

  it("a stored language whose file is gone is the page's own notice, not a bad value", async () => {
    const loaded = await startWithLocales({ [LANGUAGE]: "zz" });
    expect(loaded.badIds).toEqual([]);
    expect(loaded.notices).toEqual([]);
    // kept as stored
    expect(service.all().user[LANGUAGE]).toBe("zz");
  });

  it("a stored language that is no language code is a bad value", async () => {
    const loaded = await startWithLocales({ [LANGUAGE]: 42 });
    expect(loaded.badIds).toEqual([LANGUAGE]);
    expect(loaded.notices).toEqual([expect.objectContaining({ key: "settings.notice.badValues" })]);
  });
});

describe("the project calls (plan Task 10)", () => {
  // Opening a project bundles its components (esbuild through electron's app): the writes of an
  // open project are pinned by project-write.test.ts and app-project-prefs.test.ts.
  const set = (id: string, value?: unknown) => ({
    type: "setProjectPref",
    payload: value === undefined ? { id } : { id, value },
  });

  it("with no project open: applyBatch answers noProject, setLocalPref rejects", async () => {
    const h = await start([]);
    // the session-end flush has nothing to write
    expect(() => h.flushProjectPrefs()).not.toThrow();
    expect(
      await call("project:applyBatch", ui, [set("test.prefs.flag", true)], { by: "you" }),
    ).toEqual({
      problem: { key: "project.write.noProject" },
    });
    expect(await call("project:localPrefs", ui)).toEqual({});
    await expect(call("project:setLocalPref", ui, "test.view.zoom", 1)).rejects.toThrow(
      "Open a project first",
    );
  });

  it("only the app's own window may write", async () => {
    await start([]);
    await expect(
      call("project:applyBatch", other, [set("test.prefs.flag", true)], { by: "you" }),
    ).rejects.toThrow("only available");
    await expect(call("project:setLocalPref", other, "test.view.zoom", 1)).rejects.toThrow(
      "only available",
    );
  });

  it("refuses a malformed call, a value that isn't plain JSON, and a core id of another scope", async () => {
    await start([]);
    await expect(
      call("project:applyBatch", ui, [{ payload: {} }], { by: "you" }),
    ).rejects.toThrow();
    await expect(
      call("project:applyBatch", ui, [set("test.prefs.flag", Number.NaN)], { by: "you" }),
    ).rejects.toThrow("plain JSON");
    await expect(
      call("project:applyBatch", ui, [set("kinetic.appearance.uiScale", 1.5)], { by: "you" }),
    ).rejects.toThrow("user setting");
  });
});

describe("settings import and export (plan Task 11)", () => {
  const UI = "kinetic.appearance.uiScale";
  const EDITOR = "kinetic.editing.editorCommand";
  /** Pickers that answer `path` (null: cancelled) without a dialog. */
  const pick = (path: string | null) => ({
    settingsFiles: { chooseExport: async () => path, chooseImport: async () => path },
    appVersion: "9.9.9",
  });

  it("export writes the file the picker chose; import of it applies, announces and undoes", async () => {
    const out = join(dir, "out", "kinetic-settings.json");
    mkdirSync(join(dir, "out"));
    await start([], {}, pick(out));
    await call("settings:set", ui, "user", UI, 1.25);
    await call("settings:set", ui, "machine", EDITOR, "kate --line {line} {file}");
    expect(await call("settings:exportTo", ui)).toEqual({ path: out });
    const written = JSON.parse(readFileSync(out, "utf8"));
    expect(written).toEqual({
      kind: "kinetic-settings",
      version: 1,
      app: "9.9.9",
      values: { [UI]: 1.25 },
    });
    await call("settings:reset", ui, "user", UI);
    sent = [];
    const r = (await importFile()) as {
      applied: string[];
      previous: unknown[];
    };
    expect(r.applied).toEqual([UI]);
    expect(readJson("settings.json").values[UI]).toBe(1.25);
    expect(changes()).toEqual([["settings:changed", "user", undefined]]);
    sent = [];
    expect(await call("settings:restore", ui, r.previous)).toEqual({ left: [] });
    expect(readJson("settings.json").values).toEqual({});
    expect(changes()).toEqual([["settings:changed", "user", undefined]]);
    // once: the same undo again is refused
    await expect(call("settings:restore", ui, r.previous)).rejects.toThrow("previous values");
  });

  it("restore refuses values the page made up", async () => {
    const f = join(dir, "in.json");
    writeFileSync(
      f,
      JSON.stringify({ kind: "kinetic-settings", version: 1, values: { [UI]: 1.5 } }),
    );
    await start([], {}, pick(f));
    const r = (await importFile()) as { previous: unknown[] };
    const forged = [{ id: EDITOR, had: true, value: "evil {file}" }];
    await expect(call("settings:restore", ui, forged)).rejects.toThrow("previous values");
    await expect(call("settings:restore", ui, "nope")).rejects.toThrow("previous values");
    expect(existsSync(join(dir, "machine.json"))).toBe(false);
    expect(readJson("settings.json").values).toEqual({ [UI]: 1.5 });
    await call("settings:restore", ui, r.previous);
    expect(readJson("settings.json").values).toEqual({});
  });

  it("a cancelled picker changes nothing", async () => {
    await start([], {}, pick(null));
    expect(await call("settings:exportTo", ui)).toEqual({ cancelled: true });
    expect(await call("settings:importPlan", ui)).toEqual({ cancelled: true });
  });

  it("a file that isn't a settings export gives its problem; nothing changes", async () => {
    const f = join(dir, "in.json");
    writeFileSync(f, "{ nope");
    await start([], {}, pick(f));
    expect(await call("settings:importPlan", ui)).toEqual({
      problem: { key: "settings.import.notSettings" },
    });
    expect(changes()).toEqual([]);
  });

  it("an export that can't be written gives settings.export.failed", async () => {
    await start([], {}, pick(join(dir, "missing-folder", "x.json")));
    expect(await call("settings:exportTo", ui)).toEqual({
      problem: { key: "settings.export.failed" },
    });
  });

  it("only the app's own window may export, import or restore", async () => {
    await start([], {}, pick(join(dir, "x.json")));
    for (const ch of [
      "settings:exportTo",
      "settings:importPlan",
      "settings:importApply",
      "settings:importDrop",
      "settings:restore",
    ])
      await expect(call(ch, other, [])).rejects.toThrow("only available to the Kinetic window");
    expect(existsSync(join(dir, "x.json"))).toBe(false);
  });
});

describe("menu:show, the Mac's menu bar", () => {
  const menu = (item: Record<string, unknown>) => ({
    menus: [
      {
        id: "File",
        label: "File",
        items: [{ id: "file.new", label: "New", disabled: false, ...item }],
      },
    ],
    editing: false,
    standard: Object.fromEntries(STANDARD_ITEMS.map((i) => [i, i])),
  });

  it("draws only what the app's own window sends, and only commands' items", async () => {
    const showMenu = vi.fn();
    await start([], {}, { showMenu });
    await call("menu:show", ui, menu({}));
    expect(showMenu).toHaveBeenCalledTimes(1);
    await expect(call("menu:show", other, menu({}))).rejects.toThrow(
      "only available to the Kinetic window",
    );
    // a page can't put macOS's own items (roles) or anything else into the system menu
    for (const bad of [{ role: "quit" }, { type: "submenu" }, { inField: "close" }, { id: "" }])
      await expect(call("menu:show", ui, menu(bad))).rejects.toThrow();
    expect(showMenu).toHaveBeenCalledTimes(1);
  });
});

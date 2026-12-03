import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { rename as realRename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addRecent,
  clampBounds,
  DEFAULT_SETTINGS,
  SettingsStore,
} from "../../src/main/settings.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-settings-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe("SettingsStore.load", () => {
  it("missing file → defaults, no notice", async () => {
    const r = await SettingsStore.load(dir);
    expect(r.notice).toBeUndefined();
    expect(r.store.get()).toEqual(DEFAULT_SETTINGS);
  });

  it("creates the folder when it does not exist yet", async () => {
    const sub = join(dir, "a", "b");
    const r = await SettingsStore.load(sub);
    await r.store.update({ uiScale: 1.5 });
    expect(JSON.parse(readFileSync(join(sub, "settings.json"), "utf8")).uiScale).toBe(1.5);
  });

  it("corrupt JSON → defaults, notice 'Settings were unreadable and were reset', original kept as settings.json.bad", async () => {
    writeFileSync(join(dir, "settings.json"), "{ not json");
    const r = await SettingsStore.load(dir);
    expect(r.notice).toBe("Settings were unreadable and were reset");
    expect(r.store.get()).toEqual(DEFAULT_SETTINGS);
    expect(readFileSync(join(dir, "settings.json.bad"), "utf8")).toBe("{ not json");
  });

  it("version 2 file → defaults + notice, file kept as .bad", async () => {
    const text = JSON.stringify({ ...DEFAULT_SETTINGS, version: 2 });
    writeFileSync(join(dir, "settings.json"), text);
    const r = await SettingsStore.load(dir);
    expect(r.notice).toBeDefined();
    expect(r.store.get()).toEqual(DEFAULT_SETTINGS);
    expect(readFileSync(join(dir, "settings.json.bad"), "utf8")).toBe(text);
  });

  // chmod 0o000 makes nothing unreadable on Windows (nor for root)
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a settings file that can't be read (permission denied) → defaults + notice, never a throw",
    async () => {
      const file = join(dir, "settings.json");
      writeFileSync(file, JSON.stringify({ version: 1, uiScale: 1.5 }));
      chmodSync(file, 0o000);
      try {
        const r = await SettingsStore.load(dir);
        expect(r.notice).toBe(
          "Settings couldn't be read (permission denied). Using defaults for this session.",
        );
        expect(r.store.get()).toEqual(DEFAULT_SETTINGS);
        // Changes work for this session but never overwrite the file it couldn't read.
        await r.store.update({ uiScale: 1.25 });
        expect(r.store.get().uiScale).toBe(1.25);
      } finally {
        chmodSync(file, 0o644);
      }
      expect(JSON.parse(readFileSync(file, "utf8")).uiScale).toBe(1.5);
    },
  );

  it("a folder named settings.json → defaults + notice, never a throw", async () => {
    mkdirSync(join(dir, "settings.json"));
    const r = await SettingsStore.load(dir);
    expect(r.notice).toMatch(/^Settings couldn't be read/);
    expect(r.store.get()).toEqual(DEFAULT_SETTINGS);
    await expect(r.store.update({ uiScale: 1.25 })).resolves.toBeUndefined();
  });

  it("a corrupt file that can't be set aside → defaults + notice, never a throw", async () => {
    writeFileSync(join(dir, "settings.json"), "{ not json");
    mkdirSync(join(dir, "settings.json.bad")); // writing the .bad copy fails
    const r = await SettingsStore.load(dir);
    expect(r.notice).toMatch(/^Settings were unreadable/);
    expect(r.store.get()).toEqual(DEFAULT_SETTINGS);
    await r.store.update({ uiScale: 1.25 });
    // the original is left alone: it was never backed up
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe("{ not json");
  });

  it("a settings folder that can't be created → defaults + notice, never a throw", async () => {
    const blocker = join(dir, "file");
    writeFileSync(blocker, "x");
    const r = await SettingsStore.load(join(blocker, "sub"));
    expect(r.notice).toMatch(/^Settings couldn't be read/);
    expect(r.store.get()).toEqual(DEFAULT_SETTINGS);
    await expect(r.store.update({ uiScale: 1.25 })).resolves.toBeUndefined();
  });

  it("more than 10 recent projects → the list is cut to 10, other settings kept", async () => {
    const recent = Array.from({ length: 11 }, (_, i) => `/p${i}`);
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 1, uiScale: 1.5, editorCommand: "kate {file}", recent }),
    );
    const r = await SettingsStore.load(dir);
    expect(r.notice).toBeUndefined();
    expect(r.store.get().recent).toEqual(recent.slice(0, 10));
    expect(r.store.get().uiScale).toBe(1.5);
    expect(r.store.get().editorCommand).toBe("kate {file}");
  });

  it("fills missing fields with defaults", async () => {
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ version: 1, uiScale: 1.25 }));
    const r = await SettingsStore.load(dir);
    expect(r.notice).toBeUndefined();
    expect(r.store.get()).toEqual({ ...DEFAULT_SETTINGS, uiScale: 1.25 });
  });
});

describe("SettingsStore.update", () => {
  it("persists a patch and reloads it", async () => {
    const { store } = await SettingsStore.load(dir);
    await store.update({ uiScale: 1.5, recent: ["/a"] });
    expect(store.get().uiScale).toBe(1.5);
    const again = await SettingsStore.load(dir);
    expect(again.store.get().recent).toEqual(["/a"]);
  });

  it("rejects an invalid patch and leaves settings unchanged", async () => {
    const { store } = await SettingsStore.load(dir);
    await expect(store.update({ uiScale: 9 })).rejects.toThrow();
    expect(store.get().uiScale).toBe(1);
  });

  it("writes atomically (temp then rename; a crash between leaves the old file intact)", async () => {
    const rename = vi.fn(realRename);
    const { store } = await SettingsStore.load(dir, { rename });
    await store.update({ uiScale: 1.5 });
    const before = readFileSync(join(dir, "settings.json"), "utf8");
    rename.mockClear();
    rename.mockRejectedValueOnce(new Error("crash"));
    await expect(store.update({ uiScale: 2 })).rejects.toThrow("crash");
    expect(rename).toHaveBeenCalledTimes(1);
    const [from, to] = rename.mock.calls[0] as [string, string];
    expect(from).not.toBe(to);
    expect(to).toBe(join(dir, "settings.json"));
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(before);
    expect(store.get().uiScale).toBe(1.5);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("a failed save is reported once (for a notice), however many saves fail", async () => {
    const rename = vi.fn().mockRejectedValue(new Error("disk full"));
    const { store } = await SettingsStore.load(dir, { rename });
    const failed = vi.fn();
    store.onSaveFailed = failed;
    await expect(store.update({ uiScale: 1.5 })).rejects.toThrow("disk full");
    await expect(store.update({ uiScale: 1.6 })).rejects.toThrow("disk full");
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("serializes concurrent updates", async () => {
    const { store } = await SettingsStore.load(dir);
    await Promise.all([store.update({ uiScale: 1.2 }), store.update({ recent: ["/x"] })]);
    const again = await SettingsStore.load(dir);
    expect(again.store.get().uiScale).toBe(1.2);
    expect(again.store.get().recent).toEqual(["/x"]);
  });
});

describe("addRecent", () => {
  it("dedupes, puts newest first, caps at 10", () => {
    expect(addRecent(["/a", "/b", "/c"], "/b")).toEqual(["/b", "/a", "/c"]);
    const many = Array.from({ length: 10 }, (_, i) => `/p${i}`);
    const out = addRecent(many, "/new");
    expect(out).toHaveLength(10);
    expect(out[0]).toBe("/new");
    expect(out).not.toContain("/p9");
  });
});

describe("clampBounds", () => {
  const primary = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
  const second = { id: 2, workArea: { x: 1920, y: 0, width: 1920, height: 1080 } };
  const win = (o: object) => ({ width: 800, height: 600, maximized: false, ...o });

  it("moves a window from a missing display fully onto the primary work area", () => {
    const b = clampBounds(win({ x: 5000, y: 300, displayId: 3 }), [primary], 1);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect((b.x ?? 0) + b.width).toBeLessThanOrEqual(1920);
    expect((b.y ?? 0) + b.height).toBeLessThanOrEqual(1080);
  });

  it("keeps a window that is fully visible", () => {
    const w = win({ x: 2000, y: 100 });
    expect(clampBounds(w, [primary, second], 1)).toEqual(w);
  });

  it("shrinks a window larger than the work area", () => {
    const b = clampBounds(win({ x: 0, y: 0, width: 4000, height: 3000 }), [primary], 1);
    expect(b.width).toBe(1920);
    expect(b.height).toBe(1080);
    expect(b.x).toBe(0);
    expect(b.y).toBe(0);
  });

  it("leaves a window with no saved position alone (size still capped)", () => {
    const b = clampBounds(win({}), [primary], 1);
    expect(b.x).toBeUndefined();
    expect(b.width).toBe(800);
  });
});

describe("safeZonesShowOptional (remembered with the layout, not a registry setting)", () => {
  it("defaults to true", () => {
    expect(DEFAULT_SETTINGS.safeZonesShowOptional).toBe(true);
  });

  it("an old settings.json without it parses, keeps its values and gets true", async () => {
    const old = { version: 1, uiScale: 1.25, layout: { grid: 1 }, recent: ["/p"] };
    writeFileSync(join(dir, "settings.json"), JSON.stringify(old));
    const r = await SettingsStore.load(dir);
    expect(r.notice).toBeUndefined();
    expect(r.store.get()).toMatchObject({ ...old, safeZonesShowOptional: true });
  });

  it("a stored false survives a reload", async () => {
    const a = await SettingsStore.load(dir);
    await a.store.update({ safeZonesShowOptional: false });
    const b = await SettingsStore.load(dir);
    expect(b.store.get().safeZonesShowOptional).toBe(false);
  });

  it("a value that isn't true or false is refused and changes nothing", async () => {
    const { store } = await SettingsStore.load(dir);
    await expect(
      store.update({ safeZonesShowOptional: "no" as unknown as boolean }),
    ).rejects.toThrow();
    expect(store.get().safeZonesShowOptional).toBe(true);
  });
});

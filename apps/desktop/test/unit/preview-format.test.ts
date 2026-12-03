import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_SETS } from "../../src/shared/safe-zones/builtins.js";
import {
  getCommands,
  menuCommands,
  runCommand,
  searchCommands,
} from "../../src/ui/commands/registry.js";
import { clearOutput, listOutput } from "../../src/ui/output/log.js";
import { registerPlaybackCommands } from "../../src/ui/panels/preview/commands.js";
import { loadZoneLibrary, resetZoneLibrary } from "../../src/ui/safe-zones/library.js";
import { useStore } from "../../src/ui/store.js";
import { safeAreasApply, videoSizeOf } from "../../src/ui/video-size.js";

describe("videoSizeOf", () => {
  it("reads the size from the loaded project, with the old vertical default", () => {
    expect(videoSizeOf({ settings: { width: 1920, height: 1080 } })).toEqual({
      width: 1920,
      height: 1080,
    });
    expect(videoSizeOf({})).toEqual({ width: 1080, height: 1920 });
  });
});

describe("safeAreasApply", () => {
  it("is true only for 9:16 sizes", () => {
    expect(safeAreasApply(1080, 1920)).toBe(true);
    expect(safeAreasApply(540, 960)).toBe(true);
    expect(safeAreasApply(1920, 1080)).toBe(false);
    expect(safeAreasApply(1080, 1080)).toBe(false);
  });
});

function open(width: number, height: number) {
  useStore.getState().applyPayload({
    dir: "/p",
    name: "p",
    load: {
      project: { settings: { width, height, fps: 30, durationFrames: 90 } },
      componentCode: "",
      assets: [],
    },
    problems: [],
    changed: [],
    reason: "open",
  });
}

const TALL = {
  kineticSafeZones: 1,
  name: "Agency Kit",
  app: "kit",
  viewer: "Stories",
  fit: "height",
  basis: "estimate",
  summary: "A test set.",
  screens: ["iphone-17"],
  regions: [
    { id: "bar", label: "Bar", h: null, v: { edge: "bottom", near: 0, far: 80 }, src: "estimate" },
  ],
};
const ADS = { ...TALL, viewer: "Ads" };
const files =
  (...names: [string, unknown][]) =>
  async () =>
    names.map(([file, json]) => ({ file, json }));
const view = () => useStore.getState().view.safeZones;
const cmd = (id: string) => getCommands().find((c) => c.id === id);

describe("safe-zone commands", () => {
  let off: () => void = () => {};
  const update = vi.fn(async () => {});
  beforeEach(() => {
    resetZoneLibrary();
    (globalThis as { window?: unknown }).window = { kinetic: { settings: { update } } };
    update.mockClear();
    useStore.getState().setSafeZones({ set: null, viewer: null, crop: true });
    useStore.getState().setSafeZonesShowOptional(true);
    off = registerPlaybackCommands();
  });
  afterEach(() => {
    off();
    delete (globalThis as { window?: unknown }).window;
  });

  it("one per app, named like the menu, with no phone commands and none of the old ones", () => {
    const ids = getCommands()
      .filter((c) => c.id.startsWith("view.safe"))
      .map((c) => [c.id, c.title]);
    expect(ids).toEqual([
      ["view.safeZones.none", "Safe Zones: None"],
      ["view.safeZones.crop", "Safe Zones: Crop Marks"],
      ["view.safeZones.showOptional", "Safe Zones: Show Optional Areas"],
      ["view.safeZones.showFolder", "Show Safe Zones Folder"],
      ["view.safeZones.set.tiktok", "Safe Zones: TikTok"],
      ["view.safeZones.set.shorts", "Safe Zones: Shorts"],
      ["view.safeZones.set.reels", "Safe Zones: Reels"],
    ]);
    expect(BUILTIN_SETS.some((s) => s.id === "reels-msg")).toBe(true); // in the data, no command
  });

  it("Show Safe Zones Folder: a failure is one Output line and one toast with the fix", async () => {
    clearOutput();
    for (const t of useStore.getState().toasts) useStore.getState().dismissToast(t.id);
    const failure = {
      reason: "Its parent folder is a file: /u/library",
      fix: "Move the file that is in the way, then try again.",
    };
    (globalThis as { window?: unknown }).window = {
      kinetic: { settings: { update }, library: { showSafeZonesFolder: async () => failure } },
    };
    await runCommand("view.safeZones.showFolder");
    expect(listOutput().map((o) => o.text)).toEqual([
      "Couldn't show the safe zones folder: Its parent folder is a file: /u/library. Move the file that is in the way, then try again.",
    ]);
    expect(useStore.getState().toasts.map((t) => [t.text, t.tone])).toEqual([
      [
        "Couldn't show the safe zones folder. Move the file that is in the way, then try again.",
        "bad",
      ],
    ]);
    // shown: no toast, no Output line
    (globalThis as { window?: unknown }).window = {
      kinetic: { settings: { update }, library: { showSafeZonesFolder: async () => null } },
    };
    clearOutput();
    await runCommand("view.safeZones.showFolder");
    expect(listOutput()).toEqual([]);
    expect(useStore.getState().toasts).toHaveLength(1);
  });

  it("are in Ctrl+K only: the toolbar chooser is their one menu, so the menu bar has none", () => {
    open(1080, 1920);
    const safe = getCommands().filter((c) => c.id.startsWith("view.safeZones."));
    expect(safe.length).toBeGreaterThan(0);
    expect(safe.every((c) => c.menu === false)).toBe(true);
    expect(menuCommands("View").some((c) => c.id.startsWith("view.safeZones."))).toBe(false);
    expect(searchCommands("Safe Zones").map((c) => c.id)).toContain("view.safeZones.set.reels");
  });

  it("a set is available only for a video it fits; choosing it shows it", async () => {
    open(1920, 1080);
    expect(cmd("view.safeZones.set.tiktok")?.when?.()).toBe(false);
    open(1080, 1920);
    expect(cmd("view.safeZones.set.tiktok")?.when?.()).toBe(true);
    await runCommand("view.safeZones.set.tiktok");
    expect(view()).toEqual({ set: "tiktok", viewer: null, crop: true });
    await runCommand("view.safeZones.none");
    expect(view().set).toBe(null);
  });

  it("the toggles are off with None; Crop Marks is project view state", async () => {
    open(1080, 1920);
    expect(cmd("view.safeZones.crop")?.when?.()).toBe(false);
    expect(cmd("view.safeZones.showOptional")?.when?.()).toBe(false);
    await runCommand("view.safeZones.set.reels");
    expect(cmd("view.safeZones.crop")?.when?.()).toBe(true);
    await runCommand("view.safeZones.crop");
    expect(view().crop).toBe(false);
  });

  it("Show Optional Areas is remembered with the layout (written to settings), not in the view", async () => {
    open(1080, 1920);
    await runCommand("view.safeZones.set.reels");
    await runCommand("view.safeZones.showOptional");
    expect(useStore.getState().safeZonesShowOptional).toBe(false);
    expect(update).toHaveBeenCalledWith({ safeZonesShowOptional: false });
    expect(view()).not.toHaveProperty("showOptional");
  });

  it("opening a project of another shape resets a set that doesn't fit, with no panel mounted", () => {
    open(1080, 1920);
    useStore.getState().setSafeZones({ set: "reels" });
    open(1080, 1920);
    expect(view().set).toBe("reels");
    open(1920, 1080);
    expect(view().set).toBe(null);
  });

  it("your sets get commands, viewers only while chosen; a set whose file goes becomes None", async () => {
    open(1080, 1920);
    await loadZoneLibrary(files(["kit-a.json", TALL], ["kit-b.json", ADS]));
    expect(cmd("view.safeZones.set.user.kit-a")?.title).toBe("Safe Zones: Agency Kit");
    expect(cmd("view.safeZones.set.user.kit-b")).toBeUndefined(); // one entry for the app
    expect(cmd("view.safeZones.viewer.user.kit-b")?.title).toBe("Safe Zones Viewer: Ads");
    expect(cmd("view.safeZones.viewer.user.kit-b")?.when?.()).toBe(false);
    await runCommand("view.safeZones.set.user.kit-a");
    expect(cmd("view.safeZones.viewer.user.kit-b")?.when?.()).toBe(true);
    await runCommand("view.safeZones.viewer.user.kit-b");
    expect(view()).toMatchObject({ set: "user.kit-a", viewer: "user.kit-b" });
    // the Ads file goes: the viewer falls back to the first
    await loadZoneLibrary(files(["kit-a.json", TALL]));
    expect(view()).toMatchObject({ set: "user.kit-a", viewer: null });
    expect(cmd("view.safeZones.viewer.user.kit-b")).toBeUndefined();
    // the whole set goes: None
    await loadZoneLibrary(files());
    expect(view().set).toBe(null);
    expect(cmd("view.safeZones.set.user.kit-a")).toBeUndefined();
  });
});

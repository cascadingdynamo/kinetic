import { BUILTIN_SETS } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getCommands,
  menuCommands,
  runCommand,
  searchCommands,
} from "../../src/ui/commands/registry.js";
import { clearOutput, listOutput } from "../../src/ui/output/log.js";
import { registerPlaybackCommands } from "../../src/ui/panels/preview/commands.js";
import { folderFix } from "../../src/ui/panels/preview/safe-zones.js";
import { loadZoneLibrary, resetZoneLibrary } from "../../src/ui/safe-zones/library.js";
import {
  clearProjectValues,
  getValue,
  markProjectOpen,
  setLocalValues,
} from "../../src/ui/settings/registry.js";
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

/** A project payload: a newly opened project, or (`reload`) the open one read again. */
function open(width: number, height: number, reason: "open" | "reload" = "open") {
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
    reason,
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

const SHOW_OPTIONAL = "kinetic.preview.safeZones.showOptional";
const LAST_SET = "kinetic.preview.safeZones.lastSet";

describe("safe-zone commands", () => {
  let off: () => void = () => {};
  const update = vi.fn(async () => {});
  const set = vi.fn(async (_scope: string, _id: string, _value: unknown) => {});
  /** What `.kinetic/prefs.json` holds: main answers each write with the file's values. */
  let local: Record<string, unknown> = {};
  const setLocalPref = vi.fn(async (id: string, value: unknown) => {
    local = { ...local, [id]: value };
    return local;
  });
  const diag = vi.fn((_msg: unknown) => {});
  const kinetic = () => ({
    state: { update },
    settings: { set, all: async () => ({ user: {}, machine: {} }) },
    project: { setLocalPref },
    diagnostics: { send: diag },
  });
  beforeEach(() => {
    resetZoneLibrary();
    (globalThis as { window?: unknown }).window = { kinetic: kinetic() };
    update.mockClear();
    set.mockClear();
    setLocalPref.mockClear();
    diag.mockClear();
    local = {};
    clearProjectValues();
    useStore.getState().setSafeZones({ set: null, viewer: null, crop: true });
    off = registerPlaybackCommands();
  });
  afterEach(() => {
    off();
    clearProjectValues();
    delete (globalThis as { window?: unknown }).window;
  });

  it("one per app, named like the menu, with no phone commands and none of the old ones", () => {
    const ids = getCommands()
      .filter((c) => c.id.startsWith("view.safe"))
      .map((c) => [c.id, c.title]);
    expect(ids).toEqual([
      ["view.safeZones.none", "Safe Zones: None"],
      ["view.safeZones.crop", "Safe Zones: Crop Marks"],
      ["view.safeZones.showOptional", "Safe Zones: Optional Areas"],
      ["view.safeZones.edit", "Edit Safe Zones…"],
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
      step: { key: "moveFile" as const },
    };
    (globalThis as { window?: unknown }).window = {
      kinetic: { ...kinetic(), library: { showSafeZonesFolder: async () => failure } },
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
      kinetic: { ...kinetic(), library: { showSafeZonesFolder: async () => null } },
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

  it("Show Optional Areas is the user setting: the command writes it, never state or the view", async () => {
    open(1080, 1920);
    await runCommand("view.safeZones.set.reels");
    expect(getValue(SHOW_OPTIONAL)).toBe(true);
    await runCommand("view.safeZones.showOptional");
    expect(getValue(SHOW_OPTIONAL)).toBe(false);
    expect(set).toHaveBeenCalledWith("user", SHOW_OPTIONAL, false);
    expect(update).not.toHaveBeenCalled();
    expect(view()).not.toHaveProperty("showOptional");
    await runCommand("view.safeZones.showOptional");
    expect(set).toHaveBeenLastCalledWith("user", SHOW_OPTIONAL, true);
    expect(getValue(SHOW_OPTIONAL)).toBe(true);
  });

  it("the chosen set is remembered per project (project-local), None included", async () => {
    open(1080, 1920);
    markProjectOpen();
    await runCommand("view.safeZones.set.reels");
    expect(setLocalPref).toHaveBeenLastCalledWith(LAST_SET, "reels");
    expect(getValue(LAST_SET)).toBe("reels");
    await runCommand("view.safeZones.none");
    expect(setLocalPref).toHaveBeenLastCalledWith(LAST_SET, null);
    expect(getValue(LAST_SET)).toBe(null);
    // the crop marks and a viewer stay this session's view
    await runCommand("view.safeZones.set.shorts");
    await runCommand("view.safeZones.crop");
    expect(setLocalPref).toHaveBeenCalledTimes(3);
  });

  it("a set whose remembering fails stays chosen: no toast (nothing was asked to save), a diagnostics line", async () => {
    for (const t of useStore.getState().toasts) useStore.getState().dismissToast(t.id);
    open(1080, 1920);
    markProjectOpen();
    setLocalPref.mockRejectedValueOnce(new Error("project.local.failed"));
    await runCommand("view.safeZones.set.reels");
    await vi.waitFor(() => expect(diag).toHaveBeenCalled());
    expect(getValue(LAST_SET)).toBe(null);
    expect(view().set).toBe("reels");
    expect(useStore.getState().toasts).toEqual([]);
    expect(JSON.stringify(diag.mock.calls[0]?.[0])).toContain("safe zones");
  });

  it("choosing a set with no project prefs to write (refused) leaves a diagnostics line only", async () => {
    for (const t of useStore.getState().toasts) useStore.getState().dismissToast(t.id);
    // a project in the store, but the settings runtime has none open
    open(1080, 1920);
    await runCommand("view.safeZones.set.reels");
    await vi.waitFor(() => expect(diag).toHaveBeenCalled());
    expect(view().set).toBe("reels");
    expect(useStore.getState().toasts).toEqual([]);
  });

  it("opening a project restores its remembered set once its prefs are read", () => {
    open(1080, 1920);
    useStore.getState().setSafeZones({ set: "tiktok" });
    // another project opens: its prefs are not read yet, so nothing is chosen
    clearProjectValues();
    markProjectOpen();
    open(1080, 1920);
    expect(view().set).toBe(null);
    setLocalValues({ [LAST_SET]: "reels" });
    expect(view()).toEqual({ set: "reels", viewer: null, crop: true });
    // a project with nothing remembered: None
    clearProjectValues();
    markProjectOpen();
    open(1080, 1920);
    setLocalValues({});
    expect(view().set).toBe(null);
  });

  it("a remembered set that no longer exists, or doesn't fit, is None; the file keeps it", async () => {
    open(1080, 1920);
    markProjectOpen();
    setLocalValues({ [LAST_SET]: "user.gone" });
    expect(view().set).toBe(null);
    expect(getValue(LAST_SET)).toBe("user.gone");
    // its file comes back: it is chosen again
    await loadZoneLibrary(files(["gone.json", TALL]));
    expect(view().set).toBe("user.gone");
    // a landscape video: None, and still remembered
    clearProjectValues();
    markProjectOpen();
    open(1920, 1080);
    setLocalValues({ [LAST_SET]: "reels" });
    expect(view().set).toBe(null);
    expect(getValue(LAST_SET)).toBe("reels");
    expect(setLocalPref).not.toHaveBeenCalled();
  });

  it("a video that changes to another shape resets a set that doesn't fit, with no panel mounted", () => {
    open(1080, 1920);
    useStore.getState().setSafeZones({ set: "reels" });
    open(1080, 1920, "reload");
    expect(view().set).toBe("reels");
    open(1920, 1080, "reload");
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

describe("folderFix", () => {
  it("words main's step in the window's language, naming the folder where the step has one", () => {
    const folder = "/u/safe-zones";
    expect(folderFix({ key: "allowWriting", folder })).toBe(
      "Allow writing to /u/safe-zones, then try again.",
    );
    expect(folderFix({ key: "makeIt", folder })).toBe(
      "Make the folder /u/safe-zones yourself, then try again.",
    );
    expect(folderFix({ key: "openIt", folder })).toBe("Open the folder /u/safe-zones yourself.");
    expect(folderFix({ key: "removeLink" })).toBe(
      "Remove the link or make the folder it points to, then try again.",
    );
    expect(folderFix({ key: "moveFile" })).toBe(
      "Move the file that is in the way, then try again.",
    );
    expect(folderFix({ key: "restart" })).toBe("Restart Kinetic.");
    expect(folderFix(null)).toBe("Try again.");
  });
});

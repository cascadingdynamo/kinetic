import { beforeEach, describe, expect, it } from "vitest";
import { getCommands, runCommand } from "../../src/ui/commands/registry.js";
import { registerPlaybackCommands } from "../../src/ui/panels/preview/commands.js";
import { safeAreaMenu } from "../../src/ui/panels/preview/format.js";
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

describe("safe-area commands", () => {
  beforeEach(() => {
    registerPlaybackCommands();
  });
  it("are available for 9:16 only", async () => {
    open(1920, 1080);
    const cmd = getCommands().find((c) => c.id === "view.safeArea.tiktok");
    expect(cmd?.when?.()).toBe(false);
    open(1080, 1920);
    expect(cmd?.when?.()).toBe(true);
    await runCommand("view.safeArea.tiktok");
    expect(useStore.getState().view.safeArea).toBe("tiktok");
  });
});

describe("safe areas for other shapes", () => {
  it("menu items are disabled with a reason for a landscape project", () => {
    const items = safeAreaMenu("none", { width: 1920, height: 1080 }, () => {});
    const apps = items.slice(1);
    expect(apps).toHaveLength(3);
    for (const i of apps) {
      expect(i).toMatchObject({ disabled: true });
      expect((i as { label: string }).label).toContain("9:16 videos only");
    }
    const vertical = safeAreaMenu("tiktok", { width: 1080, height: 1920 }, () => {});
    expect(vertical.slice(1).every((i) => !("disabled" in i) || i.disabled === false)).toBe(true);
    expect((vertical[1] as { label: string }).label).toBe("✓ TikTok");
  });

  it("every safe-area command is unavailable for a landscape project", () => {
    open(1920, 1080);
    const cmds = getCommands().filter((c) => c.id.startsWith("view.safeArea."));
    expect(cmds).toHaveLength(3);
    expect(cmds.every((c) => c.when?.() === false)).toBe(true);
  });

  it("opening or reloading a non-9:16 project resets the chosen safe area, with no panel mounted", () => {
    open(1080, 1920);
    useStore.getState().setSafeArea("reels");
    open(1080, 1920);
    expect(useStore.getState().view.safeArea).toBe("reels");
    open(1920, 1080);
    expect(useStore.getState().view.safeArea).toBe("none");
  });
});

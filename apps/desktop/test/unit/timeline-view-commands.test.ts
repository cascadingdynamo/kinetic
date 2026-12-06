/**
 * The Timeline's view commands (panels/timeline/commands.ts): zoom in, out and to fit, and pan
 * sideways, each through the Timeline's viewport while it is on screen (viewport-handle.ts),
 * nothing when it is not (a closed panel stays closed). The keyboard's way to what Ctrl+wheel,
 * a pinch and Shift+wheel do (WCAG 2.1.1); their keys are chosen with the edit keys (Task 28),
 * so for now they are palette commands.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCommands, isAvailable, runCommand } from "../../src/ui/commands/registry.js";
import { NOTCH_ZOOM } from "../../src/ui/look/kit/viewport-math.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import { registerTimelineCommands } from "../../src/ui/panels/timeline/commands.js";
import { setTimelineViewport } from "../../src/ui/panels/timeline/viewport-handle.js";
import { useStore } from "../../src/ui/store.js";

const handle = () => ({ zoomBy: vi.fn(), stepBy: vi.fn(), fit: vi.fn() });
let off: () => void = () => {};
let offScreen: () => void = () => {};
const shown = new Set<string>(["timeline"]);
beforeEach(() => {
  shown.clear();
  shown.add("timeline");
  offScreen = setOnScreenQuery((id) => shown.has(id));
  useStore.setState({ project: { durationFrames: 300, fps: 30 } as never });
  off = registerTimelineCommands();
});
afterEach(() => {
  off();
  offScreen();
  setTimelineViewport(null);
  useStore.setState({ project: null });
});

const IDS = [
  "timeline.zoomIn",
  "timeline.zoomOut",
  "timeline.zoomFit",
  "timeline.panLeft",
  "timeline.panRight",
];

describe("Timeline zoom and pan commands", () => {
  it("are View commands of the Timeline, with no keys yet", () => {
    const byId = new Map(getCommands().map((c) => [c.id, c]));
    for (const id of IDS) {
      const c = byId.get(id);
      expect(c?.category, id).toBe("View");
      expect(c?.needsPanel, id).toBe("timeline");
      expect(c?.needsProject, id).toBe(true);
      expect(c?.shortcut, id).toBeUndefined();
    }
  });

  it("zoom by one Ctrl+wheel notch, fit the whole length, pan a quarter of the time area", async () => {
    const h = handle();
    setTimelineViewport(h);
    await runCommand("timeline.zoomIn");
    await runCommand("timeline.zoomOut");
    expect(h.zoomBy.mock.calls).toEqual([[NOTCH_ZOOM], [1 / NOTCH_ZOOM]]);
    await runCommand("timeline.zoomFit");
    expect(h.fit).toHaveBeenCalledOnce();
    await runCommand("timeline.panLeft");
    await runCommand("timeline.panRight");
    expect(h.stepBy.mock.calls).toEqual([
      [-0.25, 0],
      [0.25, 0],
    ]);
  });

  it("can't run with the Timeline off screen, and open nothing", () => {
    shown.clear();
    for (const id of IDS) {
      const c = getCommands().find((x) => x.id === id);
      expect(c && isAvailable(c), id).toBe(false);
    }
  });
});

/**
 * The Preview's view commands (panels/preview/commands.ts): zoom in and out and keyboard pan,
 * each through the Preview's viewport while it is on screen (viewport-handle.ts), nothing when
 * it is not (a closed panel stays closed).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  availableCommands,
  getCommands,
  isAvailable,
  matchShortcut,
  runCommand,
} from "../../src/ui/commands/registry.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import { registerPlaybackCommands } from "../../src/ui/panels/preview/commands.js";
import { setPreviewViewport } from "../../src/ui/panels/preview/viewport-handle.js";
import { useStore } from "../../src/ui/store.js";

const handle = () => ({ zoomBy: vi.fn(), stepBy: vi.fn() });
let off: () => void = () => {};
let offScreen: () => void = () => {};
/** The panels on screen (a Preview in a background tab is not in it). */
const shown = new Set<string>(["preview"]);
beforeEach(() => {
  shown.clear();
  shown.add("preview");
  offScreen = setOnScreenQuery((id) => shown.has(id));
  useStore.setState({ project: { durationFrames: 300, fps: 30, load: {} } as never });
  off = registerPlaybackCommands();
});
afterEach(() => {
  off();
  offScreen();
  setPreviewViewport(null);
  useStore.setState({ project: null });
});

const PAN: [string, string, number, number][] = [
  ["view.panLeft", "Ctrl+ArrowLeft", -0.25, 0],
  ["view.panRight", "Ctrl+ArrowRight", 0.25, 0],
  ["view.panUp", "Ctrl+ArrowUp", 0, -0.25],
  ["view.panDown", "Ctrl+ArrowDown", 0, 0.25],
  ["view.panLeftPage", "Ctrl+Shift+ArrowLeft", -1, 0],
  ["view.panRightPage", "Ctrl+Shift+ArrowRight", 1, 0],
  ["view.panUpPage", "Ctrl+Shift+ArrowUp", 0, -1],
  ["view.panDownPage", "Ctrl+Shift+ArrowDown", 0, 1],
];

describe("Preview zoom and pan commands", () => {
  it("are View commands with their keys; the quarter steps and the zooms are in the menu", () => {
    const byId = new Map(getCommands().map((c) => [c.id, c]));
    expect(byId.get("view.zoomIn")?.shortcut).toBe("=");
    expect(byId.get("view.zoomOut")?.shortcut).toBe("-");
    for (const [id, key] of PAN) {
      const c = byId.get(id);
      expect(c?.category, id).toBe("View");
      expect(c?.shortcut, id).toBe(key);
      expect(c?.repeat, id).toBe(true);
      expect(c?.menu, id).toBe(id.endsWith("Page") ? false : undefined);
    }
    expect(byId.get("view.zoomIn")?.menu).toBeUndefined();
  });

  it("pan by a quarter of the panel, Shift by a whole one", async () => {
    const h = handle();
    setPreviewViewport(h);
    for (const [id, , fx, fy] of PAN) {
      h.stepBy.mockClear();
      await runCommand(id);
      expect(h.stepBy, id).toHaveBeenCalledWith(fx, fy);
    }
  });

  it("zoom in and out by one Ctrl+wheel notch, at the centre", async () => {
    const h = handle();
    setPreviewViewport(h);
    await runCommand("view.zoomIn");
    await runCommand("view.zoomOut");
    const [[zin], [zout]] = h.zoomBy.mock.calls as [[number], [number]];
    expect(zin).toBeCloseTo(Math.exp(0.25), 9);
    expect(zout).toBeCloseTo(Math.exp(-0.25), 9);
  });

  it("every zoom key runs its command: = and + (also the number pad's) in, - (also the pad's) out", async () => {
    const h = handle();
    setPreviewViewport(h);
    // The browser reports a key by what it types: Shift+= and the number pad's + are both "+", the
    // pad's - is "-", so one canonical key each covers the main row and the pad.
    const press = (key: string, shiftKey = false) =>
      matchShortcut({
        key,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey,
      } as KeyboardEvent);
    for (const [key, shift, id] of [
      ["=", false, "view.zoomIn"],
      ["+", true, "view.zoomIn"], // + on the main row
      ["+", false, "view.zoomIn"], // numpad +
      ["-", false, "view.zoomOut"], // - on the main row and numpad -
    ] as const) {
      const c = press(key, shift);
      expect(c?.id, `${key} shift=${shift}`).toBe(id);
      h.zoomBy.mockClear();
      await c?.run();
      expect(h.zoomBy).toHaveBeenCalledTimes(1);
    }
  });

  it("do nothing while the Preview is not on screen (closed or a background tab): no entry, no key, nothing opens", async () => {
    const h = handle();
    setPreviewViewport(h);
    const byId = new Map(getCommands().map((c) => [c.id, c]));
    const ids = ["view.zoomIn", "view.zoomOut", ...PAN.map((p) => p[0])];
    for (const id of ids) expect(byId.get(id)?.needsPanel, id).toBe("preview");
    for (const id of ids) expect(isAvailable(byId.get(id) as never), id).toBe(true);
    shown.delete("preview"); // the Preview's tab is in the background
    for (const id of ids) {
      expect(isAvailable(byId.get(id) as never), id).toBe(false);
      expect(availableCommands().map((c) => c.id)).not.toContain(id);
      await runCommand(id);
    }
    const press = (key: string, ctrlKey = false) =>
      matchShortcut({
        key,
        ctrlKey,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      } as KeyboardEvent);
    expect(press("=")).toBeUndefined();
    expect(press("-")).toBeUndefined();
    expect(press("ArrowLeft", true)).toBeUndefined();
    expect(h.zoomBy).not.toHaveBeenCalled();
    expect(h.stepBy).not.toHaveBeenCalled();
  });
});

describe("Play / Pause at length 0 (#273, review r3 I2)", () => {
  const toggle = () => getCommands().find((c) => c.id === "playback.toggle");
  it("can't play a project 0 frames long, but always pauses one that is playing", () => {
    useStore.setState({ project: { length: 0, fps: 30, load: {} } as never });
    useStore.setState((s) => ({ playback: { ...s.playback, playing: false } }));
    expect(isAvailable(toggle() as never)).toBe(false);
    useStore.setState((s) => ({ playback: { ...s.playback, playing: true } }));
    expect(isAvailable(toggle() as never)).toBe(true);
  });
});

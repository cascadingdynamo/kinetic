/**
 * The `frame` value type and the `playhead` kind (value homes, Task 4), and G on them: the type
 * parses, formats and bounds frames from the open project; the kind's value is the playhead (none
 * without a project); G pauses, then asks for the playhead with its own title, so the Preview's
 * frame number edits in place when it is on screen and the quick box asks otherwise.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/ui/diagnostics.js", () => ({ sendDiag: vi.fn() }));

import { setOverlay } from "../../src/ui/commands/overlays.js";
import { getCommands, isAvailable, runCommand } from "../../src/ui/commands/registry.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import { registerPlaybackCommands } from "../../src/ui/panels/preview/commands.js";
import { FRAME_TYPE, frameType, PLAYHEAD } from "../../src/ui/panels/preview/frame-kind.js";
import { useStore } from "../../src/ui/store.js";
import {
  fieldParse,
  getValueRequest,
  registerValueHost,
  requestValue,
  type ValueRequestInit,
} from "../../src/ui/values/index.js";
import type { LoadPayload } from "../../src/worker/protocol.js";
import { standInOverlays } from "./overlay-stand-ins.js";

// the overlays opened here, without the shell's startup
standInOverlays();

const st = () => useStore.getState();
const undo: (() => void)[] = [];
let onScreen = new Set<string>();

function openProject(fps = 30, durationFrames = 450) {
  useStore.setState({
    project: { dir: "/p", name: "p", load: {} as LoadPayload, fps, durationFrames },
  });
}

beforeEach(() => {
  onScreen = new Set();
  undo.push(setOnScreenQuery((id) => onScreen.has(id)));
  undo.push(registerPlaybackCommands());
});
afterEach(() => {
  for (const off of undo.splice(0).reverse()) off();
  setOverlay(null);
  st().closeProject();
});

describe("the frame value type", () => {
  it("bounds a frame to the open project, 0 to its last frame, with the Preview's error words", () => {
    openProject(30, 450);
    const f = frameType.field();
    expect([f.min, f.max]).toEqual([0, 449]);
    expect(f.error.what).toBe("Not a frame or time.");
    expect(f.error.fix).toBe("Type 0–449, or a time like 2.33s."); // the example follows the time format (seconds by default)
  });

  it("says what it takes and its range, for the quick box", () => {
    openProject(30, 450);
    expect(frameType.hint()).toBe("Type a frame or a time like 2.33s.");
    expect(frameType.range?.()).toBe("of 449");
  });

  it("reads frames, m:ss.ff and seconds at the project's rate, clamped; refuses anything else", () => {
    openProject(30, 450);
    const read = fieldParse(frameType);
    expect(read("15")).toBe(15);
    expect(read("0:02.10")).toBe(70);
    expect(read("2s")).toBe(60);
    expect(read("9999")).toBe(449);
    expect(read("12.5")).toBeUndefined();
    expect(read("x")).toBeUndefined();
    expect(frameType.format(42)).toBe("42");
  });
});

describe("the playhead kind", () => {
  it("is the playhead with a project open; there is nothing to ask for without one", () => {
    const apply = vi.fn();
    expect(requestValue(PLAYHEAD, { title: "Go to Frame…" as never, apply })).toBe("none");
    expect(getValueRequest()).toBe(null);
    openProject();
    st().setFrame(30);
    expect(requestValue(PLAYHEAD, { title: "Go to Frame…" as never, apply })).toBe("ask");
    expect(getValueRequest()?.type.id).toBe(FRAME_TYPE);
    expect(getValueRequest()?.kind.current()).toBe(30);
  });

  it("goes when the playback commands do", () => {
    for (const off of undo.splice(0).reverse()) off();
    expect(() => requestValue(PLAYHEAD, { title: "x" as never, apply: () => {} })).toThrow(
      /No value kind/,
    );
  });

  it("only the Preview can be its home", () => {
    expect(() => registerValueHost(PLAYHEAD, { panelId: "timeline", open: () => {} })).toThrow(
      /must sit in its home "preview"/,
    );
  });
});

describe("G (playback.goTo)", () => {
  it("Preview not on screen: pauses, then the palette asks, titled with the command; its apply goes there", async () => {
    openProject();
    useStore.setState((s) => ({ playback: { ...s.playback, playing: true } }));
    await runCommand("playback.goTo");
    expect(st().playback.playing).toBe(false);
    const req = getValueRequest();
    expect(req?.title).toBe("Go to Frame…");
    expect(req?.kind.id).toBe(PLAYHEAD);
    req?.apply(45);
    expect(st().playback.frame).toBe(45);
  });

  it("Preview on screen with its frame number mounted: opens it in place, the palette asks nothing", async () => {
    openProject();
    const opened: ValueRequestInit<number>[] = [];
    undo.push(
      registerValueHost<number>(PLAYHEAD, { panelId: "preview", open: (r) => opened.push(r) }),
    );
    onScreen.add("preview");
    await runCommand("playback.goTo");
    expect(opened).toHaveLength(1);
    expect(getValueRequest()).toBe(null);
    opened[0]?.apply(12);
    expect(st().playback.frame).toBe(12);
  });

  it("run from the palette, asks in the palette even with the Preview's frame number on screen", async () => {
    openProject();
    const open = vi.fn();
    undo.push(registerValueHost<number>(PLAYHEAD, { panelId: "preview", open }));
    onScreen.add("preview");
    await runCommand("playback.goTo", { via: "palette" });
    expect(open).not.toHaveBeenCalled();
    expect(getValueRequest()?.kind.id).toBe(PLAYHEAD);
  });

  it("the playhead is an app value: G stays available with the Preview off screen", () => {
    openProject();
    const g = getCommands().find((c) => c.id === "playback.goTo");
    expect(g?.asks).toBe(PLAYHEAD);
    expect(g && isAvailable(g)).toBe(true);
  });

  it("is unavailable without a project", async () => {
    await runCommand("playback.goTo");
    expect(getValueRequest()).toBe(null);
  });
});

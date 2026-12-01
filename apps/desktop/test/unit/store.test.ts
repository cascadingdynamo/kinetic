import type { Problem } from "@kinetic/project";
import { beforeEach, describe, expect, it } from "vitest";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { useStore } from "../../src/ui/store.js";

function payload(over: Partial<ProjectPayload> = {}, duration = 100): ProjectPayload {
  return {
    dir: "/p",
    name: "p",
    load: {
      project: { settings: { fps: 30, durationFrames: duration } },
      componentCode: "",
      assets: [],
    },
    problems: [],
    changed: [],
    reason: "open",
    ...over,
  };
}

const initial = useStore.getState();
beforeEach(() => useStore.setState(initial, true));
const s = () => useStore.getState();

describe("store", () => {
  it("applyPayload with load replaces project and clamps frame to new duration", () => {
    s().applyPayload(payload());
    s().setFrame(90);
    s().applyPayload(payload({ reason: "reload" }, 50));
    expect(s().project?.durationFrames).toBe(50);
    expect(s().project?.fps).toBe(30);
    expect(s().playback.frame).toBe(49);
  });

  it("applyPayload with load null keeps last good project, replaces problems", () => {
    s().applyPayload(payload());
    const bad: Problem = { severity: "error", code: "json-syntax", message: "x", path: [] };
    s().applyPayload(payload({ load: null, problems: [bad], reason: "reload" }));
    expect(s().project?.name).toBe("p");
    expect(s().problems).toEqual([bad]);
  });

  it("reason 'gone' keeps project, adds problem 'project folder is gone'", () => {
    s().applyPayload(payload());
    s().applyPayload(payload({ load: null, reason: "gone" }));
    expect(s().project).not.toBeNull();
    expect(s().problems.map((p) => p.message)).toContain("project folder is gone");
    expect(s().problems.map((p) => p.code)).toContain("project-folder-gone");
  });

  it("shuttle: L from paused → 1×, again → 2×, again → 4×; J from forward → -1×; K pauses", () => {
    s().applyPayload(payload());
    s().shuttle(1);
    expect([s().playback.playing, s().playback.speed]).toEqual([true, 1]);
    s().shuttle(1);
    expect(s().playback.speed).toBe(2);
    s().shuttle(1);
    expect(s().playback.speed).toBe(4);
    s().shuttle(-1);
    expect(s().playback.speed).toBe(-1);
    s().shuttle(0);
    expect(s().playback.playing).toBe(false);
  });

  it("stopAndReturn pauses and returns to playStart", () => {
    s().applyPayload(payload());
    s().setFrame(10);
    s().play();
    s().setFrame(40);
    s().stopAndReturn();
    expect(s().playback.playing).toBe(false);
    expect(s().playback.frame).toBe(10);
    expect(s().playback.playStart).toBeNull();
  });

  it("setFrame clamps", () => {
    s().applyPayload(payload());
    s().setFrame(-5);
    expect(s().playback.frame).toBe(0);
    s().setFrame(500);
    expect(s().playback.frame).toBe(99);
  });

  it("reason 'open' resets playback for the new project", () => {
    s().applyPayload(payload());
    s().setFrame(40);
    s().shuttle(1);
    s().shuttle(1);
    s().applyPayload(payload({ dir: "/q", name: "q" }, 200));
    expect(s().playback).toMatchObject({ frame: 0, playing: false, speed: 1, playStart: null });
    expect(s().project?.name).toBe("q");
  });

  it("a load without valid settings keeps the last good project and reports a problem", () => {
    s().applyPayload(payload());
    const broken = { project: {}, componentCode: "", assets: [] };
    s().applyPayload(payload({ load: broken, reason: "reload" }));
    expect(s().project?.durationFrames).toBe(100);
    expect(s().problems.map((p) => p.code)).toEqual(["schema"]);
  });

  it("toasts add and dismiss", () => {
    s().toast("hi");
    const [t] = s().toasts;
    expect(t?.text).toBe("hi");
    s().dismissToast(t?.id ?? -1);
    expect(s().toasts).toEqual([]);
  });

  it("closeProject clears the project, problems and playback", () => {
    s().applyPayload(payload());
    s().setFrame(10);
    s().closeProject();
    expect(s().project).toBeNull();
    expect(s().problems).toEqual([]);
    expect(s().playback.frame).toBe(0);
  });
});

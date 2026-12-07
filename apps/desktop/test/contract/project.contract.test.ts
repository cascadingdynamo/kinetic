/** Contract: api.project.get and api.project.subscribe. */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { userText } from "../../src/shared/strings/index.js";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import type { Unregister } from "../../src/ui/extension-api/index.js";
import { useStore } from "../../src/ui/store.js";
import { EXAMPLE_SOURCE } from "../helpers/example.js";

const example = join(EXAMPLE_SOURCE, "project.json");
const helloShort: unknown = JSON.parse(readFileSync(example, "utf8"));

function payload(project: unknown, name = "hello-short"): ProjectPayload {
  return {
    dir: "/p",
    name,
    load: { project, componentCode: "", assets: [] },
    problems: [],
    changed: [],
    reason: "open",
  };
}

const initial = useStore.getState();
beforeEach(() => useStore.setState(initial, true));
const offs: Unregister[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});
const s = () => useStore.getState();

describe("api.project.get", () => {
  it("is null with no project open", () => {
    expect(createKineticApi("ext").project.get()).toBeNull();
  });

  it("reads name, size, fps, duration, tracks and assets from the open project", () => {
    s().applyPayload(payload(helloShort));
    const snap = createKineticApi("ext").project.get();
    expect(snap).toMatchObject({ name: "hello-short", width: 1080, height: 1920, fps: 30 });
    expect(snap?.durationFrames).toBe(450);
    expect(
      snap?.tracks.map(({ id, name, kind, clipCount }) => ({ id, name, kind, clipCount })),
    ).toEqual([
      { id: "background", name: "Background", kind: "visual", clipCount: 1 },
      { id: "main", name: "Main", kind: "visual", clipCount: 3 },
      { id: "overlay", name: "Captions", kind: "visual", clipCount: 5 },
    ]);
    expect(snap?.assets).toEqual([
      { id: "inter", type: "font", path: "assets/fonts/Inter-Bold.ttf" },
    ]);
  });

  it("survives a messy project.json (tracks/assets not arrays, missing settings)", () => {
    const api = createKineticApi("ext");
    s().applyPayload(
      payload({
        settings: { fps: 24, durationFrames: 10 },
        tracks: [null, 7, { id: "t", kind: "audio", clips: "nope" }, { name: 3 }],
        assets: [{ id: 1, type: null }, "x"],
      }),
    );
    expect(api.project.get()).toMatchObject({
      fps: 24,
      durationFrames: 10,
      tracks: [
        { id: "t", name: "t", kind: "audio", clipCount: 0 },
        { id: "", name: "", kind: "visual", clipCount: 0 },
      ],
      assets: [{ id: "", type: "", path: "" }],
    });
    // The store keeps unvalidated JSON; a project whose settings are gone must not throw either.
    const project = s().project;
    if (!project) throw new Error("no project");
    useStore.setState({
      project: { ...project, load: { ...project.load, project: { tracks: {}, assets: 5 } } },
    });
    const snap = api.project.get();
    expect(snap).toMatchObject({ tracks: [], assets: [] });
    expect(typeof snap?.width).toBe("number");
    useStore.setState({ project: { ...project, load: { ...project.load, project: null } } });
    expect(api.project.get()).toMatchObject({ tracks: [], assets: [] });
  });

  it("says whether the project is read-only: null, or why (a newer Kinetic made it)", () => {
    const api = createKineticApi("ext");
    s().applyPayload(payload(helloShort));
    expect(api.project.get()?.readOnly).toBeNull();
    s().applyPayload({
      ...payload(helloShort),
      load: { project: helloShort, componentCode: "", assets: [], readOnly: "newer-version" },
    });
    expect(api.project.get()?.readOnly).toBe("newer-version");
  });

  it("returns the same object while only playback changes", () => {
    const api = createKineticApi("ext");
    s().applyPayload(payload(helloShort));
    const first = api.project.get();
    s().setFrame(10);
    s().play();
    s().setZoom(2);
    expect(api.project.get()).toBe(first);
    // Another extension's API object shares the same snapshot.
    expect(createKineticApi("other").project.get()).toBe(first);
    s().applyPayload({ ...payload(helloShort), reason: "reload" });
    expect(api.project.get()).not.toBe(first);
  });
});

describe("api.project.subscribe", () => {
  it("fires when the project changes", () => {
    const api = createKineticApi("ext");
    const spy = vi.fn();
    offs.push(api.project.subscribe(spy));
    s().applyPayload(payload(helloShort));
    expect(spy).toHaveBeenCalledOnce();
    s().closeProject();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("project.subscribe does not fire when only playback changes", () => {
    const api = createKineticApi("ext");
    s().applyPayload(payload(helloShort));
    const spy = vi.fn();
    offs.push(api.project.subscribe(spy));
    s().setFrame(5);
    s().play();
    s().pause();
    s().toast(userText("hi"));
    expect(spy).not.toHaveBeenCalled();
  });

  it("stops after unsubscribe", () => {
    const api = createKineticApi("ext");
    const spy = vi.fn();
    const off = api.project.subscribe(spy);
    off();
    s().applyPayload(payload(helloShort));
    expect(spy).not.toHaveBeenCalled();
  });
});

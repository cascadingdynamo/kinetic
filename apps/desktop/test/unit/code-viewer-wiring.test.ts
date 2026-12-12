/**
 * The Code viewer's wiring to the app (`viewer.ts`, plan Task 25): one store subscription however
 * many Code panels are mounted, gone with the last; the first mount reads once; the shown file is
 * read again when the components are built anew, main's problems change or the app writes code;
 * another project (or none) drops the pin, also while no Code panel is mounted (X, none, X); the
 * scroll a panel had is given back to the next one on the same text (a dock rebuild).
 */
import { describe, expect, it, vi } from "vitest";
import { setPageComponents } from "../../src/ui/page-components.js";
import { registerCodeViewerCommands } from "../../src/ui/panels/code/commands.js";
import type { CodeViewer, FollowedClip, ViewerState } from "../../src/ui/panels/code/follow.js";
import {
  codeViewerWiring,
  createViewerWiring,
  type WiringStore,
} from "../../src/ui/panels/code/viewer.js";
import type { StoreState } from "../../src/ui/store.js";

const projectDoc = {
  tracks: [{ id: "t", kind: "visual", clips: [{ id: "c1", component: "Title", from: 0 }] }],
};

/** A store with just what the wiring reads, and its subscribers counted. */
function fakeStore() {
  type Listener = (now: StoreState, prev: StoreState) => void;
  const listeners = new Set<Listener>();
  let state = {
    project: null,
    problems: [],
    selection: { clips: [], keyframes: [] },
  } as unknown as StoreState;
  const store: WiringStore & { set(p: Partial<StoreState>): void; count(): number } = {
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    set(p) {
      const prev = state;
      state = { ...state, ...p };
      for (const l of [...listeners]) l(state, prev);
    },
    count: () => listeners.size,
  };
  return store;
}
const project = (dir: string, componentCode = "v1") =>
  ({ dir, load: { project: projectDoc, componentCode } }) as unknown as StoreState["project"];

/** A viewer that records what it was told. */
function fakeViewer() {
  const calls: string[] = [];
  let pinned: string | null = null;
  let clip: FollowedClip | null = null;
  const viewer: CodeViewer & { calls: string[]; pin(f: string): void } = {
    calls,
    get: () => ({ pinned, shows: { kind: "nothing" } }) as ViewerState,
    subscribe: () => () => {},
    follow(next) {
      if (next?.clipId === clip?.clipId) return false;
      clip = next;
      calls.push(`follow ${next?.clipId ?? "none"}`);
      return pinned === null;
    },
    refresh: () => calls.push("refresh"),
    setPinned: () => {},
    reset() {
      pinned = null;
      clip = null;
      calls.push("reset");
    },
    pin(f) {
      pinned = f;
    },
  };
  return viewer;
}

function setup() {
  const store = fakeStore();
  const viewer = fakeViewer();
  const applied = new Set<() => void>();
  const w = createViewerWiring({
    viewer,
    store,
    onCodeApplied: (fn) => {
      applied.add(fn);
      return () => applied.delete(fn);
    },
  });
  return { store, viewer, applied, w };
}

describe("the Code viewer's wiring", () => {
  it("Edit waits for the first worker result and cancels if the project or selection changes", async () => {
    const { store, w } = setup();
    store.set({
      project: project("/x"),
      selection: { clips: ["c1"], keyframes: [] },
      checksSettled: false,
    });
    const waiting = w.fileToEdit();
    // The store notifies first; the worker's result is published in the same turn.
    store.set({ checksSettled: true });
    setPageComponents(null, new Map([["Title", "components/Loaded.ts"]]));
    try {
      expect(await waiting).toBe("components/Loaded.ts");
    } finally {
      setPageComponents(null);
    }
    store.set({ checksSettled: false });
    const switched = w.fileToEdit();
    store.set({ project: project("/y") });
    expect(await switched).toBeUndefined();
    const deselected = w.fileToEdit();
    store.set({ selection: { clips: [], keyframes: [] } });
    expect(await deselected).toBeUndefined();
    expect(store.count()).toBe(0);
  });

  it("Edit respects a pin but never opens the stale selection of an unmounted viewer", async () => {
    const { store, viewer, w } = setup();
    store.set({ project: project("/x"), selection: { clips: ["c1"], keyframes: [] } });
    w.followWhileMounted()();
    const last = "components/Former.ts";
    const locateClip = vi.fn(async () => ({ file: last, line: 1 }));
    vi.stubGlobal("window", { kinetic: { project: { locateClip } } });
    try {
      setPageComponents(null, new Map([["Title", "components/Current.ts"]]));
      viewer.get = () => ({ shows: { kind: "code", file: last, text: "" }, pinned: null });
      expect(await w.fileToEdit()).toBe("components/Current.ts");
      store.set({ selection: { clips: [], keyframes: [] } });
      expect(await w.fileToEdit()).toBeNull();
      viewer.get = () => ({ shows: { kind: "code", file: last, text: "" }, pinned: last });
      expect(await w.fileToEdit()).toBe(last);
      expect(locateClip).not.toHaveBeenCalled();
    } finally {
      setPageComponents(null);
      vi.unstubAllGlobals();
    }
  });

  it("updates a followed clip when its entry changes, leaving a pin alone", () => {
    const { store, viewer, w } = setup();
    store.set({ project: project("/x"), selection: { clips: ["c1"], keyframes: [] } });
    const stop = w.followWhileMounted();
    try {
      const file = "components/A.ts";
      setPageComponents(null, new Map([["Title", file]]));
      setPageComponents(
        null,
        new Map([
          ["Title", file],
          ["Box", "components/B.ts"],
        ]),
      );
      expect(viewer.calls).toEqual(["follow c1", "refresh"]);
      viewer.pin(file);
      setPageComponents(null);
      expect(viewer.calls).toEqual(["follow c1", "refresh"]);
    } finally {
      stop();
      setPageComponents(null);
    }
  });

  it("a second mount adds no second subscription; the last unmount takes it away", () => {
    const { store, applied, w } = setup();
    const a = w.followWhileMounted();
    const b = w.followWhileMounted();
    expect(store.count()).toBe(1);
    expect(applied.size).toBe(1);
    a();
    a(); // twice is once
    expect(store.count()).toBe(1);
    b();
    expect(store.count()).toBe(0);
    expect(applied.size).toBe(0);
  });

  it("the first mount reads once: a new clip is one ask, the same clip one re-read", () => {
    const { store, viewer, w } = setup();
    store.set({ project: project("/x"), selection: { clips: ["c1"], keyframes: [] } as never });
    const off = w.followWhileMounted();
    expect(viewer.calls).toEqual(["follow c1"]);
    off();
    viewer.calls.length = 0;
    // a dock rebuild: the same clip, so the file is read again (it may have changed meanwhile)
    w.followWhileMounted()();
    expect(viewer.calls).toEqual(["refresh"]);
  });

  it("reads the shown file again on a new component build, new problems or code the app wrote", () => {
    const { store, viewer, applied, w } = setup();
    store.set({ project: project("/x") });
    const off = w.followWhileMounted();
    viewer.calls.length = 0;
    store.set({ project: project("/x", "v2") });
    store.set({ problems: [] });
    for (const fn of applied) fn();
    expect(viewer.calls.filter((c) => c === "refresh")).toHaveLength(3);
    off();
  });

  it("another project drops the pin while a panel is mounted", () => {
    const { store, viewer, w } = setup();
    const offTrack = w.trackProject();
    store.set({ project: project("/x") });
    const off = w.followWhileMounted();
    viewer.pin("components/Title.ts");
    store.set({ project: project("/y") });
    expect(viewer.get().pinned).toBeNull();
    off();
    offTrack();
  });

  it("X, then no project, then X again drops the pin, with no Code panel mounted", () => {
    const { store, viewer, w } = setup();
    const offTrack = w.trackProject();
    store.set({ project: project("/x") });
    w.followWhileMounted()();
    viewer.pin("components/Title.ts");
    store.set({ project: null });
    store.set({ project: project("/x") });
    expect(viewer.get().pinned).toBeNull();
    offTrack();
  });

  it("gives a panel's scroll back to the next one on the same file and text, never another", () => {
    const { store, w } = setup();
    const offTrack = w.trackProject();
    store.set({ project: project("/x") });
    const mark = { at: 600 } as never;
    w.rememberScroll("components/Title.ts", "text", mark);
    expect(w.scrollFor("components/Title.ts", "text")).toBe(mark);
    expect(w.scrollFor("components/Title.ts", "changed")).toBeUndefined();
    expect(w.scrollFor("components/Logo.ts", "text")).toBeUndefined();
    store.set({ project: project("/y") });
    expect(w.scrollFor("components/Title.ts", "text")).toBeUndefined();
    offTrack();
  });

  it("trackProject's stop unsubscribes: a later project change leaves the pin (re-review n3)", () => {
    const { store, viewer, w } = setup();
    store.set({ project: project("/x") });
    const offTrack = w.trackProject();
    expect(store.count()).toBe(1);
    offTrack();
    expect(store.count()).toBe(0);
    viewer.pin("components/Title.ts");
    store.set({ project: project("/y") });
    expect(viewer.get().pinned).toBe("components/Title.ts");
  });

  it("the Code commands' stop stops the project tracking they started (re-review n3)", () => {
    const off = vi.fn();
    const track = vi.spyOn(codeViewerWiring, "trackProject").mockReturnValue(off);
    try {
      const stop = registerCodeViewerCommands();
      expect(track).toHaveBeenCalledTimes(1);
      expect(off).not.toHaveBeenCalled();
      stop();
      expect(off).toHaveBeenCalledTimes(1);
    } finally {
      track.mockRestore();
    }
  });
});

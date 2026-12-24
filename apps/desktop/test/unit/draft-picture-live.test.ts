/** The picture's part of the draft review (#401) as it runs: what it takes from the Preview, what it
    never gives back, and when it asks for a picture again. There is no DOM here: React's hooks are
    replaced by a small stand-in, and the elements are read as the component returns them. */
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DraftReview, ProjectPayload } from "../../src/shared/bridge.js";
import { setOverlay } from "../../src/ui/commands/overlays.js";
import {
  type Command,
  getCommands,
  installKeyHandler,
  registerCommand,
} from "../../src/ui/commands/registry.js";
import { DraftPicture } from "../../src/ui/drafts/DraftPicture.js";
import { registerDraftReviewOverlay } from "../../src/ui/drafts/DraftReviewDialog.js";
import type { PicturesState, Wanted } from "../../src/ui/drafts/pictures.js";
import { Scrubber } from "../../src/ui/look/kit/Scrubber.js";
import { SegmentedControl } from "../../src/ui/look/kit/SegmentedControl.js";
import { registerPlaybackCommands } from "../../src/ui/panels/preview/commands.js";
import { registerTimelineCommands } from "../../src/ui/panels/timeline/commands.js";
import { useStore } from "../../src/ui/store.js";
import { MAIN_WINDOW } from "../../src/ui/window-scope.js";

type Hook = { value?: unknown; deps?: unknown[] | undefined };
type View = { scale: unknown; onScale(s: number): void; onCenter(c: unknown): void };
const page = vi.hoisted(() => ({
  hooks: [] as unknown[],
  at: 0,
  effects: [] as (() => void)[],
  pictures: {} as unknown,
  asked: [] as unknown[],
  view: undefined as unknown,
  ticks: [] as (() => void)[],
  moves: { fit: vi.fn(), zoomBy: vi.fn(), stepBy: vi.fn() },
}));
vi.mock("react", async (original) => {
  const hook = (first: () => object) => {
    page.hooks[page.at] ??= first();
    return page.hooks[page.at++] as Hook;
  };
  const useEffect = (run: () => void, deps?: unknown[]) => {
    const h = hook(() => ({}));
    if (h.deps && deps?.every((d, i) => Object.is(d, h.deps?.[i]))) return;
    h.deps = deps;
    page.effects.push(() => {
      (h.value as (() => void) | undefined)?.();
      h.value = run();
    });
  };
  return {
    ...(await original<typeof import("react")>()),
    useState(first: unknown) {
      const h = hook(() => ({ value: typeof first === "function" ? first() : first }));
      const set = (v: unknown) => {
        h.value = typeof v === "function" ? v(h.value) : v;
      };
      return [h.value, set];
    },
    useRef: (current: unknown) => hook(() => ({ value: { current } })).value,
    useSyncExternalStore: (_: unknown, get: () => unknown) => get(),
    useEffect,
    useLayoutEffect: useEffect,
  };
});
vi.mock("../../src/ui/store.js", async (original) => {
  const real = await original<typeof import("../../src/ui/store.js")>();
  const pick = (f: (s: unknown) => unknown) => f(real.useStore.getState());
  return { ...real, useStore: Object.assign(pick, real.useStore) };
});
vi.mock("../../src/ui/drafts/pictures.js", () => ({
  draftPictures: () => ({
    get: () => page.pictures,
    subscribe: () => () => {},
    attach() {},
    end() {},
    show: (w: unknown) => page.asked.push(w),
  }),
}));
vi.mock("../../src/ui/look/kit/Viewport.js", () => ({
  Viewport: "div",
  useViewport: (v: unknown) => {
    page.view = v;
    return { scale: 1, ...page.moves };
  },
}));
vi.mock("../../src/ui/look/kit/host-window.js", () => ({
  useHostWindow: () => ({
    devicePixelRatio: 1,
    requestAnimationFrame: (f: () => void) => page.ticks.push(f),
    cancelAnimationFrame() {},
  }),
}));
vi.mock("../../src/ui/settings/time-format.js", () => ({ useTimeFormat: () => "frames" }));

const side = (key: string, length: number, fps = 30) => ({ key, length, fps, ready: true });
const both: PicturesState = {
  current: side("c", 100),
  draft: side("d", 150),
  timings: { current: { fps: 30, length: 100 }, draft: { fps: 30, length: 150 } },
};
const doc = { settings: { fps: 30, durationFrames: 100 }, tracks: [] };
const read = (over: Partial<ProjectPayload> = {}) =>
  useStore.getState().applyPayload({
    dir: "/p",
    name: "p",
    load: { project: doc, componentCode: "", assets: [] },
    problems: [],
    changed: [],
    reason: "reload",
    ...over,
  });
const review = { revision: "r", project: "p", components: 1 } as DraftReview;
const look = { review, choices: [], wanted: [], changed: 0, made: "" };
const state = { look, version: "draft", failed: "", busy: false };
const asked = () => page.asked as Wanted[];
const view = () => page.view as View;

/** Every element of the picture's part, as React would have it now. */
function render() {
  page.at = 0;
  const all: ReactElement<Record<string, unknown>>[] = [];
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) for (const each of n) walk(each);
    if (!n || typeof n !== "object" || !("props" in n)) return;
    const el = n as ReactElement<Record<string, unknown>>;
    all.push(el);
    walk(el.props.children);
  };
  walk(
    DraftPicture({
      draft: { agent: "Agent", id: "a" },
      session: { show() {} } as never,
      state: state as never,
      explain: () => ({}) as never,
    }),
  );
  for (const run of page.effects.splice(0)) run();
  return all;
}
const ruler = () => render().find((e) => e.type === Scrubber)?.props as Record<string, unknown>;
const play = () => {
  const press = render().find((e) => "data-draft-play" in e.props)?.props.onClick;
  (press as (() => void) | undefined)?.();
};

const initial = useStore.getState();
beforeEach(() => {
  Object.assign(page, { hooks: [], effects: [], asked: [], ticks: [], pictures: both });
  useStore.setState(initial, true);
  read({ reason: "open" });
  useStore.getState().setFrame(40);
  useStore.getState().setZoom(0.5);
  useStore.getState().setCenter({ x: 7, y: 8 } as never);
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("starts at the Preview's frame and zoom, and pauses it when it was playing", () => {
  useStore.getState().play();
  render();
  expect(asked().map((w) => w.frame)).toEqual([40]);
  expect(view()).toMatchObject({ scale: 0.5, center: { x: 7, y: 8 } });
  expect(useStore.getState().playback).toMatchObject({ playing: false, frame: 40 });
});

it("keeps its frame, zoom and Play to itself", () => {
  render();
  const { playback, view: before } = useStore.getState();
  view().onScale(2);
  view().onCenter({ x: 1, y: 1 });
  (ruler().onChange as (f: number) => void)(60);
  expect(ruler().value).toBe(60);
  expect(view()).toMatchObject({ scale: 2, center: { x: 1, y: 1 } });
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  play();
  render();
  now = 500;
  page.ticks.shift()?.();
  expect(ruler().value).toBe(75);
  expect(asked().at(-1)?.frame).toBe(75);
  expect(useStore.getState().playback).toEqual(playback);
  expect(useStore.getState().view).toEqual(before);
});

describe("a draft of another frame rate", () => {
  /** Current: 100 frames at 30 fps; the draft at `fps`, `length` frames long. */
  const draftAt = (fps: number, length: number) => {
    page.pictures = {
      current: side("c", 100),
      draft: side("d", length, fps),
      timings: { current: { fps: 30, length: 100 }, draft: { fps, length } },
    };
  };
  const show = (version: string) => {
    state.version = version;
    return ruler();
  };
  afterEach(() => {
    state.version = "draft";
  });

  it("shows the moment the playhead is on, in both versions, however often it changes", () => {
    draftAt(24, 80);
    for (const frame of [40, 41, 42]) {
      page.hooks = [];
      useStore.getState().setFrame(frame);
      for (let i = 0; i < 3; i++) {
        expect(show("draft")).toMatchObject({
          value: Math.round(frame * 0.8),
          fps: 24,
          frames: 80,
        });
        expect(show("current")).toMatchObject({ value: frame, fps: 30, frames: 100 });
      }
    }
  });

  it("stays on the moment when the draft's rate gets known after its first ask", () => {
    page.pictures = { timings: {} };
    expect(ruler()).toMatchObject({ value: 40, fps: 30 });
    draftAt(60, 200);
    expect(ruler()).toMatchObject({ value: 80, fps: 60 });
  });

  it("has the last frame of both, and is as long as the longer one", () => {
    // 104 frames at 60 fps are as long as 42 at 24, though 42 back at 60 are 105
    page.pictures = {
      current: side("c", 104, 60),
      draft: side("d", 42, 24),
      timings: { current: { fps: 60, length: 104 }, draft: { fps: 24, length: 42 } },
    };
    expect(show("current").frames).toBe(104);
    expect(show("draft").frames).toBe(42);
    // Current's 3.3 s last on the ruler of a 2 s draft at 60 fps
    draftAt(60, 120);
    expect(show("draft").frames).toBe(200);
    // a draft one second longer
    draftAt(60, 260);
    expect(show("current").frames).toBe(130);
    page.hooks = [];
    useStore.getState().setFrame(99);
    draftAt(15, 50);
    expect(show("draft")).toMatchObject({ value: 49, frames: 50 });
  });
});

it.each([
  ["changed", {}],
  ["no longer build", { load: null }],
])("asks for the picture again when the project's files %s", (_, over) => {
  render();
  render();
  expect(asked()).toHaveLength(1);
  // an image or a component's code: project.json and so the review stay the same
  read(over);
  render();
  expect(asked()).toHaveLength(2);
  expect(asked()[1]?.files).not.toBe(asked()[0]?.files);
});

describe("the app's keys in the review", () => {
  const offs: (() => void)[] = [];
  const keys = new EventTarget();
  const inDialog = {
    tagName: "DIV",
    getAttribute: () => null,
    closest: (selector: string) => (selector === "dialog" ? {} : null),
  };
  /** Presses a shortcut with the focus in the dialog; the ruler's frame after it. */
  const press = (shortcut: string) => {
    render();
    const parts = shortcut.split("+");
    const key = parts.pop() ?? "";
    const e = Object.assign(new Event("keydown", { cancelable: true }), {
      key: key === "Space" ? " " : key,
      ctrlKey: parts.includes("Ctrl"),
      altKey: parts.includes("Alt"),
      shiftKey: parts.includes("Shift"),
    });
    Object.defineProperty(e, "target", { value: inDialog });
    page.ticks.length = 0;
    keys.dispatchEvent(e);
    return ruler().value;
  };
  let now = 0;
  /** The ruler's frame `ms` after the last key; undefined: it plays nothing. */
  const after = (ms: number) => {
    const tick = page.ticks.at(-1);
    now += ms;
    tick?.();
    return tick && ruler().value;
  };
  beforeEach(() => {
    now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    offs.push(
      registerDraftReviewOverlay(),
      registerPlaybackCommands(),
      registerTimelineCommands(),
      installKeyHandler(keys as never, MAIN_WINDOW),
    );
    setOverlay("draftReview", { in: MAIN_WINDOW });
    for (const move of Object.values(page.moves)) move.mockClear();
  });
  afterEach(() => {
    setOverlay(null, { in: MAIN_WINDOW });
    for (const off of offs.splice(0).reverse()) off();
  });

  it("steps, plays and zooms the picture, and leaves the project and the Preview alone", () => {
    render();
    const { project, playback, view: before } = useStore.getState();
    expect(press("ArrowLeft")).toBe(39);
    expect(press("ArrowRight")).toBe(40);
    expect(press("Shift+ArrowRight")).toBe(70);
    expect(press("Shift+ArrowLeft")).toBe(40);
    expect(press("End")).toBe(149);
    expect(press("ArrowRight")).toBe(149);
    expect(press("Home")).toBe(0);
    press("ArrowRight");
    press("Space");
    expect(after(500)).toBe(16);
    // it plays on from where a jump put it, and a step pauses it
    press("End");
    press("Home");
    expect(after(500)).toBe(15);
    expect(press("ArrowRight")).toBe(16);
    expect(after(500)).toBeUndefined();

    press("L");
    press("L");
    expect(after(500)).toBe(46);
    press("J");
    expect(after(500)).toBe(31);
    press("K");
    expect(after(500)).toBeUndefined();
    // back to where Play started
    expect(press("Enter")).toBe(16);

    press("=");
    press("-");
    press("Ctrl+ArrowRight");
    press("Ctrl+Shift+ArrowUp");
    expect(page.moves.zoomBy).toHaveBeenCalledTimes(2);
    expect(page.moves.stepBy.mock.calls).toEqual([
      [0.25, 0],
      [0, -1],
    ]);
    const { project: p, playback: pb, view: v } = useStore.getState();
    expect([p, pb, v]).toEqual([project, playback, before]);
  });

  it("goes to the last frame of the version shown on End, not of the longer one", () => {
    const shown = state.version;
    state.version = "current";
    try {
      expect(press("End")).toBe(99);
      // back from where the shorter version has no picture
      (ruler().onChange as (f: number) => void)(120);
      expect(press("End")).toBe(99);
    } finally {
      state.version = shown;
    }
    expect(press("End")).toBe(149);
  });

  it("keeps the arrows of its version switch for the keyboard's focus", () => {
    const pick = render().find((e) => e.type === SegmentedControl);
    expect(pick?.props.keyboardFocusOnly).toBe(true);
  });

  it("follows the user's own bindings, also for Fit and 100%", () => {
    const bound: Record<string, string> = {
      "playback.stepBack": "F7",
      "view.zoomFit": "F8",
      "view.zoom100": "F9",
    };
    const commands = getCommands().filter((c) => c.id in bound);
    // the playback commands, whose keys these are
    offs[1]?.();
    for (const c of commands)
      offs.push(registerCommand({ ...c, shortcut: bound[c.id] as string } as Command));
    expect(press("F7")).toBe(39);
    expect(press("ArrowLeft")).toBe(39);
    press("F8");
    expect(page.moves.fit).toHaveBeenCalledOnce();
    press("F9");
    render();
    expect(view().scale).toBe(1);
  });

  it("steps and returns to where Play started in frames of the version shown", () => {
    page.pictures = {
      current: side("c", 100),
      draft: side("d", 80, 24),
      timings: { current: { fps: 30, length: 100 }, draft: { fps: 24, length: 80 } },
    };
    // frame 40 at 30 fps is 32 at 24
    expect(press("ArrowRight")).toBe(33);
    expect(press("ArrowLeft")).toBe(32);
    press("Space");
    expect(after(500)).toBe(44);
    state.version = "current";
    try {
      expect(press("ArrowRight")).toBe(56);
      expect(press("Enter")).toBe(40);
    } finally {
      state.version = "draft";
    }
  });

  it("does nothing for what the picture hasn't got: loop, edit points, the Timeline's view", () => {
    render();
    const before = useStore.getState();
    for (const key of ["Shift+L", "ArrowUp", "ArrowDown", "Alt+=", "I", "O", "G", "F", "S"])
      expect(press(key), key).toBe(40);
    expect(useStore.getState()).toBe(before);
  });

  it("holds while Accept writes, and lets go once the review closed", () => {
    render();
    (state as { busy: boolean }).busy = true;
    expect(press("ArrowRight")).toBe(40);
    (state as { busy: boolean }).busy = false;
    expect(press("ArrowRight")).toBe(41);
    setOverlay(null, { in: MAIN_WINDOW });
    const e = Object.assign(new Event("keydown", { cancelable: true }), { key: "ArrowRight" });
    keys.dispatchEvent(e);
    expect(useStore.getState().playback.frame).toBe(41);
    expect(ruler().value).toBe(41);
  });
});

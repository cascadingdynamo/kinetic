/** The picture's part of the draft review (#401) as it runs: what it takes from the Preview, what it
    never gives back, and when it asks for a picture again. There is no DOM here: React's hooks are
    replaced by a small stand-in, and the elements are read as the component returns them. */
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DraftReview, ProjectPayload } from "../../src/shared/bridge.js";
import { DraftPicture } from "../../src/ui/drafts/DraftPicture.js";
import type { PicturesState, Wanted } from "../../src/ui/drafts/pictures.js";
import { Scrubber } from "../../src/ui/look/kit/Scrubber.js";
import { useStore } from "../../src/ui/store.js";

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
    page.effects.push(run);
  };
  return {
    ...(await original<typeof import("react")>()),
    useState(first: unknown) {
      const h = hook(() => ({ value: typeof first === "function" ? first() : first }));
      const set = (v: unknown) => {
        h.value = v;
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
    return { scale: 1, fit() {} };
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

const side = (key: string, length: number) => ({ key, length, fps: 30, ready: true });
const both: PicturesState = {
  current: side("c", 100),
  draft: side("d", 150),
  lengths: { current: 100, draft: 150 },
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

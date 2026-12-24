/** The picture's part of the draft review (#401) as it is on the page in each state: which version
    can be chosen, what stands in the picture's place, and what a screen reader hears. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DraftReview } from "../../src/shared/bridge.js";
import { t } from "../../src/shared/strings/index.js";
import { DraftPicture } from "../../src/ui/drafts/DraftPicture.js";
import type { PicturesState } from "../../src/ui/drafts/pictures.js";
import type { ReviewState } from "../../src/ui/drafts/review-session.js";
import { useStore } from "../../src/ui/store.js";

const page = vi.hoisted(() => ({ pictures: {} as unknown }));
vi.mock("../../src/ui/drafts/pictures.js", () => ({
  draftPictures: () => ({ get: () => page.pictures, subscribe: () => () => {} }),
}));
// what React reads outside a window is the first state: here the one now
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useSyncExternalStore: (_: unknown, get: () => unknown) => get(),
  };
});

const side = (key: string, length: number) => ({ key, length, fps: 30, ready: true });
const both: PicturesState = {
  current: side("c", 100),
  draft: side("d", 150),
  timings: { current: { fps: 30, length: 100 }, draft: { fps: 30, length: 150 } },
  shown: { key: "d", version: "draft", frame: 40, width: 1920, height: 1080, errors: [] },
  arrived: { version: "draft", nth: 1 },
};
const render = (pictures: PicturesState, state: Partial<ReviewState> = {}, frame = 40) => {
  page.pictures = pictures;
  useStore.setState((s) => ({ playback: { ...s.playback, frame } }));
  const review = { revision: "r", project: "p", components: 1 } as DraftReview;
  const html = renderToStaticMarkup(
    createElement(DraftPicture, {
      draft: { agent: "Agent", id: "a" },
      session: { show: () => {} } as never,
      state: {
        look: { review, choices: [], wanted: [], changed: 0, made: "" },
        version: "draft",
        failed: "",
        busy: false,
        ...state,
      } as ReviewState,
      explain: () => ({ what: t("drafts.error.unloaded") }),
    }),
  );
  const said = [...html.matchAll(/role="status"[^>]*>([^<]*)</g)].map((m) => m[1]);
  const place = /data-state="(\w+)"/.exec(html)?.[1];
  const draftOption = /<button[^>]*data-value="draft"[^>]*>/.exec(html)?.[0] ?? "";
  return { html, said, place, draftOption, busy: html.includes('aria-busy="true"') };
};
beforeEach(() => {
  vi.stubGlobal("window", { devicePixelRatio: 1 });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("shows the draft at the Preview's frame and says once that it is there", () => {
  const first = render(both);
  expect(first).toMatchObject({ place: "drawn", busy: false });
  expect(first.html).toContain('data-draft-picture="draft:40"');
  expect(first.said).toEqual(["Picture of Draft updated", "", ""]);
  // another frame, or the other version from the switch, says nothing new
  const next = { ...both, shown: { ...(both.shown as object), frame: 41 } } as PicturesState;
  expect(render(next, {}, 41).said).toEqual(first.said);
});

it("keeps the old picture, marked busy, while another is on its way", () => {
  expect(render({ ...both, draft: { key: "d2", ready: false } })).toMatchObject({
    place: "old",
    busy: true,
  });
  const { shown, arrived, ...none } = both;
  const first = render(none);
  expect(first).toMatchObject({ place: "none", busy: true, said: ["", "", ""] });
  expect(first.html).toContain(t("drafts.picture.loading"));
});

it("says that a version ends before the frame, on a ruler as long as the longer one", () => {
  const at = { ...both, shown: undefined, arrived: undefined } as unknown as PicturesState;
  const past = render(at, { version: "current" }, 120);
  expect(past).toMatchObject({
    place: "none",
    busy: false,
    said: ["", "Current ends before this frame.", ""],
  });
  expect(past.html).toContain('aria-valuemax="149"');
});

it("says which clip couldn't be drawn, and why, over the picture and to a screen reader", () => {
  const failed = (...errors: object[]) =>
    ({ ...both, shown: { ...(both.shown as object), errors } }) as PicturesState;
  const title = { clipId: "title", message: "Took longer than 3 seconds" };
  const one = render(failed(title));
  expect(one).toMatchObject({ place: "drawn", busy: false });
  expect(one.html).toContain("data-draft-clips");
  expect(one.said[2]).toBe("Couldn&#x27;t draw clip title. Took longer than 3 seconds");
  const two = render(failed(title, { clipId: "box", message: "no" }));
  expect(two.said[2]).toBe("Couldn&#x27;t draw 2 clips. title: Took longer than 3 seconds");
  // the old picture's clips say nothing of the one on its way
  const next = render({ ...failed(title), draft: { key: "d2", ready: false } });
  expect(next.html).not.toContain("data-draft-clips");
  // Current is drawn with a clip missing, and Draft is off: both are said
  const current = { key: "c", version: "current", frame: 40, width: 1, height: 1, errors: [title] };
  const off = render({ ...both, shown: current } as unknown as PicturesState, {
    version: "current",
    undrawn: { code: "drafts.crashed", detail: "" },
  });
  expect(off.html).toContain("data-draft-clips");
  expect(off.html).toContain("data-draft-undrawn");
});

it("shows the ruler once the draft's length is known, so that its playhead never moves by itself", () => {
  const waits = 'data-state="waits"';
  expect(render({ timings: {} }).html).toContain(waits);
  expect(render(both).html).not.toContain(waits);
  const undrawn = { code: "drafts.undrawable", detail: "" };
  expect(render({ timings: {} }, { version: "current", undrawn }).html).not.toContain(waits);
  expect(render({ timings: {} }, { version: "current", failed: "x" }).html).not.toContain(waits);
});

it("turns Draft off with the reason when it can't be drawn", () => {
  const { draft, ...rest } = both;
  const off = render(rest, {
    version: "current",
    undrawn: { code: "drafts.undrawable", detail: "Card.ts: no" },
  });
  const why = "Can&#x27;t draw the draft: Card.ts: no";
  expect(off.draftOption).toContain('aria-disabled="true"');
  expect(off.said).toContain(why);
  expect(off.html).toContain("data-draft-undrawn");
  // a review that failed is explained in the dialog's footer: here only the switch says why
  const failed = render(rest, { version: "current", failed: "drafts.unloaded" });
  expect(failed.draftOption).toContain('aria-disabled="true"');
  expect(failed.html).not.toContain("data-draft-undrawn");
});

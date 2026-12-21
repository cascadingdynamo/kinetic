/** The Preview's overlay and the editor draw a set with one picture; the editor adds its own marks. */
import { BUILTIN_SETS, DEVICES, writeZoneSetFile, type ZoneSet } from "@kinetic/project";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hostWindowContext } from "../../src/ui/look/kit/host-window.js";
import { SafeZonesOverlay } from "../../src/ui/panels/preview/SafeZones.js";
import { addArea, type Draft, editArea, openDraft } from "../../src/ui/safe-zones/editor/draft.js";
import { Areas } from "../../src/ui/safe-zones/editor/Fields.js";
import { preview } from "../../src/ui/safe-zones/editor/preview.js";
import { Stage } from "../../src/ui/safe-zones/editor/Stage.js";
import { type EditorSession, session } from "../../src/ui/safe-zones/editor/session.js";
import { loadZoneLibrary, resetZoneLibrary } from "../../src/ui/safe-zones/library.js";
import { useStore } from "../../src/ui/store.js";

// Static markup reads a store's server snapshot, which the app's stores don't have.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const useSyncExternalStore: typeof react.useSyncExternalStore = (subscribe, get) =>
    react.useSyncExternalStore(subscribe, get, get);
  return {
    ...react,
    useSyncExternalStore,
    default: { ...react, useSyncExternalStore },
  };
});

vi.mock("../../src/ui/store.js", async (original) => {
  const store = await original<typeof import("../../src/ui/store.js")>();
  const read = (pick: (s: unknown) => unknown) => pick(store.useStore.getState());
  return { ...store, useStore: Object.assign(read, store.useStore) };
});

const video = { w: 1080, h: 1920 };
const wide = { w: 1920, h: 1080 };

function stage(editor: EditorSession, size = video, draw = false, showing = true) {
  const noop = () => {};
  return renderToStaticMarkup(
    h(
      hostWindowContext.Provider,
      { value: { devicePixelRatio: 1 } as Window },
      h(Stage, {
        editor,
        video: size,
        draw,
        showing,
        full: false,
        setDraw: noop,
        show: noop,
        activate: noop,
      }),
    ),
  );
}
/** The picture alone, without the id React gives its hatch. */
function picture(markup: string) {
  const svg = markup.match(/<svg class="k-safe-svg".*?<\/svg>/)?.[0];
  if (!svg) throw new Error("no picture");
  const id = svg.match(/<pattern id="([^"]+)"/)?.[1];
  return id ? svg.replaceAll(id, "hatch") : svg;
}
/** An area's own opening tag on the stage. */
const areaTag = (markup: string, id: string | null) =>
  markup.match(new RegExp(`<div[^>]*data-zone-area="${id}"[^>]*>`))?.[0];

afterEach(() => {
  resetZoneLibrary();
  useStore.getState().setSafeZones({ set: null, viewer: null, crop: true });
});

describe("the picture of a set", () => {
  it.each(BUILTIN_SETS.map((s) => [s.id, s] as const))(
    "is the same in the Preview and in the editor: %s",
    async (_id, builtIn) => {
      const { app: _app, viewer: _viewer, ...fields } = builtIn;
      const set: ZoneSet = { ...fields, id: "user.mine", screens: builtIn.screens.slice(0, 1) };
      const written = writeZoneSetFile(set, DEVICES);
      if (!written.ok) throw new Error(written.reason);
      await loadZoneLibrary(async () => [{ file: "mine.json", json: written.file }]);
      useStore.getState().setSafeZones({ set: "user.mine", viewer: null, crop: true });
      const shown = renderToStaticMarkup(h(SafeZonesOverlay, { width: video.w, height: video.h }));
      expect(picture(shown)).toContain("data-safe-veil");
      expect(picture(stage(session(openDraft(set, video))))).toBe(picture(shown));
    },
  );
});

describe("the editor's marks over the picture", () => {
  const always = addArea(openDraft(null, video), { x: 100, y: 100 }, { x: 400, y: 300 });
  const both = addArea(always, { x: 100, y: 900 }, { x: 400, y: 1200 });

  it("outlines the selected area with its handles, and only that one", () => {
    const markup = stage(session(both));
    expect(areaTag(markup, both.selected)).toContain('data-selected="true"');
    expect(areaTag(markup, always.selected)).toContain('data-selected="false"');
    expect(markup.match(/data-zone-handle/g)).toHaveLength(8);
    expect(markup.match(/data-drawn="true"/g)).toHaveLength(2);
  });

  it("draws the area being drawn into the picture at once", () => {
    const editor = session(always);
    const before = picture(stage(editor, video, true));
    const drag = editor.beginDrag();
    drag?.(both);
    const during = stage(editor, video, true);
    expect(picture(during)).not.toBe(before);
    expect(areaTag(during, both.selected)).toContain('data-selected="true"');
    drag?.("commit");
    expect(picture(stage(editor))).toBe(picture(during));
  });

  it("marks what the picture leaves out: hidden optional areas, and areas over the bars", () => {
    const drawn = (d: Draft, size: typeof video, avoid = true) =>
      preview(d, size, avoid).undrawn.map((r) => r.id);
    const optional = editArea(both, { sometimes: true });
    expect(drawn(optional, video)).toEqual([]);
    expect(drawn(optional, video, false)).toEqual([both.selected]);
    // a 16:9 video fits this tall screen from y 656 to 1264
    expect(drawn(both, wide)).toEqual([always.selected]);
    expect(areaTag(stage(session(both), wide), always.selected)).toContain('data-drawn="false"');
  });

  it("shows neither while areas are hidden", () => {
    const markup = stage(session(both), video, false, false);
    expect(markup).not.toContain("k-safe-svg");
    expect(markup).not.toContain("data-zone-area");
  });

  it("gives the list's swatches the same veil and hatch", () => {
    const markup = renderToStaticMarkup(
      h(Areas, { editor: session(editArea(both, { sometimes: true })), activate: () => {} }),
    );
    expect(markup.match(/class="k-safe-key"/g)).toHaveLength(2);
    expect(markup.match(/k-safe-veil/g)).toHaveLength(1);
    expect(markup.match(/k-safe-hatch-bar/g)).toHaveLength(1);
  });
});

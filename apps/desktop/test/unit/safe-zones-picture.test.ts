/** The Preview's overlay and the editor draw a set with one picture; the editor adds its own marks. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_SETS, DEVICES, writeZoneSetFile, type ZoneSet } from "@kinetic/project";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hostWindowContext } from "../../src/ui/look/kit/host-window.js";
import { SafeZonesOverlay } from "../../src/ui/panels/preview/SafeZones.js";
import { addArea, editArea, moveArea, openDraft } from "../../src/ui/safe-zones/editor/draft.js";
import { Areas } from "../../src/ui/safe-zones/editor/Fields.js";
import { preview } from "../../src/ui/safe-zones/editor/preview.js";
import { Stage } from "../../src/ui/safe-zones/editor/Stage.js";
import { type EditorSession, session } from "../../src/ui/safe-zones/editor/session.js";
import { loadZoneLibrary, resetZoneLibrary } from "../../src/ui/safe-zones/library.js";
import { useStore } from "../../src/ui/store.js";
import { stripComments, UI_DIR } from "./look-scan.js";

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
  // Hashes of the picture with and without crop marks, made before the editor shared it. A change
  // here changes what the Preview shows: update them only when that is the intent.
  it.each([
    ["tiktok", "9c72f1c5e38d4081"],
    ["shorts", "8c75f46417ff7afe"],
    ["reels", "b8a10279f451a9cf"],
    ["user.tiktok", "e0684f67075f7d05"],
    ["user.tiktok-ios", "cc9976c36cd9e0ab"],
    ["user.shorts", "8c75f46417ff7afe"],
    ["user.reels", "9f724df2eb3e08d7"],
    ["user.reels-msg", "2960d53873b796cb"],
  ])("looks in the Preview as it did: %s", async (id, before) => {
    await loadZoneLibrary(async () =>
      BUILTIN_SETS.map(({ app: _app, viewer: _viewer, ...set }) => {
        const written = writeZoneSetFile({ ...set, id: `user.${set.id}` }, DEVICES);
        if (!written.ok) throw new Error(written.reason);
        return { file: `${set.id}.json`, json: written.file };
      }),
    );
    const hash = createHash("sha256");
    for (const crop of [true, false]) {
      useStore.getState().setSafeZones({ set: id, viewer: null, crop });
      const shown = h(SafeZonesOverlay, { width: video.w, height: video.h });
      hash.update(picture(renderToStaticMarkup(shown)));
    }
    expect(hash.digest("hex").slice(0, 16)).toBe(before);
  });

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

  it.each(["move", "se"] as const)("follows the area through a drag: %s", (handle) => {
    const editor = session(both);
    const seen = [picture(stage(editor))];
    const drag = editor.beginDrag();
    for (const by of [20, 40]) {
      drag?.(moveArea(both, handle, by, by));
      seen.push(picture(stage(editor)));
    }
    expect(new Set(seen).size).toBe(3);
    drag?.("commit");
    const moved = openDraft(editor.draft().set, video);
    expect(picture(stage(session(moved)))).toBe(seen[2]);
  });

  it("keeps a mark for every area: nested, tiny, covering everything, hidden or over the bars", () => {
    let d = addArea(openDraft(null, video), { x: 0, y: 0 }, { x: 1080, y: 1920 });
    d = addArea(d, { x: 100, y: 100 }, { x: 900, y: 900 });
    d = addArea(d, { x: 300, y: 300 }, { x: 301, y: 301 });
    d = editArea(addArea(d, { x: 400, y: 400 }, { x: 500, y: 500 }), { sometimes: true });
    for (const size of [video, wide])
      for (const avoid of [true, false])
        expect(preview(d, size, avoid).areas.map((r) => r.id)).toEqual(
          d.set.regions.map((r) => r.id),
        );
    const markup = stage(session(d), wide);
    for (const r of d.set.regions)
      expect(areaTag(markup, r.id)).toContain(`data-optional="${!!r.sometimes}"`);
  });

  it("outlines every area faintly, dashed for Sometimes; hover and selection are stronger", () => {
    const css = stripComments(
      readFileSync(join(UI_DIR, "safe-zones/editor/editor.css"), "utf8"),
      "css",
    );
    const outlines = [...css.matchAll(/([^{}]*\.k-zone-area[^{}]*)\{([^}]*)\}/g)].flatMap((m) =>
      [...(m[2] as string).matchAll(/(outline(?:-color|-style|-width)?): ([^;]+);/g)].map((o) => [
        (m[1] as string).trim(),
        o[1],
        o[2],
      ]),
    );
    // room for both lines of the outline, however small the area
    expect(css).toMatch(/\.k-zone-area \{[^}]*min-width: calc\(3 \* var\(--k-line-w\)\);/);
    expect(css).toMatch(/\.k-zone-area \{[^}]*min-height: calc\(3 \* var\(--k-line-w\)\);/);
    const other = '.k-zone-area[data-selected="false"]';
    expect(outlines).toEqual([
      [".k-zone-area", "outline", "var(--k-line-w) solid var(--k-safe-line-faint)"],
      ['.k-zone-area[data-optional="true"][data-selected="false"]', "outline-style", "dashed"],
      [`.k-zone-screen[data-draw="false"] ${other}:hover`, "outline-color", "var(--k-dim)"],
      ['.k-zone-area[data-selected="true"]', "outline-width", "var(--k-line-w-strong)"],
      ['.k-zone-area[data-selected="true"]', "outline-color", "var(--k-accent)"],
    ]);
  });

  it("gives the strips a screen crops another ground than clear video", () => {
    const cover = { ...both, set: { ...both.set, fit: "cover" as const } };
    const shown = stage(session(cover), wide).match(/k-zone-shown" style="([^"]*)"/)?.[1];
    // a 1080 wide screen shows 607.5 of the video's 1920 px
    expect(shown).toBe("--zone-x:0.341796875;--zone-y:0;--zone-w:0.31640625;--zone-h:1");
  });

  it("draws no status bar marks in a set without areas", () => {
    expect(picture(stage(session(openDraft(null, video))))).not.toMatch(/<circle/);
    expect(picture(stage(session(always)))).toMatch(/<circle/);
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

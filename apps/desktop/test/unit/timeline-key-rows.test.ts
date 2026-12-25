import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { userText } from "../../src/shared/strings/index.js";
import { TimelineClip } from "../../src/ui/look/kit/TimelineClip.js";
import { hitTest } from "../../src/ui/panels/timeline/model/hit-test.js";
import { layoutLanes } from "../../src/ui/panels/timeline/model/lanes.js";
import { buildTimeline } from "../../src/ui/panels/timeline/model/model.js";
import {
  playheadKeyFrame,
  TIMELINE_DIMS,
  timelineScene,
} from "../../src/ui/panels/timeline/scene.js";
import { KEY_PX } from "../../src/ui/panels/timeline/use-lanes-pointer.js";

const model = buildTimeline({
  tracks: [
    {
      id: "t",
      kind: "visual",
      clips: [
        {
          id: "title",
          component: "Text",
          from: 10,
          duration: 20,
          transform: {
            x: {
              keyframes: [
                { id: "a", frame: 10, value: 1, easing: "easeOutCubic" },
                { id: "b", frame: 19, value: 7, easing: { cubicBezier: [0.1, 0.2, 0.3, 0.4] } },
              ],
            },
          },
          props: {
            align: { keyframes: [{ id: "c", frame: 19, value: "left" }] },
            font: { keyframes: [{ id: "d", frame: 22, value: "type", easing: "linear" }] },
          },
          modifiers: [
            {
              id: "0",
              type: "Blur",
              props: { radius: { keyframes: [{ id: "e", frame: 20, value: 4, easing: "hold" }] } },
            },
          ],
        },
        {
          id: "tiny",
          component: "Rect",
          from: 45,
          duration: 1,
          transform: { x: { keyframes: [{ id: "f", frame: 45, value: 3 }] } },
        },
      ],
    },
  ],
});

function draw(open: boolean, scale = 5, x = 0, selectedKeys = new Set(["c"]), source = model) {
  const view = { scale, offset: { x, y: 0 } };
  const layout = layoutLanes(source, TIMELINE_DIMS, new Set(open ? ["title"] : []));
  const scene = timelineScene({
    before: undefined,
    model: source,
    layout,
    view,
    width: 400,
    scrollTop: 10,
    viewHeight: 120,
    selected: new Set<string>(),
    selectedKeys,
  });
  const hit = (x: number, y: number) =>
    hitTest(
      source,
      layout,
      TIMELINE_DIMS,
      view,
      { x, y },
      { edgePx: 6, keyPx: KEY_PX, selectedKeys },
    );
  const clip = scene.clips[0];
  if (!clip) throw Error("no clip");
  return { clip, hit, scene };
}
describe("Timeline keys, Task 34", () => {
  it("lights a value row at a frame covered by another value in the summary", () => {
    const source = buildTimeline({
      tracks: [
        {
          id: "t",
          kind: "visual",
          clips: [
            {
              id: "title",
              from: 0,
              duration: 20,
              component: "Rect",
              transform: {
                x: { keyframes: [{ id: "x0", frame: 0, value: 0 }] },
                y: { keyframes: [{ id: "y1", frame: 1, value: 1 }] },
              },
            },
          ],
        },
      ],
    });
    const { clip } = draw(true, 1, 0, new Set(), source);
    expect(clip.keys).toMatchObject([{ id: "x0", x: 6 }]);
    expect(clip.keyRows[1]).toMatchObject([{ id: "y1", x: 6 }]);
    expect(playheadKeyFrame(clip, 1)).toBe(1);
    expect(playheadKeyFrame(clip, 0)).toBe(0);
    expect(playheadKeyFrame(clip, 2)).toBeNull();
    expect(playheadKeyFrame(draw(false, 1, 0, new Set(), source).clip, 1)).toBeNull();
  });
  it("draws and grabs one winner at coincident centres in both rows", () => {
    const source = buildTimeline({
      tracks: [
        {
          id: "t",
          kind: "visual",
          clips: [
            {
              id: "title",
              from: 0,
              duration: 20,
              component: "Rect",
              transform: {
                x: {
                  keyframes: [
                    { id: "first", frame: 0, value: 0 },
                    { id: "second", frame: 1, value: 1, easing: "hold" },
                  ],
                },
              },
            },
          ],
        },
      ],
    });
    for (const selected of [false, true]) {
      const { clip, hit } = draw(true, 1, 0, new Set(selected ? ["second"] : []), source);
      const id = selected ? "second" : "first";
      for (const row of [clip.keys, clip.keyRows[0]])
        expect(row).toMatchObject([{ id, x: 6, shape: selected ? "hold" : "linear" }]);
      for (const y of [24, 44]) expect(hit(6, y)).toMatchObject({ key: id });
    }
  });
  it("shows and hits the selected key of a stack, otherwise the first row", () => {
    const { clip, hit } = draw(false);
    expect(clip.keys).toMatchObject([
      { id: "a", shape: "eased" },
      { id: "c", shape: "hold", selected: true },
      { id: "e", shape: "hold" },
      { id: "d", shape: "hold" },
    ]);
    expect(clip.keyRows).toHaveLength(0);
    expect(hit(95, 24)).toMatchObject({ key: "c" });
    const plain = draw(false, 5, 0, new Set());
    expect(plain.clip.keys[1]).toMatchObject({ id: "b", shape: "custom", selected: false });
    expect(plain.hit(95, 24)).toMatchObject({ key: "b" });
  });
  it("resolves each expanded value, including discrete and modifier paths, after a zoom and pan", () => {
    const { clip, hit, scene } = draw(true, 12, -135);
    expect(scene.height).toBe(114);
    expect(clip.keyRows.map((row) => row?.map((k) => k.id))).toEqual([
      ["a", "b"],
      ["c"],
      ["d"],
      ["e"],
    ]);
    expect(clip.keyRows[1]?.[0]).toMatchObject({ shape: "hold", selected: true });
    expect(hit(93, 44)).toMatchObject({ key: "b" });
    expect(hit(93, 54)).toMatchObject({ key: "c" });
    expect(hit(129, 83)).toMatchObject({ key: "d" });
    expect(hit(105, 104)).toMatchObject({ key: "e", path: ["modifiers", "0", "props", "radius"] });
  });
  it("keeps each row after the leftmost keys scroll out of the window", () => {
    const { clip, hit } = draw(true, 40, -760);
    expect(clip.keyRows.map((row) => row?.map((k) => k.id))).toEqual([["b"], ["c"], ["d"], ["e"]]);
    expect(hit(0, 64)).toMatchObject({ key: "c" });
    expect(hit(40, 104)).toMatchObject({ key: "e" });
  });
  it("measures a 24 px key target at the drawn centre, including a tiny clip in a gap", () => {
    const { hit } = draw(false);
    expect(KEY_PX).toBe(12);
    for (const x of [44, 68]) expect(hit(x, 12)).toMatchObject({ key: "a" });
    // The last two pixels below the centre would spill into the expanded
    // row. The clip owns the full 24px above that boundary instead.
    expect(hit(56, 10)).toMatchObject({ key: "a" });
    expect(hit(56, 33.9)).toMatchObject({ key: "a" });
    expect(hit(56, 9.9)).toMatchObject({ kind: "clip" });
    expect(hit(51, 8)).toMatchObject({ kind: "edge" });
    expect(hit(217, 24)).toMatchObject({ key: "f" });
    expect(hit(237, 24)).toMatchObject({ key: "f" });
    expect(hit(99, 24)).toMatchObject({ key: "e" });
  });
  it("gives the kit the hit-test row height and keeps selection independent of playhead fill", () => {
    const { clip } = draw(true);
    const html = renderToStaticMarkup(
      createElement(TimelineClip, {
        id: clip.id,
        x: clip.x,
        y: clip.top,
        w: clip.w,
        label: userText("title"),
        name: userText("title"),
        enabled: true,
        selected: false,
        keys: clip.keys,
        keyRows: clip.keyRows,
        keyRowNames: [
          userText("Position X"),
          userText("Alignment"),
          userText("Font"),
          userText("Blur radius"),
        ],
        now: 10,
        onSelect: () => {},
      }),
    );
    expect(html).toContain(`--k-tlclip-row-height:${TIMELINE_DIMS.rowHeight}`);
    const css = readFileSync(new URL("../../src/ui/look/kit.css", import.meta.url), "utf8");
    expect(css).toMatch(
      /\.k-tlclip-row \{[^}]*height: calc\(var\(--k-tlclip-row-height\) \* var\(--k-geom-px\)\)/,
    );
    expect(html).toContain("Blur radius");
    expect(html).toContain('data-key="c"');
    expect(html).toContain("k-tlclip-key--selected");
    expect(html).toContain("k-tlclip-key--now");
    expect(html).toContain('fill="currentColor"');
    expect(html).toContain('fill="none"');
  });
});

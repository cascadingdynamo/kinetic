/** The suggestion about cuts hidden inside one long clip (#497). */
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import { validateProject } from "../src/index.js";

type Keys = [frame: number, value: unknown, easing?: string][];
let id = 0;
const keyed = (keys: Keys) => ({
  keyframes: keys.map(([frame, value, easing]) => ({
    id: `k${id++}`,
    frame,
    value,
    ...(easing ? { easing } : {}),
  })),
});
/** The suggestions about one clip whose transform has these keys. */
const found = (transform: Record<string, Keys>, clip: Record<string, unknown> = {}) =>
  validateProject(
    {
      schemaVersion: 3,
      settings: { width: 100, height: 100, fps: 30, durationFrames: 2000, background: "#000000" },
      assets: [],
      tracks: [
        {
          id: "t1",
          kind: "visual",
          name: "V",
          clips: [
            {
              id: "c1",
              name: "Town",
              component: "Rect",
              from: 0,
              duration: 810,
              props: {},
              transform: Object.fromEntries(
                Object.entries(transform).map(([k, keys]) => [k, keyed(keys)]),
              ),
              ...clip,
            },
          ],
        },
      ],
    },
    BUILTIN_COMPONENTS,
    BUILTIN_MODIFIERS,
  ).problems;

/** A value that jumps at each of `frames`: between two keys a frame apart. */
const cutAt = (...frames: number[]): Keys =>
  frames.flatMap(
    (f, i): Keys => [
      [f - 1, i % 2 ? 100 : 0],
      [f, i % 2 ? 0 : 100],
    ],
  );
const three = (keys: () => Keys) => ({ x: keys(), y: keys(), rotation: keys() });

describe("hidden cuts", () => {
  it("are one suggestion for the clip, with the frames", () => {
    expect(found(three(() => cutAt(180, 330, 480)))).toEqual([
      {
        severity: "suggestion",
        code: "hidden-cuts",
        message:
          'Clip "Town" seems to hide 3 cuts: several of its values jump at once at frame 180, frame 330 and frame 480. Give each shot its own clip, so it can be made longer, moved or swapped',
        path: ["tracks", 0, "clips", 0],
        clipId: "c1",
        places: [{ what: "frame 180" }, { what: "frame 330" }, { what: "frame 480" }],
      },
    ]);
  });

  it("are found after hold keys too, and named by the project's frames", () => {
    const held = (): Keys => [
      [0, 0, "hold"],
      [200, 100, "hold"],
      [400, 0],
    ];
    const [p] = found(three(held), { from: 100, offset: 50 });
    expect(p?.places).toEqual([{ what: "frame 250" }, { what: "frame 450" }]);
  });

  it.each([
    ["one cut", three(() => cutAt(180)), {}],
    ["two values that jump", { x: cutAt(180, 330), y: cutAt(180, 330) }, {}],
    ["a short clip", three(() => cutAt(100, 200)), { duration: 299 }],
    ["cuts the clip doesn't show", three(() => cutAt(180, 330)), { duration: 320 }],
    [
      "stepped animation",
      three(() => cutAt(...Array.from({ length: 40 }, (_, i) => 100 + i * 12))),
      {},
    ],
    [
      "small steps of a slow change",
      three(() => Array.from({ length: 10 }, (_, i) => [i * 60, i * 10, "hold"])),
      {},
    ],
    [
      "keys that hold one value",
      three(() => [
        [0, 5, "hold"],
        [200, 5, "hold"],
        [400, 5],
      ]),
      {},
    ],
  ] as [string, Record<string, Keys>, object][])("not %s", (_, transform, clip) => {
    expect(found(transform, { ...clip })).toEqual([]);
  });
});

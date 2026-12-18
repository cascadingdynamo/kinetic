/**
 * The safe-zone core over several viewers (one app, all its phones), and how the clear shapes'
 * margin scales with the video.
 */
import { describe, expect, it } from "vitest";
import { BUILTIN_SETS, DEVICES, VIDEO } from "../src/safe-zones/builtins.js";
import {
  clearShape,
  drawScale,
  PAD,
  screensOf,
  shownSet,
  tiers,
  viewersTiers,
  worstCase,
  worstOverViewers,
} from "../src/safe-zones/core.js";
import type { ZoneSet } from "../src/safe-zones/schema.js";

const set = (id: string) => BUILTIN_SETS.find((s) => s.id === id) as ZoneSet;
const phones = (s: ZoneSet) => screensOf(s, DEVICES);
const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

/** A user set (as the registry holds it) with its own screen of `w` × `h`. */
function userSet(id: string, name: string, w: number, h: number, extra: Partial<ZoneSet> = {}) {
  return {
    id,
    name,
    fit: "contain",
    basis: "estimate",
    summary: "A test set.",
    screens: ["s"],
    devices: [{ id: "s", name: "Screen", w, h, insets: NO_INSETS, src: "estimate" }],
    regions: [
      {
        id: "bar",
        label: "Bar",
        h: null,
        v: { edge: "bottom", near: 0, far: 100 },
        src: "estimate",
      },
    ],
    ...extra,
  } as ZoneSet;
}

describe("worstOverViewers (core)", () => {
  it("keeps both crops when different viewers cut different edges", () => {
    const video = { w: 1440, h: 1080 };
    const set = { fit: "cover" as const, regions: [] };
    const view = worstOverViewers(
      [
        { set, screens: [{ w: 1200, h: 1080 }] },
        { set, screens: [{ w: 1440, h: 810 }] },
      ],
      video,
    );
    expect(view.crop).toEqual({ x: 120, y: 135 });
    const on = viewersTiers(view, video, true, 0);
    expect(on.safe.box).toMatchObject({ xl: 120, xr: 1320, y0: 135, y1: 945 });
    expect(on.safe.area).toBe(1200 * 810);
    expect(on.safest).toEqual(on.safe);
    expect(viewersTiers(view, video, false, 0).safe.area).toBe(1440 * 1080);
  });

  it("with one viewer is exactly worstCase over its phones, and its tiers are the same", () => {
    for (const s of BUILTIN_SETS)
      for (const opt of [true, false])
        for (const crop of [true, false]) {
          const shown = shownSet(s, opt);
          const one = worstOverViewers([{ set: shown, screens: phones(s) }], VIDEO);
          const w = worstCase(shown, phones(s), VIDEO);
          expect(one.rects).toEqual(w.rects);
          expect(one.crop).toEqual(w.crop);
          expect(one.scale).toBe(w.scale);
          const a = viewersTiers(one, VIDEO, crop);
          const b = tiers(shown, w, phones(s), VIDEO, crop);
          expect(a.safe.d).toBe(b.safe.d);
          expect(a.safest.d).toBe(b.safest.d);
        }
  });

  it("TikTok: each region is the box around both viewers' boxes, the crop the larger one", () => {
    const and = set("tiktok");
    const ios = set("tiktok-ios");
    const v = worstOverViewers(
      [
        { set: and, screens: phones(and) },
        { set: ios, screens: phones(ios) },
      ],
      VIDEO,
    );
    const a = worstCase(and, phones(and), VIDEO);
    const i = worstCase(ios, phones(ios), VIDEO);
    expect(v.crop.x).toBe(Math.max(a.crop.x, i.crop.x));
    const ids = new Set([...and.regions, ...ios.regions].map((r) => r.id));
    expect(v.regions.map((r) => r.id).sort()).toEqual([...ids].sort());
    for (const r of v.rects) {
      const parts = [a, i].flatMap((x) => x.rects.filter((p) => p.id === r.id));
      expect(parts.length).toBeGreaterThan(0);
      expect(r.x0).toBe(Math.min(...parts.map((p) => p.x0)));
      expect(r.y0).toBe(Math.min(...parts.map((p) => p.y0)));
      expect(r.x1).toBe(Math.max(...parts.map((p) => p.x1)));
      expect(r.y1).toBe(Math.max(...parts.map((p) => p.y1)));
    }
    // the worst case is at least as big as either viewer's
    for (const p of [...a.rects, ...i.rects]) {
      const r = v.rects.find((x) => x.id === p.id);
      expect(r && r.x0 <= p.x0 && r.y0 <= p.y0 && r.x1 >= p.x1 && r.y1 >= p.y1).toBe(true);
    }
  });

  it("a region is optional only if it is optional in every viewer that has it", () => {
    const base = userSet("a", "A", 1080, 1920);
    const r = (sometimes: boolean) => ({
      id: "x",
      label: "X",
      h: null,
      v: { edge: "top" as const, near: 0, far: 50 },
      src: "estimate" as const,
      sometimes,
    });
    const one = { ...base, regions: [r(true)] };
    const two = { ...base, regions: [r(false)] };
    const solo = { ...base, regions: [r(true), { ...r(true), id: "y" }] };
    const screens = phones(base);
    expect(
      worstOverViewers(
        [
          { set: one, screens },
          { set: two, screens },
        ],
        VIDEO,
      ).regions.find((g) => g.id === "x")?.sometimes,
    ).toBe(false);
    const v = worstOverViewers(
      [
        { set: one, screens },
        { set: solo, screens },
      ],
      VIDEO,
    );
    expect(v.regions.map((g) => [g.id, g.sometimes])).toEqual([
      ["x", true],
      ["y", true],
    ]);
  });
});

describe("the margin scales with the video", () => {
  it("drawScale is video.h / 1920, and the margin is 16 px at 1080×1920 (the prototype's)", () => {
    expect(drawScale({ w: 1080, h: 1920 })).toBe(1);
    expect(drawScale({ w: 2160, h: 3840 })).toBe(2);
    expect(PAD).toBe(16);
  });

  it("on 4K the clear shape is exactly twice the 1080p one when the margin scales too", () => {
    const s = set("reels");
    const big = { w: 2160, h: 3840 };
    const small = worstCase(s, phones(s), VIDEO);
    const large = worstCase(s, phones(s), big);
    const a = clearShape(s.regions, (id) => small.rects.find((r) => r.id === id), 0, VIDEO);
    const b = clearShape(
      s.regions,
      (id) => large.rects.find((r) => r.id === id),
      0,
      big,
      PAD * drawScale(big),
    );
    expect(b.area).toBeCloseTo(a.area * 4, 6);
  });
});

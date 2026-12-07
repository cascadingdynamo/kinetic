/**
 * The safe zones as the Preview shows them (Task 14, owner decisions of 2026-12-02): one entry per
 * app, each the worst case over every phone of its viewers; the drawing in video pixels, scaled
 * with the video; and the chooser's menu model (checks, greyed-out sets with their reasons).
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  BUILTIN_APPS,
  BUILTIN_SETS,
  DEVICES,
  PLATFORMS,
  VIDEO,
} from "../../src/shared/safe-zones/builtins.js";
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
} from "../../src/shared/safe-zones/core.js";
import type { ZoneSet } from "../../src/shared/safe-zones/schema.js";
import { registerCommand } from "../../src/ui/commands/registry.js";
import { runZoneCommand } from "../../src/ui/panels/preview/safe-zones.js";
import { zoneDrawing } from "../../src/ui/panels/preview/safe-zones-draw.js";
import { safeZonesMenu } from "../../src/ui/panels/preview/safe-zones-menu.js";
import {
  appFits,
  appViewers,
  unfitReason,
  zoneApps,
  zoneChoice,
} from "../../src/ui/safe-zones/apps.js";

const set = (id: string) => BUILTIN_SETS.find((s) => s.id === id) as ZoneSet;
const phones = (s: ZoneSet) => screensOf(s, DEVICES);
const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };
/** The entry with this id (the test fails plainly when there is none). */
function must<T extends { id: string }>(list: readonly T[], id: string): T {
  const x = list.find((e) => e.id === id);
  if (!x) throw new Error(`no ${id}`);
  return x;
}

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

describe("built-in apps", () => {
  it("are TikTok, Shorts and Reels, in that order, and name only sets that exist", () => {
    expect(BUILTIN_APPS.map((a) => a.name)).toEqual(["TikTok", "Shorts", "Reels"]);
    for (const a of BUILTIN_APPS) for (const v of a.viewers) expect(set(v)).toBeDefined();
  });

  it("TikTok is both viewers; Reels is the main feed only, without the raised button column", () => {
    const apps = zoneApps(BUILTIN_SETS, () => undefined);
    const ids = (id: string) => appViewers(must(apps, id), null).map((v) => v.set.id);
    expect(ids("tiktok")).toEqual(["tiktok", "tiktok-ios"]);
    expect(ids("reels")).toEqual(["reels"]);
    expect(apps.find((a) => a.id === "reels")?.omit).toEqual(["buttons-up"]);
    // the message view stays in the data, unused
    expect(PLATFORMS.reelsMsg.viewer).toBe("From a message");
    expect(apps.map((a) => a.id)).toEqual(["tiktok", "shorts", "reels"]);
  });

  it("fit 9:16 video only, with the reason for other shapes", () => {
    const apps = zoneApps(BUILTIN_SETS, () => undefined);
    for (const a of apps) {
      expect(appFits(a, { width: 1080, height: 1920 })).toBe(true);
      expect(appFits(a, { width: 720, height: 1280 })).toBe(true);
      expect(appFits(a, { width: 1080, height: 1350 })).toBe(false);
      expect(appFits(a, { width: 1920, height: 1080 })).toBe(false);
      expect(unfitReason(a)).toBe("Use with 9:16 video.");
    }
  });
});

describe("user apps", () => {
  const file = (id: string) => `${id.slice(5)}.json`;
  const tv = userSet("user.tv", "TV 16:9", 1920, 1080);
  const story = userSet("user.story-a", "Agency kit", 1080, 1920, {
    app: "kit",
    viewer: "Stories",
  });
  const ads = userSet("user.story-b", "Agency kit", 1080, 1920, { app: "kit", viewer: "Ads" });
  const square = userSet("user.sq", "Square", 1000, 1000);
  const apps = zoneApps([...BUILTIN_SETS, tv, story, ads, square], file);
  const app = (id: string) => must(apps, id);

  it("come after the built-ins, in library order; sets sharing an app are one entry", () => {
    expect(apps.map((a) => a.id)).toEqual([
      "tiktok",
      "shorts",
      "reels",
      "user.tv",
      "user.story-a",
      "user.sq",
    ]);
    expect(app("user.story-a").viewers.map((v) => [v.id, v.name])).toEqual([
      ["user.story-a", "Stories"],
      ["user.story-b", "Ads"],
    ]);
    expect(app("user.tv").file).toBe("tv.json");
    expect(app("user.tv").user).toBe(true);
  });

  it("a set's shape comes from its screens: taller than wide is vertical, wider is landscape", () => {
    expect(appFits(app("user.tv"), { width: 1920, height: 1080 })).toBe(true);
    expect(appFits(app("user.tv"), { width: 1080, height: 1920 })).toBe(false);
    expect(unfitReason(app("user.tv"))).toBe("Use with landscape video.");
    expect(appFits(app("user.story-a"), { width: 1080, height: 1350 })).toBe(true);
    expect(appFits(app("user.story-a"), { width: 1920, height: 1080 })).toBe(false);
    // it fits any vertical video (4:5 too), so its reason doesn't say 9:16
    expect(unfitReason(app("user.story-a"))).toBe("Use with vertical video.");
    expect(appFits(app("user.sq"), { width: 1920, height: 1080 })).toBe(true);
    expect(appFits(app("user.sq"), { width: 1080, height: 1920 })).toBe(true);
  });

  it("draws the chosen viewer only, the first one when none (or an unknown one) is chosen", () => {
    expect(appViewers(app("user.story-a"), "user.story-b").map((v) => v.set.id)).toEqual([
      "user.story-b",
    ]);
    expect(appViewers(app("user.story-a"), null).map((v) => v.set.id)).toEqual(["user.story-a"]);
    expect(appViewers(app("user.story-a"), "nope").map((v) => v.set.id)).toEqual(["user.story-a"]);
  });

  it("zoneChoice: what shows as chosen, read alike by the chooser, the drawing and the palette", () => {
    const tall = { width: 1080, height: 1920 };
    const choose = (set: string | null, viewer: string | null, video = tall) => {
      const c = zoneChoice(apps, { set, viewer }, video);
      return [c.app?.id ?? null, c.viewer?.id ?? null];
    };
    // a user entry with viewers: the chosen viewer, else the first (as drawn)
    expect(choose("user.story-a", "user.story-b")).toEqual(["user.story-a", "user.story-b"]);
    expect(choose("user.story-a", null)).toEqual(["user.story-a", "user.story-a"]);
    expect(choose("user.story-a", "nope")).toEqual(["user.story-a", "user.story-a"]);
    // a built-in app draws every viewer: no one viewer is chosen
    expect(choose("reels", null)).toEqual(["reels", null]);
    // gone, or not fitting the video: None
    expect(choose("user.gone", null)).toEqual([null, null]);
    expect(choose("reels", null, { width: 1920, height: 1080 })).toEqual([null, null]);
    expect(choose(null, null)).toEqual([null, null]);
  });
});

describe("the drawing (zoneDrawing)", () => {
  const apps = zoneApps(BUILTIN_SETS, () => undefined);
  const reels = must(apps, "reels");
  const draw = (opt: boolean, crop: boolean, video = VIDEO) =>
    zoneDrawing(appViewers(reels, null), reels.omit, opt, crop, video);
  const subpaths = (d: string) => (d.match(/M/g) ?? []).length;

  it("Reels: one veil shape per always-shown region, hatched ones only with optional areas on", () => {
    const s = set("reels");
    const shown = (opt: boolean) =>
      shownSet({ ...s, regions: s.regions.filter((r) => r.id !== "buttons-up") }, opt);
    const on = draw(true, true);
    const w = worstCase(shown(true), phones(s), VIDEO);
    const always = shown(true)
      .regions.filter((r) => !r.sometimes)
      .map((r) => r.id);
    const some = shown(true)
      .regions.filter((r) => r.sometimes)
      .map((r) => r.id);
    expect(subpaths(on.veil)).toBe(w.rects.filter((r) => always.includes(r.id)).length);
    expect(subpaths(on.hatch)).toBe(w.rects.filter((r) => some.includes(r.id)).length);
    expect(subpaths(on.hatch)).toBe(2); // the header and the taller caption
    expect(on.veilRects).toEqual(w.rects.filter((r) => always.includes(r.id)));
    const off = draw(false, true);
    expect(off.hatch).toBe("");
    expect(subpaths(off.veil)).toBe(subpaths(on.veil));
  });

  it("Reels: Safe and Safest are core's shapes; Safest only when it differs", () => {
    const s = set("reels");
    const shown = shownSet({ ...s, regions: s.regions.filter((r) => r.id !== "buttons-up") }, true);
    const w = worstCase(shown, phones(s), VIDEO);
    const t = tiers(shown, w, phones(s), VIDEO, true);
    const on = draw(true, true);
    expect(on.safe).toBe(t.safe.d);
    expect(on.safest).toBe(t.safest.d);
    const off = draw(false, true);
    expect(off.safest).toBe(null); // nothing optional left: Safe = Safest
  });

  it("two crop lines with ticks where the phone that crops most cuts the sides", () => {
    const on = draw(true, true);
    expect(on.crop?.x).toEqual([108, 972]);
    expect(on.crop?.ticks).toBe("M108 40h-40M108 1880h-40M972 40h40M972 1880h40");
    expect(draw(true, false).crop).toBe(null);
  });

  it("matches the approved look page's Reels frame", () => {
    const on = draw(true, true);
    // the look page rounded to 0.1 px; compare its numbers
    const nums = (d: string) =>
      (d.match(/-?\d+(\.\d+)?/g) ?? []).map((n) => Math.round(Number(n) * 10) / 10);
    expect(nums(on.safe)).toEqual(nums("M167.2 152.2H956V152.2H956V542.4H828.8V1452.1H167.2Z"));
    expect(nums(on.safest ?? "")).toEqual(
      nums("M167.2 231.3H956V231.3H956V542.4H828.8V1313.9H167.2Z"),
    );
  });

  it("every drawing constant scales with the video: 4K is 1080p doubled", () => {
    const a = draw(true, true);
    const b = draw(true, true, { w: 2160, h: 3840 });
    // the numbers of a path, without the arcs' flags ("A36 36 0 0 1 x y": the 0 0 1)
    const nums = (s: string) =>
      (s.replace(/(A\S+ \S+) 0 0 1 /g, "$1 ").match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    const twice = (x: string, y: string) => {
      const p = nums(x);
      const q = nums(y);
      expect(q.length).toBe(p.length);
      q.forEach((n, i) => {
        expect(n).toBeCloseTo((p[i] as number) * 2, 6);
      });
    };
    twice(a.veil, b.veil);
    twice(a.hatch, b.hatch);
    twice(a.safe, b.safe);
    twice(a.safest ?? "", b.safest ?? "");
    twice(a.crop?.ticks ?? "", b.crop?.ticks ?? "");
    expect(b.sketches.length).toBe(a.sketches.length);
    b.sketches.forEach((g, i) => {
      const big = g as unknown as Record<string, unknown>;
      const small = a.sketches[i] as unknown as Record<string, unknown>;
      expect(big.kind).toBe(small.kind);
      for (const k of Object.keys(big))
        if (typeof big[k] === "number") expect(big[k]).toBeCloseTo((small[k] as number) * 2, 6);
    });
    expect(b.hatchSize).toBe(a.hatchSize * 2);
    expect(b.hatchBar).toBe(a.hatchBar * 2);
  });

  it("TikTok draws its Android and iPhone viewers as one shape", () => {
    const tiktok = must(apps, "tiktok");
    const d = zoneDrawing(appViewers(tiktok, null), tiktok.omit, true, true, VIDEO);
    expect(subpaths(d.veil)).toBe(7);
    expect(subpaths(d.hatch)).toBe(2);
    expect(d.crop?.x[0]).toBeCloseTo(56.2, 1);
  });

  it("has no words: the model holds only shapes and numbers", () => {
    const d = draw(true, true);
    const text = JSON.stringify({ ...d, veilRects: [] }); // (veilRects keep core's ids, for tests)
    for (const word of ["Reels", "Safe", "caption", "header"]) expect(text).not.toContain(word);
  });
});

describe("the chooser's menu (safeZonesMenu)", () => {
  type Item = {
    label: string;
    checked?: boolean;
    disabled?: boolean;
    hint?: string;
    badge?: unknown;
    id?: string;
  };
  const tv = userSet("user.tv", "TV 16:9", 1920, 1080);
  const kitA = userSet("user.kit-a", "Agency brand kit for vertical stories and ads", 1080, 1920, {
    app: "kit",
    viewer: "Stories",
  });
  const kitB = userSet("user.kit-b", "Agency brand kit for vertical stories and ads", 1080, 1920, {
    app: "kit",
    viewer: "Ads",
  });
  const apps = zoneApps([...BUILTIN_SETS, tv, kitA, kitB], (id) => `${id.slice(5)}.json`);
  const calls: string[] = [];
  const menu = (
    state: { set: string | null; viewer: string | null; crop: boolean },
    video = { width: 1080, height: 1920 },
    showOptional = true,
  ) =>
    safeZonesMenu({
      apps,
      state,
      showOptional,
      video,
      folderIcon: "folder",
      run: (id) => calls.push(id),
    });
  const items = (m: ReturnType<typeof menu>): Item[] =>
    m.flatMap((e) => ("separator" in e ? [] : "group" in e ? (e.items as Item[]) : [e as Item]));
  const labels = (m: ReturnType<typeof menu>) =>
    m.map((e) =>
      "separator" in e
        ? "---"
        : "group" in e
          ? `[${e.group}: ${e.items.map((i) => ("label" in i ? i.label : "")).join(", ")}]`
          : e.label,
    );
  beforeEach(() => {
    calls.length = 0;
  });

  it("None and the apps, your sets, the toggles, then Show Safe Zones Folder", () => {
    expect(labels(menu({ set: "reels", viewer: null, crop: true }))).toEqual([
      "None",
      "TikTok",
      "Shorts",
      "Reels",
      "---",
      "TV 16:9",
      "Agency brand kit for vertical stories and ads",
      "---",
      "Crop Marks",
      "Show Optional Areas",
      "---",
      "Show Safe Zones Folder",
    ]);
  });

  it("checks the chosen set and the toggles that are on, in their own column", () => {
    const m = items(menu({ set: "reels", viewer: null, crop: false }, undefined, true));
    const by = (l: string) => m.find((i) => i.label === l) as Item;
    expect(by("Reels").checked).toBe(true);
    expect(by("None").checked).toBe(false);
    expect(by("TikTok").checked).toBe(false);
    expect(by("Crop Marks").checked).toBe(false);
    expect(by("Show Optional Areas").checked).toBe(true);
    // the label never carries the check
    for (const i of m) expect(i.label).not.toMatch(/✓/);
  });

  it("a chosen set that doesn't fit the video shows as None, as the drawing does", () => {
    const m = items(
      menu({ set: "reels", viewer: null, crop: true }, { width: 1920, height: 1080 }),
    );
    expect(m.find((i) => i.label === "None")?.checked).toBe(true);
    expect(m.find((i) => i.label === "Reels")?.checked).toBe(false);
  });

  it("the toggles explain themselves; with None they are greyed out: 'Choose a set first.'", () => {
    const on = items(menu({ set: "reels", viewer: null, crop: true }));
    const by = (m: Item[], l: string) => m.find((i) => i.label === l) as Item;
    expect(by(on, "Crop Marks").hint).toBe("Mark where taller phones crop the sides.");
    expect(by(on, "Show Optional Areas").hint).toBe(
      "Also hatch areas the chosen app covers only in some states, such as a shop sticker or a taller caption.",
    );
    expect(by(on, "Crop Marks").disabled).toBeFalsy();
    const none = items(menu({ set: null, viewer: null, crop: true }));
    for (const l of ["Crop Marks", "Show Optional Areas"]) {
      expect(by(none, l).disabled).toBe(true);
      expect(by(none, l).hint).toBe("Choose a set first.");
      expect(by(none, l).checked).toBe(true); // the remembered value stays
    }
    expect(by(none, "None").checked).toBe(true);
  });

  it("a set that doesn't fit the video is greyed out with the reason, your sets too", () => {
    const wide = items(
      menu({ set: "user.tv", viewer: null, crop: true }, { width: 1920, height: 1080 }),
    );
    const by = (l: string) => wide.find((i) => i.label === l) as Item;
    for (const l of ["TikTok", "Shorts", "Reels"]) {
      expect(by(l).disabled).toBe(true);
      expect(by(l).hint).toBe("Use with 9:16 video.");
    }
    expect(by("TV 16:9").disabled).toBeFalsy();
    expect(by("Agency brand kit for vertical stories and ads").disabled).toBe(true);
    expect(by("Agency brand kit for vertical stories and ads").hint).toBe(
      "Use with vertical video.",
    );
    const tall = items(menu({ set: "reels", viewer: null, crop: true }));
    expect(tall.find((i) => i.label === "TV 16:9")?.hint).toBe("Use with landscape video.");
    expect(tall.find((i) => i.label === "TV 16:9")?.disabled).toBe(true);
  });

  it("your sets carry a folder badge whose words name the file", () => {
    const m = items(menu({ set: "reels", viewer: null, crop: true }));
    expect(m.find((i) => i.label === "TV 16:9")?.badge).toEqual({
      icon: "folder",
      label: "From tv.json in the safe zones folder",
    });
    expect(m.find((i) => i.label === "Reels")?.badge).toBeUndefined();
  });

  it("a Viewer group shows only for your set that defines viewers, when it is chosen", () => {
    expect(labels(menu({ set: "user.kit-a", viewer: "user.kit-b", crop: true }))).toEqual([
      "None",
      "TikTok",
      "Shorts",
      "Reels",
      "---",
      "TV 16:9",
      "Agency brand kit for vertical stories and ads",
      "---",
      "[Viewer: Stories, Ads]",
      "---",
      "Crop Marks",
      "Show Optional Areas",
      "---",
      "Show Safe Zones Folder",
    ]);
    const m = items(menu({ set: "user.kit-a", viewer: "user.kit-b", crop: true }));
    expect(m.find((i) => i.label === "Ads")?.checked).toBe(true);
    expect(m.find((i) => i.label === "Stories")?.checked).toBe(false);
    // no phones, no Phone group, anywhere
    for (const i of m) expect(i.label).not.toMatch(/iPhone|Galaxy|Pixel|Phone/);
  });

  it("each item runs its command", () => {
    const m = menu({ set: "user.kit-a", viewer: null, crop: true });
    for (const i of items(m)) (i as unknown as { onSelect: () => void }).onSelect();
    expect(calls).toEqual([
      "view.safeZones.none",
      "view.safeZones.set.tiktok",
      "view.safeZones.set.shorts",
      "view.safeZones.set.reels",
      "view.safeZones.set.user.tv",
      "view.safeZones.set.user.kit-a",
      "view.safeZones.viewer.user.kit-a",
      "view.safeZones.viewer.user.kit-b",
      "view.safeZones.crop",
      "view.safeZones.showOptional",
      "view.safeZones.showFolder",
    ]);
  });
});

describe("a chooser item whose command has gone (runZoneCommand)", () => {
  // The chooser's list is frozen while it is open (Task 14 review L1). A set whose file leaves the
  // library during a slow read keeps its row, but its command is no longer registered.
  it("does nothing and never rejects", async () => {
    await expect(runZoneCommand("view.safeZones.set.user.gone")).resolves.toBeUndefined();
  });

  it("still runs a command that is registered", async () => {
    let ran = 0;
    const off = registerCommand({
      id: "test.safeZones.registered",
      title: "Registered",
      category: "View",
      menu: false,
      run: () => {
        ran++;
      },
    });
    try {
      await runZoneCommand("test.safeZones.registered");
      expect(ran).toBe(1);
    } finally {
      off();
    }
  });
});

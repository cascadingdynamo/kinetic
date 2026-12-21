/**
 * The safe zones as the Preview shows them (Task 14, owner decisions of 2026-12-02): one entry per
 * app, each the worst case over every phone of its viewers; the drawing in video pixels, scaled
 * with the video; and the chooser's menu model (checks, greyed-out sets with their reasons).
 */
import {
  BUILTIN_APPS,
  BUILTIN_SETS,
  DEVICES,
  PLATFORMS,
  screensOf,
  shownSet,
  tiers,
  worstCase,
  ZONE_VIDEO,
  type ZoneSet,
} from "@kinetic/project";
import { beforeEach, describe, expect, it } from "vitest";
import { registerCommand } from "../../src/ui/commands/registry.js";
import { runZoneCommand } from "../../src/ui/panels/preview/safe-zones.js";
import { safeZonesMenu } from "../../src/ui/panels/preview/safe-zones-menu.js";
import {
  appFits,
  appViewers,
  unfitReason,
  viewersToDraw,
  zoneApps,
  zoneChoice,
} from "../../src/ui/safe-zones/apps.js";
import { zoneDrawing } from "../../src/ui/safe-zones/drawing.js";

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
  const draw = (opt: boolean, crop: boolean, video = ZONE_VIDEO) =>
    zoneDrawing(viewersToDraw(appViewers(reels, null), reels.omit, opt), crop, video);
  const subpaths = (d: string) => (d.match(/M/g) ?? []).length;

  it("Reels: one veil shape per always-shown region, hatched ones only with optional areas on", () => {
    const s = set("reels");
    const shown = (opt: boolean) =>
      shownSet({ ...s, regions: s.regions.filter((r) => r.id !== "buttons-up") }, opt);
    const on = draw(true, true);
    const w = worstCase(shown(true), phones(s), ZONE_VIDEO);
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
    const w = worstCase(shown, phones(s), ZONE_VIDEO);
    const t = tiers(shown, w, phones(s), ZONE_VIDEO, true);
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

  it("marks the missing top and bottom on a wide screen, with ticks pointing out", () => {
    const video = { w: 1440, h: 1080 };
    const wide = userSet("user.wide", "Wide", 1920, 1080, { fit: "cover" });
    const drawSet = (fit: ZoneSet["fit"], crop = true) =>
      zoneDrawing([{ set: { ...wide, fit }, screens: phones(wide) }], crop, video);
    const on = drawSet("cover");
    const icon = on.sketches.find((g) => g.kind === "circle");
    expect(icon?.cy).toBeGreaterThan(135);
    expect(on.crop?.x).toEqual([]);
    expect(on.crop?.y).toEqual([135, 945]);
    expect(on.crop?.ticks).toBe("M22.5 135v-22.5M1417.5 135v-22.5M22.5 945v22.5M1417.5 945v22.5");
    expect(on.safe).toMatch(/^M9 144H/);
    expect(drawSet("width").crop).toEqual(on.crop);
    expect(drawSet("contain").crop).toBeNull();
    expect(drawSet("cover", false).crop).toBeNull();
    expect(drawSet("cover", false).sketches).toEqual(on.sketches);
  });

  it("draws marks on both axes when two screens crop different edges", () => {
    const video = { w: 1440, h: 1080 };
    const viewers = [
      userSet("user.a", "Tall", 1200, 1080, { fit: "cover" }),
      userSet("user.b", "Wide", 1440, 810, { fit: "cover" }),
    ].map((s) => ({ set: s, screens: phones(s) }));
    const marks = zoneDrawing(viewers, true, video).crop;
    expect(marks?.x).toEqual([120, 1320]);
    expect(marks?.y).toEqual([135, 945]);
    expect(subpaths(marks?.ticks ?? "")).toBe(8);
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
    const d = zoneDrawing(
      viewersToDraw(appViewers(tiktok, null), tiktok.omit, true),
      true,
      ZONE_VIDEO,
    );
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

  it("None and the apps, your sets, the toggles, then the editor and folder", () => {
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
      "Edit Safe Zones…",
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
    expect(by(on, "Crop Marks").hint).toBe("Mark where screens crop the video.");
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
      "Edit Safe Zones…",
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
      "view.safeZones.edit",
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

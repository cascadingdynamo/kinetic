/**
 * Safe-zone core, format and built-in sets (design §8). The first block ports every check of
 * spikes/dock-option-a/test-safe.cjs with the same names and numbers (99 checks); the rest covers the
 * format, the tiers and hostile or odd inputs.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { writeZoneSetFile } from "../src/index.js";
import {
  BUILTIN_SETS,
  DEVICES,
  PLATFORMS,
  type PlatformKey,
  VIDEO,
} from "../src/safe-zones/builtins.js";
import {
  clearShape,
  mapRegions,
  readZoneSetFile,
  screensOf,
  shownSet,
  tiers,
  videoAreaRect,
  worstCase,
  type ZoneRect,
} from "../src/safe-zones/core.js";
import {
  type Device,
  type Platform,
  type Region,
  ZoneSetSchema,
} from "../src/safe-zones/schema.js";

/** `o` frozen all the way down: a change in place then throws. */
function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    for (const v of Object.values(o)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
}

const near = (name: string, got: number, want: number, tol: number) =>
  it(name, () => {
    expect(Math.abs(got - want), `${got.toFixed(1)} (want ${want} ±${tol})`).toBeLessThanOrEqual(
      tol,
    );
  });
const check = (name: string, ok: unknown) =>
  it(name, () => {
    expect(Boolean(ok)).toBe(true);
  });

describe("spike checks (test-safe.cjs, ported as-is)", () => {
  const dev = (id: string) => DEVICES.find((d) => d.id === id) as Device;
  const R = PLATFORMS.reels;
  near("iPhone SE (16:9) crop px", mapRegions(R, dev("iphone-se"), VIDEO).crop.x, 0, 0.5);
  near(
    "iPhone 15 (19.5:9) crop %",
    (mapRegions(R, dev("iphone-15"), VIDEO).crop.x / 1080) * 100,
    9,
    0.5,
  );
  near(
    "iPhone 17 Pro Max crop %",
    (mapRegions(R, dev("iphone-17-pro-max"), VIDEO).crop.x / 1080) * 100,
    9,
    0.5,
  );
  near(
    "Pixel 8 (20:9) crop %",
    (mapRegions(R, dev("pixel-8"), VIDEO).crop.x / 1080) * 100,
    10,
    0.5,
  );
  // Reels on the measured phone should reproduce the measured screen fractions (video is 9:16 inside a cropped screen)
  const m = mapRegions(R, dev("iphone-17-pro-max"), VIDEO),
    r = (id: string) => m.rects.find((x) => x.id === id) as ZoneRect;
  near("Reels buttons top y %", (r("buttons").y0 / 1920) * 100, 47, 0.3);
  near("Reels buttons bottom y %", (r("buttons").y1 / 1920) * 100, 87, 0.3);
  near("Reels bottom band (caption+nav) %", ((1920 - r("caption").y0) / 1920) * 100, 20, 0.3);
  near("Reels nav ends at video bottom", r("nav").y1, 1920, 0.01);
  // the second Reels screenshot (reels2) falls inside every Reels area
  near(
    "Reels buttons top covers reels2 Like top (1211/2576)",
    Math.min((r("buttons").y0 / 1920) * 100, (1211 / 2576) * 100),
    (r("buttons").y0 / 1920) * 100,
    0.001,
  );
  near(
    "Reels buttons bottom covers reels2 menu bottom (2228/2576)",
    Math.max((r("buttons").y1 / 1920) * 100, (2228 / 2576) * 100),
    (r("buttons").y1 / 1920) * 100,
    0.001,
  );
  near(
    "Reels caption top covers reels2 avatar top (2085/2576)",
    Math.min((r("caption").y0 / 1920) * 100, (2085 / 2576) * 100),
    (r("caption").y0 / 1920) * 100,
    0.001,
  );
  near(
    "Reels nav top covers reels2 floating bar top (2371/2576)",
    Math.min((r("nav").y0 / 1920) * 100, (2371 / 2576) * 100),
    (r("nav").y0 / 1920) * 100,
    0.001,
  );
  // reels3: header, raised column and taller caption are hatched "sometimes" parts that meet the regular areas
  {
    const rr = (id: string) => m.rects.find((x) => x.id === id) as ZoneRect;
    near(
      "Reels header top y % (206/2576)",
      (rr("header").y0 / 1920) * 100,
      (206 / 2576) * 100,
      0.3,
    );
    near(
      "Reels header bottom y % (262/2576)",
      (rr("header").y1 / 1920) * 100,
      (262 / 2576) * 100,
      0.3,
    );
    near(
      "Reels raised column top y % (Like 1083/2576)",
      (rr("buttons-up").y0 / 1920) * 100,
      (1083 / 2576) * 100,
      0.3,
    );
    near("Reels raised column meets the usual column", rr("buttons-up").y1, r("buttons").y0, 0.01);
    near(
      "Reels raised column covers reels3 menu bottom (2098/2576 above the usual bottom)",
      Math.max((r("buttons").y1 / 1920) * 100, (2098 / 2576) * 100),
      (r("buttons").y1 / 1920) * 100,
      0.001,
    );
    near(
      "Reels taller caption top y % (avatar 1933/2576)",
      (rr("caption-up").y0 / 1920) * 100,
      (1933 / 2576) * 100,
      0.3,
    );
    near("Reels taller caption meets the usual band", rr("caption-up").y1, r("caption").y0, 0.01);
    near(
      "Reels nav covers reels3 floating bar top (2359/2576)",
      Math.min((r("nav").y0 / 1920) * 100, (2359 / 2576) * 100),
      (r("nav").y0 / 1920) * 100,
      0.001,
    );
    const opt = PLATFORMS.reels.regions
      .filter((g) => g.sometimes)
      .map((g) => g.id)
      .sort()
      .join();
    near(
      "Reels sometimes regions: header, buttons-up, caption-up",
      opt === "buttons-up,caption-up,header" ? 1 : 0,
      1,
      0,
    );
  }
  check("Reels marked measured", PLATFORMS.reels.basis === "measured");
  // right column width on the screen is 12% of 440 pt; in video px that is 53/scale plus the crop
  near("Reels buttons screen width pt", (1080 - r("buttons").x0 - m.crop.x) * m.scale, 52.8, 0.5);
  near("Reels top = 62 pt safe inset in px", r("top").y1, 62 / m.scale, 0.01);
  // Shorts on the measured phone (iPhone 17 Pro Max): the video fills the screen down to the opaque nav bar,
  // and the regions reproduce the union of the two screenshots' fractions (converted back to screen %)
  {
    const S = PLATFORMS.shorts,
      d17 = dev("iphone-17-pro-max"),
      ms = mapRegions(S, d17, VIDEO),
      q = (id: string) => ms.rects.find((x) => x.id === id) as ZoneRect;
    const offY = ms.area.y + (ms.area.h - 1920 * ms.scale) / 2,
      offX = ms.area.x + (ms.area.w - 1080 * ms.scale) / 2;
    const sy = (v: number) => ((v * ms.scale + offY) / 956) * 100,
      sx = (v: number) => ((v * ms.scale + offX) / 440) * 100;
    near(
      "Shorts video bottom = nav top, % of screen (2346/2576)",
      sy(1920),
      (2346 / 2576) * 100,
      0.3,
    );
    near("Shorts video top = screen top", sy(0), 0, 0.01);
    // visible width: the 9:16 video is (2346 px / 2.695) pt tall, so 9/16 of that wide; the 440 pt screen shows its middle
    near(
      "Shorts side crop % of video width, each side (from the screenshots)",
      (ms.crop.x / 1080) * 100,
      ((1 - 440 / (((2346 / 2.695) * 9) / 16)) / 2) * 100,
      0.3,
    );
    near(
      "Shorts header bottom y % (icons end, 259/2576)",
      sy(q("top").y1),
      (259 / 2576) * 100,
      0.3,
    );
    near("Shorts shop sticker top y % (372/2576)", sy(q("shop").y0), (372 / 2576) * 100, 0.3);
    near("Shorts shop sticker bottom y % (645/2576)", sy(q("shop").y1), (645 / 2576) * 100, 0.3);
    near("Shorts shop sticker left x % (940/1186)", sx(q("shop").x0), (940 / 1186) * 100, 0.3);
    near("Shorts shop sticker right x % (1164/1186)", sx(q("shop").x1), (1164 / 1186) * 100, 0.3);
    near(
      "Shorts buttons top y % (Like icon top, 1406/2576)",
      sy(q("buttons").y0),
      (1406 / 2576) * 100,
      0.3,
    );
    near(
      "Shorts buttons bottom y % (audio square bottom, 2301/2576)",
      sy(q("buttons").y1),
      (2301 / 2576) * 100,
      0.3,
    );
    near(
      "Shorts caption band top y % (channel row, regular Short, 2060/2576)",
      sy(q("caption").y0),
      (2060 / 2576) * 100,
      0.3,
    );
    near("Shorts caption band ends at the video bottom", q("caption").y1, 1920, 0.01);
    near("Shorts nav is outside the video (dropped)", q("nav") ? 1 : 0, 0, 0);
    near(
      "Shorts buttons screen width % (from x 1050 of 1186)",
      100 - sx(q("buttons").x0),
      ((1186 - 1050) / 1186) * 100,
      0.3,
    );
    near("Shorts left margin screen % (44/1186)", sx(q("left").x1), (44 / 1186) * 100, 0.3);
    const shop = S.regions.find((r) => r.id === "shop"),
      wc = worstCase(S, DEVICES, VIDEO);
    check(
      "Shorts measured; shop sticker flagged sometimes and in the worst case",
      S.basis === "measured" && !!shop?.sometimes && wc.rects.some((r) => r.id === "shop"),
    );
    near("no videoArea = full screen", videoAreaRect({}, d17).h, 956, 0.001);
    near(
      "Reels full-screen area: crop unchanged (9.1%)",
      (mapRegions(PLATFORMS.reels, d17, VIDEO).crop.x / 1080) * 100,
      9.1,
      0.1,
    );
  }
  // Galaxy S20 Ultra (Android): TikTok and Reels opened from a message reproduce the screenshots' fractions
  {
    const s20 = dev("galaxy-s20-ultra");
    const fr = (P: Platform) => {
      const mm = mapRegions(P, s20, VIDEO),
        offY = mm.area.y + (mm.area.h - 1920 * mm.scale) / 2,
        offX = mm.area.x + (mm.area.w - 1080 * mm.scale) / 2;
      return {
        mm,
        q: (id: string) => mm.rects.find((x) => x.id === id) as ZoneRect,
        sy: (v: number) => ((v * mm.scale + offY) / 915) * 100,
        sx: (v: number) => ((v * mm.scale + offX) / 412) * 100,
      };
    };
    const H = 2576,
      Wd = 1159;
    const T = fr(PLATFORMS.tiktok);
    near("TikTok S20 video top % (137/2576)", T.sy(0), (137.5 / H) * 100, 0.3);
    near("TikTok S20 video bottom % (2222/2576)", T.sy(1920), (2222 / H) * 100, 0.3);
    near(
      "TikTok S20 side crop % each side (video 2084.5 px tall, 9:16, on 1159 px)",
      (T.mm.crop.x / 1080) * 100,
      ((1 - Wd / (((2222 - 137.5) * 9) / 16)) / 2) * 100,
      0.3,
    );
    near("TikTok S20 header bottom % (238/2576)", T.sy(T.q("top").y1), (238 / H) * 100, 0.3);
    near(
      "TikTok S20 column top % (avatar 1093/2576)",
      T.sy(T.q("buttons").y0),
      (1093 / H) * 100,
      0.3,
    );
    near("TikTok S20 column runs to the video bottom (disc 2224)", T.q("buttons").y1, 1920, 0.01);
    near(
      "TikTok S20 column width % (from x 990 of 1159)",
      100 - T.sx(T.q("buttons").x0),
      ((Wd - 990) / Wd) * 100,
      0.3,
    );
    near("TikTok S20 caption top % (1995/2576)", T.sy(T.q("caption").y0), (1995 / H) * 100, 0.3);
    near(
      "TikTok S20 caption with sound line top % (1970/2576)",
      T.sy(T.q("caption-up").y0),
      (1970 / H) * 100,
      0.3,
    );
    near(
      "TikTok S20 LIVE bubble left/right % (730, 892)",
      T.sx(T.q("live").x0) + T.sx(T.q("live").x1),
      ((730 + 892) / Wd) * 100,
      0.6,
    );
    near("TikTok S20 LIVE bubble top % (2104)", T.sy(T.q("live").y0), (2104 / H) * 100, 0.3);
    near("TikTok S20 left margin % (42/1159)", T.sx(T.q("left").x1), (42 / Wd) * 100, 0.3);
    near("TikTok S20 tab bar is outside the video", T.q("nav") ? 1 : 0, 0, 0);
    const M = fr(PLATFORMS.reelsMsg);
    near(
      "Reels-from-message S20 video top = status bar edge % (79/2576)",
      M.sy(0),
      (79 / H) * 100,
      0.3,
    );
    near("Reels-from-message S20 video bottom % (2227/2576)", M.sy(1920), (2227 / H) * 100, 0.3);
    near(
      "Reels-from-message S20 header bottom % (245/2576)",
      M.sy(M.q("top").y1),
      (245 / H) * 100,
      0.3,
    );
    near(
      "Reels-from-message S20 column top % (Likes 1009/2576)",
      M.sy(M.q("buttons").y0),
      (1009 / H) * 100,
      0.3,
    );
    near(
      "Reels-from-message S20 column bottom % (menu 2089/2576)",
      M.sy(M.q("buttons").y1),
      (2089 / H) * 100,
      0.3,
    );
    near(
      "Reels-from-message S20 column width % (from x 1005)",
      100 - M.sx(M.q("buttons").x0),
      ((Wd - 1005) / Wd) * 100,
      0.3,
    );
    near(
      "Reels-from-message S20 caption top % (avatar ring 1915/2576)",
      M.sy(M.q("caption").y0),
      (1915 / H) * 100,
      0.3,
    );
    near(
      "Reels-from-message S20 left margin % (52/1159)",
      M.sx(M.q("left").x1),
      (52 / Wd) * 100,
      0.3,
    );
    near("Reels-from-message S20 reply bar is outside the video", M.q("reply") ? 1 : 0, 0, 0);
    const ok =
      PLATFORMS.tiktok.basis === "measured" &&
      PLATFORMS.reelsMsg.app === "reels" &&
      dev("galaxy-s20-ultra").src === "measured";
    check("TikTok measured; Reels-from-message is a Reels viewer; S20 Ultra measured", ok);
  }
  // iPhone 17 (402x874 pt): TikTok iPhone viewer reproduces the three screenshots (1185x2576 px, 2.947 px/pt)
  {
    const ip = dev("iphone-17"),
      T = PLATFORMS.tiktokIos,
      mm = mapRegions(T, ip, VIDEO),
      q = (id: string) => mm.rects.find((x) => x.id === id) as ZoneRect;
    const offY = mm.area.y + (mm.area.h - 1920 * mm.scale) / 2,
      offX = mm.area.x + (mm.area.w - 1080 * mm.scale) / 2;
    const sy = (v: number) => ((v * mm.scale + offY) / 874) * 100,
      sx = (v: number) => ((v * mm.scale + offX) / 402) * 100,
      H = 2576,
      Wd = 1185;
    near(
      "iPhone 17 size and insets",
      ip.w + ip.h + ip.insets.top + ip.insets.bottom,
      402 + 874 + 62 + 34,
      0,
    );
    near(
      "iPhone 17 status bar 62 pt vs clock centre (96 px) and header start (212 px)",
      // biome-ignore lint/correctness/noConstantCondition: ported as-is from test-safe.cjs
      (62 * 2576) / 874 > 96 && (62 * 2576) / 874 < 212 ? 1 : 0,
      1,
      0,
    );
    near("TikTok iPhone video top = screen top", sy(0), 0, 0.01);
    near("TikTok iPhone video bottom = nav top % (2332/2576)", sy(1920), (2332 / H) * 100, 0.3);
    near("TikTok iPhone landscape video centre % (1165/2576)", sy(1920) / 2, (1165 / H) * 100, 0.3);
    near(
      "TikTok iPhone header bottom % (underline 306/2576)",
      sy(q("top").y1),
      (306 / H) * 100,
      0.3,
    );
    near("TikTok iPhone column top % (ring 969/2576)", sy(q("buttons").y0), (969 / H) * 100, 0.3);
    near(
      "TikTok iPhone column bottom % (share label 1928/2576)",
      sy(q("buttons").y1),
      (1928 / H) * 100,
      0.3,
    );
    near(
      "TikTok iPhone column left x % (ring 1013/1185)",
      sx(q("buttons").x0),
      (1013 / Wd) * 100,
      0.3,
    );
    near("TikTok iPhone AI button top % (2178/2576)", sy(q("ai").y0), (2178 / H) * 100, 0.3);
    near("TikTok iPhone AI button bottom % (2282/2576)", sy(q("ai").y1), (2282 / H) * 100, 0.3);
    near("TikTok iPhone AI button left x % (1047/1185)", sx(q("ai").x0), (1047 / Wd) * 100, 0.3);
    near("TikTok iPhone AI button right x % (1149/1185)", sx(q("ai").x1), (1149 / Wd) * 100, 0.3);
    near(
      "TikTok iPhone caption top % (disc 2001/2576)",
      sy(q("caption").y0),
      (2001 / H) * 100,
      0.3,
    );
    near(
      "TikTok iPhone series-chip caption top % (1823/2576)",
      sy(q("caption-up").y0),
      (1823 / H) * 100,
      0.3,
    );
    near("TikTok iPhone chip band meets the usual band", q("caption-up").y1, q("caption").y0, 0.01);
    near("TikTok iPhone Search row top % (2225/2576)", sy(q("search").y0), (2225 / H) * 100, 0.3);
    near(
      "TikTok iPhone Search row bottom % (2332/2576)",
      sy(q("search").y1),
      (2332 / H) * 100,
      0.3,
    );
    near("TikTok iPhone caption band meets the Search row", q("caption").y1, q("search").y0, 0.01);
    near("TikTok iPhone left margin % (37/1185)", sx(q("left").x1), (37 / Wd) * 100, 0.3);
    near("TikTok iPhone tab bar is outside the video", q("nav") ? 1 : 0, 0, 0);
    const ok =
      T.app === "tiktok" &&
      PLATFORMS.tiktok.app === "tiktok" &&
      T.regions.find((r) => r.id === "caption-up")?.sometimes &&
      !T.regions.find((r) => r.id === "search")?.sometimes &&
      !T.regions.some((r) => /full/i.test(r.id + r.label)) &&
      T.screens.includes("iphone-17") &&
      !PLATFORMS.tiktok.screens.includes("iphone-17");
    check(
      "TikTok iPhone is a viewer of the TikTok app; chip row sometimes, Search row regular, no Full screen pill",
      ok,
    );
  }
  // worst case: union across phones is at least as big as any single phone
  const w = worstCase(R, DEVICES, VIDEO);
  near(
    "worst-case crop = max crop",
    w.crop.x,
    Math.max(...DEVICES.map((d) => mapRegions(R, d, VIDEO).crop.x)),
    0.001,
  );
  for (const id of ["tiktok", "tiktokIos", "shorts", "reels", "reelsMsg"] as PlatformKey[]) {
    const P = PLATFORMS[id],
      wc = worstCase(P, DEVICES, VIDEO);
    const bad = DEVICES.some((d) =>
      mapRegions(P, d, VIDEO).rects.some((x) => {
        const u = wc.rects.find((y) => y.id === x.id);
        return (
          !u || x.x0 < u.x0 - 1e-9 || x.y0 < u.y0 - 1e-9 || x.x1 > u.x1 + 1e-9 || x.y1 > u.y1 + 1e-9
        );
      }),
    );
    check(`${id} worst case contains every phone`, !bad);
  }
  // a screen wider than 9:16 (4:3 tablet) with fit 'height': no crop, side bars, regions clipped to the video
  const pad = { id: "pad", w: 768, h: 1024, insets: { top: 24, right: 0, bottom: 20, left: 0 } };
  const mp = mapRegions(R, pad, VIDEO);
  near("4:3 screen crop", mp.crop.x, 0, 0.001);
  near("4:3 screen side bar pt", mp.bars.x, (768 - (1080 * 1024) / 1920) / 2, 0.01);
  near(
    "4:3 left margin falls in the bar (dropped)",
    mp.rects.some((x) => x.id === "left") ? 1 : 0,
    0,
    0,
  );
  // generic: a 16:9 landscape video, fit contain on a portrait phone -> letterbox bars top/bottom, no crop
  const wide = { w: 1920, h: 1080 },
    custom = {
      name: "Landscape check",
      fit: "contain" as const,
      screens: ["iphone-15"],
      regions: [
        { id: "b", label: "Bottom", h: null, v: { edge: "bottom" as const, near: 0, far: 100 } },
      ],
    };
  const mc = mapRegions(custom, dev("iphone-15"), wide);
  near("16:9 video contain: no crop", mc.crop.x + mc.crop.y, 0, 0.001);
  near("16:9 video contain: bottom bar region misses video", mc.rects.length, 0, 0);
  near(
    "16:9 video on 16:9 TV cover: crop",
    mapRegions(
      { ...custom, fit: "cover" as const },
      { w: 1920, h: 1080, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
      wide,
    ).crop.x,
    0,
    0.001,
  );
});

// ---------------------------------------------------------------------------------------------
// Parity with the prototype's own clearShape and computeTiers (index.html:1474-1503), run from the
// HTML with its globals (FW, FH, cropOn, deviceById) bound, so the pure port can't drift.
const html = readFileSync(
  new URL("../../../spikes/dock-option-a/index.html", import.meta.url),
  "utf8",
);
const proto = (() => {
  const start = html.indexOf("function clearShape(");
  const end = html.indexOf("function drawZones()");
  const src = html.slice(start, end).replace("let tiers = null;", "");
  return new Function(
    "FW",
    "FH",
    "VIDEO",
    "worstCase",
    "deviceById",
    "cropOn",
    `${src}; return { clearShape, computeTiers };`,
  ) as (...a: unknown[]) => {
    clearShape: (regs: unknown, rectFor: unknown, cropX: number) => { d: string; area: number };
    computeTiers: (
      P: unknown,
      v: unknown,
    ) => {
      safe: { d: string; area: number; crop: number; rects: unknown[] };
      safest: { d: string; area: number; crop: number; rects: unknown[] };
      widest: boolean;
    };
  };
})();

/** Every view the chooser can show: each built-in, shown with and without optional areas, on each of its phones and on all of them. */
function* views() {
  for (const set of BUILTIN_SETS)
    for (const showOptional of [true, false]) {
      const shown = shownSet(set, showOptional);
      const screens = screensOf(set, DEVICES);
      yield {
        set,
        shown,
        screens,
        label: `${set.id} all phones${showOptional ? "" : " (no optional)"}`,
        view: worstCase(shown, screens, VIDEO),
      };
      for (const d of screens)
        yield {
          set,
          shown,
          screens,
          label: `${set.id} ${d.id}${showOptional ? "" : " (no optional)"}`,
          view: mapRegions(shown, d, VIDEO),
        };
    }
}

describe("clearShape and tiers match the prototype", () => {
  for (const { shown, screens, label, view } of views())
    for (const crop of [true, false])
      it(`${label}, crop marks ${crop ? "on" : "off"}`, () => {
        const p = proto(
          VIDEO.w,
          VIDEO.h,
          VIDEO,
          worstCase,
          (id: string) => DEVICES.find((d) => d.id === id),
          crop,
        );
        const want = p.computeTiers(shown, view);
        const got = tiers(shown, view, screens, VIDEO, crop);
        expect({
          d: got.safe.d,
          area: got.safe.area,
          crop: got.safe.crop,
          rects: got.safe.rects,
        }).toEqual({
          d: want.safe.d,
          area: want.safe.area,
          crop: want.safe.crop,
          rects: want.safe.rects,
        });
        expect({
          d: got.safest.d,
          area: got.safest.area,
          crop: got.safest.crop,
          rects: got.safest.rects,
        }).toEqual({
          d: want.safest.d,
          area: want.safest.area,
          crop: want.safest.crop,
          rects: want.safest.rects,
        });
        expect(got.widest).toBe(want.widest);
        const rectFor = (id: string) => view.rects.find((r) => r.id === id);
        expect(clearShape(shown.regions, rectFor, 30, VIDEO)).toMatchObject(
          p.clearShape(shown.regions, rectFor, 30),
        );
      });
});

/** Is (x, y) inside a clear shape: its box minus its four corner notches. */
const inside = (s: ReturnType<typeof clearShape>, x: number, y: number) => {
  const b = s.box;
  if (!b || x < b.xl || x > b.xr || y < b.y0 || y > b.y1) return false;
  if (x > b.xc && y > b.yc) return false;
  if (x > b.xt && y < b.yt) return false;
  if (x < b.xbl && y > b.ybl) return false;
  if (x < b.xtl && y < b.ytl) return false;
  return true;
};

/** The area enclosed by an SVG path of M/H/V/Z commands (shoelace). A folded path doesn't match its claimed area. */
const pathArea = (d: string) => {
  const pts: [number, number][] = [];
  let x = 0;
  let y = 0;
  for (const [, cmd, a, b] of d.matchAll(/([MHV])(-?[\d.e+-]+)(?: (-?[\d.e+-]+))?/g)) {
    if (cmd === "M") [x, y] = [Number(a), Number(b)];
    else if (cmd === "H") x = Number(a);
    else y = Number(a);
    pts.push([x, y]);
  }
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i] as [number, number];
    const [bx, by] = pts[(i + 1) % pts.length] as [number, number];
    sum += ax * by - bx * ay;
  }
  return Math.abs(sum) / 2;
};

/**
 * What is wrong with a path's outline, if anything: a segment that doubles back over the one before
 * it, or two segments that cross or run along each other (two clear pieces joined by a zero-width
 * edge). Zero-length segments are skipped: the prototype's own path has them.
 */
const outlineFaults = (d: string): string[] => {
  const pts: [number, number][] = [];
  let x = 0;
  let y = 0;
  for (const [, cmd, a, b] of d.matchAll(/([MHV])(-?[\d.e+-]+)(?: (-?[\d.e+-]+))?/g)) {
    if (cmd === "M") [x, y] = [Number(a), Number(b)];
    else if (cmd === "H") x = Number(a);
    else y = Number(a);
    const last = pts[pts.length - 1];
    if (!last || last[0] !== x || last[1] !== y) pts.push([x, y]);
  }
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (first && last && pts.length > 1 && first[0] === last[0] && first[1] === last[1]) pts.pop();
  type Seg = { h: boolean; at: number; lo: number; hi: number; dir: number };
  const segs: Seg[] = pts.map((p, i) => {
    const q = pts[(i + 1) % pts.length] as [number, number];
    const h = p[1] === q[1];
    const [a, b] = h ? [p[0], q[0]] : [p[1], q[1]];
    return {
      h,
      at: h ? p[1] : p[0],
      lo: Math.min(a, b),
      hi: Math.max(a, b),
      dir: Math.sign(b - a),
    };
  });
  const faults: string[] = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i] as Seg;
    const n = segs[(i + 1) % segs.length] as Seg;
    if (s.h === n.h && s.dir !== n.dir) faults.push(`doubles back at segment ${i}`);
    for (let j = i + 2; j < segs.length; j++) {
      if (i === 0 && j === segs.length - 1) continue;
      const t = segs[j] as Seg;
      if (s.h === t.h) {
        if (s.at === t.at && Math.min(s.hi, t.hi) > Math.max(s.lo, t.lo))
          faults.push(`segments ${i} and ${j} run along each other`);
      } else {
        const [H, Vt] = s.h ? [s, t] : [t, s];
        if (Vt.at > H.lo && Vt.at < H.hi && H.at > Vt.lo && H.at < Vt.hi)
          faults.push(`segments ${i} and ${j} cross`);
      }
    }
  }
  return faults;
};

/** Points strictly inside a rect that lie in the shape (41×41 samples, edges excluded). */
const pointsInside = (shape: ReturnType<typeof clearShape>, r: ZoneRect) => {
  let n = 0;
  for (let i = 1; i < 40; i++)
    for (let j = 1; j < 40; j++)
      if (inside(shape, r.x0 + ((r.x1 - r.x0) * i) / 40, r.y0 + ((r.y1 - r.y0) * j) / 40)) n++;
  return n;
};

/** A small seeded generator, so a failure names a reproducible seed. */
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

describe("clearShape keeps clear of every region kind the schema accepts (M1)", () => {
  const TV: Device = {
    id: "tv",
    name: "TV",
    w: 1920,
    h: 1080,
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
    src: "estimate",
  };
  const V = { w: 1920, h: 1080 };
  type Reg = { id: string; h: Region["h"]; v: Region["v"]; sometimes?: boolean };
  const shapeFor = (regions: Reg[]) => {
    const set = { fit: "contain" as const, regions };
    const view = mapRegions(set, TV, V);
    return { view, t: tiers(set, view, [TV], V, true) };
  };
  const kinds: [string, Reg][] = [
    [
      "a bottom-left channel bug",
      {
        id: "bug",
        h: { edge: "left", near: 0, far: 200 },
        v: { edge: "bottom", near: 0, far: 100 },
      },
    ],
    [
      "a top-left logo",
      { id: "logo", h: { edge: "left", near: 0, far: 200 }, v: { edge: "top", near: 0, far: 100 } },
    ],
    [
      "an inset bottom-right box",
      {
        id: "b",
        h: { edge: "right", near: 40, far: 200 },
        v: { edge: "bottom", near: 40, far: 200 },
      },
    ],
    [
      "an inset bottom-left box",
      {
        id: "b",
        h: { edge: "left", near: 40, far: 200 },
        v: { edge: "bottom", near: 40, far: 200 },
      },
    ],
    [
      "an inset top-left box",
      { id: "b", h: { edge: "left", near: 40, far: 200 }, v: { edge: "top", near: 40, far: 200 } },
    ],
    [
      "a box floating mid-top",
      {
        id: "b",
        h: { edge: "left", near: 800, far: 1000 },
        v: { edge: "top", near: 300, far: 400 },
      },
    ],
  ];
  for (const [what, reg] of kinds)
    it(`${what} is outside Safe, and Safe keeps most of the frame`, () => {
      const { view, t } = shapeFor([reg]);
      const r = view.rects[0] as ZoneRect;
      expect(pointsInside(t.safe, r)).toBe(0);
      expect(t.safe.area).toBeGreaterThan(0.5 * V.w * V.h);
      expect(pathArea(t.safe.d)).toBeCloseTo(t.safe.area, 6);
    });

  it("a corner region becomes a notch, not a cut across the whole side", () => {
    const { t } = shapeFor([kinds[0]?.[1] as Reg, kinds[1]?.[1] as Reg]);
    const b = t.safe.box;
    expect(b && { xl: b.xl, xbl: b.xbl, ybl: b.ybl, xtl: b.xtl, ytl: b.ytl }).toEqual({
      xl: 16,
      xbl: 216,
      ybl: 964,
      xtl: 216,
      ytl: 116,
    });
  });

  it("a whole-screen region leaves nothing clear", () => {
    const { t } = shapeFor([{ id: "all", h: null, v: null }]);
    expect(t.safe).toMatchObject({ d: "", area: 0, box: null });
  });

  it("an optional region of any kind is outside Safest", () => {
    const { view, t } = shapeFor([{ ...(kinds[0]?.[1] as Reg), sometimes: true }]);
    expect(pointsInside(t.safest, view.rects[0] as ZoneRect)).toBe(0);
    expect(t.safe.area).toBeGreaterThan(t.safest.area);
  });

  it("a box anchored to a far corner doesn't collapse Safe (N1): lower third plus a low top-left caption", () => {
    const { t } = shapeFor([
      { id: "lt", h: null, v: { edge: "bottom", near: 0, far: 180 } },
      {
        id: "cap",
        h: { edge: "left", near: 1420, far: 1787 },
        v: { edge: "top", near: 880, far: 1015 },
      },
    ]);
    // the largest free rectangle is 77.2 % of the frame; the old anchor notch kept 4.2 %
    expect(t.safe.area / (V.w * V.h)).toBeGreaterThan(0.75);
  });

  it("a low box anchored top-right keeps Safe above it, not a sliver", () => {
    const { view, t } = shapeFor([
      {
        id: "cap",
        h: { edge: "right", near: 100, far: 500 },
        v: { edge: "top", near: 800, far: 1000 },
      },
    ]);
    expect(pointsInside(t.safe, view.rects[0] as ZoneRect)).toBe(0);
    expect(t.safe.area / (V.w * V.h)).toBeGreaterThan(0.6);
  });

  it("a notch over the whole height becomes a side cut, so the outline never doubles back (N2)", () => {
    const shape = clearShape(
      [
        {
          id: "col",
          h: { edge: "right", near: 0, far: 1 },
          v: { edge: "bottom", near: 0, far: 1 },
        },
      ],
      () => ({ id: "col", x0: 1500, y0: 0, x1: 1920, y1: 1080 }),
      0,
      V,
    );
    expect(shape.box && { xr: shape.box.xr, xc: shape.box.xc, yc: shape.box.yc }).toEqual({
      xr: 1484,
      xc: 1484,
      yc: 1064,
    });
    expect(outlineFaults(shape.d)).toEqual([]);
  });

  it("two notches that would split the clear area in two are never drawn as one outline (N2)", () => {
    // a wide top-right sticker and a wide bottom-left bug that overlap in both directions
    const regs = [
      { id: "tr", h: { edge: "right", near: 0, far: 1 }, v: { edge: "top", near: 0, far: 1 } },
      { id: "bl", h: { edge: "left", near: 0, far: 1 }, v: { edge: "bottom", near: 0, far: 1 } },
    ] as const;
    const rects: Record<string, ZoneRect> = {
      tr: { id: "tr", x0: 600, y0: 0, x1: 1920, y1: 700 },
      bl: { id: "bl", x0: 0, y0: 500, x1: 1300, y1: 1080 },
    };
    const shape = clearShape(regs, (id) => rects[id], 0, V);
    expect(outlineFaults(shape.d)).toEqual([]);
    for (const r of Object.values(rects)) expect(pointsInside(shape, r)).toBe(0);
    expect(shape.area).toBeGreaterThan(0);
  });

  it("property: corner, edge, inset and whole-screen rects in any mix give a clean outline clear of them all", () => {
    type Kind =
      | "top"
      | "bottom"
      | "left"
      | "right"
      | "tr"
      | "tl"
      | "br"
      | "bl"
      | "inR"
      | "inL"
      | "inT"
      | "all";
    const KINDS: Kind[] = [
      "top",
      "bottom",
      "left",
      "right",
      "tr",
      "tl",
      "br",
      "bl",
      "inR",
      "inL",
      "inT",
      "all",
    ];
    for (let seed = 1; seed <= 3000; seed++) {
      const rand = rng(seed);
      const regs: Reg[] = [];
      const rects = new Map<string, ZoneRect>();
      const count = 1 + Math.floor(rand() * 6);
      for (let i = 0; i < count; i++) {
        const kind = KINDS[
          Math.floor(rand() * (rand() < 0.97 ? KINDS.length - 1 : KINDS.length))
        ] as Kind;
        const w = 40 + rand() * 600;
        const h = 30 + rand() * 400;
        const x = rand() * (V.w - w);
        const y = rand() * (V.h - h);
        const ax = (edge: "left" | "right", near: number) => ({ edge, near, far: near + 1 });
        const ay = (edge: "top" | "bottom", near: number) => ({ edge, near, far: near + 1 });
        const [hh, vv, rect]: [Region["h"], Region["v"], Omit<ZoneRect, "id">] = {
          top: [null, ay("top", 0), { x0: 0, x1: V.w, y0: 0, y1: h }],
          bottom: [null, ay("bottom", 0), { x0: 0, x1: V.w, y0: V.h - h, y1: V.h }],
          left: [ax("left", 0), null, { x0: 0, x1: w, y0: 0, y1: V.h }],
          right: [ax("right", 0), null, { x0: V.w - w, x1: V.w, y0: 0, y1: V.h }],
          tr: [ax("right", 0), ay("top", 0), { x0: V.w - w, x1: V.w, y0: 0, y1: h }],
          tl: [ax("left", 0), ay("top", 0), { x0: 0, x1: w, y0: 0, y1: h }],
          br: [ax("right", 0), ay("bottom", 0), { x0: V.w - w, x1: V.w, y0: y, y1: V.h }],
          bl: [ax("left", 0), ay("bottom", 0), { x0: 0, x1: w, y0: y, y1: V.h }],
          inR: [ax("right", 5), ay("bottom", 5), { x0: x, x1: x + w, y0: y, y1: y + h }],
          inL: [ax("left", 5), ay("bottom", 5), { x0: x, x1: x + w, y0: y, y1: y + h }],
          inT: [ax("left", 5), ay("top", 5), { x0: x, x1: x + w, y0: y, y1: y + h }],
          all: [null, null, { x0: 0, x1: V.w, y0: 0, y1: V.h }],
        }[kind] as [Region["h"], Region["v"], Omit<ZoneRect, "id">];
        regs.push({ id: `r${i}`, h: hh, v: vv });
        rects.set(`r${i}`, { id: `r${i}`, ...rect });
      }
      const shape = clearShape(regs, (id) => rects.get(id), 0, V);
      expect(
        clearShape(regs, (id) => rects.get(id), 0, V),
        `seed ${seed} deterministic`,
      ).toEqual(shape);
      if (!shape.box) continue;
      expect(outlineFaults(shape.d), `seed ${seed} ${shape.d}`).toEqual([]);
      expect(pathArea(shape.d), `seed ${seed} area`).toBeCloseTo(shape.area, 4);
      for (const r of rects.values())
        expect(pointsInside(shape, r), `seed ${seed} ${r.id}`).toBe(0);
    }
  });

  it("property: for random valid sets no region falls inside Safe or Safest, and paths never fold", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const rand = rng(seed);
      const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)] as T;
      const num = (max: number) => Math.round(rand() * max);
      const axis = <E extends string>(edges: readonly [E, E], len: number) => {
        if (rand() < 0.25) return null;
        const near = rand() < 0.5 ? 0 : num(len / 2);
        return { edge: pick(edges), near, far: near + 1 + num(len / 2) };
      };
      const device: Device = {
        id: "d",
        name: "D",
        w: 200 + num(1800),
        h: 200 + num(1800),
        insets: { top: num(60), right: num(20), bottom: num(60), left: num(20) },
        src: "estimate",
      };
      const regions: Reg[] = Array.from({ length: 1 + num(7) }, (_, i) => ({
        id: `r${i}`,
        h: axis(["left", "right"] as const, device.w),
        v: axis(["top", "bottom"] as const, device.h),
        sometimes: rand() < 0.3,
      }));
      const video = pick([
        { w: 1080, h: 1920 },
        { w: 1920, h: 1080 },
        { w: 1080, h: 1080 },
        { w: 2560, h: 1080 },
        { w: 607.5, h: 1080 },
      ]);
      const set = { fit: pick(["height", "width", "cover", "contain"] as const), regions };
      const view = mapRegions(set, device, video);
      for (const crop of [true, false]) {
        const t = tiers(set, view, [device], video, crop);
        for (const [tier, regs] of [
          ["safe", regions.filter((r) => !r.sometimes)],
          ["safest", regions],
        ] as const) {
          const shape = t[tier];
          if (shape.box) {
            if (crop) {
              expect(shape.box.xl).toBeGreaterThanOrEqual(view.crop.x);
              expect(shape.box.xr).toBeLessThanOrEqual(video.w - view.crop.x);
              expect(shape.box.y0).toBeGreaterThanOrEqual(view.crop.y);
              expect(shape.box.y1).toBeLessThanOrEqual(video.h - view.crop.y);
            }
            expect(pathArea(shape.d), `seed ${seed} ${tier} area`).toBeCloseTo(shape.area, 4);
            expect(outlineFaults(shape.d), `seed ${seed} ${tier} ${shape.d}`).toEqual([]);
          }
          for (const reg of regs) {
            const r = view.rects.find((x) => x.id === reg.id);
            if (r) expect(pointsInside(shape, r), `seed ${seed} ${tier} ${reg.id}`).toBe(0);
          }
        }
      }
    }
  });
});

describe("tiers", () => {
  it("a wider screen trims the top and bottom of Safest, and of Safe on that screen", () => {
    const video = { w: 1440, h: 1080 };
    const wide = { w: 1920, h: 1080 };
    const set = { fit: "cover" as const, regions: [] };
    const screens = [video, wide];
    const view = mapRegions(set, wide, video);
    expect(view.crop).toEqual({ x: 0, y: 135 });
    const same = tiers(set, mapRegions(set, video, video), screens, video, true);
    expect(same.widest).toBe(true);
    expect(same.safe.box).toMatchObject({ y0: 16, y1: 1064 });
    expect(same.safest.box).toMatchObject({ y0: 151, y1: 929 });
    const on = tiers(set, view, screens, video, true);
    expect(on.widest).toBe(false);
    expect(on.safe).toEqual(same.safest);
    expect(on.safest).toEqual(on.safe);
    const off = tiers(set, view, screens, video, false);
    expect(off.safe).toEqual(same.safe);
    expect(off.safest).toEqual(off.safe);
  });

  for (const { shown, screens, label, view } of views())
    for (const crop of [true, false])
      it(`Safe contains Safest: ${label}, crop marks ${crop ? "on" : "off"}`, () => {
        const t = tiers(shown, view, screens, VIDEO, crop);
        expect(t.safest.area).toBeLessThanOrEqual(t.safe.area);
        for (let x = 0; x <= VIDEO.w; x += 10)
          for (let y = 0; y <= VIDEO.h; y += 10)
            if (inside(t.safest, x, y)) expect(inside(t.safe, x, y), `${x},${y}`).toBe(true);
      });

  it("Safe and Safest are equal when there are no optional regions (all phones, or crop marks off)", () => {
    for (const set of BUILTIN_SETS) {
      const shown = shownSet(set, false);
      expect(shown.regions.some((r) => r.sometimes)).toBe(false);
      const screens = screensOf(set, DEVICES);
      const all = tiers(shown, worstCase(shown, screens, VIDEO), screens, VIDEO, true);
      expect(all.safest.d, set.id).toBe(all.safe.d);
      for (const d of screens) {
        const off = tiers(shown, mapRegions(shown, d, VIDEO), screens, VIDEO, false);
        expect(off.safest.d, `${set.id} ${d.id}`).toBe(off.safe.d);
      }
    }
  });

  it("on one phone with crop marks on, Safest still keeps clear of the widest crop of any phone", () => {
    const set = shownSet(PLATFORMS_AS_SET("reels"), false);
    const screens = screensOf(set, DEVICES);
    const se = mapRegions(set, DEVICES.find((d) => d.id === "iphone-se") as Device, VIDEO);
    const t = tiers(set, se, screens, VIDEO, true);
    expect(t.widest).toBe(true);
    expect(t.safest.crop).toBeGreaterThan(t.safe.crop);
    expect(t.safest.area).toBeLessThan(t.safe.area);
  });

  it("shownSet drops only the optional regions, and returns the set itself when they are shown", () => {
    const reels = PLATFORMS_AS_SET("reels");
    expect(shownSet(reels, true)).toBe(reels);
    expect(shownSet(reels, false).regions.map((r) => r.id)).toEqual([
      "top",
      "buttons",
      "caption",
      "nav",
      "left",
    ]);
  });
});

function PLATFORMS_AS_SET(id: string) {
  const set = BUILTIN_SETS.find((s) => s.id === id);
  if (!set) throw new Error(`no built-in ${id}`);
  return set;
}

// ---------------------------------------------------------------------------------------------
// The format.

/** Independent v1 fixture for file comparisons and malformed input tests. */
const asFile = (id: string): Record<string, unknown> => {
  const { id: _drop, ...rest } = PLATFORMS_AS_SET(id);
  return structuredClone({ kineticSafeZones: 1, ...rest });
};

/** A 16:9 TV set with its own screen (issue #8: any aspect ratio, user-made). */
const tvFile = () => ({
  kineticSafeZones: 1,
  name: "TV",
  fit: "contain",
  screens: ["tv-1080"],
  devices: [
    {
      id: "tv-1080",
      name: "TV",
      w: 1920,
      h: 1080,
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
      src: "estimate",
    },
  ],
  basis: "estimate",
  summary: "Title-safe margins on a 16:9 TV.",
  regions: [
    {
      id: "bottom",
      label: "Lower third",
      h: null,
      v: { edge: "bottom", near: 0, far: 100 },
      src: "estimate",
    },
    {
      id: "logo",
      label: "Channel logo",
      h: { edge: "right", near: 40, far: 200 },
      v: { edge: "top", near: 40, far: 120 },
      src: "estimate",
      sometimes: true,
    },
  ],
});

const reasonOf = (json: unknown) => {
  const r = readZoneSetFile(json, "user.test", DEVICES);
  if (r.ok) throw new Error("expected a rejection");
  return r.reason;
};
/** Hand-edited JSON: any shape, on purpose. */
// biome-ignore lint/suspicious/noExplicitAny: test inputs are deliberately malformed JSON
type Json = Record<string, any>;
/** Edit a copy of the Reels file. */
const reelsWith = (edit: (f: Json) => void) => {
  const f = asFile("reels") as Json;
  edit(f);
  return f;
};

describe("format: built-ins", () => {
  it("every built-in parses with the schema", () => {
    for (const set of BUILTIN_SETS) expect(ZoneSetSchema.safeParse(set).success, set.id).toBe(true);
  });

  it("writes each frozen built-in as a separate v1 file that loads under a new id", () => {
    for (const set of BUILTIN_SETS) {
      const written = writeZoneSetFile(set, DEVICES);
      if (!written.ok) throw new Error(written.reason);
      expect(written.file).toStrictEqual(asFile(set.id));
      expect(written.file.regions[0]).not.toBe(set.regions[0]);
      const json = JSON.parse(JSON.stringify(written.file));
      const r = readZoneSetFile(json, `user.${set.id}`, DEVICES);
      expect(r.ok ? r.set : r.reason, set.id).toEqual({ ...set, id: `user.${set.id}` });
    }
  });

  it("equal the prototype's <safe-data> values exactly (ported as-is)", () => {
    const block = (html.split("// <safe-data>")[1] ?? "")
      .replace(/^[^\n]*/, "")
      .split("// </safe-data>")[0];
    const spike = new Function(`${block}; return { VIDEO, DEVICES, PLATFORMS };`)();
    expect(JSON.parse(JSON.stringify({ VIDEO, DEVICES, PLATFORMS }))).toEqual(spike);
  });

  it("has the design's ids, in the chooser's order, each unique", () => {
    expect(BUILTIN_SETS.map((s) => s.id)).toEqual([
      "tiktok",
      "tiktok-ios",
      "shorts",
      "reels",
      "reels-msg",
    ]);
  });

  it("is frozen, so no caller can change the built-in numbers", () => {
    const reels = PLATFORMS_AS_SET("reels");
    expect(() => {
      (reels.regions[0] as { label: string }).label = "x";
    }).toThrow();
    expect(Object.isFrozen(DEVICES[0]?.insets)).toBe(true);
    expect(Object.isFrozen(PLATFORMS.reels.regions)).toBe(true);
  });
});

describe("writing a safe-zone file", () => {
  it.each(["height", "width", "contain", "cover"])(
    "preserves %s, viewer details, omitted and zero edges and the set's own screen",
    (fit) => {
      const tv = tvFile();
      const file = {
        ...tv,
        fit,
        app: "tv",
        viewer: "Main feed",
        screens: ["iphone-15"],
        // Only the set's wider screen leaves room for this video area.
        devices: tv.devices.map((d) => ({
          ...d,
          id: "iphone-15",
          insets: { ...d.insets, top: 20, left: 20 },
        })),
        videoArea: { top: 0, right: 400 },
        sources: [{ src: "estimate", note: "Top edge follows the screen inset." }],
      };
      const read = readZoneSetFile(file, "user.tv", DEVICES);
      if (!read.ok) throw new Error(read.reason);
      const result = writeZoneSetFile(deepFreeze(read.set), DEVICES);
      if (!result.ok) throw new Error(result.reason);
      expect(result.file).toStrictEqual(file);
      expect(result.file.devices?.[0]?.insets).not.toBe(read.set.devices?.[0]?.insets);
    },
  );

  it("refuses unknown fields, missing screens and empty video areas just like the reader", () => {
    const set = PLATFORMS_AS_SET("reels");
    for (const change of [
      { typo: true },
      { videoArea: { top: 0, typo: true } },
      { screens: ["gone"] },
      { videoArea: { top: 2000 } },
    ]) {
      const reason = reasonOf({ ...asFile(set.id), ...change });
      expect(writeZoneSetFile({ ...set, ...change }, DEVICES)).toEqual({ ok: false, reason });
    }
  });

  it("refuses a file version supplied on a registry set", () => {
    for (const kineticSafeZones of [1, 2]) {
      const set = { ...PLATFORMS_AS_SET("reels"), kineticSafeZones };
      const result = writeZoneSetFile(set, DEVICES);
      expect(!result.ok && result.reason).toContain("kineticSafeZones");
    }
  });
});

describe("format: user files", () => {
  it("a user set with its own devices parses, and its screens resolve to them", () => {
    const r = readZoneSetFile(tvFile(), "user.tv-16x9", DEVICES);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.set.id).toBe("user.tv-16x9");
    expect("kineticSafeZones" in r.set).toBe(false);
    expect(screensOf(r.set, DEVICES).map((d) => d.name)).toEqual(["TV"]);
  });

  it("a set's own device with a built-in phone's id wins inside that set (M2)", () => {
    const f = tvFile();
    f.devices[0] = {
      ...f.devices[0],
      id: "iphone-15",
      name: "My iPhone 15",
      w: 400,
      h: 860,
    } as (typeof f.devices)[0];
    f.screens = ["iphone-15", "iphone-se"];
    const r = readZoneSetFile(f, "user.mine", DEVICES);
    expect(r.ok ? r.set.id : r.reason).toBe("user.mine");
    if (!r.ok) return;
    const screens = screensOf(r.set, DEVICES);
    expect(screens.map((d) => d.name)).toEqual(["My iPhone 15", "iPhone SE"]);
    expect(mapRegions(r.set, screens[0] as Device, VIDEO).area.w).toBe(400);
    // only inside that set: the built-in phone itself is untouched
    expect(screensOf(PLATFORMS_AS_SET("reels"), DEVICES).find((d) => d.id === "iphone-15")?.w).toBe(
      393,
    );
  });

  it("a user set may target built-in phones and its own devices together", () => {
    const f = tvFile();
    f.screens = ["tv-1080", "iphone-15"];
    const r = readZoneSetFile(f, "user.mix", DEVICES);
    expect(r.ok && screensOf(r.set, DEVICES).map((d) => d.id)).toEqual(["tv-1080", "iphone-15"]);
  });

  it("is rejected without kineticSafeZones: 1, with a readable reason", () => {
    const { kineticSafeZones: _v, ...noVersion } = asFile("reels");
    expect(reasonOf(noVersion)).toBe(
      'This isn\'t a Kinetic safe-zone file: it needs "kineticSafeZones": 1 at the top.',
    );
  });

  it("names a newer or unknown format version", () => {
    expect(reasonOf({ ...asFile("reels"), kineticSafeZones: 2 })).toBe(
      "This file uses safe-zone format 2, made by a newer Kinetic. This version reads format 1.",
    );
    for (const v of [0, -1, 1.5, "1", null, true, Number.NaN])
      expect(reasonOf({ ...asFile("reels"), kineticSafeZones: v }), String(v)).toBe(
        '"kineticSafeZones" must be 1.',
      );
  });

  it("needs one JSON object", () => {
    for (const v of [null, [], [asFile("reels")], "reels", 1, true, undefined])
      expect(reasonOf(v), JSON.stringify(v)).toBe("The file must hold one JSON object, in { }.");
  });

  const cases: [string, unknown, string][] = [
    [
      "NaN",
      reelsWith((f) => (f.regions[2].v.far = Number.NaN)),
      '"regions" item 3 ("buttons"), "v", "far": must be an ordinary number (not NaN or infinity)',
    ],
    [
      "Infinity",
      reelsWith((f) => (f.regions[2].h.far = Number.POSITIVE_INFINITY)),
      '"regions" item 3 ("buttons"), "h", "far": must be an ordinary number (not NaN or infinity)',
    ],
    [
      "a negative distance",
      reelsWith((f) => (f.regions[0].v.far = -1)),
      '"regions" item 1 ("top"), "v", "far": must be 0 or more',
    ],
    [
      "a huge distance",
      reelsWith((f) => (f.regions[0].v.far = 1e9)),
      '"regions" item 1 ("top"), "v", "far": must be 100000 or less',
    ],
    [
      "a number as text",
      reelsWith((f) => (f.regions[0].v.far = "10")),
      '"regions" item 1 ("top"), "v", "far": must be a number',
    ],
    [
      "near beyond far",
      reelsWith((f) => (f.regions[2].v.near = 500)),
      '"regions" item 3 ("buttons"), "v": "near" must not be bigger than "far"',
    ],
    [
      "a zero-size region",
      reelsWith((f) => (f.regions[2].v = { edge: "bottom", near: 90, far: 90 })),
      '"regions" item 3 ("buttons"), "v": is empty: "far" must be bigger than "near" (only near 0 may equal far: then it covers the system bar)',
    ],
    [
      "a wrong edge",
      reelsWith((f) => (f.regions[2].h.edge = "top")),
      '"regions" item 3 ("buttons"), "h", "edge": must be "left" or "right"',
    ],
    [
      "a wrong fit",
      reelsWith((f) => (f.fit = "stretch")),
      '"fit": must be "height", "width", "cover" or "contain"',
    ],
    [
      "a missing label",
      reelsWith((f) => delete f.regions[1].label),
      '"regions" item 2 ("header"), "label": is missing',
    ],
    ["an empty name", reelsWith((f) => (f.name = "  ")), '"name": can\'t be empty'],
    ["no regions", reelsWith((f) => (f.regions = [])), '"regions": needs at least 1 item'],
    ["no screens", reelsWith((f) => (f.screens = [])), '"screens": needs at least 1 item'],
    [
      "65 regions",
      reelsWith(
        (f) =>
          (f.regions = Array.from({ length: 65 }, (_, i) => ({ ...f.regions[0], id: `r${i}` }))),
      ),
      '"regions": has more than 64 items',
    ],
    [
      "100 000 regions",
      reelsWith(
        (f) =>
          (f.regions = Array.from({ length: 100_000 }, (_, i) => ({
            ...f.regions[0],
            id: `r${i}`,
          }))),
      ),
      '"regions": has more than 64 items',
    ],
    [
      "a huge summary",
      reelsWith((f) => (f.summary = "x".repeat(5000))),
      '"summary": is longer than 4000 characters',
    ],
    [
      "an unknown field",
      reelsWith((f) => (f.vidoeArea = {})),
      'The file has a field Kinetic doesn\'t know: "vidoeArea"',
    ],
    [
      "an unknown region field",
      reelsWith((f) => (f.regions[1].sometime = true)),
      '"regions" item 2 ("header"): has a field Kinetic doesn\'t know: "sometime"',
    ],
    [
      "an id in the file",
      reelsWith((f) => (f.id = "reels")),
      'The file has a field Kinetic doesn\'t know: "id"',
    ],
    [
      "a duplicate region id",
      reelsWith((f) => (f.regions[1].id = "top")),
      '"regions" item 2 ("top"): uses the region id "top" twice',
    ],
    [
      "a duplicate screen",
      reelsWith((f) => f.screens.push("iphone-se")),
      '"screens" item 8: uses the phone "iphone-se" twice',
    ],
    [
      "an unknown screen",
      reelsWith((f) => f.screens.push("nokia-3310")),
      '"screens" item 8: no phone has the id "nokia-3310" (built-in or in "devices")',
    ],
    [
      "a region id with odd characters",
      reelsWith((f) => (f.regions[1].id = "a b")),
      '"regions" item 2 ("a b"), "id": must be letters, digits, dots, dashes or underscores, starting with a letter or digit',
    ],
    [
      "a __proto__ region id",
      reelsWith((f) => (f.regions[1].id = "__proto__")),
      '"regions" item 2 ("__proto__"), "id": must be letters, digits, dots, dashes or underscores, starting with a letter or digit',
    ],
    [
      "a non-web source url",
      reelsWith((f) => (f.sources[0].url = "javascript:alert(1)")),
      '"sources" item 1, "url": must be a web address starting with http:// or https://',
    ],
    [
      "a video area with no room",
      reelsWith((f) => (f.videoArea = { top: 500, bottom: 500 })),
      '"videoArea": leaves no room for the video on iPhone SE',
    ],
  ];
  const tv = (edit: (f: Json) => void) => {
    const f = tvFile() as Json;
    edit(f);
    return f;
  };
  cases.push(
    [
      "a duplicate device id",
      tv((f) => f.devices.push({ ...f.devices[0] })),
      '"devices" item 2 ("tv-1080"): uses the phone id "tv-1080" twice',
    ],
    [
      "a zero-width device",
      tv((f) => (f.devices[0].w = 0)),
      '"devices" item 1 ("tv-1080"), "w": must be more than 0',
    ],
    [
      "insets that fill the screen",
      tv((f) => (f.devices[0].insets = { top: 540, right: 0, bottom: 540, left: 0 })),
      '"devices" item 1 ("tv-1080"): its insets leave no screen',
    ],
    [
      "an unknown device field",
      tv((f) => (f.devices[0].dpi = 3)),
      '"devices" item 1 ("tv-1080"): has a field Kinetic doesn\'t know: "dpi"',
    ],
    [
      "a missing inset",
      tv((f) => delete f.devices[0].insets.left),
      '"devices" item 1 ("tv-1080"), "insets", "left": is missing',
    ],
  );

  for (const [what, json, want] of cases)
    it(`rejects ${what}`, () => expect(reasonOf(json)).toBe(want));

  it("says how many more problems there are after the first", () => {
    const f = reelsWith((x) => {
      x.fit = "stretch";
      x.name = "";
      x.basis = "guess";
    });
    expect(reasonOf(f)).toBe('"name": can\'t be empty (and 2 more problems)');
  });

  it("rejects a __proto__ key from JSON.parse and changes no prototype", () => {
    const json = JSON.parse(
      JSON.stringify(asFile("reels")).replace("{", '{"__proto__":{"polluted":true},'),
    );
    expect(reasonOf(json)).toBe('The file has a field Kinetic doesn\'t know: "__proto__"');
    const region = JSON.parse(
      JSON.stringify(asFile("reels")).replace(
        '"regions":[{',
        '"regions":[{"__proto__":{"polluted":true},',
      ),
    );
    expect(reasonOf(region)).toBe(
      '"regions" item 1 ("top"): has a field Kinetic doesn\'t know: "__proto__"',
    );
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("keeps a reason on one line with no direction controls, whatever the file's text holds", () => {
    const sneaky = [
      { ...tvFile(), ["bad\nkey\u202E"]: 1 },
      {
        ...tvFile(),
        videoArea: { top: 600, bottom: 600 },
        devices: [{ ...tvFile().devices[0], name: "T\u2028V" }],
      },
    ];
    for (const json of sneaky)
      expect(reasonOf(json)).not.toMatch(
        /[\p{Cc}\u2028\u2029\u200E\u200F\u202A-\u202E\u2066-\u2069]/u,
      );
  });

  it("names are one line of plain text (no line breaks or direction controls)", () => {
    for (const name of ["T\nV", "T\u202EV", "TV\u0000"])
      expect(reasonOf({ ...tvFile(), name })).toBe('"name": must be one line of plain text');
    expect(readZoneSetFile({ ...tvFile(), name: "Télé · 電視 👩‍💻" }, "user.tv", DEVICES).ok).toBe(
      true,
    );
  });

  it("gives every reason in plain words on one line, never zod's own", () => {
    for (const [what, json] of cases) {
      const reason = reasonOf(json);
      expect(reason, what).not.toMatch(/Invalid input|expected|received|Zod|\n|undefined|\[object/);
      expect(reason.length, what).toBeLessThan(300);
    }
  });

  it("parses the same file the same way every time and leaves the input alone", () => {
    const f = tvFile();
    const before = JSON.stringify(f);
    const a = readZoneSetFile(f, "user.tv", DEVICES);
    const b = readZoneSetFile(f, "user.tv", DEVICES);
    expect(a).toEqual(b);
    expect(JSON.stringify(f)).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------------
// Core: pure, deterministic, any video size.

describe("core: pure and deterministic", () => {
  it("never changes its inputs and gives equal results on equal inputs", () => {
    const file = readZoneSetFile(tvFile(), "user.tv", DEVICES);
    if (!file.ok) throw new Error(file.reason);
    const set = deepFreeze(structuredClone(file.set));
    const devices = deepFreeze(structuredClone([...DEVICES]));
    const video = deepFreeze({ w: 1920, h: 1080 });
    const screens = screensOf(set, devices);
    const run = () => {
      const view = mapRegions(set, screens[0] as Device, video);
      return {
        view,
        worst: worstCase(set, screens, video),
        tiers: tiers(set, view, screens, video, true),
      };
    };
    expect(run()).toEqual(run());
  });

  it("keeps a __proto__ region id as data (no prototype is touched)", () => {
    const set = {
      fit: "height" as const,
      regions: [{ id: "__proto__", h: null, v: { edge: "top" as const, near: 0, far: 40 } }],
    };
    const w = worstCase(set, DEVICES, VIDEO);
    expect(w.rects.map((r) => r.id)).toEqual(["__proto__"]);
    expect(Object.getPrototypeOf(w.rects[0])).toBe(Object.prototype);
  });
});

const SIZES: [string, { w: number; h: number }][] = [
  ["1×1", { w: 1, h: 1 }],
  ["very large", { w: 100_000, h: 177_778 }],
  ["non-integer", { w: 1079.5, h: 1919.25 }],
  ["square", { w: 1080, h: 1080 }],
  ["ultra-wide 21:9", { w: 2560, h: 1080 }],
  ["16:9", { w: 1920, h: 1080 }],
];

describe("core: any video size", () => {
  for (const [label, video] of SIZES)
    it(`${label}: every rect is finite and inside the video, for every set, phone and fit`, () => {
      for (const set of BUILTIN_SETS)
        for (const fit of ["height", "width", "cover", "contain"] as const) {
          const s = { ...set, fit };
          const screens = screensOf(set, DEVICES);
          for (const view of [
            worstCase(s, screens, video),
            ...screens.map((d) => mapRegions(s, d, video)),
          ]) {
            expect(Number.isFinite(view.scale) && view.scale > 0).toBe(true);
            for (const v of [view.crop.x, view.crop.y])
              expect(Number.isFinite(v) && v >= 0).toBe(true);
            for (const r of view.rects) {
              expect([r.x0, r.y0, r.x1, r.y1].every(Number.isFinite)).toBe(true);
              expect(
                r.x0 >= 0 &&
                  r.x1 <= video.w &&
                  r.y0 >= 0 &&
                  r.y1 <= video.h &&
                  r.x0 < r.x1 &&
                  r.y0 < r.y1,
              ).toBe(true);
            }
            const t = tiers(s, view, screens, video, true);
            for (const shape of [t.safe, t.safest]) {
              expect(
                Number.isFinite(shape.area) && shape.area >= 0 && shape.area <= video.w * video.h,
              ).toBe(true);
              expect(shape.d).not.toMatch(/NaN|Infinity/);
            }
          }
        }
    });

  it("a 1×1 video has no clear area (the 16 px margin is bigger than it), drawn as nothing", () => {
    const set = PLATFORMS_AS_SET("reels");
    const shape = clearShape(set.regions, () => undefined, 0, { w: 1, h: 1 });
    expect(shape).toEqual({ d: "", area: 0, box: null });
  });

  it("a notch wider than the clear box stops at its left edge instead of folding back past it", () => {
    const V = { w: 1920, h: 1080 };
    const col = {
      id: "col",
      h: { edge: "right", near: 0, far: 1 },
      v: { edge: "bottom", near: 0, far: 1 },
    } as const;
    const sticker = {
      id: "st",
      h: { edge: "right", near: 0, far: 1 },
      v: { edge: "top", near: 0, far: 1 },
    } as const;
    const wideCol = clearShape(
      [col],
      () => ({ id: "col", x0: 10, y0: 780, x1: 1920, y1: 1080 }),
      0,
      V,
    );
    // a notch over the whole width is the bottom cut (N2): no notch is left to draw
    expect(wideCol.box && [wideCol.box.y1, wideCol.box.xc]).toEqual([764, 1904]);
    expect(wideCol.area).toBe((1904 - 16) * (764 - 16));
    const wideSticker = clearShape(
      [sticker],
      () => ({ id: "st", x0: 10, y0: 0, x1: 1920, y1: 300 }),
      0,
      V,
    );
    expect(wideSticker.box && [wideSticker.box.y0, wideSticker.box.xt]).toEqual([316, 1904]);
    expect(wideSticker.area).toBe((1904 - 16) * (1064 - 316));
    // a column over the whole height leaves nothing: drawn as nothing, not a zero-area path
    const all = clearShape([col], () => ({ id: "col", x0: 0, y0: 0, x1: 1920, y1: 1080 }), 0, V);
    expect(all).toEqual({ d: "", area: 0, box: null });
  });

  it("scales exactly with the video: 2160×3840 gives twice the 1080×1920 rects", () => {
    for (const set of BUILTIN_SETS)
      for (const d of screensOf(set, DEVICES)) {
        const a = mapRegions(set, d, VIDEO);
        const b = mapRegions(set, d, { w: 2160, h: 3840 });
        expect(b.rects.length).toBe(a.rects.length);
        a.rects.forEach((r, i) => {
          const q = b.rects[i] as ZoneRect;
          for (const k of ["x0", "y0", "x1", "y1"] as const) expect(q[k]).toBeCloseTo(r[k] * 2, 9);
        });
        expect(b.crop.x).toBeCloseTo(a.crop.x * 2, 9);
      }
  });

  it("a square video filling the height of an iPhone 15 is cropped by the screen's width", () => {
    const d = DEVICES.find((x) => x.id === "iphone-15") as Device;
    const m = mapRegions(PLATFORMS.reels, d, { w: 1080, h: 1080 });
    expect(m.crop.x).toBeCloseTo((1080 - 393 / (852 / 1080)) / 2, 9);
    expect(m.crop.y).toBe(0);
  });

  it("an ultra-wide video on a 16:9 TV set (contain) gets bars above and below, no crop", () => {
    const r = readZoneSetFile(tvFile(), "user.tv", DEVICES);
    if (!r.ok) throw new Error(r.reason);
    const tvDev = screensOf(r.set, DEVICES)[0] as Device;
    const m = mapRegions(r.set, tvDev, { w: 2560, h: 1080 });
    expect(m.crop).toEqual({ x: 0, y: 0 });
    expect(m.bars.y).toBeCloseTo((1080 - 1080 * (1920 / 2560)) / 2, 9);
    // a 16:9 video fills the TV exactly: the lower third is the bottom 100 px
    const m169 = mapRegions(r.set, tvDev, { w: 1920, h: 1080 });
    expect(m169.rects.find((x) => x.id === "bottom")).toEqual({
      id: "bottom",
      x0: 0,
      y0: 980,
      x1: 1920,
      y1: 1080,
    });
  });

  it("rejects a video size that isn't a positive finite number, in plain words", () => {
    const d = DEVICES[0] as Device;
    for (const video of [
      { w: 0, h: 1920 },
      { w: -1, h: 1920 },
      { w: 1080, h: Number.NaN },
      { w: Number.POSITIVE_INFINITY, h: 1920 },
    ]) {
      expect(() => mapRegions(PLATFORMS.reels, d, video)).toThrow(
        /^The video size must be positive: got /,
      );
      expect(() => worstCase(PLATFORMS.reels, DEVICES, video)).toThrow(RangeError);
      expect(() => clearShape([], () => undefined, 0, video)).toThrow(RangeError);
    }
  });

  it("videoAreaRect with no videoArea is the whole screen", () => {
    const d = DEVICES[0] as Device;
    expect(videoAreaRect({}, d)).toEqual({ x: 0, y: 0, w: d.w, h: d.h });
  });

  it("worstCase over no phones is empty, not an error", () => {
    expect(worstCase(PLATFORMS.reels, [], VIDEO)).toEqual({
      scale: 0,
      crop: { x: 0, y: 0 },
      rects: [],
    });
  });
});

describe("safe-zones imports", () => {
  for (const file of ["schema.ts", "core.ts", "builtins.ts"])
    it(`${file} imports only zod and its sibling files`, () => {
      const src = readFileSync(new URL(`../src/safe-zones/${file}`, import.meta.url), "utf8");
      const imports = [
        ...src.matchAll(/^\s*(?:import|export)\b[^;]*?from\s+["']([^"']+)["']/gms),
      ].map((m) => m[1]);
      expect(imports.length).toBeGreaterThan(0);
      for (const m of imports)
        expect(["zod", "./schema.js", "./builtins.js", "./core.js"]).toContain(m);
      expect(src).not.toMatch(/\brequire\(|import\(|\bdocument\b|\bwindow\b|["']node:/);
    });
});

// keep the type import used even when every check above is data-driven
export type { Platform, PlatformKey };

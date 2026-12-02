/**
 * Panel dragging in the real window, with real mouse input (ported from the docking spike's
 * drive-tests.cjs, every check kept, at both sizes). Set KINETIC_LOOK_SHOTS=<folder> to save
 * mid-drag screenshots (home spot, compass with a lit choice, a span preview) at 1280×800.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GHOST_OFFSET } from "../../src/ui/layout/drag.js";
import { type AppHarness, EXAMPLE_PROJECT, launchApp } from "./app-harness.js";

type Rect = { x: number; y: number; w: number; h: number };
type Pt = [number, number];
const L = "window.__kineticLayout";
const READY = `!!${L} && document.querySelectorAll('[data-dock] .k-tab').length > 0`;
const groupRect = (id: string) =>
  `(() => { const t = document.querySelector('[data-dock] .k-tab[data-panel="${id}"]');
     const g = t && t.closest('.dv-groupview'); if (!g) return null;
     const r = g.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`;
const tabPoint = (id: string) =>
  `(() => { const r = document.querySelector('[data-dock] .k-tab[data-panel="${id}"]').getBoundingClientRect();
     return [Math.round(r.left + Math.min(r.width / 2, 24)), Math.round(r.top + r.height / 2)]; })()`;
const GROUP_OF = (id: string) =>
  `(() => { const find = (n) => n.type === "leaf" ? (n.data.views.includes("${id}") ? n.data.id : null)
     : n.data.map(find).find(Boolean); return find(${L}.serialize().grid.root); })()`;
/** Every group's panels and place: equal before and after means nothing changed. */
const SIG = `JSON.stringify([...document.querySelectorAll('[data-dock] .dv-groupview')].map(g => {
  const r = g.getBoundingClientRect();
  return [...g.querySelectorAll('.k-tab')].map(t => t.dataset.panel).join('+') + '@' +
    [r.left, r.top, r.width, r.height].map(Math.round); }).sort())`;
/** The area the groups fill: the dock host's content box, inside the gutter at its edges. */
const DOCK = `(() => { const e = document.querySelector('[data-dock]'), r = e.getBoundingClientRect();
  const p = parseFloat(getComputedStyle(e).paddingLeft);
  return { x: r.left + p, y: r.top + p, w: r.width - 2 * p, h: r.height - 2 * p }; })()`;
const BUTTONS = `[...document.querySelectorAll('.k-compass-btn')].map(b => { const r = b.getBoundingClientRect();
  return { k: b.dataset.k, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })`;
const COMPASS = `(() => { const c = document.querySelector('.k-compass'); if (!c) return null;
  const [x, y, w, h] = c.dataset.box.split(',').map(Number); return { group: c.dataset.group, box: { x, y, w, h },
  count: document.querySelectorAll('.k-compass').length }; })()`;
/** The compass is drawn on `group`, buttons and all (not on a panel the pointer only crossed). */
const COMPASS_ON = (group: string) =>
  `document.querySelector('.k-compass')?.dataset.group === ${JSON.stringify(group)} &&
   document.querySelectorAll('.k-compass .k-compass-btn').length > 0`;
const HOT = `document.querySelector('.k-compass-btn.is-hot')?.dataset.k ?? null`;
const MOVED = `(() => { const b = document.querySelector('.k-drag-box[data-kind=moved]'); if (!b) return null;
  const [x, y, w, h] = b.dataset.rect.split(',').map(Number);
  return { x, y, w, h, label: b.textContent }; })()`;
const OVERLAY = `!!document.querySelector('.k-drag-overlay')`;
/** A mark the track overlay drew, by its class: its planned box (data-rect), or null. */
const MARK = (cls: string) => `(() => { const e = document.querySelector('.k-drag-overlay .${cls}');
  if (!e) return null; const [x, y, w, h] = e.dataset.rect.split(',').map(Number); return { x, y, w, h }; })()`;
const MARKS = (
  cls: string,
) => `[...document.querySelectorAll('.k-drag-overlay .${cls}')].map((e) => {
  const [x, y, w, h] = e.dataset.rect.split(',').map(Number); return { x, y, w, h }; })`;
/** The dock's own slide (layout/dockview-adapter.ts slideFrom): a group is sliding from the moment
    the drop sets its start transform until its transform transition has run out. The class
    alone can't say that: removing it doesn't stop a running transition, so a slide whose
    bookkeeping ends early keeps moving with no class and no inline transform. Hence the
    element's own running animations. The one definition of "sliding", in the page:
    `IS_SLIDING(g)` for a group element. */
const IS_SLIDING = `((g) => g.classList.contains('k-sliding') || g.style.transform !== '' ||
  g.getAnimations().length > 0)`;
const SLIDING = `[...document.querySelectorAll('[data-dock] .dv-groupview')].some(${IS_SLIDING})`;
/** The overlay has drawn the pointer at `p` (its ghost follows the pointer, offset). */
const AT = (p: Pt) =>
  `document.querySelector('.k-drag-ghost')?.dataset.at === "${p[0] + GHOST_OFFSET.x},${p[1] + GHOST_OFFSET.y}"`;
/** Everything the overlay drew, read in one go so it all comes from the same frame. */
const DRAWN = `({ at: document.querySelector('.k-drag-ghost')?.dataset.at ?? null, hot: ${HOT},
  moved: ${MOVED}, compass: ${COMPASS}, btns: ${BUTTONS}, sig: ${SIG} })`;
type Drawn = {
  at: string | null;
  hot: string | null;
  moved: (Rect & { label: string }) | null;
  compass: { group: string; box: Rect; count: number } | null;
  btns: { k: string; x: number; y: number }[];
  sig: string;
};
/** What compassDrop waits for after moving to a point: the pointer drawn there. */
const POINT_WAIT = (to: Pt) => AT(to);
/** What the slide test waits for after moving to `c`: an outline drawn with the pointer at c. */
const SLIDE_WAIT = (c: Pt) => `${AT(c)} && !!(${MOVED})`;
const off = (a: Rect, b: Rect) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w), Math.abs(a.h - b.h));

const shots = process.env.KINETIC_LOOK_SHOTS;

describe.each([
  [1280, 800],
  [2259, 1271],
] as const)("panel drag at %ix%i", (width, height) => {
  let a: AppHarness;
  const shot = async (name: string) => {
    if (!shots || width !== 1280) return;
    mkdirSync(shots, { recursive: true });
    writeFileSync(join(shots, name), await a.capture());
  };
  const ui = <T>(js: string) => a.ui(js) as Promise<T>;
  const down = (p: Pt) =>
    a.input({ type: "mouseDown", x: p[0], y: p[1], button: "left", clickCount: 1 });
  const up = (p: Pt) =>
    a.input({ type: "mouseUp", x: p[0], y: p[1], button: "left", clickCount: 1 });
  /** The points of a pointer path from `from` to `to` in `n` moves. */
  const path = (from: Pt, to: Pt, n = 10): Pt[] =>
    Array.from({ length: n }, (_, i) => [
      Math.round(from[0] + ((to[0] - from[0]) * (i + 1)) / n),
      Math.round(from[1] + ((to[1] - from[1]) * (i + 1)) / n),
    ]);
  const move = (p: Pt) =>
    a.input({ type: "mouseMove", x: p[0], y: p[1], modifiers: ["leftbuttondown"] });
  /** Sends the moves without waiting (the page may coalesce them, as it would a real pointer's). */
  const moveTo = (from: Pt, to: Pt, n = 10) => {
    for (const p of path(from, to, n)) move(p);
  };
  const esc = () => a.input({ type: "keyDown", keyCode: "Escape" });
  /** Waits for `js`, failing loudly (the harness's one bound, INPUT_WAIT_MS). */
  const until = (js: string, label: string) => a.waitFor(js, { label });
  /** Waits for `js` to become true, and fails if it already is (call before the input). */
  const change = (js: string, label: string) => a.expectChange(js, { label });

  /** After a release: every input has been handled, the overlay is gone and no slide is running. */
  async function settled() {
    await a.settle();
    await until(`!(${OVERLAY}) && !(${SLIDING})`, "overlay gone and no slide running");
  }

  /** Drags `panel` over the panel `overId`, waits for the compass, then onto button `k` (or to
      `point(compassBox)`), and releases (after Esc when asked). */
  async function compassDrop(
    panel: string,
    overId: string,
    k: string | null,
    opts: {
      esc?: boolean;
      point?: (b: Rect) => Pt;
      /** Where on the panel the pointer first rests (default: 0.68 w, 0.7 h, a "bottom" spot). */
      start?: (o: Rect) => Pt;
      shot?: string;
    } = {},
  ) {
    const before = await ui<string>(SIG);
    const from = await ui<Pt>(tabPoint(panel));
    const o = await ui<Rect>(groupRect(overId));
    const target = await ui<string>(GROUP_OF(overId));
    const c: Pt = opts.start
      ? opts.start(o)
      : [Math.round(o.x + o.w * 0.68), Math.round(o.y + o.h * 0.7)];
    // The target's compass, drawn with the pointer at c. Under load the pointer can rest on a
    // panel it only crosses long enough for that panel's compass to show; that one doesn't count.
    const shown = change(`${AT(c)} && ${COMPASS_ON(target)}`, `compass on ${overId} at ${c}`);
    down(from);
    moveTo(from, c);
    await shown;
    const first = await ui<Drawn>(DRAWN);
    const { btns, compass } = first;
    const still = first.sig === before;
    let to: Pt = c;
    if (k) {
      const b = btns.find((b) => b.k === k);
      if (!b) {
        esc();
        up(c);
        await settled();
        return { missing: true as const, btns: btns.map((b) => b.k) };
      }
      to = [b.x, b.y];
    } else if (opts.point && compass) to = opts.point(compass.box);
    if (to[0] !== c[0] || to[1] !== c[1]) {
      const arrived = change(POINT_WAIT(to), `pointer drawn at ${to}`);
      moveTo(c, to, 5);
      await arrived;
    }
    const drawn = await ui<Drawn>(DRAWN);
    const { hot, moved } = drawn;
    if (opts.shot) await shot(opts.shot);
    if (opts.esc) {
      esc();
      await a.settle();
    }
    up(to);
    await settled();
    const after = await ui<Rect>(groupRect(panel));
    // settled(): no slide is running, so where the panel is now is where it ends up
    if (moved && !opts.esc) {
      expect(
        off(after, moved),
        `${panel} reaches the outline it was shown (${JSON.stringify(moved)}), at ${JSON.stringify(after)}`,
      ).toBeLessThanOrEqual(6);
    }
    return {
      missing: false as const,
      btns: btns.map((b) => b.k),
      buttons: btns,
      compass,
      still,
      /** What was lit with the pointer at the start point, before moving to the choice. */
      startHot: first.hot,
      at: drawn.at,
      hot,
      moved,
      after,
      changed: (await ui<string>(SIG)) !== before,
      overlay: await ui<boolean>(OVERLAY),
    };
  }
  type Drop = Awaited<ReturnType<typeof compassDrop>>;
  const landed = (r: Drop) =>
    !r.missing && !!r.moved && off(r.moved, r.after) <= 6 && r.changed && !r.overlay;
  const show = (r: Drop) => JSON.stringify(r);

  /** The Edit preset as laid out in this window (every test starts from it). */
  let home = "";
  const reset = async () => {
    await a.ui(`${L}.reset(); true`);
    await a.settle();
  };
  beforeAll(async () => {
    a = await launchApp({ folder: EXAMPLE_PROJECT, size: [width, height] });
    await until(READY, "dock ready");
    await reset();
    await until(`!(${OVERLAY}) && !(${SLIDING})`, "no slide running");
    home = await ui<string>(SIG);
  });
  afterAll(async () => {
    await a?.quit();
  });
  beforeEach(async () => {
    await reset();
    await until(
      `${SIG} === ${JSON.stringify(home)} && !(${OVERLAY}) && !(${SLIDING})`,
      "the Edit preset laid out",
    );
  });

  // replaced in task 10
  it.skip("compass on the hovered panel only, nothing moves during the drag; stack lands where shown", async () => {
    const pv = await ui<string>(GROUP_OF("preview"));
    const r = await compassDrop("timeline", "preview", "stack");
    if (r.missing) throw new Error(show(r));
    expect(r.btns.length, show(r)).toBeGreaterThanOrEqual(3);
    expect(r.compass?.count).toBe(1);
    expect(r.compass?.group).toBe(pv);
    const box = r.compass?.box as Rect;
    for (const b of r.buttons) {
      expect(b.x).toBeGreaterThanOrEqual(box.x);
      expect(b.x).toBeLessThanOrEqual(box.x + box.w);
      expect(b.y).toBeGreaterThanOrEqual(box.y);
      expect(b.y).toBeLessThanOrEqual(box.y + box.h);
    }
    expect(r.still).toBe(true);
    expect(r.hot).toBe("stack");
    expect(r.moved?.label).toContain("Stack with Preview");
    expect(landed(r), show(r)).toBe(true);
    expect(await ui(GROUP_OF("timeline"))).toBe(pv);
  });

  // replaced in task 10
  it.skip("↓: a new row below this panel only, lands where shown", async () => {
    const r = await compassDrop("inspector", "preview", "bottom");
    expect(landed(r), show(r)).toBe(true);
    if (r.missing) return;
    expect(r.moved?.label).toContain("New row below");
    const pv = await ui<Rect>(groupRect("preview"));
    expect(Math.abs(r.after.x - pv.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(r.after.w - pv.w)).toBeLessThanOrEqual(2);
    expect(r.after.y).toBeGreaterThanOrEqual(pv.y + pv.h - 2);
  });

  // replaced in task 10
  it.skip("⤓: a full-width row (spans the row above), lands where shown", async () => {
    const dock = await ui<Rect>(DOCK);
    const r = await compassDrop("inspector", "preview", "bottom-span", {
      shot: "task-8-span-1280x800.png",
    });
    expect(landed(r), show(r)).toBe(true);
    if (r.missing) return;
    expect(r.after.w).toBeGreaterThan(dock.w - 20);
    const tl = await ui<Rect>(groupRect("timeline"));
    expect(r.after.y).toBeLessThan(tl.y);
  });

  // replaced in task 10
  it.skip("⇤ on the left column: a full-height column, lands where shown", async () => {
    const dock = await ui<Rect>(DOCK);
    const r = await compassDrop("inspector", "checks", "left-span");
    expect(landed(r), show(r)).toBe(true);
    if (r.missing) return;
    expect(r.after.x).toBeLessThanOrEqual(dock.x + 3);
    expect(r.after.h).toBeGreaterThanOrEqual(dock.h - 3);
  });

  // replaced in task 10
  it.skip("Timeline goes full width with one choice", async () => {
    const pv = await ui<string>(GROUP_OF("preview"));
    expect(
      await a.ui(
        `${L}.applyChoice("timeline", { k: "bottom", side: "bottom", scope: "panel", group: ${JSON.stringify(pv)} })`,
      ),
    ).toBe(true);
    await settled();
    const dock = await ui<Rect>(DOCK);
    expect((await ui<Rect>(groupRect("timeline"))).w).toBeLessThan(dock.w - 20);
    const r = await compassDrop("timeline", "checks", "bottom-span");
    expect(landed(r), show(r)).toBe(true);
    if (r.missing) return;
    expect(r.after.w).toBeGreaterThan(dock.w - 20);
  });

  // replaced in task 10
  it.skip("after a drop that rebuilds the dock, focus is on the moved panel's tab", async () => {
    const r = await compassDrop("inspector", "preview", "bottom");
    expect(landed(r), show(r)).toBe(true);
    await until(
      "document.activeElement?.closest('.k-tab')?.dataset.panel === 'inspector'",
      "focus on the inspector's tab",
    );
    expect(await ui("document.activeElement?.closest('.k-tab')?.dataset.panel")).toBe("inspector");
  });

  // replaced in task 10
  it.skip("the centre-region wait is not already true", async () => {
    // compassDrop's first leg: the pointer rests at c (a "bottom" spot) and the compass shows.
    const target = await ui<string>(GROUP_OF("preview"));
    const from = await ui<Pt>(tabPoint("inspector"));
    const o = await ui<Rect>(groupRect("preview"));
    const c: Pt = [Math.round(o.x + o.w * 0.68), Math.round(o.y + o.h * 0.7)];
    const shown = change(`${AT(c)} && ${COMPASS_ON(target)}`, "compass on preview at c");
    down(from);
    moveTo(from, c);
    await shown;
    const box = (await ui<{ box: Rect }>(COMPASS)).box;
    const centre: Pt = [Math.round(box.x + box.w / 2), Math.round(box.y + box.h / 2)];
    // A choice is lit and an outline shown already, before any move toward the centre: a wait on
    // that would pass at once and read the overlay of c. The wait for the centre must be false.
    expect(await ui(`!!(${HOT}) && !!(${MOVED})`)).toBe(true);
    expect(await ui(POINT_WAIT(centre))).toBe(false);
    esc();
    up(c);
    await settled();
  });

  // replaced in task 10
  it.skip("region: the centre of a panel stacks", async () => {
    const r = await compassDrop("inspector", "preview", null, {
      point: (b) => [Math.round(b.x + b.w / 2), Math.round(b.y + b.h / 2)],
    });
    expect(r.missing ? null : r.hot, show(r)).toBe("stack");
    expect(landed(r), show(r)).toBe(true);
    expect(await ui(GROUP_OF("inspector"))).toBe(await ui(GROUP_OF("preview")));
  });

  // replaced in task 10
  it.skip("region: lower middle is a new row below this panel", async () => {
    // Start in the upper part of the panel, so "bottom" can only come from the move to the point.
    const r = await compassDrop("inspector", "preview", null, {
      start: (o) => [Math.round(o.x + o.w * 0.5), Math.round(o.y + o.h * 0.25)],
      point: (b) => [Math.round(b.x + b.w * 0.45), Math.round(b.y + b.h * 0.75)],
      shot: "task-8-compass-1280x800.png",
    });
    expect(r.missing ? null : r.startHot, show(r)).not.toBe("bottom");
    expect(r.missing ? null : r.hot, show(r)).toBe("bottom");
    expect(landed(r), show(r)).toBe(true);
  });

  // replaced in task 10
  it.skip("region: near the bottom edge is the full-width row", async () => {
    const dock = await ui<Rect>(DOCK);
    const r = await compassDrop("inspector", "preview", null, {
      point: (b) => [Math.round(b.x + b.w * 0.4), Math.round(b.y + b.h - 20)],
    });
    expect(r.missing ? null : r.hot, show(r)).toBe("bottom-span");
    expect(landed(r), show(r)).toBe(true);
    if (!r.missing) expect(r.after.w).toBeGreaterThan(dock.w - 20);
  });

  // replaced in task 10
  it.skip("Esc on a choice changes nothing, and the overlay goes away", async () => {
    const r = await compassDrop("inspector", "preview", "bottom", { esc: true });
    if (r.missing) throw new Error(show(r));
    expect(r.hot).toBe("bottom");
    expect(r.changed).toBe(false);
    expect(r.overlay).toBe(false);
  });

  // replaced in task 10
  it.skip("duplicates are hidden (Timeline already spans the full width)", async () => {
    const r = await compassDrop("inspector", "timeline", null, { esc: true });
    if (r.missing) throw new Error(show(r));
    expect(r.btns.length, show(r)).toBeGreaterThan(0);
    // over a full-width panel the span above or below would equal the plain row
    for (const side of ["top", "bottom"])
      expect(r.btns.includes(side) && r.btns.includes(`${side}-span`), show(r)).toBe(false);
    expect(r.changed).toBe(false);
  });

  // replaced in task 10
  it.skip("a compass shown on a panel passed on the way is not the one waited for", async () => {
    // Under load the pointer can rest long enough on a panel it only crosses for that panel's
    // compass to show; the wait in compassDrop must not take it for the target's.
    const pv = await ui<string>(GROUP_OF("preview"));
    const ck = await ui<string>(GROUP_OF("checks"));
    const from = await ui<Pt>(tabPoint("inspector"));
    const o = await ui<Rect>(groupRect("preview"));
    const mid: Pt = [Math.round(o.x + o.w / 2), Math.round(o.y + o.h / 2)];
    const shown = change(
      `${AT(mid)} && ${COMPASS}?.group === ${JSON.stringify(pv)}`,
      "compass on preview with the pointer at its middle",
    );
    down(from);
    moveTo(from, mid);
    await shown;
    const { onChecks, onPreview } = await ui<{ onChecks: boolean; onPreview: boolean }>(
      `({ onChecks: ${COMPASS_ON(ck)}, onPreview: ${COMPASS_ON(pv)} })`,
    );
    esc();
    up(mid);
    await settled();
    expect(onChecks).toBe(false);
    expect(onPreview).toBe(true);
  });

  // replaced in task 10
  it.skip("lone pick-up: home spot, no compass, release gives no change", async () => {
    const before = await ui<string>(SIG);
    const from = await ui<Pt>(tabPoint("timeline"));
    const to: Pt = [from[0] + 40, from[1] + 40];
    const HOME = "document.querySelector('.k-drag-box[data-kind=home]')";
    const shown = change(`${AT(to)} && !!${HOME}`, "home spot with the pointer drawn at the end");
    down(from);
    moveTo(from, to);
    await shown;
    const { home, compass } = await ui<{ home: string | null; compass: number }>(
      `({ home: ${HOME}?.textContent ?? null, compass: document.querySelectorAll('.k-compass-btn').length })`,
    );
    await shot("task-8-home-1280x800.png");
    up(to);
    await settled();
    expect(home).toBe("Timeline stays here · release to keep");
    expect(compass).toBe(0);
    expect(await ui(SIG)).toBe(before);
    expect(await ui(OVERLAY)).toBe(false);
  });

  it("text selection shows no overlay and changes nothing", async () => {
    const before = await ui<string>(SIG);
    const p =
      await ui<Pt>(`(() => { const r = document.querySelector('[data-panel-body=checks] p, [data-panel-body=checks] h2, [data-panel-body=checks]').getBoundingClientRect();
      return [Math.round(r.left + 5), Math.round(r.top + 8)]; })()`);
    const to: Pt = [p[0] + 300, p[1] + 200];
    down(p);
    moveTo(p, to);
    await a.settle();
    // the moves were handled (an absent overlay means nothing otherwise)
    const during = await ui<{ pointer: unknown; any: boolean }>(
      `({ pointer: window.__kineticTest.lastPointer, any: ${OVERLAY} })`,
    );
    up(to);
    await a.settle();
    expect(during.pointer).toEqual({ x: to[0], y: to[1] });
    expect(during.any).toBe(false);
    expect(await ui(OVERLAY)).toBe(false);
    expect(await ui(SIG)).toBe(before);
  });

  it("clip-like pointer drag inside a panel shows no overlay", async () => {
    const before = await ui<string>(SIG);
    const p = await ui<Pt>(`(() => {
      const host = document.querySelector('[data-placeholder=timeline]');
      const clip = document.createElement('div');
      clip.id = 'test-clip';
      Object.assign(clip.style, { position: 'absolute', left: '20px', top: '20px', width: '120px', height: '24px', touchAction: 'none' });
      host.style.position = 'relative';
      host.append(clip);
      clip.addEventListener('pointerdown', (e) => {
        e.stopPropagation(); clip.setPointerCapture(e.pointerId);
        const x0 = e.clientX, l0 = clip.offsetLeft;
        const mv = (ev) => { clip.style.left = Math.max(0, l0 + ev.clientX - x0) + 'px'; };
        const done = () => { clip.removeEventListener('pointermove', mv); clip.removeEventListener('pointerup', done); };
        clip.addEventListener('pointermove', mv); clip.addEventListener('pointerup', done);
      });
      const r = clip.getBoundingClientRect();
      return [Math.round(r.left + 10), Math.round(r.top + 12)]; })()`);
    const to: Pt = [p[0] + 200, p[1] - 150];
    down(p);
    moveTo(p, to);
    await a.settle();
    // the moves were handled, and the clip's own drag ran (so no overlay means none was drawn)
    const during = await ui<{ pointer: unknown; any: boolean; left: number }>(
      `({ pointer: window.__kineticTest.lastPointer, any: ${OVERLAY},
          left: document.getElementById('test-clip').offsetLeft })`,
    );
    up(to);
    await a.settle();
    const left = await ui<number>("document.getElementById('test-clip').offsetLeft");
    await a.ui("document.getElementById('test-clip').remove()");
    expect(during.pointer).toEqual({ x: to[0], y: to[1] });
    expect(during.left).toBeGreaterThan(20);
    expect(during.any).toBe(false);
    expect(await ui(OVERLAY)).toBe(false);
    expect(left).toBeGreaterThan(20); // the clip's own drag did run
    expect(await ui(SIG)).toBe(before);
  });

  it("native file drag over the window shows no docking overlay", async () => {
    // A real OS file drag can't be sent to an off-screen window; these are the events Chromium
    // fires for one (with a file in the DataTransfer), sent at the dock and at a tab. The events
    // are handled as they are dispatched; two frames later whatever they made has rendered.
    // The control: the same events with a folder-shaped item do show the window's own "Open
    // project" overlay by then, so "nothing shown" is read after the handlers' work has drawn.
    const before = await ui<string>(SIG);
    const seen = await ui<{
      docking: boolean;
      folderOverlay: boolean;
      cleared: boolean;
    }>(`(async () => {
      const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const dock = document.querySelector('[data-dock]').getBoundingClientRect();
      const tab = document.querySelector('[data-dock] .k-tab');
      const drag = async (file) => {
        const dt = new DataTransfer();
        dt.items.add(file);
        const at = { clientX: dock.left + dock.width / 2, clientY: dock.top + dock.height / 2, bubbles: true, cancelable: true, dataTransfer: dt };
        const els = [document.elementFromPoint(at.clientX, at.clientY), tab];
        for (const el of els) {
          for (const t of ['dragenter', 'dragover', 'dragover']) el.dispatchEvent(new DragEvent(t, at));
        }
        await frames();
        const drawn = { docking: ${OVERLAY} || !!document.querySelector('.dv-drop-target-dropzone, .dv-drop-target-selection'),
          folderOverlay: !!document.querySelector('[data-drop-overlay]') };
        for (const el of els) el.dispatchEvent(new DragEvent('dragleave', at));
        return drawn;
      };
      const file = await drag(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
      const folder = await drag(new File([], 'project', { type: '' }));
      await frames();
      return { docking: file.docking || folder.docking, folderOverlay: folder.folderOverlay,
        cleared: !document.querySelector('[data-drop-overlay]') }; })()`);
    expect(seen.folderOverlay, "control: a folder-shaped drag shows the open-project overlay").toBe(
      true,
    );
    expect(seen.docking).toBe(false);
    expect(seen.cleared).toBe(true);
    expect(await ui(SIG)).toBe(before);
  });

  // replaced in task 10
  it.skip("slide animation completes (design ~220 ms; bounded at 1 s for load) and ends at the outline (0–6 px)", async () => {
    const from = await ui<Pt>(tabPoint("inspector"));
    const o = await ui<Rect>(groupRect("preview"));
    const c: Pt = [Math.round(o.x + o.w * 0.45), Math.round(o.y + o.h * 0.8)];
    const pts = path(from, c);
    const p7 = pts[6] as Pt;
    // Moves 1-7 only, until an outline shows: the state CI read too early (the outline of a
    // point on the way, not of c).
    const early = change(`${AT(p7)} && !!(${MOVED})`, "an outline with the pointer at move 7");
    down(from);
    for (const p of pts.slice(0, 7)) move(p);
    await early;
    // The old wait (!!MOVED) is already true here; the wait for c must not be.
    expect(await ui(`!!(${MOVED})`)).toBe(true);
    expect(await ui(SLIDE_WAIT(c))).toBe(false);
    const atC = change(SLIDE_WAIT(c), "an outline with the pointer at c");
    for (const p of pts.slice(7)) move(p);
    await atC;
    const drawn = await ui<Drawn>(DRAWN);
    // a stale read fails here, by name, not as a geometry mismatch below
    expect(drawn.hot, JSON.stringify(drawn)).toBe("bottom");
    const moved = drawn.moved;
    expect(moved).not.toBeNull();
    // From the moment the drop changes the layout, watch for the groups to stop sliding.
    await a.ui(`window.__slide = new Promise((res) => {
      const off = ${L}.onChange(() => {
        off();
        const t0 = performance.now();
        const tick = () => {
          const sliding = ${SLIDING};
          if (!sliding && performance.now() - t0 > 30) {
            const g = document.querySelector('[data-dock] .k-tab[data-panel="inspector"]').closest('.dv-groupview').getBoundingClientRect();
            res({ ms: performance.now() - t0, rect: { x: g.left, y: g.top, w: g.width, h: g.height } });
          } else if (performance.now() - t0 > 2000) res({ ms: Infinity, rect: null });
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    }); true`);
    up(c);
    const r = await ui<{ ms: number; rect: Rect }>("window.__slide");
    // ~220 ms by design (spec 8.3); generous so parallel Electron instances can't flake it
    expect(r.ms).toBeLessThanOrEqual(1000);
    expect(off(r.rect, moved as Rect)).toBeLessThanOrEqual(6);
  });

  /** Drops the inspector on preview's "bottom" choice. In the page, once the inspector's group
      has started its slide (k-sliding set), runs `poke(g, groups)` (that group, every group),
      then reads what `settled()` reads, in the same task. Returns that sample and the outline that was shown. */
  type MidSlide = { sliding: boolean; kSliding: boolean; rect: Rect };
  async function pokeMidSlide(poke: string) {
    const from = await ui<Pt>(tabPoint("inspector"));
    const o = await ui<Rect>(groupRect("preview"));
    const c: Pt = [Math.round(o.x + o.w * 0.45), Math.round(o.y + o.h * 0.8)];
    const aiming = change(`${AT(c)} && (${HOT}) === "bottom"`, "bottom lit with the pointer at c");
    down(from);
    moveTo(from, c);
    await aiming;
    const moved = await ui<Rect | null>(MOVED);
    expect(moved).not.toBeNull();
    await a.ui(`window.__poked = new Promise((res) => {
      const off = ${L}.onChange(() => {
        off();
        const t0 = performance.now();
        const tick = () => {
          const g = document.querySelector('[data-dock] .k-tab[data-panel="inspector"]')?.closest('.dv-groupview');
          if (g && g.classList.contains('k-sliding')) {
            g.getBoundingClientRect(); // a style pass: the transform's transition is running
            (${poke})(g, [...document.querySelectorAll('[data-dock] .dv-groupview')]);
            const r = g.getBoundingClientRect();
            res({ sliding: ${SLIDING}, kSliding: g.classList.contains('k-sliding'),
              rect: { x: r.left, y: r.top, w: r.width, h: r.height } });
          } else if (performance.now() - t0 > 2000) res(null);
          else requestAnimationFrame(tick);
        };
        tick();
      });
    }); true`);
    up(c);
    const s = await ui<MidSlide | null>("window.__poked");
    expect(s, "the inspector's group started its slide").not.toBeNull();
    return { s: s as MidSlide, moved: moved as Rect };
  }

  // replaced in task 10
  it.skip("settled is false while a group still moves, even once its slide's bookkeeping has ended", async () => {
    // What the slides' fallback timers do when they fire before slow frames finish the
    // transforms (CI): every group's `done` runs with its transform still under way.
    const { s, moved } = await pokeMidSlide(`(g, all) => all.forEach((x) => x.dispatchEvent(
      new TransitionEvent('transitionend', { propertyName: 'transform', bubbles: true })))`);
    expect(s.kSliding, "done ran early (class gone)").toBe(false);
    expect(off(s.rect, moved), "the group is still on its way").toBeGreaterThan(6);
    expect(s.sliding, `settled must not hold mid-slide: ${JSON.stringify(s)}`).toBe(true);
    await settled();
    expect(off(await ui<Rect>(groupRect("inspector")), moved)).toBeLessThanOrEqual(6);
  });

  // replaced in task 10
  it.skip("a panel's own transition ending does not end its group's slide", async () => {
    // transitionend bubbles: a tab's close button fading in ends long before the slide
    const { s } = await pokeMidSlide(`(g) => g.querySelector('.k-tab-close').dispatchEvent(
      new TransitionEvent('transitionend', { propertyName: 'opacity', bubbles: true }))`);
    expect(s.kSliding, JSON.stringify(s)).toBe(true);
    await settled();
  });

  it("a second slide on a group is not ended by the first slide's fallback timer", async () => {
    // Two slides on one group less than a fallback (~400 ms) apart. The page holds the fallback
    // timer each slide sets on preview's group (the timer slideFrom sets right after that
    // group's transitionend listener), so the test fires them itself, in order, with no sleep.
    const pv = await ui<string>(GROUP_OF("preview"));
    const r = await ui<{ s0: boolean; afterFirst: boolean; afterSecond: boolean } | string>(
      `new Promise((res) => {
        const g = document.querySelector('[data-dock] .k-tab[data-panel="preview"]').closest('.dv-groupview');
        const realTimer = window.setTimeout;
        const held = [];
        let armed = false;
        g.addEventListener = function (type, ...rest) {
          if (type === 'transitionend') armed = true;
          return EventTarget.prototype.addEventListener.call(this, type, ...rest);
        };
        window.setTimeout = function (fn, ...rest) {
          if (armed) { armed = false; held.push(fn); return 0; }
          return realTimer.call(window, fn, ...rest);
        };
        const restore = () => { window.setTimeout = realTimer; delete g.addEventListener; };
        const once = (n, then) => {
          let frames = 0;
          const tick = () => {
            if (held.length >= n) then();
            else if (++frames > 120) { restore(); res('slide ' + n + ' set no fallback timer'); }
            else requestAnimationFrame(tick);
          };
          tick();
        };
        ${L}.applyChoice('inspector', { k: 'stack', group: ${JSON.stringify(pv)} });
        once(1, () => {
          ${L}.applyChoice('checks', { k: 'stack', group: ${JSON.stringify(pv)} });
          once(2, () => {
            restore();
            const sliding = () => g.classList.contains('k-sliding');
            const s0 = sliding();
            held[0]();
            const afterFirst = sliding();
            held[1]();
            res({ s0, afterFirst, afterSecond: sliding() });
          });
        });
      })`,
    );
    expect(r).toEqual({ s0: true, afterFirst: true, afterSecond: false });
    await settled();
  });

  it("hovering a choice in the move chooser shows its preview", async () => {
    const [x, y] = await ui<Pt>(tabPoint("inspector"));
    a.input({ type: "mouseDown", x, y, button: "right", clickCount: 1 });
    a.input({ type: "mouseUp", x, y, button: "right", clickCount: 1 });
    await until("!!document.querySelector('[role=menu]')", "tab menu open");
    await a.ui(
      `[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(b => b.firstChild.textContent === 'Next to Preview…').click()`,
    );
    await until(
      "document.querySelector('[role=menu]')?.getAttribute('aria-label')?.startsWith('Move')",
      "move chooser open",
    );
    const item =
      await ui<Pt>(`(() => { const b = [...document.querySelectorAll('[role=menu] [role=menuitem]')]
      .find(b => b.firstChild.textContent === 'New row below'); const r = b.getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`);
    const pv = await ui<string>(GROUP_OF("preview"));
    const below = await ui<Rect>(
      `${L}.previewChoice("inspector", { k: "bottom", side: "bottom", scope: "panel", group: ${JSON.stringify(pv)} }).moved`,
    );
    // (the menu focuses its first choice on open, which previews too: as a wash, not this slot)
    const near = (r: Rect) =>
      `((s) => !!s && Math.abs(s.x - ${r.x}) <= 1 && Math.abs(s.y - ${r.y}) <= 1 && Math.abs(s.w - ${r.w}) <= 1 && Math.abs(s.h - ${r.h}) <= 1)(${MARK("k-drag-slot")})`;
    const previewed = change(near(below), "New row below previewed as its slot");
    a.input({ type: "mouseMove", x: item[0], y: item[1] });
    await previewed;
    // the slot's edge on the seam is its top; the menu preview draws no bands, tracks or home
    expect(
      await ui(`({ edge: document.querySelector('.k-drag-slot').dataset.edge,
        bands: document.querySelectorAll('.k-seam-band').length,
        home: !!document.querySelector('.k-drag-home') })`),
    ).toEqual({ edge: "top", bands: 0, home: false });
    esc();
    await until(`!document.querySelector('[role=menu]') && !(${OVERLAY})`, "menu and preview gone");
  });

  // replaced in task 10
  it.skip("reload restores the dragged layout", async () => {
    const r = await compassDrop("inspector", "preview", "bottom");
    expect(landed(r), show(r)).toBe(true);
    await until(
      `window.kinetic.settings.get().then(s => JSON.stringify(s.layout) === JSON.stringify(${L}.serialize()))`,
      "layout saved",
    );
    const before = await ui<string>(SIG);
    // READY is already true on this page: wait for the new one (its own page token)
    const page = await ui<string>("window.__kineticTest.input.page");
    await a.reload();
    await until(
      `window.__kineticTest?.input?.page !== ${JSON.stringify(page)} && ${READY}`,
      "the reloaded page's dock ready",
    );
    await a.settle();
    expect(await ui(SIG)).toBe(before);
  });

  // replaced in task 10
  it.skip("a layout change mid-drag cancels it: overlay gone, the drop changes nothing more", async () => {
    const from = await ui<Pt>(tabPoint("inspector"));
    const o = await ui<Rect>(groupRect("preview"));
    const c: Pt = [Math.round(o.x + o.w * 0.45), Math.round(o.y + o.h * 0.8)];
    const aiming = change(`${AT(c)} && (${HOT}) === "bottom"`, "bottom lit with the pointer at c");
    down(from);
    moveTo(from, c);
    await aiming;
    // what Ctrl+B does while the mouse is held: the layout changes underneath the drag
    await a.ui(`${L}.toggleFocus(); true`);
    await until(`!(${OVERLAY})`, "overlay gone after the layout change");
    // the drag stays cancelled: a further move (handled) draws nothing
    const c2: Pt = [c[0] + 5, c[1] + 5];
    move(c2);
    await a.settle();
    const during = await ui<{ pointer: unknown; any: boolean }>(
      `({ pointer: window.__kineticTest.lastPointer, any: ${OVERLAY} })`,
    );
    const after = await ui<string>(SIG);
    up(c2);
    await settled();
    expect(during.pointer).toEqual({ x: c2[0], y: c2[1] });
    expect(during.any).toBe(false);
    expect(await ui(SIG)).toBe(after);
    expect(await ui(OVERLAY)).toBe(false);
    await a.ui(`${L}.toggleFocus(); true`); // back from Focus, for the tests after this one
    await until(`${SIG} === ${JSON.stringify(home)}`, "back from Focus");
  });

  /** Picks up `panel` by its tab and drags it until the overlay is drawn. */
  async function pickUp(panel: string): Promise<Pt> {
    const from = await ui<Pt>(tabPoint(panel));
    const to: Pt = [from[0] + 12, from[1]];
    const drawn = change(
      `${AT(to)} && document.querySelectorAll('.k-seam-band').length > 0`,
      "picked up",
    );
    down(from);
    moveTo(from, to, 3);
    await drawn;
    return to;
  }
  /** The middle of the band whose box holds the point (x, y), on a vertical seam when `v`. */
  const bandAt = (v: boolean, x: number, y: number) =>
    `${MARKS("k-seam-band")}.find((b) => (${v} ? b.h > b.w : b.w > b.h) &&
      ${x} >= b.x && ${x} <= b.x + b.w && ${y} >= b.y && ${y} <= b.y + b.h) ?? null`;

  it("toast timers: paused while a panel is dragged, running after the drop; a toast raised mid-drag joins after it", async () => {
    // ours only (the window may also show its own, such as the Compact layout hint)
    const TOASTS = `[...document.querySelectorAll('.k-toast-text')].map((t) => t.textContent)
      .filter((t) => t.endsWith("the drag"))`;
    const say = (text: string) =>
      ui(`window.__kineticPreview.store.getState().toast(${JSON.stringify(text)}, "info")`);
    const PAUSES = "window.__kineticToasts.pauses()";
    // the test's own pause, so no real time runs out while it sets up; time passes only by advance
    await ui("window.__kineticToasts.hold(true)");
    await say("Before the drag");
    await until(`${TOASTS}.includes("Before the drag")`, "toast shown");
    const p = await pickUp("inspector");
    await until(`${PAUSES}.includes("drag")`, "paused by the drag");
    expect(
      await ui<string>("getComputedStyle(document.querySelector('.k-toasts')).visibility"),
    ).toBe("hidden");
    await say("During the drag");
    // the drag's pause alone holds the toast past its 5 s
    await ui("window.__kineticToasts.hold(false); window.__kineticToasts.advance(6000)");
    expect(await ui<string[]>(TOASTS)).toEqual(["Before the drag"]);
    await ui("window.__kineticToasts.hold(true)");
    const gone = change("!document.body.hasAttribute('data-dragging')", "dropped");
    up(p);
    await gone;
    await until(`${TOASTS}.includes("During the drag")`, "late toast shown");
    expect(await ui<string[]>(PAUSES)).toEqual(["test"]);
    expect(await ui<string[]>(TOASTS)).toContain("Before the drag");
    expect(
      await ui<string>("getComputedStyle(document.querySelector('.k-toasts')).visibility"),
    ).toBe("visible");
    // with no pause left, both run out
    await ui("window.__kineticToasts.hold(false); window.__kineticToasts.advance(6000)");
    await until(`${TOASTS}.length === 0`, "both toasts left");
  });

  it("at pick-up: scrims, bands and faint tracks on the seams and the side and bottom edges, the dashed home; Esc clears it all", async () => {
    const before = await ui<string>(SIG);
    // Inspector: Timeline alone can't use the bottom edge (that is today's layout), Inspector can
    const p = await pickUp("inspector");
    const d = await ui<Rect>(DOCK);
    const drawn = await ui<{ scrims: Rect[]; bands: Rect[]; lines: number; home: Rect | null }>(
      `({ scrims: ${MARKS("k-drag-scrim")}, bands: ${MARKS("k-seam-band")},
        lines: document.querySelectorAll('.k-seam-track .k-seam-line').length, home: ${MARK("k-drag-home")} })`,
    );
    expect(drawn.scrims).toHaveLength(4);
    expect(drawn.lines).toBeGreaterThan(0);
    expect(drawn.home).not.toBeNull();
    // no band on the top dock edge (the tab strips sit on it); bands on the left, right and bottom
    expect(drawn.bands.some((b) => b.w > b.h && b.y + b.h <= d.y + 2)).toBe(false);
    expect(drawn.bands.some((b) => b.h > b.w && b.x <= d.x)).toBe(true);
    expect(drawn.bands.some((b) => b.h > b.w && b.x + b.w >= d.x + d.w)).toBe(true);
    expect(drawn.bands.some((b) => b.w > b.h && b.y + b.h >= d.y + d.h)).toBe(true);
    // shapes only: the overlay has no words but the ghost's title
    expect(await ui("document.querySelector('.k-drag-overlay').textContent")).toBe("Inspector");
    await shot("task-9-pickup.png");
    esc();
    await a.settle();
    up(p);
    await settled();
    expect(await ui(SIG)).toBe(before);
  });

  it("on a seam: the bar on it, the slot touching the bar grows once, and moving within the same slot doesn't restart the grow", async () => {
    const before = await ui<string>(SIG);
    const p = await pickUp("timeline");
    // the seam between Live Checks and Preview, halfway down
    const g = await ui<Rect>(groupRect("checks"));
    const x = Math.round(g.x + g.w + 2);
    const y = Math.round(g.y + g.h / 2);
    const band = await ui<Rect>(bandAt(true, x, y));
    expect(band).not.toBeNull();
    const at: Pt = [Math.round(band.x + band.w / 2), y];
    const lit = change(
      `${AT(at)} && !!document.querySelector('.k-drag-slot.is-live') && !!document.querySelector('.k-seam-band.is-on')`,
      "the slot drawn and settled",
    );
    moveTo(p, at, 6);
    await lit;
    const r = await ui<{ bar: Rect; slot: Rect; edge: string; caps: number }>(
      `({ bar: ${MARK("k-drag-bar")}, slot: ${MARK("k-drag-slot")},
        edge: document.querySelector('.k-drag-slot').dataset.edge,
        caps: document.querySelectorAll('.k-seam-reach .k-seam-cap').length })`,
    );
    expect(r.caps).toBeGreaterThan(0);
    // the slot's edge on the seam touches the bar (the bar is as thick as the gutter)
    const touch =
      r.edge === "left"
        ? Math.abs(r.slot.x - (r.bar.x + r.bar.w))
        : Math.abs(r.slot.x + r.slot.w - r.bar.x);
    expect(["left", "right"]).toContain(r.edge);
    expect(touch).toBeLessThanOrEqual(1);
    await shot("task-9-seam.png");
    // a move within the same segment: the ghost moves, the slot is not touched at all
    await a.ui(`(() => { window.__slotMuts = 0; const s = document.querySelector('.k-drag-slot');
      window.__slotObs = new MutationObserver((m) => { window.__slotMuts += m.length; });
      window.__slotObs.observe(s, { attributes: true }); return 0; })()`);
    const next: Pt = [at[0], at[1] + 3];
    const moved = change(AT(next), "the ghost followed");
    move(next);
    await moved;
    await a.settle();
    expect(
      await ui(`(() => { window.__slotObs.disconnect(); return { muts: window.__slotMuts,
        same: !!document.querySelector('.k-drag-slot.is-live') }; })()`),
    ).toEqual({ muts: 0, same: true });
    esc();
    await a.settle();
    up(next);
    await settled();
    expect(await ui(SIG)).toBe(before);
  });

  it("a slide past what the tree can make bumps the bar (is-bump, along the seam) and keeps it at the widest span", async () => {
    // Live Checks beside a column of Preview, Inspector and Output, Timeline under both: on the
    // right dock edge, Inspector + Output make a column, Inspector to Timeline doesn't
    const pv = await ui<string>(GROUP_OF("preview"));
    await a.ui(
      `${L}.applyChoice("inspector", { k: "bottom", side: "bottom", scope: "panel", group: ${JSON.stringify(pv)} }); true`,
    );
    await a.settle();
    await a.ui(`${L}.showPanel("output"); true`);
    await a.settle();
    const ins = await ui<string>(GROUP_OF("inspector"));
    await a.ui(
      `${L}.applyChoice("output", { k: "bottom", side: "bottom", scope: "panel", group: ${JSON.stringify(ins)} }); true`,
    );
    await settled();
    const before = await ui<string>(SIG);
    const p = await pickUp("checks");
    const d = await ui<Rect>(DOCK);
    const gi = await ui<Rect>(groupRect("inspector"));
    const go = await ui<Rect>(groupRect("output"));
    const gt = await ui<Rect>(groupRect("timeline"));
    const x = Math.round(d.x + d.w + 1);
    const besideIns: Pt = [x, Math.round(gi.y + gi.h / 2)];
    // (the ghost is clamped to the window here, so the waits read the bar, not the ghost)
    const BAR = MARK("k-drag-bar");
    const barOver = (top: number, bottom: number) =>
      `((b) => !!b && Math.abs(b.y - ${top}) <= 1 && Math.abs(b.y + b.h - ${bottom}) <= 1)(${BAR})`;
    const onBar = change(barOver(gi.y, gi.y + gi.h), "bar beside Inspector");
    moveTo(p, besideIns, 6);
    await onBar;
    const besideOut: Pt = [x, Math.round(go.y + go.h / 2)];
    const two = change(barOver(gi.y, go.y + go.h), "bar beside Inspector and Output");
    moveTo(besideIns, besideOut, 3);
    await two;
    const widest = await ui<Rect>(BAR);
    const besideTl: Pt = [x, Math.round(gt.y + gt.h / 2)];
    const bumped = change(
      `!!document.querySelector('.k-drag-bar.is-bump[data-o="v"][data-bump="1"]')`,
      "the bar bumps down",
    );
    moveTo(besideOut, besideTl, 3);
    await bumped;
    await shot("task-9-bump.png");
    expect(await ui<Rect>(MARK("k-drag-bar"))).toEqual(widest);
    esc();
    await a.settle();
    up(besideTl);
    await settled();
    expect(await ui(SIG)).toBe(before);
  });

  it("dragging the only panel (Focus) ends cleanly: cursor, selection and the tab come back", async () => {
    const home = await ui<string>(SIG);
    await a.ui(`${L}.toggleFocus(); true`);
    await until(`${L}.openPanels().length === 1`, "Focus");
    await a.settle();
    const id = (await ui<string[]>(`${L}.openPanels()`))[0] as string;
    const errorsBefore = (await a.errors()).length;
    const TAB = `document.querySelector('[data-dock] .k-tab[data-panel="${id}"]')`;
    /** What a drag marks while it runs; all of it must be back as it was after the release. */
    const STATE = `({ dragging: document.body.classList.contains('k-dragging'),
      lifted: !!document.querySelector('.is-lifted'),
      cursor: getComputedStyle(document.body).cursor,
      select: getComputedStyle(${TAB}).userSelect,
      opacity: getComputedStyle(${TAB}).opacity })`;
    const rest = await ui<Record<string, unknown>>(STATE);
    const from = await ui<Pt>(tabPoint(id));
    const d = await ui<Rect>(DOCK);
    const to: Pt = [Math.round(d.x + d.w / 2), Math.round(d.y + d.h / 2)];
    const drawn = change(AT(to), "the drag drew the pointer");
    down(from);
    moveTo(from, to);
    await drawn;
    up(to);
    await settled();
    expect(await ui(STATE)).toEqual(rest);
    expect(rest).toMatchObject({ dragging: false, lifted: false, cursor: "auto", opacity: "1" });
    expect((await a.errors()).slice(errorsBefore)).toEqual([]);
    await a.ui(`${L}.toggleFocus(); true`);
    await until(`${SIG} === ${JSON.stringify(home)}`, "back from Focus");
  });

  it("no console errors", async () => {
    expect(await a.errors()).toEqual([]);
  });
});

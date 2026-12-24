/**
 * Panel dragging in the real window, with real mouse input, at both sizes: the track grammar
 * (drag-and-dock design §2). Every drop reads what was drawn (the slot's `data-rect`) and what
 * is planned (`pendingDrop` → `previewDrop`) before the release, and every group must land within
 * 2 px of it. Set KINETIC_LOOK_SHOTS=<folder> to save mid-drag screenshots at 1280×800.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GHOST_OFFSET } from "../../src/ui/layout/drag.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  closeMenus,
  EXAMPLE_PROJECT,
  launchApp,
  press,
  RECORD_STRIP,
  STRIP_FRAMES,
  STRIP_NOW,
  shiftedFrames,
} from "./app-harness.js";

type Rect = { x: number; y: number; w: number; h: number };
type Pt = [number, number];
/** A group's box and its panels (tab order). */
type GroupBox = Rect & { panels: string[] };
/** What a release would do: the panel, the kind of drop and every group's planned box. */
type Planned = { panel: string; kind: "tab" | "split"; boxes: GroupBox[] };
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
/** Every group's box with its panels in tab order. */
const BOXES = `[...document.querySelectorAll('[data-dock] .dv-groupview')].map(g => {
  const r = g.getBoundingClientRect();
  return { panels: [...g.querySelectorAll('.k-tab')].map(t => t.dataset.panel),
    x: r.left, y: r.top, w: r.width, h: r.height }; })`;
/** The drop a release would make now, and every group's planned box for it (null: no drop). */
const PLANNED = `(() => { const p = ${L}.pendingDrop(); if (!p) return null;
  const plan = ${L}.previewDrop(p.panelId, p.drop); if (!plan) return null;
  return { panel: p.panelId, kind: p.drop.k, boxes: plan.boxes.map((b) =>
    ({ panels: b.panels, x: b.x, y: b.y, w: b.w, h: b.h })) }; })()`;
/** The drop with these words in the planner's list for panel `pid` (the menus' words). */
const DROP = (pid: string, label: string) =>
  `${L}.targets(${JSON.stringify(pid)}).find((t) => t.label === ${JSON.stringify(label)}).drop`;
/** Panel `pid` as the last tab of group `group`. */
const LAST_TAB = (pid: string, group: string) =>
  `${L}.targets(${JSON.stringify(pid)}).filter((t) => t.drop.k === "tab" && t.drop.group === ${JSON.stringify(group)}).at(-1).drop`;
/** The area the groups fill: the dock host's content box, inside the gutter at its edges. */
const DOCK = `(() => { const e = document.querySelector('[data-dock]'), r = e.getBoundingClientRect();
  const p = parseFloat(getComputedStyle(e).paddingLeft);
  return { x: r.left + p, y: r.top + p, w: r.width - 2 * p, h: r.height - 2 * p }; })()`;
/** The gutter around the dock (the host's padding). */
const GUTTER = `parseFloat(getComputedStyle(document.querySelector('[data-dock]')).paddingLeft)`;
/** The outer span line's hit lane for a mouse (the token; #94). */
const EDGE_HIT = `parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--k-dock-edge-hit'))`;
/** Every group's tab strip box. */
const STRIPS = `[...document.querySelectorAll('[data-dock] .dv-groupview > .dv-tabs-and-actions-container')]
  .map((e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })`;
/** The tabs of the strip holding panel `id`: each tab cell's box, its panel, and its layout box
    (offsetLeft/Width, which a transform never changes). */
const STRIP_TABS = (id: string) =>
  `[...document.querySelector('[data-dock] .k-tab[data-panel="${id}"]').closest('.dv-tabs-container')
    .querySelectorAll('.dv-tab')].map((t) => { const r = t.getBoundingClientRect(), k = t.querySelector('.k-tab');
    return { panel: k.dataset.panel, x: r.left, y: r.top, w: r.width, h: r.height,
      left: t.offsetLeft, width: t.offsetWidth, room: t.classList.contains('is-making-room'),
      shift: t.style.getPropertyValue('--k-room'),
      // the label as painted: its box cut by every clipping ancestor up to the strip
      shown: (() => { const l = k.getBoundingClientRect(); let a = l.left, b = l.right;
        for (let e = k.parentElement; e && !e.classList.contains('dv-tabs-and-actions-container'); e = e.parentElement) {
          if (getComputedStyle(e).overflowX === 'visible') continue;
          const c = e.getBoundingClientRect(); a = Math.max(a, c.left); b = Math.min(b, c.right); }
        return Math.max(0, b - a) / l.width; })() }; })`;
const OVERLAY = `!!document.querySelector('.k-drag-overlay')`;
const PLAYING = "window.__kineticPreview.store.getState().playback.playing";
/** The drop's result sentence, in the overlay's polite live region. */
const SAID = `document.querySelector('.k-drag-layer [role=status]')?.textContent ?? ''`;
/** A mark the track overlay drew, by its class: its planned box (data-rect), or null. */
const MARK = (cls: string) => `(() => { const e = document.querySelector('.k-drag-overlay .${cls}');
  if (!e || !e.dataset.rect) return null; const [x, y, w, h] = e.dataset.rect.split(',').map(Number); return { x, y, w, h }; })()`;
const MARKS = (
  cls: string,
) => `[...document.querySelectorAll('.k-drag-overlay .${cls}')].map((e) => {
  const [x, y, w, h] = e.dataset.rect.split(',').map(Number); return { x, y, w, h }; })`;
/** The bar over `a`..`b` along a horizontal seam (x) or a vertical one (y), within 1 px. */
const BAR_X = (a: number, b: number) =>
  `((r) => !!r && r.w > r.h && Math.abs(r.x - ${a}) <= 1 && Math.abs(r.x + r.w - ${b}) <= 1)(${MARK("k-drag-bar")})`;
const BAR_Y = (a: number, b: number) =>
  `((r) => !!r && r.h > r.w && Math.abs(r.y - ${a}) <= 1 && Math.abs(r.y + r.h - ${b}) <= 1)(${MARK("k-drag-bar")})`;
/** The slot is drawn and its grow has settled (`is-live`). */
const SLOT_LIVE = `!!document.querySelector('.k-drag-slot.is-live')`;
/** The dock's own slide (layout/dockview-adapter.ts slideFrom): a group is sliding from the moment
    the drop sets its start transform until its transform transition has run out. The class
    alone can't say that: removing it doesn't stop a running transition, so a slide whose
    bookkeeping ends early keeps moving with no class and no inline transform. Hence the
    element's own running animations (which also cover a new group's fade-in). The one
    definition of "sliding", in the page: `IS_SLIDING(g)` for a group element. */
const IS_SLIDING = `((g) => g.classList.contains('k-sliding') || g.style.transform !== '' ||
  g.getAnimations().length > 0)`;
const SLIDING = `[...document.querySelectorAll('[data-dock] .dv-groupview')].some(${IS_SLIDING})`;
/** The overlay has drawn the pointer at `p` (its ghost follows the pointer, offset). Away from
    the window's edges only: the ghost is clamped to the window, so near an edge wait on a mark. */
const AT = (p: Pt) =>
  `document.querySelector('.k-drag-ghost')?.dataset.at === "${p[0] + GHOST_OFFSET.x},${p[1] + GHOST_OFFSET.y}"`;
const off = (a: Rect, b: Rect) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w), Math.abs(a.h - b.h));
const key = (b: { panels: string[] }) => [...b.panels].sort().join("+");
/** Every planned group is drawn within 2 px of its planned box (and no other group exists). */
function expectLanded(planned: Planned, got: GroupBox[], label = "") {
  const show = `${label} planned ${JSON.stringify(planned.boxes)}, got ${JSON.stringify(got)}`;
  expect(got.map(key).sort(), show).toEqual(planned.boxes.map(key).sort());
  for (const b of planned.boxes) {
    const g = got.find((x) => key(x) === key(b)) as GroupBox;
    expect(off(g, b), `${key(b)}: ${show}`).toBeLessThanOrEqual(2);
  }
}
/** A seeded random number in [0, 1) (mulberry32), so a failing drop can be replayed. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Starts watching where the ghost flies back to: the first place its snap-back puts it. */
const WATCH_SNAP = `(() => { window.__snapTo = null; window.__snapWatch?.disconnect();
  const layer = document.querySelector('.k-drag-layer');
  const look = () => { const g = layer.querySelector('.k-drag-ghost.is-returning');
    if (g && !window.__snapTo) window.__snapTo = g.dataset.at; };
  window.__snapWatch = new MutationObserver(look);
  window.__snapWatch.observe(layer, { subtree: true, childList: true, attributes: true });
  return true; })()`;
/** Stops WATCH_SNAP and returns where the ghost flew to ("x,y"), or null. */
const SNAP_TO = "(window.__snapWatch?.disconnect(), window.__snapWatch = null, window.__snapTo)";
/** Panel `id`'s tab box. */
const TAB_RECT = (id: string) =>
  `(() => { const r = document.querySelector('[data-dock] .k-tab[data-panel="${id}"]').getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`;

const shots = process.env.KINETIC_LOOK_SHOTS;

describe.each([
  [1280, 800],
  [2259, 1271],
] as const)("panel drag at %ix%i", (width, height) => {
  let a: AppHarness;
  const shot = async (name: string) => {
    if (!shots || width !== 1280) return;
    mkdirSync(shots, { recursive: true });
    await until(ANIMATIONS_DONE, `${name}: animations done`); // the marks at rest, not mid-grow
    writeFileSync(join(shots, name), await a.capture());
  };
  const ui = <T>(js: string) => a.ui(js) as Promise<T>;
  const down = (p: Pt) =>
    // raw-click: the press that starts a pointer path (drag tests move it on)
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
  // raw-key: Escape goes down mid-drag, with the button still held
  const esc = () => a.input({ type: "keyDown", keyCode: "Escape" });
  /** Waits for `js`, failing loudly (the harness's one bound, INPUT_WAIT_MS). */
  const until = (js: string, label: string) => a.waitFor(js, { label });
  /** Waits for `js` to become true, and fails if it already is (call before the input). */
  const change = (js: string, label: string) => a.expectChange(js, { label });

  /**
   * Skips the test when the drop `label` isn't offered to `panel`, which only happens in a window
   * shrunk below this size (Windows fits a window to a smaller screen; the CI runner's is
   * 1024x768), where the panels' minimum sizes leave no room for it. At full size it must be
   * offered: the reason is asserted, so a missing target can't hide behind the skip.
   */
  async function offeredOrSkip(
    ctx: { skip: (note?: string) => void },
    panel: string,
    label: string,
  ) {
    const offered = await ui<boolean>(
      `${L}.targets(${JSON.stringify(panel)}).some((t) => t.label === ${JSON.stringify(label)})`,
    );
    if (offered) return;
    const got = await ui<[number, number]>("[innerWidth, innerHeight]");
    expect(
      got[0] < width || got[1] < height,
      `"${label}" for ${panel} is offered in a ${width}x${height} window`,
    ).toBe(true);
    ctx.skip(
      `"${label}" isn't offered for ${panel} in a ${got[0]}x${got[1]} window (minimum sizes)`,
    );
  }

  /** After a release: every input has been handled, the overlay is gone and no slide is running. */
  async function settled() {
    await a.settle();
    await until(`!(${OVERLAY}) && !(${SLIDING})`, "overlay gone and no slide running");
  }

  /** Moves the held pointer from `from` to `to` and waits until the overlay shows `js`. */
  async function aim(from: Pt, to: Pt, js: string, label: string, n = 6) {
    const drawn = change(js, label);
    moveTo(from, to, n);
    await drawn;
  }

  /** Releases at `p`. Reads the planned boxes and the drawn slot first; after the release every
      group must be within 2 px of its planned box, and the moved panel's group of the slot. */
  async function release(p: Pt, label = "") {
    const planned = await ui<Planned | null>(PLANNED);
    expect(planned, `a drop is planned ${label}`).not.toBeNull();
    const slot = await ui<Rect | null>(MARK("k-drag-slot"));
    up(p);
    await settled();
    const got = await ui<GroupBox[]>(BOXES);
    const plan = planned as Planned;
    expectLanded(plan, got, label);
    if (slot) {
      const mine = got.find((g) => g.panels.includes(plan.panel)) as GroupBox;
      expect(
        off(mine, slot),
        `${label} lands in its slot ${JSON.stringify(slot)}`,
      ).toBeLessThanOrEqual(2);
    }
    return { planned: plan, got, slot };
  }

  /** The Edit preset as laid out in this window (every test starts from it). */
  let home = "";
  const reset = async () => {
    await a.ui(`${L}.reset(); ${L}.closePanel("assets"); true`); // one panel in each group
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
    await a?.quit("cleanup");
  });
  afterEach(async () => {
    // nor a menu open over the tabs: a test that failed with one open would make every later
    // pick-up in the shared window grab the menu instead of a tab (Esc closes one menu at a time)
    if (a) await closeMenus(a);
    // a failed test must not leave a watcher or a frame recorder running in the shared window
    await a?.ui(`(${SNAP_TO}, ${STRIP_FRAMES}, true)`);
    // nor its layout saves still running: on a slow disk they would run into the next test's
    // bounds (the saves fold into one write behind the one in flight, but that write still takes
    // its time)
    await a?.whenSettled();
  });
  beforeEach(async () => {
    await reset();
    await until(
      `${SIG} === ${JSON.stringify(home)} && !(${OVERLAY}) && !(${SLIDING})`,
      "the Edit preset laid out",
    );
  });

  /** Picks up `panel` by its tab and drags it until the overlay is drawn and every move has
      been handled (a barrier, not the ghost: near the window's right edge it is clamped). */
  async function pickUp(panel: string): Promise<Pt> {
    const from = await ui<Pt>(tabPoint(panel));
    const to: Pt = [from[0] + 12, from[1]];
    const drawn = change(`!!document.querySelector('.k-drag-overlay .k-drag-ghost')`, "picked up");
    down(from);
    moveTo(from, to, 3);
    await drawn.catch(async (e) => {
      const seen =
        await ui(`(() => { const t = document.querySelector('[data-dock] .k-tab[data-panel="${panel}"]');
        const r = t.getBoundingClientRect(); const at = document.elementFromPoint(${from[0]}, ${from[1]});
        return { tab: [r.left, r.top, r.width, r.height], at: at && (at.className + ' in ' + at.closest('.k-tab')?.dataset.panel),
          pointer: window.__kineticTest.lastPointer, sig: ${SIG} }; })()`);
      throw new Error(`${(e as Error).message}: ${panel} from ${from}: ${JSON.stringify(seen)}`);
    });
    await a.settle();
    expect(await ui("window.__kineticTest.lastPointer")).toEqual({ x: to[0], y: to[1] });
    return to;
  }
  /** The middle of the band whose box holds the point (x, y), on a vertical seam when `v`. */
  const bandAt = (v: boolean, x: number, y: number) =>
    `${MARKS("k-seam-band")}.find((b) => (${v} ? b.h > b.w : b.w > b.h) &&
      ${x} >= b.x && ${x} <= b.x + b.w && ${y} >= b.y && ${y} <= b.y + b.h) ?? null`;

  /** A point on the seam between the top row and the Timeline, `dy` below it, over panel `over`.
      Above the line (dy < 0): just below it lies Timeline's tab strip, and strips win. */
  async function onBottomSeam(over: string, dy: number): Promise<Pt> {
    const g = await ui<Rect>(groupRect(over));
    const t = await ui<Rect>(groupRect("timeline"));
    return [Math.round(g.x + g.w / 2), Math.round((g.y + g.h + t.y) / 2 + dy)];
  }

  /** Drags the inspector onto the seam under Preview (its slot drawn and settled); returns the
      point it rests on and the slot. */
  async function aimUnderPreview(): Promise<{ at: Pt; slot: Rect }> {
    const p = await pickUp("inspector");
    const at = await onBottomSeam("preview", -3);
    await aim(p, at, `${AT(at)} && ${SLOT_LIVE}`, "the slot under Preview drawn");
    return { at, slot: await ui<Rect>(MARK("k-drag-slot")) };
  }

  it("onto Preview's strip at index 1: the chip in the strip, the tabs after it make room by a transform; lands as a tab there", async () => {
    const pv = await ui<string>(GROUP_OF("preview"));
    expect(await a.ui(`${L}.applyDrop("checks", ${LAST_TAB("checks", pv)})`)).toBe(true);
    await settled();
    type Tab = Rect & {
      panel: string;
      left: number;
      width: number;
      room: boolean;
      shift: string;
      shown: number;
    };
    await a.ui("document.activeElement?.blur()"); // no ring from the setup in the shot
    const tabs = await ui<Tab[]>(STRIP_TABS("preview"));
    expect(tabs.map((t) => t.panel)).toEqual(["preview", "checks"]);
    const [t0, t1] = tabs as [Tab, Tab];
    const at: Pt = [
      Math.round((t0.x + t0.w / 2 + t1.x + t1.w / 2) / 2),
      Math.round(t0.y + t0.h / 2),
    ];
    const before = await ui<string>(SIG);
    const p = await pickUp("inspector");
    const lifted = await ui<number>(
      "document.querySelector('[data-dock] .k-tab.is-lifted').getBoundingClientRect().width",
    );
    await aim(
      p,
      at,
      `${AT(at)} && !!document.querySelector('.k-drag-chip[data-index="1"][data-rect]')`,
      "the chip at index 1",
    );
    await until(ANIMATIONS_DONE, "the chip grown and the tabs moved over");
    const chip = await ui<Rect>(MARK("k-drag-chip"));
    const during = await ui<Tab[]>(STRIP_TABS("preview"));
    await shot("task-10-strip-drop.png");
    // the chip sits where Live Checks was, as wide as the dragged tab, in the strip
    expect(Math.abs(chip.x - t1.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(chip.w - lifted)).toBeLessThanOrEqual(1);
    expect(Math.abs(chip.y - t1.y)).toBeLessThanOrEqual(1);
    // Live Checks makes room, Preview doesn't; by a transform only: no tab's layout box changes,
    // and nothing else in the dock moves
    expect(during.map((t) => [t.panel, t.room])).toEqual([
      ["preview", false],
      ["checks", true],
    ]);
    expect((during[1] as Tab).shift.replace(/\s/g, "")).toBe(`translate(${chip.w}px,0px)`);
    expect(during.map((t) => [t.left, t.width])).toEqual(tabs.map((t) => [t.left, t.width]));
    // the whole tab moves (its underline and hover with it), drawn whole, not cut by its cell
    expect(during.map((t) => [t.panel, t.shown])).toEqual(tabs.map((t) => [t.panel, 1]));
    expect(await ui(SIG)).toBe(before);
    expect(await ui(MARK("k-drag-wash"))).not.toBeNull();
    await release(at, "strip drop");
    const after = await ui<Tab[]>(STRIP_TABS("preview"));
    expect(after.map((t) => t.panel)).toEqual(["preview", "inspector", "checks"]);
    expect(after.some((t) => t.room)).toBe(false);
    await until(
      `(${SAID}) === "Inspector is now a tab with Preview and Live Checks"`,
      "the drop announced",
    );
    // a mouse drop: Inspector is the shown tab of the active group (the keyboard stays out)
    expect(
      await ui(
        `!!document.querySelector('.dv-groupview.dv-active-group .dv-tab.dv-active-tab .k-tab[data-panel="inspector"]')`,
      ),
    ).toBe(true);
  });

  /** Live Checks as Preview's second tab, picked up and held before Preview: the chip at
      index 0 (both tabs moved over for it). Returns the point it is held at. */
  async function holdChecksFirst(): Promise<Pt> {
    const pv = await ui<string>(GROUP_OF("preview"));
    expect(await a.ui(`${L}.applyDrop("checks", ${LAST_TAB("checks", pv)})`)).toBe(true);
    await settled();
    type Tab = Rect & { panel: string };
    const tabs = await ui<Tab[]>(STRIP_TABS("preview"));
    expect(tabs.map((t) => t.panel)).toEqual(["preview", "checks"]);
    const [t0] = tabs as [Tab, Tab];
    const p = await pickUp("checks");
    // still over its own place: home, no chip
    expect(await ui("!!document.querySelector('.k-drag-chip')")).toBe(false);
    const at: Pt = [Math.round(t0.x + t0.w / 4), Math.round(t0.y + t0.h / 2)];
    await aim(
      p,
      at,
      `${AT(at)} && !!document.querySelector('.k-drag-chip[data-index="0"][data-rect]')`,
      "the chip before Preview",
    );
    await until(ANIMATIONS_DONE, "the tabs moved over for the chip");
    return at;
  }

  /** Preview's strip is in `order` and the ghost flew to Live Checks' tab where it settled
      (within 1 px). Returns the strip as it is now (a STRIP_NOW frame). */
  async function expectFlewToTab(order: string[]): Promise<string> {
    await until(ANIMATIONS_DONE, "the ghost home and nothing moving");
    const snap = (await ui<string | null>(SNAP_TO))?.split(",").map(Number);
    expect((await ui<{ panel: string }[]>(STRIP_TABS("preview"))).map((t) => t.panel)).toEqual(
      order,
    );
    const tab = await ui<Rect>(TAB_RECT("checks"));
    expect(snap, "the ghost flew back").toBeTruthy();
    const [sx, sy] = snap as [number, number];
    expect(Math.abs(sx - tab.x), `snap ${snap} vs tab ${JSON.stringify(tab)}`).toBeLessThanOrEqual(
      1,
    );
    expect(Math.abs(sy - tab.y)).toBeLessThanOrEqual(1);
    const now = await ui<string>(STRIP_NOW("preview"));
    expect(now.replace(/@-?\d+/g, "").split(" ")).toEqual(order);
    return now;
  }

  it("in its own strip, before the other tab: the chip there, a reorder on release; its own place stays home", async () => {
    const at = await holdChecksFirst();
    await a.ui(WATCH_SNAP);
    await a.ui(RECORD_STRIP("preview"));
    await release(at, "reorder");
    // the ghost flies to where Live Checks settles, not a chip's width right of it
    const now = await expectFlewToTab(["checks", "preview"]);
    // no tab is drawn away from its new place and then moves to it (no content shift); the
    // recording reached the new order and ends on the strip as it is now
    const frames = await ui<string[]>(STRIP_FRAMES);
    expect(frames.at(-1), "the recording ends on the strip as it is now").toBe(now);
    expect(shiftedFrames(frames, now)).toEqual([]);
    await until(`(${SAID}) === "Live Checks is now the first tab"`, "the reorder announced");
  });

  it("in its own strip, the chip before Preview, then Esc: the ghost flies to the tab's own place, not a chip's width off", async () => {
    await holdChecksFirst();
    await a.ui(WATCH_SNAP);
    esc();
    await settled();
    await expectFlewToTab(["preview", "checks"]);
  });

  it("Timeline onto Preview's bottom seam, then a slide right: the bar covers Preview, then Preview and Inspector; the slot's top edge stays on the seam; it lands under both", async () => {
    const gp = await ui<Rect>(groupRect("preview"));
    const gi = await ui<Rect>(groupRect("inspector"));
    const p = await pickUp("timeline");
    const atP = await onBottomSeam("preview", -3);
    await aim(
      p,
      atP,
      `${AT(atP)} && ${BAR_X(gp.x, gp.x + gp.w)} && ${SLOT_LIVE}`,
      "bar on Preview",
    );
    const touching = async () => {
      const r = await ui<{ bar: Rect; slot: Rect; edge: string }>(
        `({ bar: ${MARK("k-drag-bar")}, slot: ${MARK("k-drag-slot")}, edge: document.querySelector('.k-drag-slot').dataset.edge })`,
      );
      expect(r.edge).toBe("top");
      expect(Math.abs(r.slot.y - (r.bar.y + r.bar.h))).toBeLessThanOrEqual(1);
      return r;
    };
    await touching();
    const atI = await onBottomSeam("inspector", -3);
    await aim(
      atP,
      atI,
      `${AT(atI)} && ${BAR_X(gp.x, gi.x + gi.w)} && ${SLOT_LIVE}`,
      "bar on Preview and Inspector",
    );
    await touching();
    await release(atI, "under Preview and Inspector");
    const tl = await ui<Rect>(groupRect("timeline"));
    expect(Math.abs(tl.x - gp.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(tl.x + tl.w - (gi.x + gi.w))).toBeLessThanOrEqual(2);
    await until(`(${SAID}) === "Timeline now sits under Preview and Inspector"`, "announced");
  });

  it("Live Checks to the right dock edge, slid down to the Timeline: a full-height column", async () => {
    const d = await ui<Rect>(DOCK);
    const gi = await ui<Rect>(groupRect("inspector"));
    const gt = await ui<Rect>(groupRect("timeline"));
    const p = await pickUp("checks");
    const x = Math.round(d.x + d.w + 1);
    const besideIns: Pt = [x, Math.round(gi.y + gi.h / 2)];
    // (the ghost is clamped to the window here, so the waits read the bar, not the ghost)
    await aim(p, besideIns, BAR_Y(gi.y, gi.y + gi.h), "bar beside Inspector");
    const besideTl: Pt = [x, Math.round(gt.y + gt.h / 2)];
    await aim(besideIns, besideTl, BAR_Y(d.y, d.y + d.h), "bar down the whole edge", 3);
    await release(besideTl, "full-height column");
    const ck = await ui<Rect>(groupRect("checks"));
    expect(Math.abs(ck.x + ck.w - (d.x + d.w))).toBeLessThanOrEqual(2);
    expect(Math.abs(ck.y - d.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(ck.h - d.h)).toBeLessThanOrEqual(2);
  });

  it("the outer span line's taller lane (#94): deep in it is the edge, past it is not; where it crosses a seam's band a fresh entry takes the nearer line and a slide keeps its own", async () => {
    const lane = await ui<number>(EDGE_HIT);
    const d = await ui<Rect>(DOCK);
    const g = await ui<number>(GUTTER);
    const hx = d.x - g; // the dock's outer edges, gutter included
    const hb = d.y + d.h + g;
    const ck = await ui<Rect>(groupRect("checks"));
    const pv = await ui<Rect>(groupRect("preview"));
    const tl = await ui<Rect>(groupRect("timeline"));
    const yTop = (ck.y + ck.h + tl.y) / 2; // the seam above Timeline
    const midY = Math.round(ck.y + ck.h / 2);
    const body: Pt = [Math.round(pv.x + pv.w / 2), Math.round(pv.y + pv.h / 2)];
    /** The lit band piece under `p` is: the left edge's lane, the bottom edge's, or a seam's band. */
    const LIT = (p: Pt, is: "left" | "bottom" | "seam") =>
      `((r) => !!r && ${
        is === "left"
          ? `r.h > r.w && Math.abs(r.x - ${hx}) <= 1 && Math.abs(r.w - ${lane}) <= 1`
          : is === "bottom"
            ? `r.w > r.h && Math.abs(r.y + r.h - ${hb}) <= 1 && Math.abs(r.h - ${lane}) <= 1`
            : `r.w > r.h && r.h <= 2 * 9 + 1`
      })(${MARKS("k-seam-band.is-on")}.find((b) => ${p[0]} >= b.x && ${p[0]} < b.x + b.w &&
        ${p[1]} >= b.y && ${p[1]} < b.y + b.h) ?? null)`;
    const UNLIT = `${MARKS("k-seam-band.is-on")}.length === 0`;
    let at = await pickUp("inspector");
    /** Back to Preview's body (no band lit), then straight to `to` in one move: a fresh entry. */
    const fresh = async (to: Pt, is: "left" | "bottom" | "seam", label: string) => {
      await aim(at, body, `${AT(body)} && ${UNLIT}`, `${label}: back on Preview's body`);
      await aim(body, to, `${AT(to)} && ${LIT(to, is)}`, label, 1);
      at = to;
    };
    // deep in the left and bottom lanes, past the old 18 px: the edge's line
    await fresh([Math.round(hx + lane - 3), midY], "left", "deep in the left lane");
    await fresh(
      [Math.round(tl.x + tl.w / 2), Math.round(hb - lane + 3)],
      "bottom",
      "deep in the bottom lane",
    );
    // just past the left lane: Live Checks' body, a tab drop there
    const past: Pt = [Math.round(hx + lane + 3), midY];
    await aim(at, past, `${AT(past)} && ${UNLIT}`, "just past the left lane");
    expect(await ui(`${L}.pendingDrop()?.drop.k`)).toBe("tab");
    at = past;
    // the crossing of the left lane and the seam above Timeline (its upper half: Timeline's strip
    // is cut out below the line); a fresh entry takes the nearer line
    const nearSeam: Pt = [Math.round(hx + lane - 6), Math.round(yTop - 3)];
    const nearEdge: Pt = [Math.round(hx + 2), Math.round(yTop - 7)];
    await fresh(nearSeam, "seam", "a fresh entry near the seam");
    await fresh(nearEdge, "left", "a fresh entry near the edge");
    // a slide keeps the line it is on: down the left lane to near the seam is still the edge
    const inLane: Pt = [Math.round(hx + lane - 6), midY];
    await fresh(inLane, "left", "on the left lane");
    await aim(
      inLane,
      nearSeam,
      `${AT(nearSeam)} && ${LIT(nearSeam, "left")}`,
      "slid down the lane",
      6,
    );
    at = nearSeam;
    // and along the seam to near the edge is still the seam
    const onSeam: Pt = [Math.round(ck.x + ck.w / 2), Math.round(yTop - 3)];
    await fresh(onSeam, "seam", "on the seam above Timeline");
    await aim(
      onSeam,
      nearEdge,
      `${AT(nearEdge)} && ${LIT(nearEdge, "seam")}`,
      "slid along the seam",
      6,
    );
    esc();
    await a.settle();
    up(nearEdge);
    await settled();
    expect(await ui(SIG)).toBe(home);
  });

  it("Compact: Timeline into the Live Checks strip, after its last tab", async () => {
    await a.ui(`${L}.applyPreset("Compact"); ${L}.closePanel("assets"); true`);
    await settled();
    const ck = await ui<string>(GROUP_OF("checks"));
    const strip = await ui<(Rect & { panel: string })[]>(STRIP_TABS("checks"));
    expect(strip.map((t) => t.panel)).toEqual(["checks", "inspector"]);
    const last = strip.at(-1) as Rect;
    const g = await ui<Rect>(groupRect("checks"));
    const at: Pt = [
      Math.round(Math.min(last.x + last.w + 20, g.x + g.w - 8)),
      Math.round(last.y + last.h / 2),
    ];
    const p = await pickUp("timeline");
    await aim(
      p,
      at,
      `${AT(at)} && !!document.querySelector('.k-drag-chip[data-index="2"][data-rect]')`,
      "the chip after Inspector",
    );
    await release(at, "Compact strip drop");
    expect(await ui(GROUP_OF("timeline"))).toBe(ck);
    expect((await ui<{ panel: string }[]>(STRIP_TABS("checks"))).map((t) => t.panel)).toEqual([
      "checks",
      "inspector",
      "timeline",
    ]);
  });

  it("Compact: Timeline into the Live Checks strip at index 1: Inspector makes room and is drawn whole", async () => {
    await a.ui(`${L}.applyPreset("Compact"); ${L}.closePanel("assets"); true`);
    await settled();
    type Tab = Rect & { panel: string; room: boolean; shown: number };
    const strip = await ui<Tab[]>(STRIP_TABS("checks"));
    expect(strip.map((t) => t.panel)).toEqual(["checks", "inspector"]);
    const [t0, t1] = strip as [Tab, Tab];
    const at: Pt = [
      Math.round((t0.x + t0.w / 2 + t1.x + t1.w / 2) / 2),
      Math.round(t0.y + t0.h / 2),
    ];
    const p = await pickUp("timeline");
    await aim(
      p,
      at,
      `${AT(at)} && !!document.querySelector('.k-drag-chip[data-index="1"][data-rect]')`,
      "the chip between Live Checks and Inspector",
    );
    await until(ANIMATIONS_DONE, "the tabs moved over");
    const during = await ui<Tab[]>(STRIP_TABS("checks"));
    expect(during.map((t) => [t.panel, t.room, t.shown])).toEqual([
      ["checks", false, 1],
      ["inspector", true, 1],
    ]);
    esc();
    await settled();
  });

  // 3 parts of 10 (each with its own seed), so each stays well inside the test timeout at load
  // (30 in one test ran past it, and its body then sent input into the next test: #172)
  async function randomDrops(part: number) {
    const rand = rng(width * 31 + 20261202 + part);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
    const host = await ui<Rect>(DOCK);
    const gap = await ui<number>(GUTTER);
    let drops = 0;
    // 10 drops, then more until 5 of them were real (no more than 24 in all). A drop is real when
    // the pointer ends over a target (a plan). In a shrunk window (Windows fits the window to a
    // smaller screen, 1024x768 on CI) the seams are short and the slide runs over the dock's whole
    // length, so most slides end off the seam, over no target, and the release changes nothing
    // (which is also asserted). Which drops those are depends on the layout, so the seed alone
    // can't promise a count.
    let i = 0;
    for (; i < 24 && (i < 10 || drops < 5); i++) {
      // a panel whose tab can be pressed where pickUp presses it (in a crowded dock a narrow
      // group's strip overflows, and its dropdown covers part of a tab)
      const pressable = await ui<string[]>(`${L}.openPanels().filter((id) => {
        const t = document.querySelector('[data-dock] .k-tab[data-panel="' + id + '"]'), r = t.getBoundingClientRect();
        const at = document.elementFromPoint(Math.round(r.left + Math.min(r.width / 2, 24)), Math.round(r.top + r.height / 2));
        return !!at && t.contains(at) && !at.closest('.k-tab-close'); })`);
      const panel = pick(pressable);
      const label = `drop ${i} (seed ${width}, part ${part}): ${panel}`;
      const before = await ui<string>(SIG);
      const p = await pickUp(panel);
      const bands = await ui<Rect[]>(MARKS("k-seam-band"));
      if (bands.length === 0) {
        esc();
        await a.settle();
        up(p);
        await settled();
        continue;
      }
      const b = pick(bands);
      const at: Pt = [
        Math.round(b.x + 1 + rand() * (b.w - 2)),
        Math.round(b.y + 1 + rand() * (b.h - 2)),
      ];
      moveTo(p, at, 4);
      let last = at;
      if (rand() < 0.6) {
        // a slide along the band's seam, possibly off its end
        const along = b.w > b.h;
        const q = along
          ? Math.round(host.x - gap + rand() * (host.w + 2 * gap))
          : Math.round(host.y - gap + rand() * (host.h + 2 * gap));
        const to: Pt = along ? [q, at[1]] : [at[0], q];
        moveTo(at, to, 5);
        last = to;
      }
      // the barrier: every move has been handled and drawn (no wait on the ghost, which is
      // clamped near the window's edges)
      await a.settle();
      expect(await ui(`window.__kineticTest.lastPointer`), label).toEqual({
        x: last[0],
        y: last[1],
      });
      const planned = await ui<Planned | null>(PLANNED);
      if (!planned) {
        // keep, pending or nothing under the pointer: the release changes nothing
        up(last);
        await settled();
        expect(await ui(SIG), label).toBe(before);
        continue;
      }
      await release(last, label);
      drops++;
    }
    expect(drops, `real drops of the ${i} tried`).toBeGreaterThanOrEqual(5);
  }
  for (const part of [0, 1, 2])
    it(`property: 10 seeded random drops (panel, band, slide) each land within 2 px of what was drawn, part ${part}`, () =>
      randomDrops(part));

  it("a slide to today's layout draws the dashed keep and no slot; the release changes nothing", async () => {
    const before = await ui<string>(SIG);
    const p = await pickUp("timeline");
    const atC = await onBottomSeam("checks", -3);
    await aim(p, atC, `${AT(atC)} && ${SLOT_LIVE}`, "the slot under Live Checks");
    const atI = await onBottomSeam("inspector", -3);
    await aim(
      atC,
      atI,
      `${AT(atI)} && !!${MARK("k-drag-keep")} && !document.querySelector('.k-drag-slot')`,
      "the keep across the whole row",
    );
    expect(await ui("!!document.querySelector('.k-drag-home.is-on')")).toBe(true);
    expect(await ui(PLANNED)).toBeNull();
    up(atI);
    await settled();
    expect(await ui(SIG)).toBe(before);
  });

  it("lone pick-up, release on home: the home is lit, nothing changes", async () => {
    const before = await ui<string>(SIG);
    const from = await ui<Pt>(tabPoint("timeline"));
    const to: Pt = [from[0] + 40, from[1] + 40];
    const lit = change(
      `${AT(to)} && !!document.querySelector('.k-drag-home.is-on')`,
      "home lit with the pointer drawn at the end",
    );
    down(from);
    moveTo(from, to);
    await lit;
    up(to);
    await settled();
    expect(await ui(SIG)).toBe(before);
    expect(await ui(OVERLAY)).toBe(false);
  });

  it("Esc on a drawn slot: nothing changes, and the overlay is gone", async () => {
    const before = await ui<string>(SIG);
    const { at } = await aimUnderPreview();
    esc();
    await until(`!(${OVERLAY})`, "overlay gone after Esc");
    up(at);
    await settled();
    expect(await ui(SIG)).toBe(before);
    expect(await ui(OVERLAY)).toBe(false);
  });

  it("no band beside a panel a drop would squeeze below its 240 px minimum", async () => {
    await a.ui(
      "window.__unregWide = window.__kineticTest.registerPanel({ id: 't.min', title: 'Wide', component: () => null, defaultPlacement: 'right', minSize: { width: 240 } }); 0",
    );
    try {
      await a.ui(`${L}.showPanel("t.min"); true`);
      await until(`!!${groupRect("t.min")}`, "the wide panel shown");
      await settled();
      // as narrow as it goes: its left divider dragged to the window's right edge
      const r = await ui<Rect>(groupRect("t.min"));
      const sx = Math.round(r.x);
      const sy = Math.round(r.y + r.h / 2);
      expect(await ui(`!!document.elementFromPoint(${sx}, ${sy})?.closest('.dv-sash')`)).toBe(true);
      await a.drag([sx, sy], [width - 10, sy], { steps: 12 });
      await settled();
      const g = await ui<Rect>(groupRect("t.min"));
      expect(g.w).toBeLessThan(242);
      const d = await ui<Rect>(DOCK);
      const p = await pickUp("checks");
      const bands = await ui<Rect[]>(MARKS("k-seam-band"));
      // the right dock edge beside it: any drop there takes width from it
      const x = d.x + d.w + 1;
      const y = g.y + g.h / 2;
      expect(bands.some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)).toBe(
        false,
      );
      // (and there are bands elsewhere: the panel being dragged has places to go)
      expect(bands.length).toBeGreaterThan(0);
      esc();
      await a.settle();
      up(p);
      await settled();
    } finally {
      await a.ui("window.__unregWide?.(); 0");
    }
  });

  it("with reduced motion, the frame after a drop has no running animations", async () => {
    await a.reducedMotion(true);
    try {
      const { at } = await aimUnderPreview();
      const planned = await ui<Planned>(PLANNED);
      up(at);
      await a.settle();
      const RUNNING = `document.getAnimations().filter((x) => x.playState === "running" &&
        x.effect?.getComputedTiming().iterations !== Infinity).map((x) => (x.animationName ?? x.transitionProperty) +
        ' on ' + x.effect?.target?.className + ' ' + x.effect?.getComputedTiming().duration)`;
      expect(await ui<string[]>(RUNNING)).toEqual([]);
      expect(await ui(ANIMATIONS_DONE)).toBe(true);
      expect(await ui(OVERLAY)).toBe(false);
      expectLanded(planned, await ui<GroupBox[]>(BOXES), "reduced motion");
    } finally {
      await a.reducedMotion(false);
    }
  });

  it("after a mouse drop, the moved panel's group is active and no tab takes the keyboard: Space plays, Delete and Backspace close nothing", async () => {
    await a.ui("document.activeElement?.blur()");
    const { at } = await aimUnderPreview();
    await release(at, "under Preview");
    expect(
      await ui(
        `!!document.querySelector('.dv-groupview.dv-active-group .dv-tab.dv-active-tab .k-tab[data-panel="inspector"]')`,
      ),
    ).toBe(true);
    expect(await ui("!!document.activeElement?.closest('.dv-tab')")).toBe(false);
    const open = await ui<string>(`${L}.openPanels().sort().join()`);
    for (const keyCode of ["Delete", "Backspace"]) press(a, keyCode);
    await a.settle();
    expect(await ui(`${L}.openPanels().sort().join()`)).toBe(open);
    const space = () => press(a, "Space");
    space();
    await until(PLAYING, "Space plays");
    space();
    await until(`!${PLAYING}`, "Space pauses");
  });

  it("the same drop twice is announced twice", async () => {
    // every node the polite region gains, with its text (a screen reader reads additions)
    await a.ui(`window.__said = []; window.__saidObs = new MutationObserver((ms) => {
      for (const m of ms) for (const n of m.addedNodes) if (n.textContent) window.__said.push(n.textContent); });
      window.__saidObs.observe(document.querySelector('.k-drag-layer [role=status]'), { subtree: true, childList: true }); 0`);
    const said: string[] = [];
    for (let i = 0; i < 2; i++) {
      const n = await ui<number>("window.__said.length");
      const { at } = await aimUnderPreview();
      await release(at, "under Preview");
      await until(`window.__said.length > ${n}`, `drop ${i + 1} announced`);
      said.push(await ui<string>("window.__said.at(-1)"));
      await reset();
      await until(`${SIG} === ${JSON.stringify(home)} && !(${SLIDING})`, "back to Edit");
    }
    await a.ui("window.__saidObs.disconnect(), 0");
    expect(said[0]).toMatch(/Inspector/);
    expect(said[1]).toBe(said[0]);
  });

  it("the drop slides the groups, and the slide ends in the slot (0–2 px)", async () => {
    const { at, slot } = await aimUnderPreview();
    // from the moment the drop changes the layout, record whether a group slides at all
    await a.ui(`window.__slid = false; (() => { const off = ${L}.onChange(() => { off();
      const tick = () => { if (${SLIDING}) window.__slid = true; else requestAnimationFrame(tick); };
      tick(); }); })(); true`);
    up(at);
    // barriers, not a clock: the slide has started, then it has ended
    await until("window.__slid", "a group slides");
    await settled();
    const got =
      await ui<Rect>(`(() => { const g = document.querySelector('[data-dock] .k-tab[data-panel="inspector"]')
      .closest('.dv-groupview').getBoundingClientRect(); return { x: g.left, y: g.top, w: g.width, h: g.height }; })()`);
    expect(off(got, slot)).toBeLessThanOrEqual(2);
  });

  /** Drops the inspector under Preview. In the page, once the inspector's group has started its
      slide (k-sliding set), runs `poke(g, groups)` (that group, every group), then reads what
      `settled()` reads, in the same task. Returns that sample and the slot that was drawn. */
  type MidSlide = { sliding: boolean; kSliding: boolean; rect: Rect };
  async function pokeMidSlide(poke: string) {
    const { at, slot } = await aimUnderPreview();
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
    up(at);
    const s = await ui<MidSlide | null>("window.__poked");
    expect(s, "the inspector's group started its slide").not.toBeNull();
    return { s: s as MidSlide, slot };
  }

  it("settled is false while a group still moves, even once its slide's bookkeeping has ended", async () => {
    // What the slides' fallback timers do when they fire before slow frames finish the
    // transforms (CI): every group's `done` runs with its transform still under way.
    const { s, slot } = await pokeMidSlide(`(g, all) => all.forEach((x) => x.dispatchEvent(
      new TransitionEvent('transitionend', { propertyName: 'transform', bubbles: true })))`);
    expect(s.kSliding, "done ran early (class gone)").toBe(false);
    expect(off(s.rect, slot), "the group is still on its way").toBeGreaterThan(6);
    expect(s.sliding, `settled must not hold mid-slide: ${JSON.stringify(s)}`).toBe(true);
    await settled();
    expect(off(await ui<Rect>(groupRect("inspector")), slot)).toBeLessThanOrEqual(2);
  });

  it("a panel's own transition ending does not end its group's slide", async () => {
    // transitionend bubbles: a tab's close button fading in ends long before the slide
    const { s } = await pokeMidSlide(`(g) => g.querySelector('.k-tab-close').dispatchEvent(
      new TransitionEvent('transitionend', { propertyName: 'opacity', bubbles: true }))`);
    expect(s.kSliding, JSON.stringify(s)).toBe(true);
    await settled();
  });

  it("reload restores the dragged layout", async () => {
    const { at } = await aimUnderPreview();
    await release(at, "under Preview");
    // the page's layout save and main's state write, then one look: on a slow disk a poll's
    // bound ran out before the save landed
    await a.whenSettled();
    expect(
      await ui<boolean>(
        `window.kinetic.state.get().then(s => JSON.stringify(s.layout) === JSON.stringify(${L}.serialize()))`,
      ),
      "layout saved",
    ).toBe(true);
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
    // the reloaded page has the keyboard, as the first one had (a menu's hover preview follows
    // its items' focus, which a page without focus never gets)
    expect(await ui("document.hasFocus()")).toBe(true);
  });

  it("a layout change mid-drag cancels it: overlay gone, the drop changes nothing more", async () => {
    const { at } = await aimUnderPreview();
    // what Ctrl+B does while the mouse is held: the layout changes underneath the drag
    await a.ui(`${L}.toggleFocus(); true`);
    await until(`!(${OVERLAY})`, "overlay gone after the layout change");
    // the drag stays cancelled: a further move (handled) draws nothing
    const c2: Pt = [at[0] + 5, at[1] + 5];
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
      const host = document.querySelector('[data-panel-body=timeline]');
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

  it("a second slide on a group is not ended by the first slide's fallback timer", async () => {
    // Two slides on one group less than a fallback (~400 ms) apart. The page holds the fallback
    // timer each slide sets on preview's group (the timer slideFrom sets right after that
    // group's transitionend listener), so the test fires them itself, in order, with no sleep.
    // Both moves must keep preview's group element, so neither may empty a group (that one is
    // loaded, which builds new group elements): Live Checks and Timeline join Inspector first,
    // and Timeline stays behind there.
    const gi = await ui<string>(GROUP_OF("inspector"));
    for (const id of ["checks", "timeline"]) {
      expect(await a.ui(`${L}.applyDrop("${id}", ${LAST_TAB(id, gi)})`)).toBe(true);
      await settled();
    }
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
        ${L}.applyDrop('inspector', ${LAST_TAB("inspector", pv)});
        once(1, () => {
          ${L}.applyDrop('checks', ${LAST_TAB("checks", pv)});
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

  it("hovering a drop in the move chooser draws it as the drag would: slot, bar, no bands", async () => {
    const [x, y] = await ui<Pt>(tabPoint("inspector"));
    // raw-click: a right-click at the tab's grab point, not its centre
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
      .find(b => b.firstChild.textContent === 'Under Preview'); const r = b.getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`);
    const below = await ui<Rect>(
      `${L}.previewDrop("inspector", ${DROP("inspector", "Under Preview")}).moved`,
    );
    const near = (r: Rect) =>
      `((s) => !!s && Math.abs(s.x - ${r.x}) <= 1 && Math.abs(s.y - ${r.y}) <= 1 && Math.abs(s.w - ${r.w}) <= 1 && Math.abs(s.h - ${r.h}) <= 1)(${MARK("k-drag-slot")})`;
    const previewed = change(near(below), "Under Preview previewed as its slot");
    a.input({ type: "mouseMove", x: item[0], y: item[1] });
    await previewed.catch(async (e) => {
      const seen = await ui(
        `({ slot: ${MARK("k-drag-slot")}, wash: ${MARK("k-drag-wash")}, overlay: ${OVERLAY}, menu: [...document.querySelectorAll('[role=menu] [role=menuitem]')].map(b => b.firstChild.textContent),
          focus: document.hasFocus(), active: (document.activeElement?.className ?? "") + ":" + (document.activeElement?.textContent ?? "").slice(0, 20),
          under: (() => { const u = document.elementFromPoint(${item[0]}, ${item[1]}); return u && (u.className + ":" + (u.textContent ?? "").slice(0, 20)); })(),
          pointer: window.__kineticTest.lastPointer, menuBox: (() => { const r = document.querySelector('[role=menu]').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })() })`,
      );
      throw new Error(
        `${(e as Error).message}: want ${JSON.stringify(below)} at ${item}, drawn ${JSON.stringify(seen)}`,
      );
    });
    // the slot opens up into Preview from the seam, so its edge on the seam is its bottom, on the
    // bar; the menu preview draws no bands, tracks, home or ghost
    expect(
      await ui(`({ edge: document.querySelector('.k-drag-slot').dataset.edge,
        bar: !!document.querySelector('.k-drag-bar'),
        bands: document.querySelectorAll('.k-seam-band').length,
        tracks: document.querySelectorAll('.k-seam-track, .k-seam-reach').length,
        home: !!document.querySelector('.k-drag-home'),
        ghost: !!document.querySelector('.k-drag-ghost') })`),
    ).toEqual({ edge: "bottom", bar: true, bands: 0, tracks: 0, home: false, ghost: false });
    const bar = await ui<Rect>(MARK("k-drag-bar"));
    // the slot's bottom edge touches the bar (it grows out of it in a drag)
    expect(Math.abs(below.y + below.h - bar.y)).toBeLessThanOrEqual(await ui<number>(GUTTER));
    esc();
    await until(`!document.querySelector('[role=menu]') && !(${OVERLAY})`, "menu and preview gone");
  });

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
    const TOAST_BOX = `(() => { const r = [...document.querySelectorAll('.k-toast')].find((t) =>
      t.textContent.includes("Before the drag")).getBoundingClientRect();
      return [r.left, r.top, r.width, r.height]; })()`;
    // its entrance has finished: the box is where it rests
    await until(
      `[...document.querySelectorAll('.k-toast')].every((t) => t.getAnimations().length === 0)`,
      "toast at rest",
    );
    const box = await ui<number[]>(TOAST_BOX);
    const p = await pickUp("inspector");
    await until(`${PAUSES}.includes("drag")`, "paused by the drag");
    expect(
      await ui<string>("getComputedStyle(document.querySelector('.k-toasts')).visibility"),
    ).toBe("hidden");
    // hidden in place: its box is unchanged (no content shift when it comes back)
    expect(await ui<number[]>(TOAST_BOX)).toEqual(box);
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
    // (the stub of a band in the gutter above a strip is not a top edge band: it is no longer
    // than the band, or a side edge's lane, is wide)
    const lane = await ui<number>(EDGE_HIT);
    expect(drawn.bands.some((b) => b.w > lane + 1 && b.y + b.h <= d.y + 2)).toBe(false);
    expect(drawn.bands.some((b) => b.h > b.w && b.x <= d.x)).toBe(true);
    expect(drawn.bands.some((b) => b.h > b.w && b.x + b.w >= d.x + d.w)).toBe(true);
    expect(drawn.bands.some((b) => b.w > b.h && b.y + b.h >= d.y + d.h)).toBe(true);
    // and none over a tab strip (the strips are tab targets, cut out of every band)
    const strips = await ui<Rect[]>(STRIPS);
    const overlaps = (r: Rect, s: Rect) =>
      Math.min(r.x + r.w, s.x + s.w) - Math.max(r.x, s.x) > 0.5 &&
      Math.min(r.y + r.h, s.y + s.h) - Math.max(r.y, s.y) > 0.5;
    expect(drawn.bands.filter((b) => strips.some((s) => overlaps(b, s)))).toEqual([]);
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

  it("a slide past what the tree can make bumps the bar (is-bump, along the seam) and keeps it at the widest span", async (ctx) => {
    // Live Checks beside a column of Preview, Inspector and Output, Timeline under both: on the
    // right dock edge, Inspector + Output make a column, Inspector to Timeline doesn't
    await offeredOrSkip(ctx, "inspector", "Under Preview");
    await a.ui(`${L}.applyDrop("inspector", ${DROP("inspector", "Under Preview")}); true`);
    await a.settle();
    await a.ui(`${L}.showPanel("output"); true`);
    await a.settle();
    await offeredOrSkip(ctx, "output", "Under Inspector");
    await a.ui(`${L}.applyDrop("output", ${DROP("output", "Under Inspector")}); true`);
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
    // the middle of Output's body, below its strip (strips and the gutter beside them are cut out)
    const so =
      await ui<Rect>(`(() => { const r = document.querySelector('[data-dock] .k-tab[data-panel="output"]')
      .closest('.dv-tabs-and-actions-container').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
    const besideOut: Pt = [x, Math.round((so.y + so.h + go.y + go.h) / 2)];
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

/**
 * A tab drop that empties its group (the panel was alone there) closes that group; the space it
 * frees must go where the plan says, not where Dockview's own removal would put it (it evens out
 * the whole row). Found by the Windows job at a 1024-wide window: Timeline | Preview | Live Checks,
 * Preview dropped as a tab with Live Checks, drawn 153 | 859, landed 506 | 506.
 */
describe.each([
  [1024, 720],
  [2259, 1271],
] as const)("tab drops that empty a group at %ix%i", (width, height) => {
  let a: AppHarness;
  const ui = <T>(js: string) => a.ui(js) as Promise<T>;
  const until = (js: string, label: string) => a.waitFor(js, { label });
  async function settled() {
    await a.settle();
    await until(`!(${OVERLAY}) && !(${SLIDING})`, "overlay gone and no slide running");
  }
  /** Applies the drop `dropJs` (evaluated once) to `panel` and returns what was planned for it. */
  async function apply(panel: string, dropJs: string, via: "pointer" | "keyboard") {
    const pid = JSON.stringify(panel);
    const planned = await ui<Planned | null>(`(() => { const d = (window.__testDrop = ${dropJs});
      const plan = ${L}.previewDrop(${pid}, d); return plan && { panel: ${pid}, kind: d.k,
        boxes: plan.boxes.map((b) => ({ panels: b.panels, x: b.x, y: b.y, w: b.w, h: b.h })) }; })()`);
    expect(planned, `a plan for ${panel}`).not.toBeNull();
    expect(await a.ui(`${L}.applyDrop(${pid}, window.__testDrop, ${JSON.stringify(via)})`)).toBe(
      true,
    );
    await settled();
    return planned as Planned;
  }
  /** Timeline | Preview | Live Checks over Inspector, as the Windows job had it at 1024x720. */
  const REPORTED = {
    grid: {
      root: {
        type: "branch",
        data: [
          {
            type: "branch",
            data: [
              {
                type: "leaf",
                data: { views: ["timeline"], activeView: "timeline", id: "4" },
                size: 70,
              },
              {
                type: "leaf",
                data: { views: ["preview"], activeView: "preview", id: "1" },
                size: 160,
              },
              {
                type: "leaf",
                data: { views: ["checks"], activeView: "checks", id: "2" },
                size: 778,
              },
            ],
            size: 424,
          },
          {
            type: "leaf",
            data: { views: ["inspector"], activeView: "inspector", id: "3" },
            size: 228,
          },
        ],
        size: 1016,
      },
      width: 1016,
      height: 656,
      orientation: "VERTICAL",
    },
    panels: Object.fromEntries(
      ["timeline", "preview", "checks", "inspector"].map((id) => [
        id,
        { id, contentComponent: id },
      ]),
    ),
    activeGroup: "1",
  };
  /** The moved tab is the shown tab of the active group. */
  const shownInActive = (id: string) =>
    `!!document.querySelector('.dv-groupview.dv-active-group .dv-tab.dv-active-tab .k-tab[data-panel="${id}"]')`;
  const FOCUSED_TAB =
    "document.activeElement?.classList.contains('dv-tab') ? document.activeElement.querySelector('.k-tab')?.dataset.panel ?? null : null";

  beforeAll(async () => {
    a = await launchApp({ folder: EXAMPLE_PROJECT, size: [width, height] });
    await until(READY, "dock ready");
  });
  afterAll(async () => {
    await a?.quit("cleanup");
  });
  beforeEach(async () => {
    await a.ui(`${L}.reset(); ${L}.closePanel("assets"); true`); // one panel in each group
    await settled();
    await a.ui("document.activeElement?.blur(); true");
  });

  const loadReported = async () => {
    expect(await a.ui(`${L}.restoreOrDefault(${JSON.stringify(REPORTED)})`)).toEqual({});
    await settled();
    expect(await ui<string[]>(`${L}.openPanels()`)).toHaveLength(4);
  };

  it("the reported layout: Preview as a tab with Live Checks lands as drawn (a mouse move: the group is active, no tab has the keyboard)", async () => {
    await loadReported();
    const planned = await apply(
      "preview",
      `({ k: "tab", group: ${GROUP_OF("checks")}, index: 1 })`,
      "pointer",
    );
    expectLanded(planned, await ui<GroupBox[]>(BOXES), "reported layout");
    expect(await ui(shownInActive("preview"))).toBe(true);
    expect(await ui(FOCUSED_TAB)).toBeNull();
  });

  it("the same move from the keyboard lands as drawn and leaves the keyboard on the moved tab", async () => {
    await loadReported();
    const planned = await apply(
      "preview",
      `({ k: "tab", group: ${GROUP_OF("checks")}, index: 1 })`,
      "keyboard",
    );
    expectLanded(planned, await ui<GroupBox[]>(BOXES), "reported layout, keyboard");
    expect(await ui(shownInActive("preview"))).toBe(true);
    expect(await ui(FOCUSED_TAB)).toBe("preview");
  });

  it("property: 24 seeded random moves (every kind, tab drops that empty a group weighted up) each land as planned", async () => {
    const rand = rng(width * 17 + 20261203);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
    await a.ui(`${L}.showPanel("output"); true`);
    await settled();
    let emptying = 0;
    for (let i = 0; i < 24; i++) {
      const panel = pick(await ui<string[]>(`${L}.openPanels()`));
      const pid = JSON.stringify(panel);
      // the panel is alone in its group: each of its tab drops closes that group
      const alone = await ui<boolean>(
        `document.querySelector('[data-dock] .k-tab[data-panel=${pid}]').closest('.dv-groupview').querySelectorAll('.k-tab').length === 1`,
      );
      const kinds = await ui<string[]>(`${L}.targets(${pid}).map((t) => t.drop.k)`);
      if (kinds.length === 0) continue;
      const tabs = kinds.flatMap((k, j) => (k === "tab" ? [j] : []));
      const j =
        alone && tabs.length > 0 && rand() < 0.6 ? pick(tabs) : Math.floor(rand() * kinds.length);
      if (alone && kinds[j] === "tab") emptying++;
      const via = rand() < 0.5 ? "keyboard" : "pointer";
      const label = `move ${i} (seed ${width}): ${panel} ${kinds[j]} via ${via}`;
      const planned = await apply(panel, `${L}.targets(${pid})[${j}].drop`, via);
      expectLanded(planned, await ui<GroupBox[]>(BOXES), label);
      expect(await ui(shownInActive(panel)), label).toBe(true);
      expect(await ui(FOCUSED_TAB), label).toBe(via === "keyboard" ? panel : null);
      await a.ui("document.activeElement?.blur(); true");
    }
    expect(emptying, "tab drops that emptied a group").toBeGreaterThanOrEqual(3);
  });

  it("property: 16 seeded random moves with a 300x200 minimum panel (its tab drops raise the target group's floor) each land as planned", async () => {
    await a.ui(
      "void window.__kineticTest.registerPanel({ id: 't.floor', title: 'Floor', component: () => null, defaultPlacement: 'right', minSize: { width: 300, height: 200 } })",
    );
    await a.ui(`${L}.showPanel("t.floor"); true`);
    await until(`${L}.openPanels().includes("t.floor")`, "the minimum panel is open");
    await settled();
    const rand = rng(width * 31 + 20261204);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
    let raising = 0;
    for (let i = 0; i < 16; i++) {
      const panel = rand() < 0.7 ? "t.floor" : pick(await ui<string[]>(`${L}.openPanels()`));
      const pid = JSON.stringify(panel);
      const kinds = await ui<string[]>(`${L}.targets(${pid}).map((t) => t.drop.k)`);
      if (kinds.length === 0) continue;
      const tabs = kinds.flatMap((k, j) => (k === "tab" ? [j] : []));
      const j = tabs.length > 0 && rand() < 0.8 ? pick(tabs) : Math.floor(rand() * kinds.length);
      if (panel === "t.floor" && kinds[j] === "tab") raising++;
      const via = rand() < 0.5 ? "keyboard" : "pointer";
      const label = `floor move ${i} (seed ${width}): ${panel} ${kinds[j]} via ${via}`;
      const planned = await apply(panel, `${L}.targets(${pid})[${j}].drop`, via);
      expectLanded(planned, await ui<GroupBox[]>(BOXES), label);
      expect(await ui(shownInActive(panel)), label).toBe(true);
      await a.ui("document.activeElement?.blur(); true");
    }
    expect(raising, "tab drops of the minimum panel").toBeGreaterThanOrEqual(3);
  });

  it("no console errors after drops that empty a group", async () => {
    expect(await a.errors()).toEqual([]);
  });
});

/**
 * The dock torn down mid-drag the way React does it: the app's root unmounts, so the Dock's
 * effect cleanup calls `layout.unmount()` while React is committing. Nothing there may flush a
 * render (the drag's chip drop is a flushSync) or unmount a React root synchronously (the drag
 * overlay's, the tab menu host's): React's dev build logs both. The drag ends as a cancel, no
 * overlay is left over or made anew, and the page's drag state is cleared. Its own window: the
 * app is gone afterwards.
 */
describe("unmounting the dock mid-drag", () => {
  let a: AppHarness;
  const ui = <T>(js: string) => a.ui(js) as Promise<T>;
  beforeAll(async () => {
    a = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    await a.waitFor(READY, { label: "dock ready" });
    await a.ui(`${L}.reset(); ${L}.closePanel("assets"); true`); // one panel in each group
    await a.settle();
  });
  afterAll(async () => {
    await a?.quit("cleanup");
  });

  it("with the chip drawn in another strip: React logs nothing; overlay, chip room and drag state all go", async () => {
    const from = await ui<Pt>(tabPoint("checks"));
    const to = await ui<Pt>(tabPoint("preview"));
    // raw-click: the press that starts a drag
    void a.input({ type: "mouseDown", x: from[0], y: from[1], button: "left", clickCount: 1 });
    for (const p of [[from[0] + 6, from[1]], [from[0] + 14, from[1]], to] as Pt[])
      void a.input({ type: "mouseMove", x: p[0], y: p[1], modifiers: ["leftbuttondown"] });
    await a.waitFor(
      `${L}.pendingDrop()?.drop.k === "tab" && !!document.querySelector('.is-making-room')`,
      { label: "the chip in Preview's strip" },
    );
    // React's dev warnings go to console.error: keep every one the unmount logs
    await a.ui(`(() => { window.__logged = []; const was = console.error;
      console.error = (...args) => { window.__logged.push(args.map(String).join(' ')); was.apply(console, args); };
      window.__kineticTest.unmountApp(); return true; })()`);
    await a.settle();
    expect(await ui("window.__logged")).toEqual([]);
    expect(
      await ui(`({ dock: !!document.querySelector('[data-dock]'),
        layers: document.querySelectorAll('.k-drag-layer, .k-layout-layer').length,
        dragging: document.body.classList.contains('k-dragging') || document.body.hasAttribute('data-dragging'),
        lifted: document.querySelectorAll('.is-lifted').length })`),
    ).toEqual({ dock: false, layers: 0, dragging: false, lifted: 0 });
    void a.input({ type: "mouseUp", x: to[0], y: to[1], button: "left", clickCount: 1 });
    await a.settle();
    expect(await ui("document.querySelectorAll('.k-drag-layer').length")).toBe(0);
    expect(await ui("window.__logged")).toEqual([]);
    expect(await a.errors()).toEqual([]);
  });
});

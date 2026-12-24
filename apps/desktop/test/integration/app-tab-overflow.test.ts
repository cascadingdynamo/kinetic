/**
 * A narrow tab strip (#93): tabs shown whole or not at all, the shown tab always; a real button
 * at the strip's end counts the hidden tabs and opens their list under it (the kit Menu), from a
 * fixed point below the strip, never at the pointer. A row's name shows the tab, its X or Delete
 * closes it. Nothing in the strip moves as it narrows or when the list opens.
 * Set KINETIC_LOOK_SHOTS=<folder> to save a screenshot of the open list.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  launchApp,
  newProfileDir,
  press,
  RECORD_STRIP,
  STRIP_FRAMES,
  STRIP_NOW,
  shiftedFrames,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

const apps: AppHarness[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit("cleanup");
});

type Rect = { x: number; y: number; w: number; h: number };
const L = "window.__kineticLayout";
const READY = `!!${L} && document.querySelectorAll('[data-dock] .k-tab').length > 0`;
const GROUP_OF = (id: string) =>
  `(() => { const find = (n) => n.type === "leaf" ? (n.data.views.includes("${id}") ? n.data.id : null)
     : n.data.map(find).find(Boolean); return find(${L}.serialize().grid.root); })()`;
const LAST_TAB = (pid: string, group: string) =>
  `${L}.targets(${JSON.stringify(pid)}).filter((t) => t.drop.k === "tab" && t.drop.group === ${JSON.stringify(group)}).at(-1).drop`;
const rectOf = (el: string) =>
  `(() => { const e = ${el}; if (!e) return null; const r = e.getBoundingClientRect();
     return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`;
/** The strip (Dockview's header) of the group holding `checks`: the test's narrow group. */
const STRIP = `document.querySelector('[data-dock] .k-tab[data-panel="checks"]').closest('.dv-tabs-and-actions-container')`;
const MORE = `${STRIP}.querySelector('.k-tab-more .k-morebtn')`;
const CELLS = `[...${STRIP}.querySelectorAll('.dv-tab')]`;
const HIDDEN = `${CELLS}.filter((c) => c.classList.contains('k-tab-out')).map((c) => c.querySelector('.k-tab').dataset.panel)`;
const SHOWN = `${CELLS}.filter((c) => !c.classList.contains('k-tab-out')).map((c) => c.querySelector('.k-tab').dataset.panel)`;
const ORDER = `${CELLS}.map((c) => c.querySelector('.k-tab').dataset.panel)`;
const ACTIVE = `${STRIP}.querySelector('.dv-tab.dv-active-tab .k-tab').dataset.panel`;
const MENU = "document.querySelector('[role=menu]')";
const ROWS =
  "[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((b) => b.textContent)";
const FOCUSED_ROW = "document.activeElement?.closest('[role^=menuitem]')?.textContent ?? null";
const FOCUSED_TAB =
  "document.activeElement?.matches('.dv-tab') ? document.activeElement.querySelector('.k-tab').dataset.panel : null";
const shots = process.env.KINETIC_LOOK_SHOTS;
/** A click at a measured point that is no element's centre (a corner, an offset into a row). */
function click(a: AppHarness, x: number, y: number) {
  // raw-click: a point inside an element, not its centre
  a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
  a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
}
const centre = (r: Rect): [number, number] => [
  Math.round(r.x + r.w / 2),
  Math.round(r.y + r.h / 2),
];

/** Launches at 1400x900 (no Compact hint) and stacks Inspector, Output and Timeline into Live
    Checks' group, Live Checks shown and first: the strip, still wide enough for every tab. */
async function stacked(): Promise<AppHarness> {
  const a = await launchApp({ folder: EXAMPLE_PROJECT, size: [1400, 900] });
  apps.push(a);
  await a.waitFor(READY);
  await a.ui(`${L}.closePanel("assets")`); // four tabs, whatever the preset has
  await a.ui(`${L}.showPanel("output")`); // not open by default
  await a.waitFor(`${L}.openPanels().includes("output")`);
  const g = (await a.ui(GROUP_OF("checks"))) as string;
  for (const id of ["inspector", "output", "timeline"]) {
    expect(await a.ui(`${L}.applyDrop("${id}", ${LAST_TAB(id, g)})`), id).toBe(true);
    await a.settle();
  }
  // Live Checks shown, first in the strip
  await a.ui(`${L}.showPanel("checks")`);
  await a.settle();
  expect(await a.ui(ORDER)).toEqual(["checks", "inspector", "output", "timeline"]);
  return a;
}

/**
 * `stacked`, then drags the group's right divider until the strip shows only `shown` tabs: the
 * narrow strip most tests start from. Returns the divider's place, to narrow it further.
 */
type Narrow = { a: AppHarness; sash: [number, number] };
async function narrowStrip(shown = 2): Promise<Narrow> {
  const a = await stacked();
  const strip = (await a.ui(rectOf(STRIP))) as Rect;
  const gap = 4;
  let x = Math.round(strip.x + strip.w + gap / 2);
  const y = Math.round(strip.y + 120);
  // raw-click: the press on the group's divider, a measured point, then a drag
  a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
  // wide enough for every tab first, then narrower a few px at a time
  x += 300;
  a.input({ type: "mouseMove", x, y });
  await a.settle();
  expect(await a.ui(HIDDEN), "all tabs fit when wide").toEqual([]);
  const count = async () => ((await a.ui(SHOWN)) as string[]).length;
  // past the width where `shown` tabs fit, then back by 1 px to the narrowest strip that shows
  // them (so no other tab, once one is closed, would fit beside them)
  for (let i = 0; i < 120 && (await count()) >= shown; i++) {
    x -= 4;
    a.input({ type: "mouseMove", x, y });
    await a.settle();
  }
  for (let i = 0; i < 12 && (await count()) < shown; i++) {
    x += 1;
    a.input({ type: "mouseMove", x, y });
    await a.settle();
  }
  a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
  await a.settle();
  expect(((await a.ui(SHOWN)) as string[]).length, "shown tabs after narrowing").toBe(shown);
  return { a, sash: [x, y] };
}

/** Saves the strip and what hangs under it (KINETIC_LOOK_SHOTS only). */
async function stripShot(a: AppHarness, name: string) {
  if (!shots) return;
  await a.waitFor(ANIMATIONS_DONE);
  mkdirSync(shots, { recursive: true });
  const s = (await a.ui(rectOf(STRIP))) as Rect;
  writeFileSync(
    join(shots, name),
    await a.capture({
      x: Math.max(0, Math.round(s.x - 8)),
      y: Math.max(0, Math.round(s.y - 8)),
      width: Math.round(Math.max(s.w, 260) + 120),
      height: 160,
    }),
  );
}

/** Drags the divider at `sash` by `dx`, `step` px at a time, until `done` holds; returns where
    it let go. */
async function slide(
  a: AppHarness,
  sash: [number, number],
  step: number,
  done: () => Promise<boolean>,
  max = 200,
): Promise<[number, number]> {
  let [x] = sash;
  const y = sash[1];
  // raw-click: the press on the divider, then slides it
  a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
  for (let i = 0; i < max && !(await done()); i++) {
    x += step;
    a.input({ type: "mouseMove", x, y });
    await a.settle();
  }
  a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
  await a.settle();
  return [x, y];
}

describe("narrow tab strip (#93)", () => {
  it("at a near-exact fit, the strip's empty button area lets the last tab's close button through", async () => {
    const { a, sash } = await narrowStrip(3);
    // wider, 1 px at a time, until every tab just fits
    await slide(a, sash, 1, async () => ((await a.ui(HIDDEN)) as string[]).length === 0, 120);
    expect(await a.ui(HIDDEN)).toEqual([]);
    const close = `${STRIP}.querySelector('.k-tab[data-panel="timeline"] .k-tab-close')`;
    const host = `${STRIP}.querySelector('.k-tab-more')`;
    const c = (await a.ui(rectOf(close))) as Rect;
    const h = (await a.ui(rectOf(host))) as Rect;
    // the test means something: the close button lies under the (empty) button's box
    expect(c.x + c.w).toBeGreaterThan(h.x);
    a.input({ type: "mouseMove", x: centre(c)[0], y: centre(c)[1] });
    await a.waitFor(`getComputedStyle(${close}).visibility === 'visible'`, {
      label: "hover shows the last tab's close button",
    });
    expect(
      await a.ui(`(() => { const p = document.elementFromPoint(${centre(c).join(",")});
        return !!p && !!p.closest('.k-tab-close') && ${close}.contains(p); })()`),
    ).toBe(true);
    await clickOn(a, { js: close });
    await a.waitFor(`!${L}.openPanels().includes("timeline")`, { label: "its X closes it" });
    expect(await a.errors()).toEqual([]);
  });

  it("a click on a shown tab hides no other shown tab (the shown set stays)", async () => {
    const { a } = await narrowStrip(3);
    expect(await a.ui(SHOWN)).toEqual(["checks", "inspector", "output"]);
    // Timeline from the list: it joins the strip, a later tab gives way
    await a.ui(`${MORE}.focus()`);
    press(a, "Down");
    await a.waitFor(`(${FOCUSED_ROW}) === "Timeline"`);
    press(a, "Enter");
    await a.waitFor(`(${ACTIVE}) === "timeline"`);
    await a.settle();
    const before = (await a.ui(SHOWN)) as string[];
    expect(before).toContain("timeline");
    expect(before).toContain("checks");
    // a click on another shown tab: the same tabs stay, Timeline included
    const t = (await a.ui(rectOf(`${STRIP}.querySelector('.k-tab[data-panel="checks"]')`))) as Rect;
    click(a, Math.round(t.x + 12), Math.round(t.y + t.h / 2));
    await a.waitFor(`(${ACTIVE}) === "checks"`);
    await a.settle();
    expect(await a.ui(SHOWN)).toEqual(before);
    expect(await a.errors()).toEqual([]);
  });

  it("a narrow strip cuts the shown tab's title to fit beside the button; its close button stays clear", async () => {
    const { a, sash } = await narrowStrip(2);
    // narrower until only the shown tab is left and it is cut, the button still there
    const cut = `${STRIP}.querySelector('.dv-tab.dv-active-tab.k-tab-capped')`;
    await slide(a, sash, -2, async () => !!(await a.ui(`!!${cut}`)), 200);
    expect(await a.ui(`getComputedStyle(${MORE}).visibility`)).toBe("visible");
    const g = (await a.ui(`(() => {
      const c = ${cut}, m = ${MORE}.getBoundingClientRect(), x = c.querySelector('.k-tab-close').getBoundingClientRect();
      const t = c.querySelector('.k-tab-title');
      return { right: c.getBoundingClientRect().right, xr: x.right, more: m.left, cut: t.scrollWidth > t.clientWidth };
    })()`)) as { right: number; xr: number; more: number; cut: boolean };
    expect(g.right).toBeLessThanOrEqual(g.more + 0.5);
    expect(g.xr).toBeLessThanOrEqual(g.more + 0.5);
    expect(g.cut).toBe(true);
    await stripShot(a, "tab-overflow-cut.png");
    expect(await a.errors()).toEqual([]);
  });

  it("narrowing, the button wins: the shown tab drops its close button, then the button its count", async () => {
    const { a, sash } = await narrowStrip(2);
    const cell = `${STRIP}.querySelector('.dv-tab.dv-active-tab')`;
    const state = `(() => {
      const c = ${cell}, h = ${STRIP}.querySelector('.k-tab-more'), m = ${MORE};
      const x = c.querySelector('.k-tab-close');
      return { w: ${STRIP}.getBoundingClientRect().width, capped: c.classList.contains('k-tab-capped'),
        bare: getComputedStyle(x).display === 'none', compact: h.hasAttribute('data-more-compact'),
        button: getComputedStyle(m).visibility === 'visible', name: m.getAttribute('aria-label'),
        right: c.getBoundingClientRect().right, more: m.getBoundingClientRect().left,
        title: c.querySelector('.k-tab-title').getBoundingClientRect().width,
        count: getComputedStyle(m.querySelector('.k-badge-count')).display !== 'none' };
    })()`;
    interface S {
      w: number;
      capped: boolean;
      bare: boolean;
      compact: boolean;
      button: boolean;
      name: string;
      right: number;
      more: number;
      title: number;
      count: boolean;
    }
    const seen: S[] = [];
    let last = -1;
    let shot = false;
    await slide(
      a,
      sash,
      -1,
      async () => {
        const s = (await a.ui(state)) as S;
        seen.push(s);
        if (s.bare && !s.compact && !shot) {
          shot = true;
          await stripShot(a, "tab-overflow-narrow.png");
        }
        const stuck = s.w === last;
        last = s.w;
        return stuck;
      },
      400,
    );
    // all the way down, the button stays, named with the count, and clear of the shown tab
    for (const s of seen) {
      expect(s.button, `button at ${s.w}`).toBe(true);
      expect(s.name).toMatch(/^[23] more tabs$/);
      expect(s.right, `tab clear of the button at ${s.w}`).toBeLessThanOrEqual(s.more + 0.5);
      expect(s.count).toBe(!s.compact);
    }
    // the shown tab's title only ever narrows: it does not come back when the close button
    // goes, nor when the button drops its count
    for (let k = 1; k < seen.length; k++) {
      const [was, now] = [seen[k - 1] as S, seen[k] as S];
      expect(now.title, `title width from ${was.w} to ${now.w}`).toBeLessThanOrEqual(
        was.title + 0.5,
      );
    }
    // in order: cut, then no close button, then the chevron alone
    const at = (f: (s: S) => boolean) => seen.findIndex(f);
    const cut = at((s) => s.capped);
    const bare = at((s) => s.bare);
    const compact = at((s) => s.compact);
    expect(cut).toBeGreaterThanOrEqual(0);
    expect(bare).toBeGreaterThan(cut);
    expect(compact).toBeGreaterThan(bare);
    // the widths where each step comes (for the report)
    const widths = {
      closeHidesBelow: seen[bare - 1]?.w,
      closeHiddenAt: seen[bare]?.w,
      countDropsBelow: seen[compact - 1]?.w,
      countDroppedAt: seen[compact]?.w,
      narrowest: seen.at(-1)?.w,
    };
    console.log(`tab strip widths: ${JSON.stringify(widths)}`);
    if (shots) writeFileSync(join(shots, "tab-overflow-widths.json"), JSON.stringify(widths));
    expect(await a.errors()).toEqual([]);
  });

  it("with no room for the shown tab's X, the list holds the shown tab first, checked, with its X; the count stays the hidden ones", async () => {
    const { a, sash } = await narrowStrip(2);
    const TITLES: Record<string, string> = {
      checks: "Live Checks",
      inspector: "Inspector",
      output: "Output",
      timeline: "Timeline",
    };
    const LISTED = `[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((b) => [b.textContent, b.getAttribute('aria-checked')])`;
    const BARE = `${STRIP}.querySelector('.dv-tab.dv-active-tab').classList.contains('k-tab-bare')`;
    const COMPACT = `${STRIP}.querySelector('.k-tab-more').hasAttribute('data-more-compact')`;
    const openList = async () => {
      await clickOn(a, { js: MORE });
      await a.waitFor(`!!${MENU}`);
    };
    const closeList = async () => {
      press(a, "Escape");
      await a.waitFor(`!${MENU}`);
    };
    /** the list now: the shown tab first and checked, then the hidden tabs, none checked */
    const expectShownListed = async () => {
      const hidden = ((await a.ui(HIDDEN)) as string[]).map((id) => TITLES[id]);
      expect(await a.ui(LISTED)).toEqual([
        ["Live Checks", "true"],
        ...hidden.map((t) => [t, "false"]),
      ]);
      // the button counts and names the hidden tabs only
      expect(await a.ui(`${MORE}.getAttribute('aria-label')`)).toBe(`${hidden.length} more tabs`);
    };

    // the X still fits: the list holds only the hidden tabs, no check
    expect(await a.ui(BARE)).toBe(false);
    await openList();
    expect(await a.ui(LISTED)).toEqual([
      ["Output", null],
      ["Timeline", null],
    ]);
    await closeList();

    // bare: the shown tab's X is gone, so it is in the list
    let at = await slide(a, sash, -1, async () => (await a.ui(BARE)) as boolean, 400);
    expect(await a.ui(COMPACT)).toBe(false);
    await openList();
    await expectShownListed();
    await closeList();

    // the chevron alone: still there
    at = await slide(a, at, -1, async () => (await a.ui(COMPACT)) as boolean, 400);
    expect(await a.ui(BARE)).toBe(true);
    await openList();
    await expectShownListed();
    await closeList();

    // wide enough for the X again: the shown tab leaves the list
    at = await slide(a, at, 1, async () => !(await a.ui(BARE)), 400);
    await openList();
    expect(((await a.ui(LISTED)) as [string, string | null][]).map((r) => r[0])).not.toContain(
      "Live Checks",
    );
    await closeList();

    // bare again: picking the shown tab's row keeps it shown; its X closes it
    at = await slide(a, at, -1, async () => (await a.ui(BARE)) as boolean, 400);
    await openList();
    const row = `[...document.querySelectorAll('[role=menu] [role^=menuitem]')].find((b) => b.textContent === 'Live Checks')`;
    await clickOn(a, { js: row });
    await a.waitFor(`!${MENU}`);
    expect(await a.ui(ACTIVE)).toBe("checks");
    await openList();
    /** each row's label: its left edge, and whether the row is still a choice (aria-checked) */
    const LABELS = `[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((b) =>
      [b.textContent, Math.round(b.querySelector('.k-menu-label').getBoundingClientRect().left), b.hasAttribute('aria-checked')])`;
    const before = (await a.ui(LABELS)) as [string, number, boolean][];
    const x = `[...document.querySelectorAll('[role=menu] .k-menu-remove')].find((b) => b.getAttribute('aria-label') === 'Close Live Checks')`;
    await clickOn(a, { js: x });
    await a.waitFor(`!${L}.openPanels().includes("checks")`, { label: "X closes Live Checks" });
    // the list stays open, every row still a choice, whatever the new shown tab's room: no label
    // moves (a check lies in the row's leading padding, never in front of its label)
    expect(await a.ui(`!!${MENU}`)).toBe(true);
    const after = (await a.ui(LABELS)) as [string, number, boolean][];
    expect(after.every((r) => r[2])).toBe(true);
    expect(after.map((r) => r[1])).toEqual(before.slice(0, after.length).map((r) => r[1]));
    expect(await a.errors()).toEqual([]);
  });

  it("at the group's narrowest the button is there: named, Tab reaches it, the list opens; nothing scrolls", async () => {
    const { a, sash } = await narrowStrip(2);
    let last = -1;
    await slide(a, sash, -10, async () => {
      const w = ((await a.ui(rectOf(STRIP))) as Rect).w;
      const stuck = w === last;
      last = w;
      return stuck;
    });
    expect(await a.ui(SHOWN)).toEqual(["checks"]);
    const cell = `${STRIP}.querySelector('.dv-tab.dv-active-tab')`;
    const geo = (await a.ui(`(() => {
      const c = ${cell}.getBoundingClientRect(), m = ${MORE}.getBoundingClientRect();
      const s = ${STRIP}.getBoundingClientRect();
      const list = ${STRIP}.querySelector('.dv-tabs-container');
      const title = ${cell}.querySelector('.k-tab-title');
      return { left: c.left, right: c.right, more: [m.left, m.right], strip: [s.left, s.right],
        scroll: list.scrollWidth - list.clientWidth, cut: title.scrollWidth > title.clientWidth,
        ellipsis: getComputedStyle(title).textOverflow };
    })()`)) as {
      left: number;
      right: number;
      more: number[];
      strip: number[];
      scroll: number;
      cut: boolean;
      ellipsis: string;
    };
    expect(await a.ui(`getComputedStyle(${MORE}).visibility`)).toBe("visible");
    expect(await a.ui(`${MORE}.getAttribute('aria-label')`)).toBe("3 more tabs");
    expect(geo.left).toBeGreaterThanOrEqual(geo.strip[0] ?? 0);
    expect(geo.right).toBeLessThanOrEqual((geo.more[0] ?? 0) + 0.5);
    expect(geo.more[1]).toBeLessThanOrEqual((geo.strip[1] ?? 0) + 0.5);
    expect(geo.scroll).toBe(0);
    expect(geo.cut).toBe(true);
    expect(geo.ellipsis).toBe("ellipsis");
    // the shown tab's close button made way; Delete on the tab still closes it (below)
    expect(await a.ui(`getComputedStyle(${cell}.querySelector('.k-tab-close')).display`)).toBe(
      "none",
    );
    await stripShot(a, "tab-overflow-narrowest.png");
    // keyboard: from the shown tab, Tab reaches the button; Down opens the list of the rest. The
    // pointer leaves the divider first: the list may reach down to where it is, and a row under
    // the pointer takes the keyboard focus
    a.input({ type: "mouseMove", x: 2, y: 2 });
    // input-read: the move only takes the pointer away; this sets the focus and reads nothing
    await a.ui(`${cell}.focus()`);
    press(a, "Tab");
    await a.waitFor(`document.activeElement === ${MORE}`, { label: "Tab reaches the button" });
    press(a, "Down");
    // its X made way, so the shown tab is listed first (checked), then the hidden ones; the
    // keyboard starts on the first hidden one (the shown tab is shown already)
    await a.waitFor(`(${FOCUSED_ROW}) === "Inspector"`, { label: "the list opens" });
    expect(await a.ui(ROWS)).toEqual(["Live Checks", "Inspector", "Output", "Timeline"]);
    press(a, "Escape");
    await a.waitFor(`document.activeElement === ${MORE}`, { label: "Escape returns focus" });
    // closing the shown tab stays on the keyboard
    await a.ui(`${cell}.focus()`);
    press(a, "Delete");
    await a.waitFor(`!${L}.openPanels().includes("checks")`, { label: "Delete closes it" });
    expect(await a.errors()).toEqual([]);
  });

  it("shows whole tabs only, the shown tab always, and a button that counts exactly the hidden ones", async () => {
    const { a } = await narrowStrip(2);
    expect(await a.ui(SHOWN)).toEqual(["checks", "inspector"]);
    expect(await a.ui(HIDDEN)).toEqual(["output", "timeline"]);
    // Dockview's own overflow list is gone
    expect(await a.ui(`!!document.querySelector('.dv-tabs-overflow-dropdown-root')`)).toBe(false);
    // the button: its badge counts only the hidden tabs; its name says so
    expect(await a.ui(`${MORE}.getAttribute('aria-label')`)).toBe("2 more tabs");
    expect(await a.ui(`${MORE}.querySelector('.k-badge-count').textContent`)).toBe("2");
    expect(await a.ui(`${MORE}.getAttribute('aria-haspopup')`)).toBe("menu");
    expect(await a.ui(`getComputedStyle(${MORE}).visibility`)).toBe("visible");
    // every shown tab is whole: inside the strip and clear of the button; nothing scrolls
    const geo = (await a.ui(`(() => {
      const s = ${STRIP}.getBoundingClientRect(), m = ${MORE}.getBoundingClientRect();
      const cells = ${CELLS}.filter((c) => !c.classList.contains('k-tab-out')).map((c) => c.getBoundingClientRect());
      const list = ${STRIP}.querySelector('.dv-tabs-container');
      return { s: [s.left, s.right], m: [m.left, m.right], cells: cells.map((r) => [r.left, r.right]),
        scroll: list.scrollWidth - list.clientWidth };
    })()`)) as { s: number[]; m: number[]; cells: number[][]; scroll: number };
    for (const [l = 0, r = 0] of geo.cells) {
      expect(l).toBeGreaterThanOrEqual(geo.s[0] ?? 0);
      expect(r).toBeLessThanOrEqual((geo.m[0] ?? 0) + 0.5);
    }
    expect(geo.scroll).toBe(0);
    // the button sits at the strip's end, in from its edge
    expect(geo.m[1]).toBeLessThan(geo.s[1] ?? 0);
    expect((geo.s[1] ?? 0) - (geo.m[1] ?? 0)).toBeLessThanOrEqual(8);

    // showing a hidden tab keeps it in the strip; the count stays honest
    await a.ui(`${L}.showPanel("timeline")`);
    await a.settle();
    expect(await a.ui(ACTIVE)).toBe("timeline");
    expect(await a.ui(SHOWN)).toContain("timeline");
    const hidden = (await a.ui(HIDDEN)) as string[];
    expect(hidden).not.toContain("timeline");
    expect(await a.ui(`${MORE}.getAttribute('aria-label')`)).toBe(`${hidden.length} more tabs`);
    expect(await a.errors()).toEqual([]);
  });

  it("keyboard: Tab reaches the button, Down opens the list under it, arrows move, Enter shows the tab; Escape returns focus", async () => {
    const { a } = await narrowStrip(2);
    // the strip's tab stop is the shown tab; Left/Right skip the hidden tabs
    await a.ui(`${STRIP}.querySelector('.dv-tab.dv-active-tab').focus()`);
    expect(await a.ui(FOCUSED_TAB)).toBe("checks");
    press(a, "Right");
    await a.waitFor(`(${FOCUSED_TAB}) === "inspector"`);
    press(a, "Right");
    await a.settle();
    expect(await a.ui(FOCUSED_TAB), "Right stops at the last shown tab").toBe("inspector");
    press(a, "End");
    await a.settle();
    expect(await a.ui(FOCUSED_TAB)).toBe("inspector");
    // Tab goes on from the strip to the button
    press(a, "Tab");
    await a.waitFor(`document.activeElement === ${MORE}`, { label: "Tab reaches the button" });
    expect(await a.ui(`document.activeElement.matches(':focus-visible')`)).toBe(true);
    // its ring is drawn inside its edge, clear of the strip's clipping at the group's corner
    expect(await a.ui(`getComputedStyle(${MORE}).outlineOffset`)).toMatch(/^-/);
    await stripShot(a, "tab-overflow-focus.png");

    press(a, "Down");
    await a.waitFor(`(${FOCUSED_ROW}) === "Output"`, { label: "Down opens; first row focused" });
    expect(await a.ui(ROWS)).toEqual(["Output", "Timeline"]);
    expect(await a.ui(`${MORE}.getAttribute('aria-expanded')`)).toBe("true");
    expect(await a.ui(`${MENU}.getAttribute('aria-label')`)).toBe("More Tabs");
    // under the button: right edges lined up, top at the strip's bottom edge (never over it)
    const m = (await a.ui(rectOf(MORE))) as Rect;
    const s = (await a.ui(rectOf(STRIP))) as Rect;
    const list = (await a.ui(rectOf(MENU))) as Rect;
    expect(Math.abs(list.x + list.w - (m.x + m.w))).toBeLessThanOrEqual(1);
    expect(Math.abs(list.y - (s.y + s.h))).toBeLessThanOrEqual(1);

    press(a, "Down");
    await a.waitFor(`(${FOCUSED_ROW}) === "Timeline"`);
    press(a, "Up");
    await a.waitFor(`(${FOCUSED_ROW}) === "Output"`);
    press(a, "Escape");
    await a.waitFor(`!${MENU}`);
    await a.waitFor(`document.activeElement === ${MORE}`, { label: "Escape returns focus" });
    expect(await a.ui(`${MORE}.getAttribute('aria-expanded')`)).toBe("false");

    // Enter opens too; Enter on a row shows that tab and the keyboard lands on it
    press(a, "Enter");
    await a.waitFor(`(${FOCUSED_ROW}) === "Output"`);
    press(a, "Down");
    await a.waitFor(`(${FOCUSED_ROW}) === "Timeline"`);
    press(a, "Enter");
    await a.waitFor(`!${MENU}`);
    await a.waitFor(`(${ACTIVE}) === "timeline"`);
    await a.waitFor(`(${FOCUSED_TAB}) === "timeline"`, { label: "focus on the shown tab" });
    expect(await a.ui(SHOWN)).toContain("timeline");
    expect(await a.errors()).toEqual([]);
  });

  it("mouse: the list opens at the same fixed place wherever the button is clicked; a name shows its tab", async () => {
    const { a } = await narrowStrip(2);
    const m = (await a.ui(rectOf(MORE))) as Rect;
    const places: Rect[] = [];
    for (const [dx, dy] of [
      [2, 2],
      [m.w - 3, m.h - 3],
    ] as const) {
      click(a, Math.round(m.x + dx), Math.round(m.y + dy));
      await a.waitFor(`!!${MENU} && ${MENU}.style.visibility !== 'hidden'`);
      await a.waitFor(ANIMATIONS_DONE);
      places.push((await a.ui(rectOf(MENU))) as Rect);
      // a click on the button again closes it (and does not open it again)
      click(a, Math.round(m.x + dx), Math.round(m.y + dy));
      await a.settle();
      expect(await a.ui(`!${MENU}`), "second click closes").toBe(true);
    }
    expect(places[0]).toEqual(places[1]);
    // the mouse does not take the keyboard focus (Space plays after a click)
    expect(await a.ui(`document.activeElement === ${MORE}`)).toBe(false);

    await clickOn(a, { js: MORE });
    await a.waitFor(`!!${MENU}`);
    const row = (await a.ui(
      rectOf(
        "[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((b) => b.textContent === 'Output')",
      ),
    )) as Rect;
    // click the name, well left of the X
    click(a, Math.round(row.x + 20), Math.round(row.y + row.h / 2));
    await a.waitFor(`!${MENU}`);
    await a.waitFor(`(${ACTIVE}) === "output"`);
    expect(await a.ui(SHOWN)).toContain("output");
    expect(await a.ui(`${L}.openPanels().includes("output")`)).toBe(true);
    expect(await a.errors()).toEqual([]);
  });

  it("the X closes that hidden tab and the list stays; Delete closes the focused row; the last one closes the list", async () => {
    const { a } = await narrowStrip(2);
    const m = (await a.ui(rectOf(MORE))) as Rect;
    await clickOn(a, { js: MORE });
    await a.waitFor(`!!${MENU}`);
    // the X: labelled, no Tab stop, not read (the row reads once, as the tab's name), no tooltip
    const x = `[...document.querySelectorAll('[role=menu] .k-menu-remove')].find((b) => b.getAttribute('aria-label') === 'Close Output')`;
    expect(await a.ui(`${x}.tabIndex`)).toBe(-1);
    expect(await a.ui(`${x}.getAttribute('aria-hidden')`)).toBe("true");
    const xr = (await a.ui(rectOf(x))) as Rect;
    expect(xr.w).toBeGreaterThanOrEqual(24);
    expect(xr.h).toBeGreaterThanOrEqual(24);
    // no tooltip: nothing wraps it in one, and it has no hover title
    expect(await a.ui(`!!${x}.closest('.k-tip-anchor') || ${x}.hasAttribute('title')`)).toBe(false);
    await clickOn(a, { js: x });
    await a.waitFor(`!${L}.openPanels().includes("output")`, { label: "X closes Output" });
    expect(await a.ui(ROWS)).toEqual(["Timeline"]);
    expect(await a.ui(`${MORE}.getAttribute('aria-label')`)).toBe("1 more tab");
    // the keyboard stays in the list, on the row now in that place
    expect(await a.ui(FOCUSED_ROW)).toBe("Timeline");
    expect(await a.ui(`${L}.openPanels().includes("timeline")`)).toBe(true);

    // Delete on the focused row closes it; with nothing hidden left the list closes
    press(a, "Delete");
    await a.waitFor(`!${L}.openPanels().includes("timeline")`, { label: "Delete closes Timeline" });
    await a.waitFor(`!${MENU}`);
    expect(await a.ui(HIDDEN)).toEqual([]);
    expect(await a.ui(`getComputedStyle(${MORE}).visibility`)).toBe("hidden");
    expect(await a.ui(`${L}.openPanels().includes("checks")`)).toBe(true);
    expect(await a.errors()).toEqual([]);
  });

  it("keyboard Delete (or Backspace) keeps the keyboard in the list and lands on the shown tab when the list empties", async () => {
    const { a } = await narrowStrip(2);
    await a.ui(`${MORE}.focus()`);
    press(a, "Down");
    await a.waitFor(`(${FOCUSED_ROW}) === "Output"`);
    press(a, "Delete");
    await a.waitFor(`!${L}.openPanels().includes("output")`);
    await a.waitFor(`(${FOCUSED_ROW}) === "Timeline"`, { label: "next row focused" });
    press(a, "Backspace");
    await a.waitFor(`!${MENU}`);
    await a.waitFor(`(${FOCUSED_TAB}) === "checks"`, { label: "focus to the shown tab" });
    expect(await a.errors()).toEqual([]);
  });

  it("the keyboard on the button goes to the shown tab when the strip widens and nothing is hidden", async () => {
    const { a } = await narrowStrip(2);
    await a.ui(`${MORE}.focus()`);
    expect(await a.ui(`document.activeElement === ${MORE}`)).toBe(true);
    // a wider window, with no pointer press that would move the keyboard
    await a.resize(2500, 900);
    await a.waitFor(`(${HIDDEN}).length === 0`, { label: "every tab shown" });
    expect(await a.ui(`getComputedStyle(${MORE}).visibility`)).toBe("hidden");
    await a.waitFor(`(${FOCUSED_TAB}) === "checks"`, { label: "focus to the shown tab" });
    expect(await a.errors()).toEqual([]);
  });

  it("nothing moves: narrowing never shifts a shown tab, the button follows the strip's end, opening the list moves nothing", async () => {
    const { a, sash } = await narrowStrip(3);
    const read = () =>
      a.ui(`(() => {
        const cells = Object.fromEntries(${CELLS}.filter((c) => !c.classList.contains('k-tab-out'))
          .map((c) => { const r = c.getBoundingClientRect(); return [c.querySelector('.k-tab').dataset.panel, [r.left, r.top, r.width, r.height]]; }));
        const s = ${STRIP}.getBoundingClientRect(), m = ${MORE}.getBoundingClientRect();
        return { cells, end: s.right - m.right, top: m.top - s.top, mw: m.width, sh: s.height };
      })()`) as Promise<{
        cells: Record<string, number[]>;
        end: number;
        top: number;
        mw: number;
        sh: number;
      }>;
    const first = await read();
    let [x] = sash;
    const y = sash[1];
    // raw-click: the press on the divider, then slides it
    a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    for (let i = 0; i < 12; i++) {
      x -= 6;
      a.input({ type: "mouseMove", x, y });
      await a.settle();
      const now = await read();
      for (const [id, r] of Object.entries(now.cells)) {
        expect(r, `${id} at step ${i}`).toEqual(first.cells[id]);
      }
      expect(now.cells.checks, "the shown tab stays").toBeDefined();
      expect(now.end).toBeCloseTo(first.end, 1);
      expect(now.top).toBeCloseTo(first.top, 1);
      expect(now.mw).toBe(first.mw);
      expect(now.sh).toBe(first.sh);
    }
    a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    await a.settle();
    const before = await read();
    const page = await a.ui(rectOf("document.querySelector('[data-dock]')"));
    const m = (await a.ui(rectOf(MORE))) as Rect;
    await clickOn(a, { js: MORE });
    await a.waitFor(`!!${MENU}`);
    await a.waitFor(ANIMATIONS_DONE);
    expect(await read()).toEqual(before);
    expect(await a.ui(rectOf("document.querySelector('[data-dock]')"))).toEqual(page);
    await stripShot(a, "tab-overflow-open.png");
    expect(await a.errors()).toEqual([]);
  });
});

/** The layout's announcement (the drag layer's live region). */
const SAID = `document.querySelector('.k-drag-layer [role=status]')?.textContent ?? ''`;
const SAVED = `window.kinetic.state.get().then((s) => JSON.stringify(s.layout) === JSON.stringify(${L}.serialize()))`;
const moveTab = (a: AppHarness, dir: "left" | "right") =>
  press(a, dir === "left" ? "PageUp" : "PageDown", ["control", "shift"]);

describe("Move tab left / right: Ctrl+Shift+Page Up / Page Down (#87)", () => {
  it("move the focused group's shown tab one place: the order, the announcement, the saved layout; nothing jumps; nothing at the ends", async () => {
    const a = await stacked();
    // the keyboard in Live Checks' panel (showPanel put it there), not on a tab
    expect(await a.ui(FOCUSED_TAB)).toBeNull();
    const strip = await a.ui(STRIP_NOW("checks"));
    // at the start: Left does nothing
    moveTab(a, "left");
    await a.settle();
    expect(await a.ui(ORDER)).toEqual(["checks", "inspector", "output", "timeline"]);
    expect(await a.ui(STRIP_NOW("checks"))).toBe(strip);
    const steps: [string[], string][] = [
      [["inspector", "checks", "output", "timeline"], "Live Checks is now after Inspector"],
      [["inspector", "output", "checks", "timeline"], "Live Checks is now after Output"],
      [["inspector", "output", "timeline", "checks"], "Live Checks is now after Timeline"],
    ];
    for (const [order, said] of steps) {
      await a.ui(RECORD_STRIP("checks"));
      moveTab(a, "right");
      await a.waitFor(`JSON.stringify(${ORDER}) === ${JSON.stringify(JSON.stringify(order))}`, {
        label: `order ${order.join(",")}`,
      });
      await a.waitFor(`(${SAID}) === ${JSON.stringify(said)}`, { label: said });
      await a.waitFor(SAVED, { label: "layout saved" });
      await a.settle();
      // no tab drawn away from its new place and then moving to it
      const now = (await a.ui(STRIP_NOW("checks"))) as string;
      const frames = (await a.ui(STRIP_FRAMES)) as string[];
      expect(shiftedFrames(frames, now), `no shift: ${said}`).toEqual([]);
      // still the shown tab; the keyboard stays where it was (in the panel, not on a tab)
      expect(await a.ui(ACTIVE)).toBe("checks");
      expect(await a.ui(FOCUSED_TAB)).toBeNull();
    }
    // at the end: Right does nothing
    const end = await a.ui(STRIP_NOW("checks"));
    moveTab(a, "right");
    await a.settle();
    expect(await a.ui(STRIP_NOW("checks"))).toBe(end);
    // and back left, one place
    moveTab(a, "left");
    await a.waitFor(`(${SAID}) === "Live Checks is now after Output"`, { label: "back left" });
    expect(await a.ui(ORDER)).toEqual(["inspector", "output", "checks", "timeline"]);
    expect(await a.errors()).toEqual([]);
  });

  it("with the keyboard on the shown tab, it stays on the moved tab", async () => {
    const a = await stacked();
    await a.ui(`${STRIP}.querySelector('.dv-tab.dv-active-tab').focus()`);
    expect(await a.ui(FOCUSED_TAB)).toBe("checks");
    moveTab(a, "right");
    await a.waitFor(`(${SAID}) === "Live Checks is now after Inspector"`, { label: "moved" });
    await a.settle();
    expect(await a.ui(ORDER)).toEqual(["inspector", "checks", "output", "timeline"]);
    expect(await a.ui(FOCUSED_TAB)).toBe("checks");
    // and again, from the tab
    moveTab(a, "left");
    await a.waitFor(`(${SAID}) === "Live Checks is now the first tab"`, { label: "back" });
    await a.settle();
    expect(await a.ui(FOCUSED_TAB)).toBe("checks");
    expect(await a.errors()).toEqual([]);
  });

  it("off behind a modal dialog (a question), but listed in Ctrl+K and run once the palette closes", async () => {
    const a = await stacked();
    const order = ["checks", "inspector", "output", "timeline"];
    // a question open: a modal over the dock, which the keys must not reach behind
    await a.ui("void window.__kineticTest.confirm({ title: 'Discard?', action: 'Discard' }); true");
    await a.waitFor("!!document.querySelector('dialog:modal')", { label: "the question open" });
    expect(await a.ui(`${L}.canMoveShownTab(1)`)).toBe(false);
    moveTab(a, "right");
    await a.settle();
    expect(await a.ui(ORDER)).toEqual(order);
    press(a, "Escape");
    await a.waitFor("!document.querySelector('dialog:modal')", { label: "the question closed" });
    await a.settle();
    expect(await a.ui(ORDER)).toEqual(order);
    // the palette lists it (it runs its command as it closes) and the move happens after
    press(a, "K", ["control"]);
    await a.waitFor("!!document.querySelector('[data-palette]')", { label: "palette open" });
    expect(await a.ui(`${L}.canMoveShownTab(1)`)).toBe(true);
    const titles = `[...document.querySelectorAll('[data-palette] .k-menu-row-name')].map((t) => t.textContent)`;
    await a.ui(
      `(() => { const f = document.querySelector('[data-palette] input');
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        set.call(f, 'move tab right'); f.dispatchEvent(new Event('input', { bubbles: true })); })()`,
    );
    await a.waitFor(`${titles}[0] === "Move Tab Right"`, { label: "Move Tab Right listed first" });
    press(a, "Enter");
    await a.waitFor(`(${SAID}) === "Live Checks is now after Inspector"`, { label: "moved" });
    expect(await a.ui(ORDER)).toEqual(["inspector", "checks", "output", "timeline"]);
    expect(await a.errors()).toEqual([]);
  });

  it("in a strip with hidden tabs, the moved tab stays shown and the shown set stays", async () => {
    const { a } = await narrowStrip(2);
    expect(await a.ui(SHOWN)).toEqual(["checks", "inspector"]);
    const name = await a.ui(`${MORE}.getAttribute('aria-label')`);
    // past Inspector, then past the hidden Output and Timeline
    const orders = [
      ["inspector", "checks", "output", "timeline"],
      ["inspector", "output", "checks", "timeline"],
      ["inspector", "output", "timeline", "checks"],
    ];
    for (const order of orders) {
      moveTab(a, "right");
      await a.waitFor(`JSON.stringify(${ORDER}) === ${JSON.stringify(JSON.stringify(order))}`, {
        label: `order ${order.join(",")}`,
      });
      await a.settle();
      expect(await a.ui(ACTIVE)).toBe("checks");
      expect(((await a.ui(SHOWN)) as string[]).sort()).toEqual(["checks", "inspector"]);
      expect(await a.ui(`${MORE}.getAttribute('aria-label')`)).toBe(name);
    }
    expect(await a.errors()).toEqual([]);
  });
});

/** The drop chip's drawn box (its `data-rect`), or null while it has none. */
const CHIP = `(() => { const e = document.querySelector('.k-drag-chip[data-rect]'); if (!e) return null;
  const [x, y, w, h] = e.dataset.rect.split(',').map(Number); return { x, y, w, h }; })()`;
const tabAt = (id: string) =>
  `(() => { const r = document.querySelector('[data-dock] .k-tab[data-panel="${id}"]').getBoundingClientRect();
     return [Math.round(r.left + Math.min(r.width / 2, 24)), Math.round(r.top + r.height / 2)]; })()`;

describe("a drop into a narrow strip past its last shown tab (#93)", () => {
  /** The strip, its More button and its last shown tab, as drawn now. */
  async function geometry(a: AppHarness) {
    return {
      strip: (await a.ui(rectOf(STRIP))) as Rect,
      more: (await a.ui(rectOf(MORE))) as Rect,
      last: (await a.ui(
        rectOf(`${CELLS}.filter((c) => !c.classList.contains('k-tab-out')).at(-1)`),
      )) as Rect,
    };
  }
  /** The chip starts after the last shown tab: inside the strip, no further right than the More button (the fit fills to it, within its 0.5px slack). */
  function expectChipPlaced(chip: Rect | null, g: Awaited<ReturnType<typeof geometry>>) {
    expect(chip, "the chip is drawn").not.toBeNull();
    const c = chip as Rect;
    expect(c.x, "the chip starts in the strip").toBeGreaterThanOrEqual(g.strip.x - 0.5);
    expect(c.x, "the chip starts no further right than the More button").toBeLessThanOrEqual(
      g.more.x + 0.5,
    );
    expect(Math.abs(c.x - (g.last.x + g.last.w)), "after the last shown tab").toBeLessThanOrEqual(
      1,
    );
    expect(c.y).toBeCloseTo(g.strip.y, 0);
  }
  /** Picks up panel `id`'s tab and moves to `to` in small steps; resolves once a chip is drawn. */
  async function dragTo(a: AppHarness, id: string, to: [number, number]) {
    const from = (await a.ui(tabAt(id))) as [number, number];
    // raw-click: the press on a tab's grab point, then a drag
    a.input({ type: "mouseDown", x: from[0], y: from[1], button: "left", clickCount: 1 });
    const n = 8;
    for (let i = 1; i <= n; i++) {
      a.input({
        type: "mouseMove",
        x: Math.round(from[0] + ((to[0] - from[0]) * i) / n),
        y: Math.round(from[1] + ((to[1] - from[1]) * i) / n),
      });
    }
    await a.settle();
    await a.waitFor(`!!(${CHIP})`, { label: "chip drawn" });
  }
  const order = (a: AppHarness) => a.ui(ORDER) as Promise<string[]>;

  it("another group's tab dropped over the More button: the chip after the last shown tab; it lands last", async () => {
    const { a } = await narrowStrip(2);
    const g = await geometry(a);
    const to: [number, number] = [Math.round(g.more.x + 2), Math.round(g.strip.y + g.strip.h / 2)];
    await dragTo(a, "preview", to);
    expectChipPlaced((await a.ui(CHIP)) as Rect | null, g);
    const pending = (await a.ui(`${L}.pendingDrop()`)) as { drop: { k: string; index: number } };
    expect(pending.drop).toMatchObject({ k: "tab", index: 4 });
    a.input({ type: "mouseUp", x: to[0], y: to[1], button: "left", clickCount: 1 });
    await a.waitFor(`${ORDER}.includes("preview")`, { label: "landed" });
    expect(await order(a)).toEqual(["checks", "inspector", "output", "timeline", "preview"]);
    expect(await a.errors()).toEqual([]);
  });

  it("the strip's own shown tab dragged past the last shown tab: the chip after it; it lands at the end", async () => {
    const { a } = await narrowStrip(2);
    const g = await geometry(a);
    const to: [number, number] = [Math.round(g.more.x + 2), Math.round(g.strip.y + g.strip.h / 2)];
    await dragTo(a, "checks", to);
    expectChipPlaced((await a.ui(CHIP)) as Rect | null, g);
    const pending = (await a.ui(`${L}.pendingDrop()`)) as { drop: { k: string; index: number } };
    expect(pending.drop).toMatchObject({ k: "tab", index: 3 });
    a.input({ type: "mouseUp", x: to[0], y: to[1], button: "left", clickCount: 1 });
    await a.waitFor(`${ORDER}.at(-1) === "checks"`, { label: "landed" });
    expect(await order(a)).toEqual(["inspector", "output", "timeline", "checks"]);
    expect(await a.errors()).toEqual([]);
  });

  it("the Move chooser's preview of “After Inspector” (before the hidden tabs) draws the chip after the last shown tab", async () => {
    const { a } = await narrowStrip(2);
    const g = await geometry(a);
    await a.ui(`${L}.openMoveChooser("preview")`);
    await a.waitFor("!!document.querySelector('[role=menu]')", { label: "move chooser open" });
    const pick = (label: string) =>
      a.ui(`(() => { const b = [...document.querySelectorAll('[role=menu] [role=menuitem]')]
        .find((b) => b.firstChild.textContent === ${JSON.stringify(label)}); if (!b) return null;
        const r = b.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`) as Promise<
        [number, number] | null
      >;
    const step = await a.ui(
      `[...document.querySelectorAll('[role=menu] [role=menuitem]')].map((b) => b.firstChild.textContent).find((t) => t.startsWith('Tab with') && t.includes('Live Checks'))`,
    );
    expect(step, "a Tab with Live Checks… entry").toBeTruthy();
    await a.ui(
      `[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((b) => b.firstChild.textContent === ${JSON.stringify(step)}).click()`,
    );
    await a.waitFor(
      `[...document.querySelectorAll('[role=menu] [role=menuitem]')].some((b) => b.firstChild.textContent === 'After Inspector')`,
      { label: "step two open" },
    );
    const item = (await pick("After Inspector")) as [number, number];
    a.input({ type: "mouseMove", x: item[0], y: item[1] });
    await a.waitFor(`!!(${CHIP})`, { label: "chip previewed" });
    expectChipPlaced((await a.ui(CHIP)) as Rect | null, g);
    press(a, "Escape");
    await a.settle();
    expect(await a.errors()).toEqual([]);
  });
});

describe("a group's only tab in a narrow column (v0.7.2 regression)", () => {
  const STRIP_OF = `document.querySelector('[data-dock] .k-tab[data-panel="inspector"]').closest('.dv-tabs-and-actions-container')`;
  const GROUP = `document.querySelector('[data-dock] .k-tab[data-panel="inspector"]').closest('.dv-groupview')`;
  /** the Inspector's strip: its title and X shown, nothing kept for a button that never shows */
  const STATE = `(() => {
    const s = ${STRIP_OF}, c = s.querySelector('.dv-tab'), m = s.querySelector('.k-tab-more');
    return { group: Math.round(${GROUP}.getBoundingClientRect().width),
      title: c.querySelector('.k-tab-title').getBoundingClientRect().width,
      x: getComputedStyle(c.querySelector('.k-tab-close')).display,
      bare: c.classList.contains('k-tab-bare'), aside: m.classList.contains('k-tab-more--aside'),
      right: c.getBoundingClientRect().right, end: s.getBoundingClientRect().right };
  })()`;
  type S = {
    group: number;
    title: number;
    x: string;
    bare: boolean;
    aside: boolean;
    right: number;
    end: number;
  };
  const expectWhole = (s: S) => {
    const at = `at ${s.group}px`;
    expect(s.title, `title ${at}`).toBeGreaterThan(0);
    expect(s.x, `X ${at}`).not.toBe("none");
    expect(s.bare, at).toBe(false);
    expect(s.aside, `no room kept for the button ${at}`).toBe(true);
    expect(s.right, `inside the strip ${at}`).toBeLessThanOrEqual(s.end + 0.5);
  };
  /** Drags the Inspector's left divider until its group is `w` px wide (2 px). */
  const resize = async (a: AppHarness, w: number) => {
    const g = (await a.ui(rectOf(GROUP))) as Rect;
    let x = Math.round(g.x - 2);
    const y = Math.round(g.y + 200);
    // raw-click: the press on the divider, then resizes the group
    a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    for (let i = 0; i < 400; i++) {
      const now = ((await a.ui(rectOf(GROUP))) as Rect).w;
      if (Math.abs(now - w) <= 2) break;
      x += now > w ? 2 : -2;
      a.input({ type: "mouseMove", x, y });
      await a.settle();
    }
    a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    await a.settle();
  };

  it("keeps its title and X at 150px, at 60px and back at 150px; and after a relaunch at 60px", async () => {
    const dir = newProfileDir();
    try {
      const a = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800], userDataDir: dir });
      apps.push(a);
      await a.waitFor(READY);
      await a.settle();
      for (const w of [150, 60, 150, 60]) {
        await resize(a, w);
        expectWhole((await a.ui(STATE)) as S);
      }
      // saved narrow (the dock saves a moment after a layout change), then launched again
      const saved = (await a.ui(`${STATE}.group`)) as number;
      await a.waitFor(
        `window.kinetic.state.get().then((s) => JSON.stringify(s.layout ?? null) === JSON.stringify(${L}.serialize()))`,
      );
      apps.splice(apps.indexOf(a), 1);
      await a.quit();
      const b = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800], userDataDir: dir });
      apps.push(b);
      await b.waitFor(READY);
      await b.settle();
      const s = (await b.ui(STATE)) as S;
      expect(Math.abs(s.group - saved)).toBeLessThanOrEqual(2);
      expectWhole(s);
      expect(await b.errors()).toEqual([]);
    } finally {
      // the app goes before its profile folder does
      for (const x of apps.splice(0)) await x.quit("cleanup");
      removeTestDir(dir);
    }
  });
});

// The dock's dividers: evening, minimum sizes, and Dockview's own motion.
import { describe, expect, it } from "vitest";
import { type AppHarness, EXAMPLE_PROJECT, launchApp, needsFullSize } from "./app-harness.js";
import {
  apps,
  DROP,
  GROUP_OF,
  groupRect,
  L,
  LAST_TAB,
  launchDock,
  off,
  READY,
  type Rect,
  SIZES,
  settledRect,
} from "./layout-app.js";

const until = (a: AppHarness, js: string) => a.waitFor(js);
function dblclick(a: AppHarness, x: number, y: number) {
  for (const clickCount of [1, 2]) {
    // raw-click: a double click at a measured point of a divider, not at an element's centre
    a.input({ type: "mouseDown", x, y, button: "left", clickCount });
    a.input({ type: "mouseUp", x, y, button: "left", clickCount });
  }
}

describe.each(SIZES)("layout at %ix%i", (width, height) => {
  const { start } = launchDock(width, height);

  it("double-click a divider evens both sides (within 2 px)", async (ctx) => {
    const a = await start();
    await needsFullSize(a, [width, height], ctx);
    const pr = (await a.ui(groupRect("checks"))) as Rect;
    const pv = (await a.ui(groupRect("preview"))) as Rect;
    expect(Math.abs(pr.w - pv.w)).toBeGreaterThan(20);
    const insBefore = (await a.ui(groupRect("inspector"))) as Rect;
    const x = Math.round(pr.x + pr.w);
    const y = Math.round(pr.y + pr.h / 2);
    expect(await a.ui(`!!document.elementFromPoint(${x}, ${y})?.closest('.dv-sash')`)).toBe(true);
    dblclick(a, x, y);
    await until(
      a,
      `(() => { const a = ${groupRect("checks")}, b = ${groupRect("preview")}; return Math.abs(a.w - b.w) <= 2; })()`,
    );
    // the other areas keep their sizes
    const ins = (await a.ui(groupRect("inspector"))) as Rect;
    expect(Math.abs(ins.w - insBefore.w)).toBeLessThanOrEqual(1);
    const tl = (await a.ui(groupRect("timeline"))) as Rect;
    expect(tl.w).toBeGreaterThan(width - 40);
  });

  for (const which of ["first", "middle"] as const) {
    it(`double-click the ${which} divider of three columns evens its two neighbours only`, async () => {
      const a = await start();
      // columns at 15 % / 25 % / 60 % (the review's 200 / 300 / 500 case): uneven enough that a
      // divider confusing its neighbours would show
      await a.ui(`(() => { const j = ${L}.serialize(); const row = j.grid.root.data[0];
        const w = j.grid.width; [0.15, 0.25, 0.6].forEach((f, i) => { row.data[i].size = w * f; });
        ${L}.restoreOrDefault(j); })()`);
      const ids = ["checks", "preview", "inspector"];
      const before = (await Promise.all(ids.map((id) => a.ui(groupRect(id))))) as Rect[];
      const [l, r, other] = which === "first" ? [0, 1, 2] : [1, 2, 0];
      const left = before[l] as Rect;
      dblclick(a, Math.round(left.x + left.w), Math.round(left.y + left.h / 2));
      await until(
        a,
        `(() => { const a = ${groupRect(ids[l] as string)}, b = ${groupRect(ids[r] as string)}; return Math.abs(a.w - b.w) <= 2; })()`,
      );
      await a.settle();
      const after = (await a.ui(groupRect(ids[other] as string))) as Rect;
      expect(Math.abs(after.w - (before[other] as Rect).w)).toBeLessThanOrEqual(1);
    });
  }

  it("divider hit area is at least 8 px wide", async () => {
    const a = await start();
    const sizes = (await a.ui(
      `[...document.querySelectorAll('[data-dock] .dv-sash')].map(s => {
         const r = s.getBoundingClientRect();
         const across = s.closest('.dv-split-view-container').classList.contains('dv-horizontal') ? r.width : r.height;
         return across; })`,
    )) as number[];
    expect(sizes.length).toBeGreaterThanOrEqual(3);
    for (const s of sizes) expect(s).toBeGreaterThanOrEqual(8);
    // and it is centred on the gutter: 3 px either side of the middle of the Live Checks |
    // Preview gutter hits it
    const pr = (await a.ui(groupRect("checks"))) as Rect;
    const gap = (await a.ui(
      "parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--k-dock-gap'))",
    )) as number;
    const x = pr.x + pr.w + gap / 2;
    const y = Math.round(pr.y + pr.h / 2);
    for (const dx of [-3, 3]) {
      expect(await a.ui(`!!document.elementFromPoint(${x + dx}, ${y})?.closest('.dv-sash')`)).toBe(
        true,
      );
    }
  });

  /** Registers a panel with a 240 px minimum width (test hook) and shows it at its default
      place, a column on the right. */
  async function showWide(a: AppHarness) {
    await a.ui(
      "void window.__kineticTest.registerPanel({ id: 't.min', title: 'Wide', component: () => null, defaultPlacement: 'right', minSize: { width: 240 } })",
    );
    await a.ui(`${L}.showPanel("t.min")`);
    await until(a, `!!${groupRect("t.min")}`);
    await a.settle();
  }

  /** The drawn width a divider stops at for a 240 px minimum. With the gap share in the stamp it
      stops at exactly 240, which getBoundingClientRect (1/64 px steps) can read as 239.98; a plain
      stamp without the share stops at 237.33 and still fails. Never loosen this after a flake. */
  const AT_LEAST_240 = 240 - 1 / 32;

  /** Drags the divider on the right edge (or the left, `edge`) of panel `id`'s group to `toX`
      with real mouse input, then returns the group's drawn width. Waits for a slide first. */
  async function dragDivider(a: AppHarness, id: string, edge: "left" | "right", toX: number) {
    const r = await settledRect(a, id);
    const x = Math.round(edge === "left" ? r.x : r.x + r.w);
    const y = Math.round(r.y + r.h / 2);
    expect(await a.ui(`!!document.elementFromPoint(${x}, ${y})?.closest('.dv-sash')`)).toBe(true);
    await a.drag([x, y], [toX, y], { steps: 12 });
    return ((await a.ui(groupRect(id))) as Rect).w;
  }

  it("a divider stops at a panel's minimum width, as added and after a reload", async () => {
    const a = await start();
    await showWide(a);
    // added without a load: the group's minimum follows the panel's at once
    expect(await dragDivider(a, "t.min", "left", width - 10)).toBeGreaterThanOrEqual(AT_LEAST_240);
    // every load stamps the registry's minimum (the stamp includes the gap share, so the
    // drawn box stops at the minimum itself)
    await a.ui(`${L}.restoreOrDefault(${L}.serialize())`);
    await a.settle();
    const stamps = (await a.ui(
      `Object.values(${L}.serialize().panels).map(p => [p.id, p.minimumWidth, p.minimumHeight])`,
    )) as [string, number, number][];
    expect(stamps.length).toBe(6); // the Edit layout's five and Wide
    for (const [, w, h] of stamps) expect([typeof w, typeof h]).toEqual(["number", "number"]);
    expect(stamps.find(([id]) => id === "t.min")?.[1]).toBeGreaterThanOrEqual(240);
    expect(await dragDivider(a, "t.min", "left", width - 10)).toBeGreaterThanOrEqual(AT_LEAST_240);
  });

  it("after a tab drop, the group stops at its largest tab's minimum, whichever tab is active", async () => {
    const a = await start();
    await showWide(a);
    await a.ui(`${L}.restoreOrDefault(${L}.serialize())`);
    await a.settle();
    const group = (await a.ui(GROUP_OF("checks"))) as string;
    expect(await a.ui(`${L}.applyDrop("t.min", ${LAST_TAB("t.min", group)})`)).toBe(true);
    await a.settle();
    expect(await a.ui(GROUP_OF("t.min"))).toBe(group);
    // Dockview reads only the active tab's minimum: with Live Checks active (60 px) only the
    // group constraint set after the drop holds the 240
    await a.ui(`${L}.showPanel("checks")`);
    await a.settle();
    expect(await dragDivider(a, "checks", "right", 10)).toBeGreaterThanOrEqual(AT_LEAST_240);
  });

  it("a split lands where its preview drew it, with a narrow panel added by Show panel", async () => {
    const a = await start();
    // added without a load, so its own entry carries no minimum; narrower than Dockview's
    // 100 px default, which a preview loading unstamped JSON would apply
    await a.ui(
      "void window.__kineticTest.registerPanel({ id: 't.thin', title: 'Thin', component: () => null, defaultPlacement: 'right' })",
    );
    await a.ui(`${L}.showPanel("t.thin")`);
    await until(a, `!!${groupRect("t.thin")}`);
    await a.settle();
    expect(await dragDivider(a, "t.thin", "left", width - 70)).toBeLessThan(100);
    const drop = DROP("checks", "Under Preview");
    const planned = (await a.ui(`${L}.previewDrop("checks", ${drop}).boxes`)) as (Rect & {
      panels: string[];
    })[];
    expect(await a.ui(`${L}.applyDrop("checks", ${drop})`)).toBe(true);
    for (const b of planned) {
      const got = await settledRect(a, b.panels[0] as string);
      expect(off(got, b), b.panels.join("+")).toBeLessThanOrEqual(1);
    }
  });
});

/**
 * Dockview's own stylesheet moves things with fixed times our --k motion tokens don't reach
 * (the split view's slide, the sash's hover, the drop targets' 300 ms and 70 ms). layout.css puts
 * each on a token, so reduced motion stops them. Every Dockview rule that moves something gets a
 * probe built from its selector inside the dock, so a Dockview update that adds one is caught
 * here; the rules that need a pointer state (the sash's :hover/:active) are checked on a real
 * sash under the pointer.
 */
describe("Dockview's own motion", () => {
  /** Builds a probe per Dockview motion rule and reads its computed durations. */
  const PROBE = `(() => {
    const dock = document.querySelector('.k-dockview');
    const root = document.createElement('div');
    root.hidden = true;
    root.dataset.motionProbe = '';
    dock.append(root);
    const rules = [];
    const walk = (list) => { for (const r of list) {
      if (r.cssRules && !(r instanceof CSSStyleRule)) walk(r.cssRules);
      else if (r instanceof CSSStyleRule && /\\.dv-/.test(r.selectorText) && !/\\.k-/.test(r.selectorText)) {
        const s = r.style;
        const moves = (s.transitionProperty && s.transitionProperty !== 'none') || s.transition.includes('var(')
          || s.transitionDuration || (s.animationName && s.animationName !== 'none') || s.animationDuration
          || (s.transition && s.transition !== 'none') || (s.animation && s.animation !== 'none');
        if (moves) rules.push(r.selectorText);
      } } };
    for (const sh of document.styleSheets) walk(sh.cssRules);
    const out = { probed: [], pointer: [], unmatched: [] };
    for (const sel of rules.flatMap((t) => t.split(','))) {
      const s = sel.trim();
      if (/:(hover|active)/.test(s)) { out.pointer.push(s); continue; }
      const parts = s.replace(/:not\\([^)]*\\)/g, '').replace(/::?[a-z-]+/g, '').split(/\\s*>\\s*|\\s+/).filter(Boolean);
      let at = root;
      for (const p of parts) {
        const el = document.createElement('div');
        el.className = p.split('.').filter(Boolean).join(' ');
        at.append(el);
        at = el;
      }
      if (!at.matches(s)) { out.unmatched.push(s); continue; }
      const cs = getComputedStyle(at);
      out.probed.push({ sel: s, t: cs.transitionDuration, a: cs.animationDuration });
    }
    root.remove();
    return out;
  })()`;
  const secs = (v: string) =>
    v.split(",").map((d) => Number.parseFloat(d) * (d.trim().endsWith("ms") ? 0.001 : 1));
  type Probed = {
    probed: { sel: string; t: string; a: string }[];
    pointer: string[];
    unmatched: string[];
  };

  it("every transition and animation of Dockview's own stylesheet is instant under reduced motion", async () => {
    const a = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    apps.push(a);
    await until(a, READY);
    // without reduced motion they move: the probes reach real rules
    const moving = (await a.ui(PROBE)) as Probed;
    expect(moving.unmatched, "probe can't build this selector; extend PROBE").toEqual([]);
    expect(moving.probed.length).toBeGreaterThan(8);
    expect(moving.probed.filter((p) => secs(p.t).some((s) => s > 0)).length).toBeGreaterThan(8);

    await a.reducedMotion(true);
    const still = (await a.ui(PROBE)) as Probed;
    expect(still.unmatched, "probe can't build this selector; extend PROBE").toEqual([]);
    const running = still.probed.filter(
      (p) => secs(p.t).some((s) => s > 0) || secs(p.a).some((s) => s > 0),
    );
    expect(running, JSON.stringify(running)).toEqual([]);

    // the pointer-state rules are the sash's: hover a real one
    expect(still.pointer.length).toBeGreaterThan(0);
    for (const s of still.pointer) expect(s).toMatch(/\.dv-sash/);
    const SASH = `(() => { const s = [...document.querySelectorAll('.k-dockview .dv-sash:not(.disabled)')]
      .find((e) => e.getBoundingClientRect().width > 0); s.dataset.probe = ''; const r = s.getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`;
    const [x, y] = (await a.ui(SASH)) as [number, number];
    a.input({ type: "mouseMove", x, y });
    await until(a, "!!document.querySelector('[data-probe]')?.matches(':hover')");
    const t = (await a.ui(
      "getComputedStyle(document.querySelector('[data-probe]')).transitionDuration",
    )) as string;
    expect(
      secs(t).every((s) => s === 0),
      t,
    ).toBe(true);
  });
});

/**
 * Switching tabs never moves what a reader is looking at, in EVERY registered panel. The dock
 * detaches a hidden tab's content, and a detached scroller forgets its place; the panel host
 * (layout/keep-scroll.ts) puts it back. This test walks the panel registry, so a new panel
 * (built in or registered through the extension API) is covered with no test of its own. A panel
 * that cannot be covered opts out in the registry (`scrollCheckOptOut`, with the reason) and is
 * listed below.
 *
 * For each panel: tall content (its own scrollers when they overflow, plus a probe scroller added
 * to the panel host), scroll to the middle and switch to another tab in the same group in the
 * same task (the scroll event then lands after the content is detached, the case that broke
 * Output), add content while hidden, switch back, add content again: every scrollTop is unchanged
 * and no group moved.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type AppHarness, launchApp } from "./app-harness.js";

const OK_PROJECT = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "ok");
const L = "window.__kineticLayout";
const T = "window.__kineticTest";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let a: AppHarness;

async function until(js: string) {
  for (let i = 0; i < 50; i++) {
    if (await a.ui(js)) return;
    await sleep(100);
  }
  throw new Error(`timed out waiting for: ${js}`);
}
/** Two animation frames: layout, paint and any queued scroll events have run. */
const frames = () =>
  a.ui("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))");
const GROUP_OF = (id: string) =>
  `(() => { const find = (n) => n.type === "leaf" ? (n.data.views.includes("${id}") ? n.data.id : null)
     : n.data.map(find).find(Boolean); return find(${L}.serialize().grid.root); })()`;
/** Every group's tabs and place. */
const SIG = `JSON.stringify([...document.querySelectorAll('[data-dock] .dv-groupview')].map(g => {
  const r = g.getBoundingClientRect();
  return [...g.querySelectorAll('.k-tab')].map(t => t.dataset.panel).join('+') + '@' +
    [r.left, r.top, r.width, r.height].map(Math.round); }).sort())`;
/** No dock group is mid-slide; false (not vacuously true) when there are no groups to look at. */
const NOT_SLIDING = `(() => { const gs = [...document.querySelectorAll('[data-dock] .dv-groupview')];
  return gs.length > 0 && !gs.some(g => g.classList.contains('k-sliding') || g.style.transform); })()`;
/** The host element of panel `id`'s content (null while its tab is hidden). */
const HOST = (id: string) =>
  `document.querySelector('[data-dock] .dv-groupview .k-tab[data-panel="${id}"]')?.closest('.dv-groupview')?.querySelector('.dv-content-container > .k-panel-host')`;

/** Panels the scroll check cannot cover, with the reason (from the registry). */
const EXPECTED_OPT_OUTS: string[] = [];

beforeAll(async () => {
  a = await launchApp({ size: [1280, 800], folder: OK_PROJECT });
  await until("!!window.__kineticPreview?.store.getState().project");
  await until(`!!${L} && document.querySelectorAll('[data-dock] .k-tab').length > 0`);
  // The other tab every panel switches to, and a panel registered at test time with no
  // scroller of its own (the probe gives it one), as an extension's would be.
  await a.ui(
    `${T}.registerPanel({ id: 'test.other', title: 'Other', component: () => null, defaultPlacement: 'right' }), ${T}.registerPanel({ id: 'test.plain', title: 'Plain', component: () => 'Plain panel', defaultPlacement: 'right' }), 0`,
  );
  // Content that overflows: 80 Output lines and 60 Live Checks rows. `__grow()` adds more.
  await a.ui(
    `${T}.api.registerCommand({ id: 'test.fail', title: 'Fail', category: 'View', run: () => { throw new Error('[project] on purpose') } }), 0`,
  );
  await a.ui(
    `(async () => { for (let i = 0; i < 80; i++) await ${T}.api.runCommand('test.fail'); return 0 })()`,
  );
  await a.ui(`(() => {
    let n = 60; const subs = new Set();
    ${T}.api.registerCheckSource({ id: 'test.many', get: () => Array.from({ length: n }, (_, i) => ({ severity: 'warning', message: 'Check ' + i })), subscribe: (f) => { subs.add(f); return () => subs.delete(f) } });
    window.__grow = async () => {
      n++; for (const f of subs) f();
      await ${T}.api.runCommand('test.fail');
      for (const p of document.querySelectorAll('[data-scroll-probe] > div')) p.style.height = (parseInt(p.style.height) + 200) + 'px';
      return 0;
    };
    return 0; })()`);
});
afterAll(async () => {
  await a?.quit();
});

describe("switching tabs keeps every panel's scroll position", () => {
  it("lists the panels that opt out (with their reasons)", async () => {
    const outs = (await a.ui(
      `${T}.panels().filter(p => p.scrollCheckOptOut).map(p => p.id + ': ' + p.scrollCheckOptOut)`,
    )) as string[];
    expect(outs).toEqual(EXPECTED_OPT_OUTS);
  });

  it("covers every registered panel", async () => {
    const ids = (await a.ui(
      `${T}.panels().filter(p => !p.scrollCheckOptOut && p.id !== 'test.other').map(p => p.id)`,
    )) as string[];
    expect(ids).toEqual(expect.arrayContaining(["output", "checks", "test.plain"]));
    const failures: string[] = [];
    const exercised: Record<string, string[]> = {};
    for (const id of ids) {
      await a.ui(`${L}.showPanel(${JSON.stringify(id)}), 0`);
      await until(`!!${HOST(id)}`);
      const group = await a.ui(GROUP_OF(id));
      if ((await a.ui(GROUP_OF("test.other"))) !== group) {
        await a.ui(`${L}.showPanel('test.other'), 0`);
        await a.ui(
          `${L}.applyChoice('test.other', { k: 'stack', group: ${JSON.stringify(group)} }), 0`,
        );
        await a.ui(`${L}.showPanel(${JSON.stringify(id)}), 0`);
      }
      await until(`!!${HOST(id)}`);
      // A probe scroller over the panel, plus the panel's own scrollers that overflow.
      await a.ui(`(() => {
        const host = ${HOST(id)};
        if (!host.querySelector(':scope > [data-scroll-probe]')) {
          host.style.position = 'relative';
          const p = document.createElement('div');
          p.dataset.scrollProbe = '';
          p.style.cssText = 'position:absolute;inset:0;overflow:auto;z-index:1;background:var(--k-panel)';
          p.innerHTML = '<div style="height:3000px"></div>';
          host.append(p);
        }
        return 0; })()`);
      // The slide after a move (FLIP) scales a group while it runs, which changes its measured
      // box; wait for the slides to end (the app clears them on a timer, so this cannot hang).
      await until(NOT_SLIDING);
      // The layout has settled when two looks a few frames apart agree.
      let before = await a.ui(SIG);
      for (let i = 0; i < 20; i++) {
        await frames();
        const again = await a.ui(SIG);
        if (again === before) break;
        before = again;
      }
      // Scroll to the middle and switch away in the same task.
      const want = (await a.ui(`(() => {
        const host = ${HOST(id)};
        window.__sc = [...host.querySelectorAll('*')].filter(e => {
          const o = getComputedStyle(e).overflowY;
          return (o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight + 40;
        });
        const want = window.__sc.map(e => { e.scrollTop = Math.round((e.scrollHeight - e.clientHeight) / 2); return e.scrollTop; });
        ${L}.showPanel('test.other');
        return want; })()`)) as number[];
      await until(`!window.__sc[0].isConnected`);
      await a.ui("window.__grow()");
      await frames();
      await a.ui(`${L}.showPanel(${JSON.stringify(id)}), 0`);
      await until(`window.__sc[0].isConnected`);
      await frames();
      const back = await a.ui("window.__sc.map(e => e.scrollTop)");
      await a.ui("window.__grow()");
      await frames();
      const later = await a.ui("window.__sc.map(e => e.scrollTop)");
      await until(NOT_SLIDING);
      const after = await a.ui(SIG);
      const names = await a.ui(
        "window.__sc.map(e => e.dataset.scrollProbe !== undefined ? 'probe' : e.className)",
      );
      exercised[id] = names as string[];
      const row = (what: string, got: unknown) =>
        `${id} ${what}: scrollers ${JSON.stringify(names)} wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`;
      if (JSON.stringify(back) !== JSON.stringify(want)) failures.push(row("on return", back));
      if (JSON.stringify(later) !== JSON.stringify(want))
        failures.push(row("after more content", later));
      if (after !== before) failures.push(`${id}: groups moved\n${before}\n${after}`);
    }
    expect(failures).toEqual([]);
    // The panels' own scrollers moved, not only the probe laid over them.
    const own = (id: string, cls: string) =>
      (exercised[id] ?? []).some((n) => n.split(" ").includes(cls));
    expect(own("output", "k-output-scroll"), "Output's own scroller").toBe(true);
    expect(own("checks", "k-checks-scroll"), "Live Checks' own scroller").toBe(true);
  });
});

/**
 * Panel dragging in the real window, with real mouse input (ported from the docking spike's
 * drive-tests.cjs, every check kept, at both sizes). Set KINETIC_LOOK_SHOTS=<folder> to save
 * mid-drag screenshots (home spot, compass with a lit choice, a span preview) at 1280×800.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type AppHarness, EXAMPLE_PROJECT, launchApp } from "./app-harness.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(a: AppHarness, js: string, tries = 50) {
  for (let i = 0; i < tries; i++) {
    if (await a.ui(js)) return;
    await sleep(100);
  }
  throw new Error(`timed out waiting for: ${js}`);
}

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
const DOCK = `(() => { const r = document.querySelector('[data-dock]').getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`;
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
const OVERLAY = `!!document.querySelector('.k-drag-scrim, .k-drag-box, .k-compass-btn, .k-drag-ghost')`;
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
  const moveTo = async (from: Pt, to: Pt, n = 10) => {
    for (let i = 1; i <= n; i++) {
      a.input({
        type: "mouseMove",
        x: Math.round(from[0] + ((to[0] - from[0]) * i) / n),
        y: Math.round(from[1] + ((to[1] - from[1]) * i) / n),
        modifiers: ["leftbuttondown"],
      });
      await sleep(20);
    }
  };

  /** After a release: waits until the overlay is gone and the dock stops changing (the slide ends). */
  async function settled() {
    await until(a, `!(${OVERLAY})`, 100);
    let prev = "";
    for (let i = 0; i < 100; i++) {
      const now = await ui<string>(SIG);
      if (now === prev) return;
      prev = now;
      await sleep(120);
    }
  }

  /** Drags `panel` over the panel `overId`, waits for the compass, then onto button `k` (or to
      `point(compassBox)`), and releases (after Esc when asked). */
  async function compassDrop(
    panel: string,
    overId: string,
    k: string | null,
    opts: { esc?: boolean; point?: (b: Rect) => Pt; shot?: string } = {},
  ) {
    const before = await ui<string>(SIG);
    const from = await ui<Pt>(tabPoint(panel));
    const o = await ui<Rect>(groupRect(overId));
    const target = await ui<string>(GROUP_OF(overId));
    const c: Pt = [Math.round(o.x + o.w * 0.68), Math.round(o.y + o.h * 0.7)];
    down(from);
    await moveTo(from, c);
    // wait for the target's compass (not a fixed pause: CPU load can delay it). Under load the
    // pointer can rest on a panel it only crosses long enough for that panel's compass to show.
    await until(a, COMPASS_ON(target), 100);
    const btns = await ui<{ k: string; x: number; y: number }[]>(BUTTONS);
    const compass = await ui<{ group: string; box: Rect; count: number } | null>(COMPASS);
    const still = (await ui<string>(SIG)) === before;
    let to: Pt = c;
    if (k) {
      const b = btns.find((b) => b.k === k);
      if (!b) {
        a.input({ type: "keyDown", keyCode: "Escape" });
        up(c);
        await sleep(300);
        return { missing: true as const, btns: btns.map((b) => b.k) };
      }
      to = [b.x, b.y];
    } else if (opts.point && compass) to = opts.point(compass.box);
    await moveTo(c, to, 5);
    // wait for the choice to light and its preview outline to show
    if (k) await until(a, `(${HOT}) === ${JSON.stringify(k)} && !!(${MOVED})`, 100);
    else if (opts.point) await until(a, `!!(${HOT}) && !!(${MOVED})`, 100);
    else await sleep(150);
    const hot = await ui<string | null>(HOT);
    const moved = await ui<(Rect & { label: string }) | null>(MOVED);
    if (opts.shot) await shot(opts.shot);
    if (opts.esc) {
      a.input({ type: "keyDown", keyCode: "Escape" });
      await sleep(80);
    }
    up(to);
    await settled();
    if (moved && !opts.esc) {
      // the slide can start late under load: wait (bounded) for the panel to reach the outline
      for (let i = 0; i < 60; i++) {
        const now = await ui<Rect | null>(groupRect(panel));
        if (now && off(moved, now) <= 6) break;
        await sleep(100);
      }
    }
    const after = await ui<Rect>(groupRect(panel));
    return {
      missing: false as const,
      btns: btns.map((b) => b.k),
      buttons: btns,
      compass,
      still,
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

  beforeAll(async () => {
    a = await launchApp({ folder: EXAMPLE_PROJECT, size: [width, height] });
    await until(a, READY);
  });
  afterAll(async () => {
    await a?.quit();
  });
  beforeEach(async () => {
    await a.ui(`${L}.reset()`);
    await sleep(150);
  });

  it("compass on the hovered panel only, nothing moves during the drag; stack lands where shown", async () => {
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

  it("↓: a new row below this panel only, lands where shown", async () => {
    const r = await compassDrop("inspector", "preview", "bottom");
    expect(landed(r), show(r)).toBe(true);
    if (r.missing) return;
    expect(r.moved?.label).toContain("New row below");
    const pv = await ui<Rect>(groupRect("preview"));
    expect(Math.abs(r.after.x - pv.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(r.after.w - pv.w)).toBeLessThanOrEqual(2);
    expect(r.after.y).toBeGreaterThanOrEqual(pv.y + pv.h - 2);
  });

  it("⤓: a full-width row (spans the row above), lands where shown", async () => {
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

  it("⇤ on the left column: a full-height column, lands where shown", async () => {
    const dock = await ui<Rect>(DOCK);
    const r = await compassDrop("inspector", "checks", "left-span");
    expect(landed(r), show(r)).toBe(true);
    if (r.missing) return;
    expect(r.after.x).toBeLessThanOrEqual(dock.x + 3);
    expect(r.after.h).toBeGreaterThanOrEqual(dock.h - 3);
  });

  it("Timeline goes full width with one choice", async () => {
    const pv = await ui<string>(GROUP_OF("preview"));
    await a.ui(
      `${L}.applyChoice("timeline", { k: "bottom", side: "bottom", scope: "panel", group: ${JSON.stringify(pv)} })`,
    );
    await sleep(400);
    const dock = await ui<Rect>(DOCK);
    expect((await ui<Rect>(groupRect("timeline"))).w).toBeLessThan(dock.w - 20);
    const r = await compassDrop("timeline", "checks", "bottom-span");
    expect(landed(r), show(r)).toBe(true);
    if (r.missing) return;
    expect(r.after.w).toBeGreaterThan(dock.w - 20);
  });

  it("after a drop that rebuilds the dock, focus is on the moved panel's tab", async () => {
    const r = await compassDrop("inspector", "preview", "bottom");
    expect(landed(r), show(r)).toBe(true);
    await until(a, "document.activeElement?.closest('.k-tab')?.dataset.panel === 'inspector'", 100);
    expect(await ui("document.activeElement?.closest('.k-tab')?.dataset.panel")).toBe("inspector");
  });

  it("region: the centre of a panel stacks", async () => {
    const r = await compassDrop("inspector", "preview", null, {
      point: (b) => [Math.round(b.x + b.w / 2), Math.round(b.y + b.h / 2)],
    });
    expect(r.missing ? null : r.hot, show(r)).toBe("stack");
    expect(landed(r), show(r)).toBe(true);
    expect(await ui(GROUP_OF("inspector"))).toBe(await ui(GROUP_OF("preview")));
  });

  it("region: lower middle is a new row below this panel", async () => {
    const r = await compassDrop("inspector", "preview", null, {
      point: (b) => [Math.round(b.x + b.w * 0.45), Math.round(b.y + b.h * 0.75)],
      shot: "task-8-compass-1280x800.png",
    });
    expect(r.missing ? null : r.hot, show(r)).toBe("bottom");
    expect(landed(r), show(r)).toBe(true);
  });

  it("region: near the bottom edge is the full-width row", async () => {
    const dock = await ui<Rect>(DOCK);
    const r = await compassDrop("inspector", "preview", null, {
      point: (b) => [Math.round(b.x + b.w * 0.4), Math.round(b.y + b.h - 20)],
    });
    expect(r.missing ? null : r.hot, show(r)).toBe("bottom-span");
    expect(landed(r), show(r)).toBe(true);
    if (!r.missing) expect(r.after.w).toBeGreaterThan(dock.w - 20);
  });

  it("Esc on a choice changes nothing, and the overlay goes away", async () => {
    const r = await compassDrop("inspector", "preview", "bottom", { esc: true });
    if (r.missing) throw new Error(show(r));
    expect(r.hot).toBe("bottom");
    expect(r.changed).toBe(false);
    expect(r.overlay).toBe(false);
  });

  it("duplicates are hidden (Timeline already spans the full width)", async () => {
    const r = await compassDrop("inspector", "timeline", null, { esc: true });
    if (r.missing) throw new Error(show(r));
    expect(r.btns.length, show(r)).toBeGreaterThan(0);
    // over a full-width panel the span above or below would equal the plain row
    for (const side of ["top", "bottom"])
      expect(r.btns.includes(side) && r.btns.includes(`${side}-span`), show(r)).toBe(false);
    expect(r.changed).toBe(false);
  });

  it("a compass shown on a panel passed on the way is not the one waited for", async () => {
    // Under load the pointer can rest long enough on a panel it only crosses for that panel's
    // compass to show; the wait in compassDrop must not take it for the target's.
    const pv = await ui<string>(GROUP_OF("preview"));
    const ck = await ui<string>(GROUP_OF("checks"));
    const from = await ui<Pt>(tabPoint("inspector"));
    const o = await ui<Rect>(groupRect("preview"));
    const mid: Pt = [Math.round(o.x + o.w / 2), Math.round(o.y + o.h / 2)];
    down(from);
    await moveTo(from, mid);
    await until(a, `${COMPASS}?.group === ${JSON.stringify(pv)}`, 100);
    const onChecks = await ui<boolean>(COMPASS_ON(ck));
    const onPreview = await ui<boolean>(COMPASS_ON(pv));
    a.input({ type: "keyDown", keyCode: "Escape" });
    up(mid);
    await settled();
    expect(onChecks).toBe(false);
    expect(onPreview).toBe(true);
  });

  it("lone pick-up: home spot, no compass, release gives no change", async () => {
    const before = await ui<string>(SIG);
    const from = await ui<Pt>(tabPoint("timeline"));
    const to: Pt = [from[0] + 40, from[1] + 40];
    down(from);
    await moveTo(from, to);
    await until(a, "!!document.querySelector('.k-drag-box[data-kind=home]')", 100);
    const home = await ui<string | null>(
      "document.querySelector('.k-drag-box[data-kind=home]')?.textContent ?? null",
    );
    const compass = await ui<number>("document.querySelectorAll('.k-compass-btn').length");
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
    await moveTo(p, to);
    await sleep(200);
    const any = await ui<boolean>(OVERLAY);
    up(to);
    await sleep(200);
    expect(any).toBe(false);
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
    await moveTo(p, to);
    await sleep(200);
    const any = await ui<boolean>(OVERLAY);
    up(to);
    await sleep(200);
    const left = await ui<number>("document.getElementById('test-clip').offsetLeft");
    await a.ui("document.getElementById('test-clip').remove()");
    expect(any).toBe(false);
    expect(left).toBeGreaterThan(20); // the clip's own drag did run
    expect(await ui(SIG)).toBe(before);
  });

  it("native file drag over the window shows no docking overlay", async () => {
    // A real OS file drag can't be sent to an off-screen window; these are the events Chromium
    // fires for one (with a file in the DataTransfer), sent at the dock and at a tab.
    const before = await ui<string>(SIG);
    const any = await ui<boolean>(`(async () => {
      const dt = new DataTransfer();
      dt.items.add(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
      const dock = document.querySelector('[data-dock]').getBoundingClientRect();
      const tab = document.querySelector('[data-dock] .k-tab');
      const at = { clientX: dock.left + dock.width / 2, clientY: dock.top + dock.height / 2, bubbles: true, cancelable: true, dataTransfer: dt };
      for (const el of [document.elementFromPoint(at.clientX, at.clientY), tab]) {
        for (const t of ['dragenter', 'dragover', 'dragover']) el.dispatchEvent(new DragEvent(t, at));
      }
      await new Promise((r) => setTimeout(r, 200));
      const shown = ${OVERLAY} || !!document.querySelector('.dv-drop-target-dropzone, .dv-drop-target-selection');
      for (const el of [document.elementFromPoint(at.clientX, at.clientY), tab]) el.dispatchEvent(new DragEvent('dragleave', at));
      return shown; })()`);
    expect(any).toBe(false);
    expect(await ui(SIG)).toBe(before);
  });

  it("slide animation completes (design ~220 ms; bounded at 1 s for load) and ends at the outline (0–6 px)", async () => {
    const from = await ui<Pt>(tabPoint("inspector"));
    const o = await ui<Rect>(groupRect("preview"));
    const c: Pt = [Math.round(o.x + o.w * 0.45), Math.round(o.y + o.h * 0.8)];
    down(from);
    await moveTo(from, c);
    await until(a, `!!(${MOVED})`, 100);
    const moved = await ui<Rect | null>(MOVED);
    expect(moved).not.toBeNull();
    // From the moment the drop changes the layout, watch for the groups to stop sliding.
    await a.ui(`window.__slide = new Promise((res) => {
      const off = ${L}.onChange(() => {
        off();
        const t0 = performance.now();
        const tick = () => {
          const groups = [...document.querySelectorAll('[data-dock] .dv-groupview')];
          const sliding = groups.some((g) => g.classList.contains('k-sliding') || getComputedStyle(g).transform !== 'none');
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

  it("hovering a choice in the move chooser shows its preview", async () => {
    const [x, y] = await ui<Pt>(tabPoint("inspector"));
    a.input({ type: "mouseDown", x, y, button: "right", clickCount: 1 });
    a.input({ type: "mouseUp", x, y, button: "right", clickCount: 1 });
    await until(a, "!!document.querySelector('[role=menu]')");
    await a.ui(
      `[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(b => b.firstChild.textContent === 'Next to Preview…').click()`,
    );
    await until(
      a,
      "document.querySelector('[role=menu]')?.getAttribute('aria-label')?.startsWith('Move')",
    );
    const item =
      await ui<Pt>(`(() => { const b = [...document.querySelectorAll('[role=menu] [role=menuitem]')]
      .find(b => b.firstChild.textContent === 'New row below'); const r = b.getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`);
    a.input({ type: "mouseMove", x: item[0], y: item[1] });
    // (the menu focuses its first choice on open, which previews too)
    await until(
      a,
      "document.querySelector('.k-drag-box[data-kind=moved]')?.textContent.includes('New row below')",
    );
    expect(await ui<{ label: string } | null>(MOVED)).toMatchObject({
      label: expect.stringContaining("New row below"),
    });
    a.input({ type: "keyDown", keyCode: "Escape" });
    await until(a, `!document.querySelector('[role=menu]') && !(${OVERLAY})`);
  });

  it("reload restores the dragged layout", async () => {
    const r = await compassDrop("inspector", "preview", "bottom");
    expect(landed(r), show(r)).toBe(true);
    await until(
      a,
      `window.kinetic.settings.get().then(s => JSON.stringify(s.layout) === JSON.stringify(${L}.serialize()))`,
    );
    const before = await ui<string>(SIG);
    await a.ui("setTimeout(() => location.reload(), 10); true");
    await sleep(500);
    await until(a, READY);
    await sleep(300);
    expect(await ui(SIG)).toBe(before);
  });

  it("a layout change mid-drag cancels it: overlay gone, the drop changes nothing more", async () => {
    const from = await ui<Pt>(tabPoint("inspector"));
    const o = await ui<Rect>(groupRect("preview"));
    const c: Pt = [Math.round(o.x + o.w * 0.45), Math.round(o.y + o.h * 0.8)];
    down(from);
    await moveTo(from, c);
    await until(a, `(${HOT}) === "bottom"`, 100);
    // what Ctrl+B does while the mouse is held: the layout changes underneath the drag
    await a.ui(`${L}.toggleFocus(); true`);
    await until(a, `!(${OVERLAY})`, 100);
    await sleep(300);
    const during = await ui<boolean>(OVERLAY);
    const after = await ui<string>(SIG);
    up(c);
    await settled();
    expect(during).toBe(false);
    expect(await ui(SIG)).toBe(after);
    expect(await ui(OVERLAY)).toBe(false);
    await a.ui(`${L}.toggleFocus(); true`); // back from Focus, for the tests after this one
    await sleep(200);
  });

  it("no console errors", async () => {
    expect(await a.errors()).toEqual([]);
  });
});

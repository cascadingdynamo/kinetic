/**
 * Clip names, colour labels, off clips and groups in the real window (plan Task 37; #56, #57,
 * #11): a colour label is a quiet tint of the whole body (no border, no stripe) under which the
 * name keeps 4.5:1, an off clip keeps its tint under a strong hatch with a dimmer name that still
 * reads (owner pick B), a grouped clip shows a link badge in a slot every clip keeps and pointing
 * at it rings its group's other clips, a long name ends
 * in an ellipsis inside its fixed-width label with the whole name in the accessible name, grouped
 * clips select and drag together (a second click goes in to one clip), and Shift+E, Ctrl+G and the Inspector's Color Label are one
 * entry each. Set KINETIC_SHOTS_DIR to save clip-states.png (the lanes) and inspector-clip-section.png
 * there.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type AppHarness, clickOn, press } from "./app-harness.js";
import { timelineProject } from "./timeline-project.js";
import { clearShot, STORE, TL, timelineWindows } from "./timeline-window.js";

const SHOTS = process.env.KINETIC_SHOTS_DIR;
const DOC = `${STORE}.project.load.project`;
const LABELS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "gray"];

const rect = (id: string, from: number, duration: number, extra: Record<string, unknown> = {}) => ({
  id,
  component: "Rect",
  from,
  duration,
  props: {},
  ...extra,
});

/** on: one clip of each label; off: the same, turned off; plain: an unlabelled clip, a long
    name, and a grouped pair (g1 here, g2 on the last track). */
const STATES = timelineProject([
  {
    id: "t-on",
    name: "On",
    kind: "visual",
    clips: LABELS.map((l, i) => rect(`on-${l}`, i * 20, 18, { label: l })),
  },
  {
    id: "t-off",
    name: "Off",
    kind: "visual",
    clips: LABELS.map((l, i) => rect(`off-${l}`, i * 20, 18, { label: l, enabled: false })),
  },
  {
    id: "t-plain",
    name: "Plain",
    kind: "visual",
    clips: [
      rect("plain", 0, 18),
      rect("long", 20, 60, { name: "A lower third with a name far longer than its label" }),
      rect("g1", 100, 20, { group: "pair" }),
      rect("lone", 140, 20),
    ],
  },
  { id: "t-under", name: "Under", kind: "visual", clips: [rect("g2", 100, 20, { group: "pair" })] },
]);

const { project, openTimeline } = timelineWindows();

/** What the page draws for `sel`'s computed `prop` colour, as sRGB bytes (a canvas reads any
    colour syntax the style gives, color-mix's results too). */
const RGB = `(sel, prop) => {
  const c = document.createElement("canvas").getContext("2d");
  c.fillStyle = getComputedStyle(document.querySelector(sel))[prop];
  c.fillRect(0, 0, 1, 1);
  return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3);
}`;
const lum = (rgb: number[]) => {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/** The off clip's fill at `sel` with one hatch line over it (`--k-tlclip-hatch-line`), as sRGB
    bytes: where a line crosses the name. */
const ON_LINE = `(sel) => {
  const e = document.querySelector(sel);
  const probe = document.createElement("div");
  probe.style.backgroundColor = "var(--k-tlclip-hatch-line)";
  e.append(probe);
  const line = getComputedStyle(probe).backgroundColor;
  probe.remove();
  const c = document.createElement("canvas").getContext("2d");
  c.fillStyle = getComputedStyle(e).backgroundColor;
  c.fillRect(0, 0, 1, 1);
  c.fillStyle = line;
  c.fillRect(0, 0, 1, 1);
  return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3);
}`;

const body = (id: string) => `${TL} [data-clip="${id}"] .k-tlclip-body`;
const rgbOf = (a: AppHarness, sel: string, prop: string) =>
  a.ui(`(${RGB})(${JSON.stringify(sel)}, ${JSON.stringify(prop)})`) as Promise<number[]>;

async function open(): Promise<AppHarness> {
  const a = await openTimeline(project(STATES));
  await a.waitFor(`!!document.querySelector('${TL} [data-clip="g2"]')`);
  return a;
}

describe("clip states on the Timeline", () => {
  it("tints a labelled clip's whole body, no border or stripe, its name 4.5:1 on every label", async () => {
    const a = await open();
    const plain = await rgbOf(a, body("plain"), "backgroundColor");
    for (const l of LABELS) {
      const sel = body(`on-${l}`);
      const bg = await rgbOf(a, sel, "backgroundColor");
      expect(bg, l).not.toEqual(plain);
      const edges =
        (await a.ui(`(() => { const s = getComputedStyle(document.querySelector(${JSON.stringify(sel)}));
        return [s.borderLeftWidth, s.borderRightWidth, s.borderTopWidth, s.borderBottomWidth, s.boxShadow]; })()`)) as string[];
      expect(edges, l).toEqual(["0px", "0px", "0px", "0px", "none"]);
      const name = await rgbOf(a, `${sel} .k-tlclip-name`, "color");
      expect(contrast(name, bg), l).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("hatches an off clip, its tint kept whole and its name dimmer, still 4.5:1 on the hatch lines too (pick B)", async () => {
    const a = await open();
    for (const l of LABELS) {
      const sel = body(`off-${l}`);
      expect(
        await a.ui(
          `getComputedStyle(document.querySelector(${JSON.stringify(sel)})).backgroundImage`,
        ),
        l,
      ).toMatch(/repeating-linear-gradient/);
      const bg = await rgbOf(a, sel, "backgroundColor");
      // the colour label's full tint, the same as on
      expect(bg, l).toEqual(await rgbOf(a, body(`on-${l}`), "backgroundColor"));
      const name = await rgbOf(a, `${sel} .k-tlclip-name`, "color");
      // a dimmer name than an on clip's
      const onName = await rgbOf(a, `${body(`on-${l}`)} .k-tlclip-name`, "color");
      expect(lum(name), l).toBeLessThan(lum(onName));
      expect(contrast(name, bg), l).toBeGreaterThanOrEqual(4.5);
      // where a hatch line crosses the name too
      const line = (await a.ui(`(${ON_LINE})(${JSON.stringify(sel)})`)) as number[];
      expect(line, l).not.toEqual(bg);
      expect(contrast(name, line), `${l} on a hatch line`).toBeGreaterThanOrEqual(4.5);
    }
    if (SHOTS) {
      await clearShot(a);
      const r =
        (await a.ui(`(() => { const r = document.querySelector('${TL} .k-tl-body').getBoundingClientRect();
        return { x: r.x, y: r.y, width: Math.min(r.width, 900), height: r.height }; })()`)) as {
          x: number;
          y: number;
          width: number;
          height: number;
        };
      writeFileSync(join(SHOTS, "clip-states.png"), await a.capture(r));
    }
  });

  it("every clip keeps the group badge's slot; only a clip of a 2+ group shows it (pick B)", async () => {
    const a = await open();
    const facts = (await a.ui(`[...document.querySelectorAll('${TL} [data-clip]')].map((e) => {
      const name = e.querySelector('.k-tlclip-name').getBoundingClientRect();
      const slot = e.querySelector('.k-tlclip-group').getBoundingClientRect();
      return { id: e.dataset.clip, nameW: name.width, slotX: slot.x - e.getBoundingClientRect().x,
        slotW: slot.width, badge: !!e.querySelector('.k-tlclip-group svg') };
    })`)) as { id: string; nameW: number; slotX: number; slotW: number; badge: boolean }[];
    const by = new Map(facts.map((f) => [f.id, f]));
    // the badge: on the pair's clips only (not a lone or plain clip)
    expect(
      facts
        .filter((f) => f.badge)
        .map((f) => f.id)
        .sort(),
    ).toEqual(["g1", "g2"]);
    // the slot is there on every clip, in the same place and size whether filled or not
    for (const f of facts) expect(f.slotW, f.id).toBeGreaterThan(0);
    expect(by.get("g1")?.slotX).toBe(by.get("lone")?.slotX);
    expect(by.get("g1")?.nameW).toBe(by.get("lone")?.nameW);
  });

  it("pointing at a grouped clip rings its group's other clips, only while pointed at (pick B)", async () => {
    const a = await open();
    const ringed = `[...document.querySelectorAll('${TL} .k-tlclip--mate')].map((e) => e.dataset.clip)`;
    expect(await a.ui(ringed)).toEqual([]);
    const at =
      (await a.ui(`(() => { const r = document.querySelector('${body("g1")}').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`)) as { x: number; y: number };
    const zoom = await a.zoom();
    a.input({ type: "mouseMove", x: Math.round(at.x * zoom), y: Math.round(at.y * zoom) });
    await a.waitFor(`${ringed}.join() === "g2"`, { label: "g2 ringed" });
    expect(
      await a.ui(`getComputedStyle(document.querySelector('${body("g2")}')).boxShadow`),
    ).not.toBe("none");
    // the pointer on a lone clip rings nothing; nothing stays ringed
    const lone =
      (await a.ui(`(() => { const r = document.querySelector('${body("lone")}').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`)) as { x: number; y: number };
    a.input({ type: "mouseMove", x: Math.round(lone.x * zoom), y: Math.round(lone.y * zoom) });
    await a.waitFor(`${ringed}.length === 0`, { label: "no ring" });
  });

  it("cuts a long name with an ellipsis in its fixed label; the whole name is its accessible name", async () => {
    const a = await open();
    const name = `${body("long")} .k-tlclip-name`;
    const s = (await a.ui(`(() => { const e = document.querySelector(${JSON.stringify(name)});
      return { cut: e.scrollWidth > e.clientWidth, overflow: getComputedStyle(e).textOverflow, w: e.getBoundingClientRect().width }; })()`)) as {
      cut: boolean;
      overflow: string;
      w: number;
    };
    expect(s).toMatchObject({ cut: true, overflow: "ellipsis" });
    // its width is the label's fixed one (--k-tlclip-name-w), not the text's
    const fixed = (await a.ui(`(() => { const e = document.querySelector(${JSON.stringify(name)});
      const probe = document.createElement("div");
      probe.style.width = "var(--k-tlclip-name-w)";
      e.parentElement.append(probe);
      const w = probe.getBoundingClientRect().width;
      probe.remove();
      return w; })()`)) as number;
    expect(Math.abs(s.w - fixed)).toBeLessThanOrEqual(1);
    expect(
      await a.ui(
        `document.querySelector(${JSON.stringify(body("long"))}).getAttribute('aria-label')`,
      ),
    ).toMatch(/^A lower third with a name far longer than its label, Plain, /);
  });

  it("a click on a grouped clip selects its group; a drag moves both as one entry", async () => {
    const a = await open();
    await clickOn(a, `${TL} [data-clip="g1"]`);
    await a.waitFor(`${STORE}.selection.clips.join() === "g2,g1"`);
    const r =
      (await a.ui(`(() => { const r = document.querySelector('${TL} [data-clip="g1"]').getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`)) as {
        x: number;
        y: number;
        w: number;
        h: number;
      };
    const k = r.w / 20;
    const z = await a.zoom();
    const at = (x: number, y: number) => ({ x: Math.round(x * z), y: Math.round(y * z) });
    const c = [r.x + r.w / 2, r.y + r.h / 2] as const;
    // raw-click: the press that starts a Timeline drag
    a.input({ type: "mouseDown", ...at(c[0], c[1]), button: "left", clickCount: 1 });
    for (let i = 1; i <= 8; i++)
      a.input({
        type: "mouseMove",
        ...at(c[0] + (10 * k * i) / 8, c[1]),
        modifiers: ["leftbuttondown"],
      });
    await a.settle();
    a.input({ type: "mouseUp", ...at(c[0] + 10 * k, c[1]), button: "left", clickCount: 1 });
    await a.waitFor(`${DOC}.tracks[2].clips[2].from !== 100`);
    const froms = (await a.ui(
      `[${DOC}.tracks[2].clips[2].from, ${DOC}.tracks[3].clips[0].from]`,
    )) as number[];
    expect(froms[0]).toBe(froms[1]);
    await a.whenSettled();
    await a.ui("window.__kineticTest.api.runCommand('app.undo').then(() => 0)");
    await a.waitFor(
      `${DOC}.tracks[2].clips[2].from === 100 && ${DOC}.tracks[3].clips[0].from === 100`,
    );
  });

  it("a second click on a grouped clip selects it alone, and the Inspector shows its Name", async () => {
    const a = await open();
    await a.ui("window.__kineticTest.api.runCommand('window.show.inspector').then(() => 0)");
    await clickOn(a, `${TL} [data-clip="g1"]`);
    await a.waitFor(`${STORE}.selection.clips.join() === "g2,g1"`);
    await clickOn(a, `${TL} [data-clip="g1"]`);
    await a.waitFor(`${STORE}.selection.clips.join() === "g1"`);
    // the Name row is one clip's own: it shows again
    await a.waitFor(
      `[...document.querySelectorAll('[data-panel-body="inspector"] .k-insp-name')].some((e) => e.textContent === "Name")`,
    );
  });

  it("Shift+E turns the selection off and Ctrl+G groups it, each one Undo", async () => {
    const a = await open();
    await clickOn(a, `${TL} [data-clip="plain"]`);
    await a.waitFor(`${STORE}.selection.clips.join() === "plain"`);
    press(a, "E", ["shift"]);
    await a.waitFor(`${DOC}.tracks[2].clips[0].enabled === false`);
    await a.waitFor(
      `document.querySelector('${TL} [data-clip="plain"]').classList.contains('k-tlclip--off')`,
    );
    await a.whenSettled();
    await a.ui("window.__kineticTest.api.runCommand('app.undo').then(() => 0)");
    await a.waitFor(`!('enabled' in ${DOC}.tracks[2].clips[0])`);
    await clickOn(a, `${TL} [data-clip="lone"]`, { modifiers: ["shift"] });
    await a.waitFor(`${STORE}.selection.clips.join() === "plain,lone"`);
    press(a, "G", ["control"]);
    await a.waitFor(
      `${DOC}.tracks[2].clips[0].group === ${DOC}.tracks[2].clips[3].group && !!${DOC}.tracks[2].clips[3].group`,
    );
    await a.whenSettled();
    await a.ui("window.__kineticTest.api.runCommand('app.undo').then(() => 0)");
    await a.waitFor(`!('group' in ${DOC}.tracks[2].clips[0])`);
  });

  it("the Inspector's Color Label sets the label as one entry", async () => {
    const a = await open();
    await a.ui("window.__kineticTest.api.runCommand('window.show.inspector').then(() => 0)");
    await clickOn(a, `${TL} [data-clip="plain"]`);
    const sel = '[data-panel-body="inspector"] .k-insp-color select';
    await a.waitFor(`!!document.querySelector('${sel}')`);
    expect(await a.ui(`document.querySelector('${sel}').value`)).toBe("none");
    await a.ui(`(() => { const s = document.querySelector('${sel}');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'teal');
      s.dispatchEvent(new Event('change', { bubbles: true })); return 0; })()`);
    await a.waitFor(`${DOC}.tracks[2].clips[0].label === 'teal'`);
    if (SHOTS) {
      await a.settle();
      const r =
        (await a.ui(`(() => { const r = document.querySelector('[data-panel-body="inspector"]').getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, 320) }; })()`)) as {
          x: number;
          y: number;
          width: number;
          height: number;
        };
      writeFileSync(join(SHOTS, "inspector-clip-section.png"), await a.capture(r));
    }
    await a.waitFor(
      `document.querySelector('${TL} [data-clip="plain"]').classList.contains('k-tlclip--tint-teal')`,
    );
    await a.whenSettled();
    await a.ui("window.__kineticTest.api.runCommand('app.undo').then(() => 0)");
    await a.waitFor(`!('label' in ${DOC}.tracks[2].clips[0])`);
  });
});

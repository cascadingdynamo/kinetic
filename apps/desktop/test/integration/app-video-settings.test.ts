/**
 * Editable Video settings in the real window (#107, plan Task 23 Part 1): in Settings → Project →
 * Video, a typed width and a scrubbed frame rate each reach project.json as one `updateSettings`
 * entry that one Ctrl+Z in the main window takes back; no row of Settings moves meanwhile. The
 * project is a copy of hello-short in a temp folder, upgraded to the current format first. Set
 * KINETIC_LOOK_SHOTS=<folder> to save a screenshot of the section. Settings is its own window
 * (#120): a real one only on the private display or GitHub's Windows or macOS runner (extra-windows.ts);
 * elsewhere these tests skip.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach, describe, expect, it } from "vitest";
import { copyExample } from "../helpers/example.js";
import {
  type AppHarness,
  clickOn,
  INPUT_WAIT_MS,
  launchApp,
  press,
  slowWritesMs,
  stepSelect,
  type WindowDriver,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import { settingsWindow, sizeSettings } from "./settings-window.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

/** A copy of hello-short, opened in a fresh main window, with Settings' window open on its
    Project tab (`s`), at its default size (grown to its minimum at `zoom`) or at `size`. */
async function openVideo(
  zoom = 1,
  size?: [number, number],
  /** A style sheet put in Settings' window. */
  css = "",
): Promise<{ file: string; a: AppHarness; s: WindowDriver }> {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-video-"));
  temps.push(dir);
  const proj = join(dir, "hello-short");
  copyExample(proj);
  const file = join(proj, "project.json");
  const up = migrateText(readFileSync(file, "utf8"));
  if ("problem" in up) throw new Error(up.problem.message);
  writeFileSync(file, up.text);
  const a = await launchApp({ size: [1280, 800] });
  app = a;
  if (zoom !== 1) {
    const base = (await a.ui("window.devicePixelRatio")) as number;
    await a.ui(`window.kinetic.window.setZoom(${zoom})`);
    await a.waitFor(`Math.abs(window.devicePixelRatio / ${base} - ${zoom}) < 0.05`, {
      label: "the interface size applied",
    });
  }
  await a.ui(`window.kinetic.project.open(${JSON.stringify(proj)}).then(() => 0)`);
  await a.waitFor("!!window.__kineticPreview.store.getState().project", {
    label: "the project opened",
  });
  await a.ui("(window.__kineticTest.openSettings({ tab: 'project' }), 0)");
  const s = await settingsWindow(a);
  if (size) await sizeSettings(s, ...size);
  if (css !== "")
    await s.ui(`(() => {
      const st = document.createElement("style");
      st.textContent = ${JSON.stringify(css)};
      document.head.append(st);
      return 0;
    })()`);
  await s.waitFor(
    "document.querySelectorAll('[data-settings] .k-settings-pane [role=spinbutton]').length === 4",
    { label: "the Video section's boxes showed" },
  );
  return { file, a, s };
}

const settingsIn = (file: string) =>
  (JSON.parse(readFileSync(file, "utf8")) as { settings: Record<string, number> }).settings;
/** Every row of the pane and every box in it, as rectangles: what must not move. */
const ROWS = `[...document.querySelectorAll('.k-settings-pane .k-settings-row, .k-settings-pane .k-inline-num-box')]
  .map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(','); })`;
const BOX = (i: number) => ({
  js: `document.querySelectorAll('.k-settings-pane .k-inline-num-box')[${i}]`,
});
const FPS_BOX = "document.querySelectorAll('.k-settings-pane .k-inline-num-box')[2]";
const SHOWN_FPS = "window.__kineticPreview.store.getState().project.load.project.settings.fps";
/** The centre of the element `js` finds, in window pixels (for a held drag). */
async function centreOf(a: WindowDriver, js: string): Promise<[number, number]> {
  const at = (await a.ui(`(() => {
    const r = (${js}).getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`)) as [number, number];
  const zoom = await a.zoom();
  return [Math.round(at[0] * zoom), Math.round(at[1] * zoom)];
}
/** A held drag in Settings' window, in its phases: the left button down at `from`, moved to `to`
    in `steps` moves with it held; `up` lets go there. */
async function hold(s: WindowDriver, from: [number, number], to: [number, number], steps = 8) {
  // raw-click: a press held and dragged across a measured point (a scrub), not a click on an element
  await s.input({ type: "mouseDown", x: from[0], y: from[1], button: "left", clickCount: 1 });
  for (let i = 1; i <= steps; i++)
    await s.input({
      type: "mouseMove",
      x: Math.round(from[0] + ((to[0] - from[0]) * i) / steps),
      y: Math.round(from[1] + ((to[1] - from[1]) * i) / steps),
      modifiers: ["leftbuttondown"],
    });
  return {
    up: () => s.input({ type: "mouseUp", x: to[0], y: to[1], button: "left", clickCount: 1 }),
  };
}

/** Saves Settings' window as <KINETIC_LOOK_SHOTS>/video-<name>.png, when that is set. */
async function shot(a: WindowDriver, name: string) {
  const shots = process.env.KINETIC_LOOK_SHOTS;
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, `video-${name}.png`), await a.capture());
}

/** One Ctrl+Z in Settings' window itself (review I1: its undo takes its Video edits back), the
    keyboard out of any text box first (a box keeps its own Ctrl+Z). */
async function undoInSettings(a: AppHarness, s: WindowDriver) {
  await s.ui("(document.activeElement?.blur(), 0)");
  await s.settle();
  press(s, "Z", ["control"]);
  await a.whenSettled();
  await s.settle();
  await a.whenSettled();
}

/**
 * The Length row's layout (the owner, 2026-12-06): "Length" in the label column as Size's is;
 * the value column holds two rows, the choice on the first and the time box under it, both from
 * the left edge the other rows' values start at; the badges (the last column: Video rows have no
 * reset) on the first row. The choice
 * shows whole: as wide as its longest choice (a copy at its natural width says how wide that
 * is), and the choice and the box stay left of the row's badge slots.
 */
const LENGTH_LAYOUT = `(() => {
  const s = document.querySelector('.k-settings-pane .k-settings-length select');
  const copy = s.cloneNode(true);
  copy.style.width = 'max-content';
  copy.style.position = 'absolute';
  document.body.append(copy);
  const natural = copy.getBoundingClientRect().width;
  copy.remove();
  const row = s.closest('.k-settings-row');
  const end = row.querySelector('.k-settings-states').getBoundingClientRect().left;
  const box = row.querySelector('.k-inline-num-box').getBoundingClientRect();
  const r = s.getBoundingClientRect();
  const label = row.querySelector('.k-settings-label-cell').getBoundingClientRect();
  const badges = row.querySelector('.k-settings-states').getBoundingClientRect();
  // Size's row: the first other row with number boxes
  const size = [...document.querySelectorAll('.k-settings-pane .k-settings-row')].find(
    (e) => e !== row && e.querySelector('.k-inline-num-box'),
  );
  const sizeLabel = size.querySelector('.k-settings-label-cell').getBoundingClientRect();
  const valueLeft = size.querySelector('.k-inline-num-box').getBoundingClientRect().left;
  const near = (x, y) => Math.abs(x - y) < 1;
  // the last used column (badges; Video rows have no reset) ends at the pane's edge, but for the
  // focus ring's 4 px before the scrollbar gutter
  const pane = row.closest('.k-settings-pane');
  const edge = pane.getBoundingClientRect().left + pane.clientWidth - 4;
  const used = [...row.querySelectorAll('.k-settings-states .k-badge-group, .k-settings-reset')]
    .filter((e) => e.getClientRects().length > 0)
    .map((e) => e.getBoundingClientRect().right);
  return {
    labelsWhole: [...pane.querySelectorAll('.k-settings-label')].every((l) => l.scrollWidth <= l.clientWidth),
    atEdge: near(Math.max(...used), edge),
    whole: r.width + 0.5 >= natural,
    inRow: r.right <= end + 0.5 && box.right <= end + 0.5,
    labelInColumn: near(label.left, sizeLabel.left) && near(label.right, sizeLabel.right),
    labelOnFirstRow: label.top < r.bottom && label.bottom > r.top,
    sameLeft: near(r.left, valueLeft) && near(box.left, valueLeft),
    boxUnderChoice: box.top >= r.bottom - 0.5,
    badgesOnFirstRow: badges.top < r.bottom && badges.bottom > r.top && badges.bottom <= box.top + 0.5,
  };
})()`;
const LAID_OUT = {
  labelsWhole: true,
  atEdge: true,
  whole: true,
  inRow: true,
  labelInColumn: true,
  labelOnFirstRow: true,
  sameLeft: true,
  boxUnderChoice: true,
  badgesOnFirstRow: true,
};

/**
 * The Video section's number boxes are the kit's InlineNumber field (the Inspector's number rows:
 * the same component and classes, the same height, border and corners) and are seen: a fill
 * unlike Settings' own, so each box's edge is where its row's value starts (the owner,
 * 2026-12-06). Each box as `ok`, else what differs.
 */
const BOXES_SEEN = `(() => {
  const pane = document.querySelector('[data-settings] .k-settings-pane');
  const dialogBg = getComputedStyle(pane.closest('.k-settings-window')).backgroundColor;
  const height = (() => {
    const probe = document.createElement('div');
    probe.style.height = 'var(--k-num-field-h)';
    document.body.append(probe);
    const h = probe.getBoundingClientRect().height;
    probe.remove();
    return h;
  })();
  return [...pane.querySelectorAll('.k-inline-num-box')].map((b) => {
    const st = getComputedStyle(b);
    if (!b.closest('.k-inline-num.k-inline-num--field')) return 'not the kit field';
    if (Math.abs(b.getBoundingClientRect().height - height) > 0.5) return 'height ' + b.getBoundingClientRect().height;
    if (st.backgroundColor === dialogBg || st.backgroundColor === 'rgba(0, 0, 0, 0)') return 'not seen: ' + st.backgroundColor;
    return 'ok';
  });
})()`;

/** The project's length at `fps`, rescaled from `s` as a frame rate change does (#107). */
const lengthAt = (s: Record<string, unknown>, fps: number) =>
  Math.floor(((s.durationFrames as number) * fps) / (s.fps as number) + 0.5);

describe.skipIf(!realExtraWindows())("Video settings in Settings", () => {
  it.each([1, 2])(
    "at Interface Size %dx the number boxes are the kit's field boxes, seen on the dialog, the disabled one too",
    async (zoom) => {
      const { a, s } = await openVideo(zoom);
      await a.whenSettled();
      expect(await s.ui(BOXES_SEEN)).toEqual(["ok", "ok", "ok", "ok"]);
      // matching the final clip, the time box is disabled: still seen
      await s.ui(`document.querySelector('.k-settings-pane .k-settings-length select').focus()`);
      await stepSelect(
        s,
        `document.querySelector('.k-settings-pane .k-settings-length select')`,
        "Up",
      );
      await a.whenSettled();
      expect(
        await a.ui(
          "window.__kineticPreview.store.getState().project.load.project.settings.durationFrames",
        ),
      ).toBe("fit");
      expect(await s.ui(BOXES_SEEN)).toEqual(["ok", "ok", "ok", "ok"]);
      await shot(s, `boxes-${zoom}x`);
    },
  );

  it("a typed width is one entry: written, nothing moves, one Ctrl+Z takes it back", async () => {
    const { file, a, s } = await openVideo();
    await a.whenSettled(); // nothing written since the open
    const before = settingsIn(file);
    const rows = await s.ui(ROWS);
    await clickOn(s, BOX(0));
    await s.waitFor(
      "document.activeElement === document.querySelectorAll('.k-settings-pane [role=spinbutton]')[0]",
      { label: "the width box took the focus" },
    );
    for (const ch of "1280") press(s, ch);
    press(s, "Enter");
    await a.whenSettled();
    expect(settingsIn(file)).toEqual({ ...before, width: 1280 });
    expect(await s.ui(ROWS)).toEqual(rows);
    await shot(s, "typed");
    await undoInSettings(a, s);
    expect(settingsIn(file)).toEqual(before);
  });

  it("a scrubbed frame rate: shown while held, written once on release, one Ctrl+Z takes it back", async () => {
    const { file, a, s } = await openVideo();
    await a.whenSettled(); // nothing written since the open
    const text = readFileSync(file, "utf8");
    const before = settingsIn(file);
    const rows = await s.ui(ROWS);
    const from = await centreOf(s, FPS_BOX);
    const held = await hold(s, from, [from[0] + 80, from[1]]);
    await a.whenSettled();
    // held: the store shows the new rate, the file is untouched (no write per move)
    expect(await a.ui(SHOWN_FPS)).toBeGreaterThan(before.fps as number);
    expect(readFileSync(file, "utf8")).toBe(text);
    await held.up();
    await a.whenSettled();
    const after = settingsIn(file);
    expect(after.fps).toBe(await a.ui(SHOWN_FPS));
    // a new frame rate keeps the timing: the length is rescaled with it (#107)
    const fps = after.fps as number;
    expect(after).toEqual({ ...before, fps, durationFrames: lengthAt(before, fps) });
    // so are the title's own props that count frames (#269): its exit keeps its length in seconds
    const title = (
      JSON.parse(readFileSync(file, "utf8")) as {
        tracks: { clips: { id: string; props: Record<string, unknown> }[] }[];
      }
    ).tracks
      .flatMap((t) => t.clips)
      .find((c) => c.id === "title");
    expect(title?.props.exitFrames).toBe(Math.floor((14 * fps) / (before.fps as number) + 0.5));
    expect(await s.ui(ROWS)).toEqual(rows);
    await undoInSettings(a, s);
    expect(settingsIn(file)).toEqual(before);
  });

  it("a scrub cancelled with Esc writes nothing and shows the rate from before", async () => {
    const { file, a, s } = await openVideo();
    await a.whenSettled(); // nothing written since the open
    const text = readFileSync(file, "utf8");
    const fps = await a.ui(SHOWN_FPS);
    const from = await centreOf(s, FPS_BOX);
    const held = await hold(s, from, [from[0] + 80, from[1]]);
    await a.whenSettled();
    expect(await a.ui(SHOWN_FPS)).not.toBe(fps);
    press(s, "Escape");
    await held.up();
    await a.whenSettled();
    expect(await a.ui(SHOWN_FPS)).toBe(fps);
    expect(readFileSync(file, "utf8")).toBe(text);
  });

  it("a value typed right after an arrow step is its own entry", async () => {
    const { file, a, s } = await openVideo();
    await a.whenSettled(); // nothing written since the open
    const before = settingsIn(file);
    await clickOn(s, { js: FPS_BOX });
    await s.waitFor(
      "document.activeElement === document.querySelectorAll('.k-settings-pane [role=spinbutton]')[2]",
      { label: "the frame rate box took the focus" },
    );
    press(s, "Up");
    for (const ch of "50") press(s, ch);
    press(s, "Enter");
    // two project writes, one after the other (the step's and the typed value's)
    await a.whenSettled(INPUT_WAIT_MS + slowWritesMs(2, await a.slowIoMs()));
    expect(settingsIn(file).fps).toBe(50);
    // one Ctrl+Z takes back the typed value only: the step stays
    await undoInSettings(a, s);
    const fps = (before.fps as number) + 1;
    expect(settingsIn(file)).toEqual({ ...before, fps, durationFrames: lengthAt(before, fps) });
  });

  it("Length: Match Length to Final Clip is one entry; the box greys in place; one Ctrl+Z takes it back (#273)", async () => {
    const { file, a, s } = await openVideo();
    await a.whenSettled();
    const before = settingsIn(file);
    const rows = await s.ui(ROWS);
    // the two choices are segments, or a select where their titles would be cut (this window)
    const radio = `.k-settings-pane .k-settings-length [role=radio][data-value="fit"]`;
    if (await s.ui(`!!document.querySelector('${radio}')`)) await clickOn(s, radio);
    else {
      await s.ui(`document.querySelector('.k-settings-pane .k-settings-length select').focus()`);
      await stepSelect(
        s,
        `document.querySelector('.k-settings-pane .k-settings-length select')`,
        "Up",
      );
    }
    await a.whenSettled();
    expect(settingsIn(file)).toEqual({ ...before, durationFrames: "fit" });
    // hello-short's last clip ends where its set length did not: the store follows the clips
    const end = (await a.ui(`(() => {
      const d = window.__kineticPreview.store.getState().project.load.project;
      return Math.max(...d.tracks.flatMap((t) => t.clips.map((c) => c.from + c.duration)));
    })()`)) as number;
    expect(await a.ui("window.__kineticPreview.store.getState().project.length")).toBe(end);
    expect(
      await s.ui(`document.querySelector('.k-settings-pane .k-settings-length input').disabled`),
    ).toBe(true);
    expect(await s.ui(ROWS)).toEqual(rows);
    await shot(s, "length-fit");
    await undoInSettings(a, s);
    expect(settingsIn(file)).toEqual(before);
  });

  // the owner, 2026-12-06: "Length" in the label column, the choice and under it the time box in
  // the value column, at every width and Interface Size (no switch when they don't fit)
  // the label column gives up room when the values need it (the owner, 2026-12-06), so the
  // choice shows whole at 2x too
  // Settings' window at its default size (at 2x: its minimum there) and a wide one
  it.for([
    [1, null],
    [2, null],
    [1, [1400, 900]],
  ] as [number, [number, number] | null][])(
    "at Interface Size %dx in a %j Settings window (null: its default) the Length row holds its choice over its time box in the value column, and a change moves nothing",
    async ([zoom, size]) => {
      const { a, s } = await openVideo(zoom, size ?? undefined);
      await a.whenSettled();
      expect(await s.ui(LENGTH_LAYOUT)).toEqual(LAID_OUT);
      const rows = await s.ui(ROWS);
      await s.ui(`document.querySelector('.k-settings-pane .k-settings-length select').focus()`);
      await stepSelect(
        s,
        `document.querySelector('.k-settings-pane .k-settings-length select')`,
        "Up",
      );
      await a.whenSettled();
      expect(
        await a.ui(
          "window.__kineticPreview.store.getState().project.load.project.settings.durationFrames",
        ),
      ).toBe("fit");
      expect(await s.ui(ROWS)).toEqual(rows);
      expect(await s.ui(LENGTH_LAYOUT)).toEqual(LAID_OUT);
      // a wide window changes nothing: the label column keeps its full width
      if (size !== null)
        expect(
          await s.ui(
            "Math.round(document.querySelector('.k-settings-pane .k-settings-label-cell').getBoundingClientRect().width)",
          ),
        ).toBe(140);
      await shot(s, `length-${zoom}x-${size?.[0] ?? "default"}`);
    },
  );

  it("the Length row keeps its two rows even where its column has room for both on one", async () => {
    // a value column far wider than the choice and the box need: fitting never decides it
    const { a, s } = await openVideo(
      1,
      undefined,
      ".k-settings-pane .k-settings-rows { grid-template-columns: 120px 1200px auto !important; }",
    );
    await a.whenSettled();
    // (the pane scrolls sideways here, so the edge is not checked)
    expect(await s.ui(LENGTH_LAYOUT)).toMatchObject({
      whole: true,
      labelInColumn: true,
      sameLeft: true,
      boxUnderChoice: true,
      badgesOnFirstRow: true,
    });
  });
});

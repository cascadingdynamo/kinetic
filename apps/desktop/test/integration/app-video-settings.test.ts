/**
 * Editable Video settings in the real window (#107, plan Task 23 Part 1): in Settings → Project →
 * Video, a typed width and a scrubbed frame rate each reach project.json as one `updateSettings`
 * entry that one Ctrl+Z in the main window takes back; no row of the dialog moves meanwhile. The
 * project is a copy of hello-short in a temp folder, upgraded to the current format first. Set
 * KINETIC_LOOK_SHOTS=<folder> to save a screenshot of the section.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach, describe, expect, it } from "vitest";
import { copyExample } from "../helpers/example.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  INPUT_WAIT_MS,
  launchApp,
  needsFullSize,
  press,
  slowWritesMs,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

/** A copy of hello-short, opened in a fresh window, with Settings open on its Project tab. */
async function openVideo(
  zoom = 1,
  size: [number, number] = [1280, 800],
  /** A style sheet put in the page before the dialog opens. */
  css = "",
): Promise<{ file: string; a: AppHarness }> {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-video-"));
  temps.push(dir);
  const proj = join(dir, "hello-short");
  copyExample(proj);
  const file = join(proj, "project.json");
  const up = migrateText(readFileSync(file, "utf8"));
  if ("problem" in up) throw new Error(up.problem.message);
  writeFileSync(file, up.text);
  const a = await launchApp({ size });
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
  if (css !== "")
    await a.ui(`(() => {
      const s = document.createElement("style");
      s.textContent = ${JSON.stringify(css)};
      document.head.append(s);
      return 0;
    })()`);
  await a.ui("window.__kineticTest.openSettings({ tab: 'project' })");
  await a.waitFor(
    "document.querySelectorAll('[data-settings] .k-settings-pane [role=spinbutton]').length === 4",
    { label: "the Video section's boxes showed" },
  );
  await a.waitFor(ANIMATIONS_DONE, { label: "the dialog finished opening" });
  return { file, a };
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
async function centreOf(a: AppHarness, js: string): Promise<[number, number]> {
  const at = (await a.ui(`(() => {
    const r = (${js}).getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`)) as [number, number];
  const zoom = await a.zoom();
  return [Math.round(at[0] * zoom), Math.round(at[1] * zoom)];
}
const DIALOG_GONE = "!document.querySelector('[data-settings]')";

/** Saves the window as <KINETIC_LOOK_SHOTS>/video-<name>.png, when that is set. */
async function shot(a: AppHarness, name: string) {
  const shots = process.env.KINETIC_LOOK_SHOTS;
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, `video-${name}.png`), await a.capture());
}

async function closeAndUndo(a: AppHarness) {
  await clickOn(a, "[data-settings-done]");
  await a.waitFor(DIALOG_GONE, { label: "Settings closed" });
  await a.settle();
  press(a, "Z", ["control"]);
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
 * unlike the dialog's, so each box's edge is where its row's value starts (the owner,
 * 2026-12-06). Each box as `ok`, else what differs.
 */
const BOXES_SEEN = `(() => {
  const pane = document.querySelector('[data-settings] .k-settings-pane');
  const dialogBg = getComputedStyle(pane.closest('.k-dialog-sheet') ?? pane.closest('dialog')).backgroundColor;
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

describe("Video settings in Settings", () => {
  it.each([1, 2])(
    "at Interface Size %dx the number boxes are the kit's field boxes, seen on the dialog, the disabled one too",
    async (zoom) => {
      const { a } = await openVideo(zoom);
      await a.whenSettled();
      expect(await a.ui(BOXES_SEEN)).toEqual(["ok", "ok", "ok", "ok"]);
      // matching the final clip, the time box is disabled: still seen
      await a.ui(`document.querySelector('.k-settings-pane .k-settings-length select').focus()`);
      press(a, "Up");
      await a.whenSettled();
      expect(
        await a.ui(
          "window.__kineticPreview.store.getState().project.load.project.settings.durationFrames",
        ),
      ).toBe("fit");
      expect(await a.ui(BOXES_SEEN)).toEqual(["ok", "ok", "ok", "ok"]);
      await shot(a, `boxes-${zoom}x`);
    },
  );

  it("a typed width is one entry: written, nothing moves, one Ctrl+Z takes it back", async () => {
    const { file, a } = await openVideo();
    await a.whenSettled(); // nothing written since the open
    const before = settingsIn(file);
    const rows = await a.ui(ROWS);
    await clickOn(a, BOX(0));
    await a.waitFor(
      "document.activeElement === document.querySelectorAll('.k-settings-pane [role=spinbutton]')[0]",
      { label: "the width box took the focus" },
    );
    for (const ch of "1280") press(a, ch);
    press(a, "Enter");
    await a.whenSettled();
    expect(settingsIn(file)).toEqual({ ...before, width: 1280 });
    expect(await a.ui(ROWS)).toEqual(rows);
    await shot(a, "typed");
    await closeAndUndo(a);
    expect(settingsIn(file)).toEqual(before);
  });

  it("a scrubbed frame rate: shown while held, written once on release, one Ctrl+Z takes it back", async () => {
    const { file, a } = await openVideo();
    await a.whenSettled(); // nothing written since the open
    const text = readFileSync(file, "utf8");
    const before = settingsIn(file);
    const rows = await a.ui(ROWS);
    const from = await centreOf(a, FPS_BOX);
    a.press(from);
    a.moveHeld([from[0] + 80, from[1]], { steps: 8 });
    await a.whenSettled();
    // held: the store shows the new rate, the file is untouched (no write per move)
    expect(await a.ui(SHOWN_FPS)).toBeGreaterThan(before.fps as number);
    expect(readFileSync(file, "utf8")).toBe(text);
    a.release([from[0] + 80, from[1]]);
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
    expect(await a.ui(ROWS)).toEqual(rows);
    await closeAndUndo(a);
    expect(settingsIn(file)).toEqual(before);
  });

  it("a scrub cancelled with Esc writes nothing and shows the rate from before", async () => {
    const { file, a } = await openVideo();
    await a.whenSettled(); // nothing written since the open
    const text = readFileSync(file, "utf8");
    const fps = await a.ui(SHOWN_FPS);
    const from = await centreOf(a, FPS_BOX);
    a.press(from);
    a.moveHeld([from[0] + 80, from[1]], { steps: 8 });
    await a.whenSettled();
    expect(await a.ui(SHOWN_FPS)).not.toBe(fps);
    press(a, "Escape");
    a.release([from[0] + 80, from[1]]);
    await a.whenSettled();
    expect(await a.ui(SHOWN_FPS)).toBe(fps);
    expect(readFileSync(file, "utf8")).toBe(text);
  });

  it("a value typed right after an arrow step is its own entry", async () => {
    const { file, a } = await openVideo();
    await a.whenSettled(); // nothing written since the open
    const before = settingsIn(file);
    await clickOn(a, { js: FPS_BOX });
    await a.waitFor(
      "document.activeElement === document.querySelectorAll('.k-settings-pane [role=spinbutton]')[2]",
      { label: "the frame rate box took the focus" },
    );
    press(a, "Up");
    for (const ch of "50") press(a, ch);
    press(a, "Enter");
    // two project writes, one after the other (the step's and the typed value's)
    await a.whenSettled(INPUT_WAIT_MS + slowWritesMs(2, await a.slowIoMs()));
    expect(settingsIn(file).fps).toBe(50);
    // one Ctrl+Z takes back the typed value only: the step stays
    await closeAndUndo(a);
    const fps = (before.fps as number) + 1;
    expect(settingsIn(file)).toEqual({ ...before, fps, durationFrames: lengthAt(before, fps) });
  });

  it("Length: Match Length to Final Clip is one entry; the box greys in place; one Ctrl+Z takes it back (#273)", async () => {
    const { file, a } = await openVideo();
    await a.whenSettled();
    const before = settingsIn(file);
    const rows = await a.ui(ROWS);
    // the two choices are segments, or a select where their titles would be cut (this window)
    const radio = `.k-settings-pane .k-settings-length [role=radio][data-value="fit"]`;
    if (await a.ui(`!!document.querySelector('${radio}')`)) await clickOn(a, radio);
    else {
      await a.ui(`document.querySelector('.k-settings-pane .k-settings-length select').focus()`);
      press(a, "Up");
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
      await a.ui(`document.querySelector('.k-settings-pane .k-settings-length input').disabled`),
    ).toBe(true);
    expect(await a.ui(ROWS)).toEqual(rows);
    await shot(a, "length-fit");
    await closeAndUndo(a);
    expect(settingsIn(file)).toEqual(before);
  });

  // the owner, 2026-12-06: "Length" in the label column, the choice and under it the time box in
  // the value column, at every width and Interface Size (no switch when they don't fit)
  // the label column gives up room when the values need it (the owner, 2026-12-06), so the
  // choice shows whole at 2x too
  it.for([
    [1, [1280, 800]],
    [2, [1280, 800]],
    [1, [2259, 1271]],
  ] as [number, [number, number]][])(
    "at Interface Size %dx in a %j window the Length row holds its choice over its time box in the value column, and a change moves nothing",
    async ([zoom, size], ctx) => {
      const { a } = await openVideo(zoom, size);
      // what is measured is the layout in a window of that size: not in one a smaller screen shrank
      await needsFullSize(a, size, ctx);
      await a.whenSettled();
      expect(await a.ui(LENGTH_LAYOUT)).toEqual(LAID_OUT);
      const rows = await a.ui(ROWS);
      await a.ui(`document.querySelector('.k-settings-pane .k-settings-length select').focus()`);
      press(a, "Up");
      await a.whenSettled();
      expect(
        await a.ui(
          "window.__kineticPreview.store.getState().project.load.project.settings.durationFrames",
        ),
      ).toBe("fit");
      expect(await a.ui(ROWS)).toEqual(rows);
      expect(await a.ui(LENGTH_LAYOUT)).toEqual(LAID_OUT);
      // a wide window changes nothing: the label column keeps its full width
      if (size[0] === 2259)
        expect(
          await a.ui(
            "Math.round(document.querySelector('.k-settings-pane .k-settings-label-cell').getBoundingClientRect().width)",
          ),
        ).toBe(140);
      await shot(a, `length-${zoom}x-${size[0]}`);
    },
  );

  it("the Length row keeps its two rows even where its column has room for both on one", async () => {
    // a value column far wider than the choice and the box need: fitting never decides it
    const { a } = await openVideo(
      1,
      [1280, 800],
      ".k-settings-pane .k-settings-rows { grid-template-columns: 120px 1200px auto !important; }",
    );
    await a.whenSettled();
    // (the pane scrolls sideways here, so the edge is not checked)
    expect(await a.ui(LENGTH_LAYOUT)).toMatchObject({
      whole: true,
      labelInColumn: true,
      sameLeft: true,
      boxUnderChoice: true,
      badgesOnFirstRow: true,
    });
  });
});

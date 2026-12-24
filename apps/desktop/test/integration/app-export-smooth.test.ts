/**
 * Whether editing stays smooth while a video is exported (#65). A measurement, not a check: it
 * runs only through `npm run measure:export-smooth` (scripts/export-smooth.mjs), and what it finds
 * is a result, not a failure. The limits: ../helpers/smooth-report.ts.
 *
 * One app, and in every round the same editing with and without an export, the one that goes first
 * by turns, so that the computer's other load falls on both:
 * - whole: playing, with sound, while a short export starts, draws, is checked and saved;
 * - play, scrub, drag, type: playing with sound, dragging the playhead over the ruler, dragging a clip on the
 *   Timeline, and typing a clip's rotation, each while a long export draws.
 *
 * The window is off-screen. Chromium doesn't throttle it (the test asks), and the frames that
 * really reached main are timed beside the page's own. Its frames come from a 60 Hz timer instead of a
 * screen, and each is copied to main, with and without an export. At the end the page is made slow
 * on purpose, to show that the measurement sees it.
 *
 * The sound goes the whole way to an output without a device (test apps have no other), so nothing
 * is heard. Not measured: how soon a typed value or a dragged clip shows in the Preview.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { ExportState } from "../../src/shared/exports.js";
import { pngFile } from "../helpers/media-files.js";
import { median, percentile, report, type Stretch } from "../helpers/smooth-report.js";
import { wavFile } from "../helpers/sound-bytes.js";
import { clickOn, FRAMES_WAIT_MS, press, typeText } from "./app-harness.js";
import { numberInput, select } from "./inspector-window.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, TL, timelineWindows } from "./timeline-window.js";

const asked = process.env.KINETIC_EXPORT_SMOOTH;
const run = JSON.parse(asked ?? "{}") as { project: string; rounds: number; out?: string };
const heavy = run.project === "heavy";

/** Long enough that no export ends while something is measured beside it. */
const LENGTH = 36_000;
/** Frames of the short export. */
const SHORT = heavy ? 120 : 900;
/** Seconds of sound from the start: longer than any stretch plays. */
const SOUND_S = 60;
/** How far the playhead is dragged to each side of the ruler's middle, as a part of its width. The
    project ends at 0.3 (extent.ts); beyond it the playhead would rest on the last frame. */
const SCRUB = 0.28;
/** Input events or waits of a stretch, one every STEP_MS. */
const STEPS = 250;
const STEP_MS = 16;
const EXPORTS = "window.kinetic.exports";
const SESSION = `${STORE}.project.sessionId`;

const { project, openTimeline } = timelineWindows();

/** A 1080p project with sound: moving shapes and words, or with them a slow component and large pictures. */
function film(): string {
  const move = (clip: string, to: number) => ({
    x: {
      keyframes: [
        { id: `${clip}-a`, frame: 0, value: 0 },
        { id: `${clip}-b`, frame: 600, value: to },
      ],
    },
  });
  const clip = (id: string, component: string, props: object, more: object = {}) => ({
    ...{ id, component, from: 0, duration: LENGTH, props, ...more },
  });
  const track = (id: string, ...clips: object[]) => ({
    id: `track-${id}`,
    name: id,
    kind: "visual",
    clips,
  });
  const pictures = heavy ? ["one", "two", "three"] : [];
  const doc = timelineProject([
    // the clip that is dragged and typed for: short enough to be moved, on a track of its own
    track(
      "hand",
      clip("held", "Rect", { w: 300, h: 300, fill: "#ff6a4d" }, { from: 8000, duration: 9000 }),
    ),
    track(
      "words",
      clip("text", "Rect", { w: 700, h: 120, radius: 40 }, { transform: move("text", 300) }),
    ),
    track("shape", clip("shape", "Rect", { fill: "#30c0c0" }, { transform: move("shape", -300) })),
    ...(heavy ? [track("slow", clip("slow", "Slow", {}))] : []),
    ...pictures.map((id, i) =>
      track(
        id,
        clip(
          id,
          "Image",
          { asset: `picture-${id}`, w: 900 - i * 200, h: 600 - i * 100 },
          { transform: move(id, 200) },
        ),
      ),
    ),
    track("back", clip("back", "Gradient", { from: "#101040", to: "#401010" })),
    {
      ...{ id: "track-music", name: "music", kind: "audio" },
      clips: [{ id: "music", asset: "tone", from: 0, duration: SOUND_S * 30, volume: 0.6 }],
    },
  ]);
  const dir = project({
    ...doc,
    assets: [
      { id: "tone", type: "audio", path: "assets/tone.wav" },
      ...pictures.map((id) => ({
        id: `picture-${id}`,
        type: "image",
        path: `assets/${id}.png`,
      })),
    ],
  });
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(
    join(dir, "assets", "tone.wav"),
    wavFile(48_000 * SOUND_S, { rate: 48_000, channels: 2 }),
  );
  for (const [i, id] of pictures.entries())
    writeFileSync(
      join(dir, "assets", `${id}.png`),
      pngFile(6000, 4000, { alpha: true, fill: 90 + i * 40 }),
    );
  // about 25 ms a frame on the Mac it was written on
  writeFileSync(
    join(dir, "components", "Slow.ts"),
    `import { defineComponent } from "kinetic";
export default defineComponent({ name: "Slow", props: {}, draw(ctx, _p, { frame }) {
  let n = frame;
  for (let i = 0; i < 2_500_000; i++) n = Math.sin(n + i);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(100 + Math.abs(n) * 50, 100, 200, 200);
} });`,
  );
  return dir;
}

/** The playhead on the clip that is edited, so that the Preview draws each change. */
const HELD_SHOWN = `(${STORE}.setFrame(12000), 0)`;

/** Notes, in the page, each animation frame, each new picture, how long each input waited for the
    end of the next frame (whether or not its change was in it), and each block of sound. */
const RECORD = `(() => {
  const r = (window.__smooth = { gaps: [], inputs: [], pictures: [], sound: [], waiting: [], slow: 0 });
  window.__kineticPreview.sound.watch = (b) => r.sound.push(b.held ? "held" : b.late ? "late" : "ok");
  const canvas = document.querySelector("[data-preview-canvas]");
  let last = 0, shown = canvas.dataset.shown, at = 0, n = 0;
  r.note = (e) => r.waiting.push(e.timeStamp);
  for (const type of ["pointermove", "keydown"]) window.addEventListener(type, r.note, true);
  const after = new MessageChannel();
  after.port1.onmessage = () => {
    const now = performance.now();
    for (const t of r.waiting.splice(0)) r.inputs.push(now - t);
  };
  const frame = () => {
    // the callback's own argument is when the frame was due, not when it came
    const t = performance.now();
    if (last) r.gaps.push(t - last);
    last = t;
    if (canvas.dataset.shown !== shown) {
      if (at) r.pictures.push(t - at);
      [shown, at] = [canvas.dataset.shown, t];
    }
    if (r.waiting.length) after.port2.postMessage(0);
    if (r.slow && ++n % 5 === 0) for (const end = performance.now() + r.slow; performance.now() < end; );
    r.raf = requestAnimationFrame(frame);
  };
  r.raf = requestAnimationFrame(frame);
})()`;
const READ = `(() => {
  const r = window.__smooth;
  cancelAnimationFrame(r.raf);
  for (const type of ["pointermove", "keydown"]) window.removeEventListener(type, r.note, true);
  window.__kineticPreview.sound.watch = null;
  return { gaps: r.gaps, inputs: r.inputs, pictures: r.pictures, sound: r.sound };
})()`;

it.skipIf(!asked)(
  "measures editing with and without an export beside it",
  { timeout: 30 * 60_000 },
  async () => {
    const a = await openTimeline(film(), true, [1600, 1000]);
    await a.ui(`(${EXPORTS}.onState((s) => { window.__export = s; }), 0)`);
    await a.waitFor("document.querySelector('[data-preview-canvas]')?.dataset.shown === '0'", {
      timeoutMs: FRAMES_WAIT_MS,
    });
    expect(await a.ui(`${STORE}.clipErrors`)).toEqual([]);
    expect(await a.mainThrottling()).toBe(false);
    expect(await a.ui("document.visibilityState")).toBe("visible");
    const all: Stretch[] = [];

    const state = async () => (await a.ui("window.__export")) as ExportState | undefined;
    const drawn = (s?: ExportState) => (s?.state === "running" ? s.done : 0);
    const start = async (last: number) => {
      const answer = await a.ui(`${EXPORTS}.place(${SESSION}).then(() => ${EXPORTS}.start({
        sessionId: ${SESSION}, name: "teaser", replace: true, range: { first: 0, last: ${last} } }))`);
      // the short one's video is there from the round before: asked once, then replaced
      if ((answer as { exists?: boolean }).exists) return void (await start(last));
      expect(answer).toMatchObject({ ok: true });
    };
    const cancel = async () => {
      const s = await state();
      await a.ui(`(${EXPORTS}.cancel(${s?.id}), 0)`);
      await a.waitFor(`window.__export.state === "cancelled"`, { timeoutMs: FRAMES_WAIT_MS });
    };

    /** Runs `edit` between two looks at everything that is measured. */
    const measure = async (
      about: Pick<Stretch, "round" | "kind" | "exporting">,
      edit: () => Promise<unknown>,
      slow = 0,
    ) => {
      const load = loadavg()[0] ?? 0;
      const before = drawn(await state());
      await a.pace();
      await a.ui(`${RECORD}, window.__smooth.slow = ${slow}, 0`);
      await edit();
      const seen = (await a.ui(READ)) as Pick<Stretch, "gaps" | "inputs" | "pictures" | "sound">;
      const { mainLag, painted } = await a.pace();
      const seconds = seen.gaps.reduce((n, g) => n + g, 0) / 1000;
      const stretch: Stretch = {
        ...about,
        ...seen,
        mainLag,
        painted: painted.slice(1).map((at, i) => at - (painted[i] ?? at)),
        exported: Math.max(0, drawn(await state()) - before) / seconds,
        load,
      };
      return stretch;
    };
    /** `step(n)` every STEP_MS, as a steady hand. */
    const paced = async (step: (n: number) => void) => {
      for (let n = 0; n < STEPS; n++) {
        step(n);
        await new Promise((r) => setTimeout(r, STEP_MS));
      }
    };
    /** From the middle to one side, to the other and back, twice, as a part from -1 to 1. */
    const sway = (n: number) => Math.sin((n / STEPS) * 4 * Math.PI);
    const centre = async (selector: string) => {
      const [x, y, w] = (await a.ui(`(() => {
        const r = document.querySelector('${selector}').getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2, r.width]; })()`)) as [
        number,
        number,
        number,
      ];
      return { x: Math.round(x), y: Math.round(y), w };
    };

    const playing = async (work: () => Promise<unknown>) => {
      // out of the field typed in before, where Space is a character
      await a.ui(`(document.activeElement?.blur(), ${STORE}.setFrame(0), 0)`);
      press(a, "Space");
      await a.waitFor(`${STORE}.playback.playing`);
      const stretch = await work();
      press(a, "Space");
      await a.waitFor(`!${STORE}.playback.playing`);
      expect((stretch as Stretch).sound.length, "no sound was played").toBeGreaterThan(10);
      return stretch as Stretch;
    };
    const dragged = async (
      selector: string,
      reach: number,
      work: (go: () => Promise<void>) => Promise<Stretch>,
    ) => {
      const { x, y, w } = await centre(selector);
      a.press([x, y]);
      const stretch = await work(() =>
        paced((n) => a.moveHeld([Math.round(x + sway(n) * w * reach), y])),
      );
      return { x, y, stretch };
    };
    /** The dragged and typed-for clip's rotation, as the project has it. */
    const rotation = () =>
      a.ui(`${STORE}.project.load.project.tracks.flatMap((t) => t.clips)
        .find((c) => c.id === "held").transform?.rotation ?? 0`);
    const ROTATION = numberInput("inspector.transform", "Rotation");

    const edits: Record<
      string,
      (about: Pick<Stretch, "round" | "kind" | "exporting">) => Promise<Stretch>
    > = {
      play: (about) => playing(() => measure(about, () => paced(() => {}))),
      scrub: async (about) => {
        const { x, y, stretch } = await dragged(`${TL} .k-scrubber`, SCRUB, (go) =>
          measure(about, go),
        );
        a.release([x, y]);
        await a.settle();
        return stretch;
      },
      drag: async (about) => {
        await a.ui(HELD_SHOWN);
        const held = `${TL} [data-clip="held"]`;
        const { x, y, stretch } = await dragged(held, 0.5, (go) => measure(about, go));
        // it was the clip that moved, not a press beside it
        a.moveHeld([x + 60, y]);
        await a.settle();
        expect((await centre(held)).x).not.toBe(x);
        press(a, "Escape");
        a.release([x, y]);
        await a.whenSettled();
        return stretch;
      },
      type: async (about) => {
        await a.ui(HELD_SHOWN);
        await select(a, ["held"]);
        await a.waitFor(`!!${ROTATION}`);
        await clickOn(a, { js: ROTATION });
        await a.waitFor(`document.activeElement === ${ROTATION}`);
        const before = await rotation();
        // other digits than the stretch before typed, so that the last value is a new one
        const digits = about.round * 2 + Number(about.exporting);
        const stretch = await measure(about, () =>
          paced((n) => {
            // a key about every 80 ms: two digits, Enter (which saves), and all of it selected again
            const at = Math.floor(n / 5);
            if (n % 5 !== 0) return;
            if (at % 4 === 0) void a.ui(`(${ROTATION}.focus(), ${ROTATION}.select(), 0)`);
            else if (at % 4 === 3) press(a, "Enter");
            else typeText(a, String(1 + ((at + digits) % 9)));
          }),
        );
        press(a, "Escape");
        await a.whenSettled();
        expect(await rotation()).not.toBe(before);
        return stretch;
      },
    };

    let shortMs = 4000;
    for (let round = 1; round <= run.rounds; round++) {
      for (const exporting of round % 2 ? [false, true] : [true, false]) {
        all.push(
          await playing(() =>
            measure({ round, kind: "whole", exporting }, async () => {
              if (!exporting) {
                // as long as the last short export took
                await new Promise((r) => setTimeout(r, shortMs));
                return;
              }
              const from = performance.now();
              await start(SHORT - 1);
              await a.waitFor(`window.__export.state !== "running"`, { timeoutMs: 120_000 });
              shortMs = Math.round(performance.now() - from);
              const end = await state();
              expect(end, JSON.stringify(end)).toMatchObject({ state: "done", frames: SHORT });
            }),
          ),
        );
        if (exporting) {
          await start(LENGTH - 1);
          await a.waitFor(`window.__export.state === "running" && window.__export.done > 0`, {
            timeoutMs: FRAMES_WAIT_MS,
          });
        }
        for (const [kind, edit] of Object.entries(edits)) {
          const stretch = await edit({ round, kind, exporting });
          all.push(stretch);
          if (exporting)
            expect(stretch.exported, `${kind}: the export stood still`).toBeGreaterThan(0);
          const s = await state();
          expect(s?.state === "running" && s.done < s.total).toBe(exporting);
        }
        if (exporting) await cancel();
      }
    }
    const control = await playing(() =>
      measure({ round: 0, kind: "control", exporting: false }, () => paced(() => {}), 40),
    );
    const held = percentile(control.gaps, 0.95);
    expect(held, "a page held up 40 ms every fifth frame doesn't show").toBeGreaterThanOrEqual(40);
    const said = [
      `${run.project} project, 1080 × 1920, ${run.rounds} rounds, ${cpus()[0]?.model}, ${cpus().length} cores`,
      `short export: ${SHORT} frames in ${shortMs} ms, start to saved`,
      "",
      report(all),
      "",
      `Control, the page held up 40 ms every fifth frame: frame p95 ${held.toFixed(1)} ms, median ${median(control.gaps).toFixed(1)}.`,
    ].join("\n");
    console.log(said);
    if (run.out) writeFileSync(run.out, JSON.stringify({ run, all, control }));
  },
);

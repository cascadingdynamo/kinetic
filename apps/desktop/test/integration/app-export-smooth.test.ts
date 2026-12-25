/**
 * Whether editing stays smooth while a video is exported (#65). A measurement, not a check: it
 * runs only through `npm run measure:export-smooth` (scripts/export-smooth.mjs), and what it finds
 * is a result, not a failure. The limits: ../helpers/smooth-report.ts.
 *
 * One app, and in every round the same editing (./export-editing.ts) with and without an export,
 * the one that goes first by turns, so that the computer's other load falls on both:
 * - whole: playing, with sound, while a short export starts, draws, is checked and saved;
 * - play, scrub, drag, type: each while a long export draws.
 *
 * At the end the page is made slow on purpose, to show that the measurement sees it.
 */
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { expect, it } from "vitest";
import { median, percentile, report, type Stretch } from "../helpers/smooth-report.js";
import { wavFile } from "../helpers/sound-bytes.js";
import { FRAMES_WAIT_MS } from "./app-harness.js";
import { EXPORTS, editing, film } from "./export-editing.js";
import { timelineWindows } from "./timeline-window.js";

const asked = process.env.KINETIC_EXPORT_SMOOTH;
const run = JSON.parse(asked ?? "{}") as { project: string; rounds: number; out?: string };
const heavy = run.project === "heavy";

/** Long enough that no export ends while something is measured beside it. */
const LENGTH = 36_000;
/** Frames of the short export. */
const SHORT = heavy ? 120 : 900;
/** Seconds of sound from the start: longer than any stretch plays. */
const SOUND_S = 60;
const { project, openTimeline } = timelineWindows();

it.skipIf(!asked)(
  "measures editing with and without an export beside it",
  { timeout: 30 * 60_000 },
  async () => {
    const sound = wavFile(48_000 * SOUND_S, { rate: 48_000, channels: 2 });
    const dir = film(project, {
      ...{ length: LENGTH, moving: 600, heavy },
      sound: { file: sound, frames: SOUND_S * 30 },
    });
    const a = await openTimeline(dir, true, [1600, 1000]);
    const { state, start, measure, paced, playing, edits } = await editing(a, {
      length: LENGTH,
      steps: 250,
    });
    const all: Stretch[] = [];
    const cancel = async () => {
      const s = await state();
      await a.ui(`(${EXPORTS}.cancel(${s?.id}), 0)`);
      await a.waitFor(`window.__export.state === "cancelled"`, { timeoutMs: FRAMES_WAIT_MS });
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

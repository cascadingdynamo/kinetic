/**
 * A long export in the real app (#441): its memory, editing beside it from the start to the saved
 * file, and that file. A measurement, not a check: it runs only through
 * `npm run measure:export-long` (scripts/export-long.mjs), on a Mac, and a limit it is over is a
 * result, not a failure. The limits: ../helpers/long-report.ts. The script has the build that ships
 * made for it; started without the script, with its variable, it measures the test's build. The
 * result says which it was.
 *
 * Each length has an app of its own, since one that has exported before uses that memory again. Its
 * memory is looked at about once a second, and it is edited all the time (./export-editing.ts):
 * some rounds without an export; then beside one, started as the dialog does, until the file is
 * saved, with a round of its own for the first seconds and for the check at the end; and some
 * rounds without one again. Then the app is closed, and every picture of the file is decoded, and
 * its sound around the first and the last beat.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SOUND_RATE } from "@kinetic/engine";
import { expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { stageBuildEnv } from "../../../../scripts/package/stage.mjs";
// @ts-expect-error plain .mjs script
import { builtInMode } from "../../bin/stale.mjs";
import { estimatedBytes } from "../../src/main/export-checks.js";
import { around, beats, findBeats } from "../helpers/beats.js";
import { type LongRun, type LongStretch, longReport } from "../helpers/long-report.js";
import { MemoryWatch } from "../helpers/memory-watch.js";
import { FRAMES_WAIT_MS } from "./app-harness.js";
import { startDriver } from "./electron-harness.js";
import { EXPORTS, editing, film } from "./export-editing.js";
import { readSound } from "./read-sound.js";
import { STORE, timelineWindows } from "./timeline-window.js";

const asked = process.env.KINETIC_EXPORT_LONG;
const run = JSON.parse(asked ?? '{"minutes":[0]}') as { minutes: number[]; out?: string };
const FPS = 30;
/** Rounds without an export, before it and after it. The more are first: the page takes more memory
    for a while when it is edited, and that isn't the export's. */
const [BEFORE, AFTER] = [8, 4];
const SILENT = ["--mute-audio"];
const DESKTOP = fileURLToPath(new URL("../..", import.meta.url));

const { project, openTimeline } = timelineWindows();
const results: object[] = [];

it.skipIf(!asked).each(run.minutes)(
  "measures an export of %i minutes, and editing beside it",
  { timeout: 30 * 60_000 },
  async (minutes) => {
    const seconds = 60 * minutes;
    const frames = seconds * FPS;
    // over a soft tone, so that the export's own check has something to compare all the time
    const { file: sound, ...tone } = beats(seconds, SOUND_RATE, 2, 0.1);
    const dir = film(project, { length: frames, moving: frames, sound: { file: sound, frames } });
    const beside = dirname(dir);
    const program = createRequire(import.meta.url)("electron") as unknown as string;
    const watch = new MemoryWatch({ program, minFreeMb: 1024, dir: beside, pauseMs: 800 });
    const stretches: LongStretch[] = [];
    const inTheApp = async () => {
      const a = await openTimeline(dir, true, [1600, 1000], undefined, undefined, SILENT);
      watch.page = await a.rendererPid();
      const { state, start, measure, paced, playing, edits } = await editing(a, {
        length: frames,
        steps: 125,
      });
      await a.ui(`(${EXPORTS}.onState((s) => {
        (window.__times ??= {})[s.state === "running" ? s.step : s.state] ??= Date.now(); }), 0)`);
      await watch.more(5);

      const kinds = Object.entries(edits);
      let round = 0;
      const without = async (rounds: number) => {
        for (const last = round + rounds; round < last; ) {
          round++;
          for (const [kind, edit] of kinds)
            stretches.push({ ...(await edit({ round, kind, exporting: false })), at: 0 });
        }
      };
      await without(BEFORE);

      let pressed = 0;
      let part: LongStretch["part"] = "start";
      const first = await playing(() =>
        measure({ round: ++round, kind: "play", exporting: true }, async () => {
          pressed = Date.now();
          await start(frames - 1);
          await paced(() => {});
        }),
      );
      stretches.push({ ...first, part, at: 0 });
      let seen = 0;
      /** The export as it is; with less left to draw than it drew beside the last stretch, only once
          the check has begun: that is over in about two seconds, and a stretch that ran over into it
          would leave it none of its own. */
      const ready = async () => {
        const is = await state();
        if (is?.state !== "running" || is.step !== "drawing") return is;
        const meanwhile = is.done - seen;
        seen = is.done;
        if (is.total - is.done > meanwhile) return is;
        await a.waitFor(`window.__export.step !== "drawing"`, { timeoutMs: FRAMES_WAIT_MS });
        return await state();
      };
      let now = await ready();
      for (let next = 1; now?.state === "running"; next++) {
        const checking = now.step === "checking";
        if (next === kinds.length || (checking && part !== "check")) {
          [next, part] = [0, checking ? "check" : "drawing"];
          round++;
        }
        const [kind, edit] = kinds[next] as (typeof kinds)[number];
        const stretch = await edit({ round, kind, exporting: true });
        stretches.push({ ...stretch, part, at: now.done / now.total });
        now = await ready();
      }
      if (now?.state !== "done") throw new Error(JSON.stringify(now));

      await without(AFTER);
      expect(await a.ui(`${STORE}.clipErrors`)).toEqual([]);
      const { done, ...steps } = (await a.ui("window.__times")) as Record<
        "drawing" | "checking" | "done",
        number
      >;
      // fails when the memory couldn't be read
      await watch.more(1);
      await watch.end();
      await a.quit("cleanup");
      return { exported: now, times: { pressed, ...steps, saved: done } };
    };
    const { exported, times } = await inTheApp()
      .catch((e: unknown) => {
        throw watch.stopped ? new Error(watch.stopped) : e;
      })
      .finally(() => watch.end());

    const places = [0, (seconds - 1) * SOUND_RATE];
    const driver = await startDriver({ args: SILENT });
    const got = await readSound(
      driver,
      { dir: beside, out: join(dir, "teaser.mp4"), fps: FPS },
      places.map(around),
    ).finally(() => driver.quit());
    const json = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
    const { width, height, bytes, failedClips } = exported;
    const result: LongRun = {
      ...{ frames, fps: FPS, stretches, looks: watch.looks, times },
      file: {
        ...{ bytes, failedClips, sound: exported.sound },
        estimate: estimatedBytes({ width, height, fps: FPS, total: frames }, true),
        ...{ pictures: got.pictures, pictureSeconds: got.videoEnd, soundSeconds: got.end },
        beats: findBeats(json, { tone }, 0, places, got.found),
      },
    };
    const { text, over } = longReport(result);
    // from what the build itself noted, not from what was asked for
    const build = builtInMode(DESKTOP, stageBuildEnv())
      ? "the build that ships"
      : "the test's build";
    const title = `A video of ${minutes} min, ${width} × ${height} at ${FPS} fps, ${build}, with the test's main program, ${cpus()[0]?.model}, ${cpus().length} cores`;
    console.log(`## ${title}\n\n${text}`);
    results.push({ title, build, over, ...result });
    if (run.out) writeFileSync(run.out, JSON.stringify(results));
  },
);

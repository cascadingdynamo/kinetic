/**
 * How much memory large pictures cost in the real app (design 2026-12-21, "Required before import
 * is called complete"). A measurement, not a check: it runs only through
 * `npm run measure:import-memory` (scripts/import-memory.mjs), on a Mac, and a phase that runs out
 * of memory or time is a result, not a failure. What the figures are: ../helpers/memory-watch.ts.
 *
 * Each case is a new app on a new project. The five phases:
 * - import: the pictures are dropped on the Timeline, copied, decoded and shown;
 * - idle editing: one small edit, which loads the project again, then about ten quiet seconds
 *   (so the peak is the edit's, and the settled figure that of an app nobody touches);
 * - preview: a second of playback in each picture's clip;
 * - export from the app: a second of each picture, asked for as the dialog does, until the file is
 *   saved. The clips are made that short before the phase begins;
 * - export: `kinetic export` of the same, with the app closed.
 */
import { rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { arch, cpus, loadavg, release, totalmem } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { ExportStart, ExportState } from "../../src/shared/exports.js";
import {
  copyPicture,
  makePicture,
  type PictureFormat,
  pictureSize,
} from "../helpers/large-pictures.js";
import {
  type CaseResult,
  type MemoryResult,
  markdown,
  notExported,
  PHASES,
  type PhaseResult,
} from "../helpers/memory-report.js";
import { computerMemory, MemoryWatch, memoryOf, peakOf } from "../helpers/memory-watch.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import type { AppHarness } from "./app-harness.js";
import { runCli } from "./electron-harness.js";
import { EXPORTS, SESSION } from "./export-editing.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, TL, timelineWindows } from "./timeline-window.js";

interface Options {
  sizes: (number | "max")[];
  formats: PictureFormat[];
  counts: number[];
  repeat: number;
  minFreeGb: number;
  out: string;
}
const asked = process.env.KINETIC_IMPORT_MEMORY;
const options: Options = JSON.parse(
  asked ?? '{"sizes":[],"formats":[],"counts":[],"repeat":1,"minFreeGb":2,"out":""}',
);

/** A phase that takes longer is reported as out of time. */
const PHASE_MS = 5 * 60_000;
/** Looks at the memory, 4 or fewer a second, until it counts as settled. */
const REST = 20;
const IDLE = 40;
/** What the app uses without pictures, for deciding whether to start a case. A guess. */
const APP_MB = 1500;

const DOC = `${STORE}.project.load.project`;
/** Clips of `frames` frames, one after another: a second of each picture. */
const SECOND = 30;

const cases = options.sizes
  .flatMap((size) =>
    // two of the largest wouldn't fit in one app: the decoded picture alone is 2 GB
    (size === "max" ? [1] : options.counts).flatMap((count) =>
      options.formats.map((format) => ({ size: pictureSize(size), count, format })),
    ),
  )
  .map((c) => ({ ...c, decodedMb: (c.count * c.size.width * c.size.height * 4) / 2 ** 20 }))
  // the smallest first: when the computer runs short, only larger ones are lost
  .sort((a, b) => a.decodedMb - b.decodedMb);

const result: MemoryResult = {
  computer: `${cpus()[0]?.model ?? arch()}, ${Math.round(totalmem() / 2 ** 30)} GB, Darwin ${release()}`,
  started: new Date().toISOString(),
  options,
  cases: [],
};
function save() {
  writeFileSync(join(options.out, "result.json"), JSON.stringify(result, null, 2));
  writeFileSync(join(options.out, "result.md"), markdown(result));
}

const words = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

/** Runs one phase, and says how it went whatever happens in it. */
async function measure(
  watch: MemoryWatch,
  phase: PhaseResult["phase"],
  rest: number,
  act: () => Promise<unknown>,
): Promise<PhaseResult> {
  const first = watch.looks.length - 1;
  const here = watch.looks[first]?.processes ?? [];
  const started = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seconds: number | undefined;
  let result = "ok";
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`out of time after ${PHASE_MS / 60_000} min`)),
        PHASE_MS,
      );
    });
    await Promise.race([act(), late]);
    seconds = (performance.now() - started) / 1000;
    await watch.more(rest);
    // the app starts these again by itself, with less in memory than before
    const now = new Set(watch.looks.at(-1)?.processes.map((p) => p.pid));
    const gone = here.filter((p) => (p.kind === "page" || p.kind === "gpu") && !now.has(p.pid));
    if (gone.length) throw new Error(`the ${gone.map((p) => p.kind).join(" and ")} process ended`);
  } catch (e) {
    result = watch.stopped ? `stopped, ${watch.stopped}` : words(e);
  } finally {
    clearTimeout(timer);
  }
  const looks = watch.looks.slice(Math.max(first, 0));
  const [start, last] = [looks[0], looks.at(-1)];
  return {
    phase,
    result,
    ...(seconds === undefined ? {} : { seconds }),
    ...(start && last ? { before: memoryOf(start), peak: peakOf(looks) } : {}),
    ...(last && result === "ok" ? { settled: memoryOf(last) } : {}),
  };
}

const run = (a: AppHarness, id: string) =>
  a.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(() => 0)`);
const long = { timeoutMs: PHASE_MS };

/** `whenSettled`, but a page that is busy for longer than one barrier waits (10 s) is slow here, not
    wrong: asked again until the phase is out of time. */
async function settled(a: AppHarness): Promise<void> {
  const until = performance.now() + PHASE_MS;
  for (;;)
    try {
      return await a.whenSettled(PHASE_MS);
    } catch (e) {
      // timing-budget: a hang bound, the phase's own
      if (!/barrier/.test(words(e)) || performance.now() > until) throw e;
    }
}

/** Fails when the project has an error: a picture that can't be decoded is one, and the figures
    of an app that doesn't show it say nothing. */
async function allShown(a: AppHarness): Promise<void> {
  const wrong = await a.ui(
    `JSON.stringify([...${STORE}.problems.filter((p) => p.severity === "error"),
      ...${STORE}.clipErrors]).slice(0, 250)`,
  );
  if (wrong !== "[]") throw new Error(`not shown: ${wrong}`);
}

async function dropOnTimeline(a: AppHarness, files: string[]): Promise<void> {
  // the middle of the empty lane, as app-import.test.ts finds it
  const at = (await a.ui(`(() => {
    const r = document.querySelector('${TL} .k-tl-lanes').getBoundingClientRect();
    const h = document.querySelector('${TL} .k-tl-head').getBoundingClientRect().height;
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + h * 1.5) };
  })()`)) as { x: number; y: number };
  await a.dragFiles("dragEnter", files, at);
  await a.dragFiles("dragOver", files, at);
  await a.waitFor(`!!document.querySelector('${TL} .k-tl-ghost')`);
  await a.dragFiles("drop", files, at);
  await a.waitFor(`${DOC}.assets.length === ${files.length}`, long);
  await settled(a);
  await allShown(a);
}

const PICTURES = `${DOC}.tracks.find((t) => t.id === "top").clips`;
async function smallEdit(a: AppHarness): Promise<void> {
  const from = (await a.ui(`${PICTURES}[0].from`)) as number;
  await run(a, "clip.nudgeRight"); // the pictures are still selected
  await a.waitFor(`${PICTURES}[0].from === ${from + 1}`, long);
  await settled(a);
  await allShown(a);
}

async function playEach(a: AppHarness): Promise<void> {
  for (const from of (await a.ui(`${PICTURES}.map((c) => c.from)`)) as number[]) {
    await a.ui(`(${STORE}.setFrame(${from}), 0)`);
    await run(a, "playback.toggle");
    await a.waitFor(`${STORE}.playback.frame >= ${from + SECOND}`, long);
    await run(a, "playback.toggle");
    await a.waitFor(`!${STORE}.playback.playing`);
  }
  await settled(a);
  await allShown(a);
}

/** Leaves a second of each picture, one after another from the first frame on, for the exports. */
async function secondOfEach(a: AppHarness): Promise<void> {
  const clips = (await a.ui(PICTURES)) as { id: string; from: number }[];
  const calls = clips.flatMap(({ id, from }, i) => [
    { type: "trimClip", payload: { clip: id, edge: "end", frame: from + SECOND } },
    { type: "moveClips", payload: { clips: [id], by: i * SECOND - from } },
  ]);
  await a.ui(
    `window.__kineticTest.history.applyBatch(${JSON.stringify(calls)}, { by: "you" }).then(() => 0)`,
  );
  await settled(a);
  const now = (await a.ui(`${PICTURES}.map((c) => [c.from, c.duration])`)) as number[][];
  expect(now).toEqual(clips.map((_, i) => [i * SECOND, SECOND]));
  await allShown(a);
}

/** Exports the first `frames` frames from the open app. */
async function exportFromApp(a: AppHarness, frames: number, watch: MemoryWatch): Promise<void> {
  const first = watch.looks.length - 1;
  const started = (await a.ui(`${EXPORTS}.place(${SESSION}).then(() => ${EXPORTS}.start({
    sessionId: ${SESSION}, name: "from-app", range: { first: 0, last: ${frames - 1} } }))`)) as ExportStart;
  if (!started.ok) throw new Error(`no export started: ${JSON.stringify(started)}`);
  await a.waitFor(`${EXPORTS}.state().then((s) => s?.state !== "running")`, long);
  const end = (await a.ui(`${EXPORTS}.state()`)) as ExportState | null;
  const wrong = notExported(end, watch.looks.slice(first));
  if (wrong) throw new Error(wrong);
}

/** Exports the same with the app closed. */
async function exportClosed(dir: string, frames: number): Promise<void> {
  const last = String(frames - 1);
  const args = ["export", dir, "--from", "0", "--to", last, "--out", join(dir, "out.mp4")];
  const r = await runCli([...args, "--json"], { cwd: dir });
  if (r.code !== 0)
    throw new Error(`exit code ${r.code}: ${r.stdout.trim().split("\n").at(-1) || r.stderr}`);
}

describe.skipIf(!asked || process.platform !== "darwin")("memory with large pictures", () => {
  const { project, openTimeline } = timelineWindows();
  const pictures = asked ? realTempDir("kinetic-large-pictures-") : "";
  afterAll(() => {
    if (pictures) rmSync(pictures, { recursive: true, force: true });
  });
  /** Set once the guard has ended an app: nothing larger is started then. */
  let short: string | undefined;
  /** The one picture kept to copy from: its name. */
  let original = "";

  for (const c of cases) {
    const name = `${c.count} × ${c.size.name} ${c.format.toUpperCase()}`;
    it(name, { timeout: options.repeat * (PHASES.length + 2) * PHASE_MS }, async () => {
      const into: CaseResult = {
        name,
        width: c.size.width,
        height: c.size.height,
        runs: [],
      };
      result.cases.push(into);
      const minFreeMb = options.minFreeGb * 1024;
      const files: string[] = [];
      const notRun = (why: string) => {
        const phases = PHASES.map((phase) => ({ phase, result: `not run, ${why}` }));
        into.runs.push({ load: loadavg()[0] ?? 0, phases });
      };
      try {
        // twice: an export from the app has the pictures once more
        const needMb = 2 * c.decodedMb + APP_MB + minFreeMb;
        const { availableMb } = await computerMemory();
        if (short) return notRun(short);
        if (availableMb < needMb)
          return notRun(
            `it needs about ${Math.round(needMb)} MB of memory and ${Math.round(availableMb)} MB are available`,
          );
        const disk = statfsSync(pictures);
        // the pictures, their copies in the project, and room for a PNG on the way to a JPEG
        const diskMb = 3 * c.decodedMb + 2048;
        if ((disk.bavail * disk.bsize) / 2 ** 20 < diskMb)
          return notRun(`it needs ${Math.round(diskMb)} MB of disk space`);

        const from = join(pictures, `original-${c.size.width}.${c.format}`);
        if (original !== from) {
          rmSync(original, { force: true });
          original = from;
          await makePicture(from, c.format, c.size);
        }
        into.fileMb = statSync(from).size / 2 ** 20;
        for (let i = 1; i <= c.count; i++) {
          const file = join(pictures, `photo-${i}.${c.format}`);
          files.push(file);
          await copyPicture(from, file, c.format, `photo ${i}`);
        }
        for (let i = 0; i < options.repeat; i++) {
          if (short) {
            notRun(short);
            continue;
          }
          await once(into, files, minFreeMb);
          save();
        }
      } catch (e) {
        notRun(words(e));
      } finally {
        for (const file of files) rmSync(file, { force: true });
        save();
      }
    });
  }

  /** Adds a run to `into`, each phase as soon as it is over: what ends the test keeps those. */
  async function once(into: CaseResult, files: string[], minFreeMb: number): Promise<void> {
    const phases: PhaseResult[] = [];
    into.runs.push({ load: loadavg()[0] ?? 0, phases });
    const well = () => phases.every((p) => p.result === "ok");
    const program = createRequire(import.meta.url)("electron") as unknown as string;
    const watch = new MemoryWatch({ program, minFreeMb, dir: pictures });
    /** Runs a phase unless one before it went wrong. */
    const next = async (phase: PhaseResult["phase"], rest: number, act: () => Promise<unknown>) => {
      const wrong = phases.find((p) => p.result !== "ok");
      phases.push(
        wrong
          ? { phase, result: `not run, after ${wrong.phase} went wrong` }
          : await measure(watch, phase, rest, act),
      );
      save();
    };
    let dir = "";
    try {
      const rect = { id: "r", component: "Rect", from: 0, duration: 300, props: {} };
      const track = (id: string, clips: object[]) => ({ id, name: id, kind: "visual", clips });
      dir = project(timelineProject([track("low", [rect]), track("top", [])]));
      const a = await openTimeline(dir);
      watch.page = await a.rendererPid();
      await settled(a);
      await watch.more(REST);
      await next("import", REST, () => dropOnTimeline(a, files));
      await next("idle editing", IDLE, () => smallEdit(a));
      await next("preview", REST, () => playEach(a));
      if (well()) {
        await secondOfEach(a);
        await watch.more(REST);
      }
      const frames = files.length * SECOND;
      await next("export from the app", REST, () => exportFromApp(a, frames, watch));
      if (!well()) await watch.kill();
      await a.quit("cleanup").catch(() => {});
      watch.page = undefined;
      if (!watch.stopped) await watch.more(2);
      await next("export", 2, () => exportClosed(dir, frames));
    } catch (e) {
      // the app didn't open or close: the phases it kept from running say so
      const why = watch.stopped ? `stopped, ${watch.stopped}` : words(e);
      for (const phase of PHASES.slice(phases.length)) phases.push({ phase, result: why });
    } finally {
      await watch.kill();
      await watch.end();
      rmSync(dir, { recursive: true, force: true }); // up to a GB of copies for each run
      if (watch.stopped) short = `because in a case before it ${watch.stopped}`;
    }
  }

  it("has a result for every case", () => {
    expect(result.cases).toHaveLength(cases.length);
    console.log(`\n${markdown(result)}`);
  });
});

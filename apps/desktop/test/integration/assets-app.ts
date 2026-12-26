// Each Assets test file registers its own cleanup through timelineWindows.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pngFile, wavFile } from "../helpers/media-files.js";
import { INTEGRATION_TIMEOUT_MS, slowRelinkMs, slowWritesMs } from "../helpers/test-timeouts.js";
import { type AppHarness, INPUT_WAIT_MS } from "./app-harness.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, TL, timelineWindows } from "./timeline-window.js";

export const slow = Number(process.env.KINETIC_SLOW_IO || 0);
/** For a test that makes `writes` project writes. */
export const room = (writes: number) => INTEGRATION_TIMEOUT_MS + slowWritesMs(writes, slow);
export const wait = { timeoutMs: INPUT_WAIT_MS + slowWritesMs(1, slow) };
export const fileWait = (action: "find" | "replace", listed = FILES.length) => ({
  timeoutMs: wait.timeoutMs + slowRelinkMs(listed, action, slow),
});

const { project, openTimeline } = timelineWindows();
export const PANEL = '[data-panel-body="assets"]';
export const DOC = `${STORE}.project.load.project`;
export const CLIPS = `${DOC}.tracks.flatMap((x) => x.clips)`;
export const row = (id: string) => `document.querySelector('${PANEL} [data-asset="${id}"]')`;
export const button = (id: string) => `${row(id)}.querySelector("button")`;
export const FOCUSED = `document.activeElement?.closest("[data-asset]")?.dataset.asset`;

export const picture = (id: string, asset: string, from: number) => ({
  id,
  component: "Image",
  from,
  duration: 30,
  props: { asset, w: 30, h: 20 },
});
export const FILES = [
  { id: "photo", type: "image", path: "assets/images/photo.png" },
  { id: "voice", type: "audio", path: "assets/audio/voice.wav" },
  { id: "gone", type: "image", path: "assets/images/gone.png" },
  { id: "broken", type: "image", path: "assets/images/broken.png" },
];

/** The assets as the panel lists them by default: newest first. */
export const ASSETS = `[...${DOC}.assets].reverse().map((x) => x.id).join()`;

/** The app on a project with these assets, listed in this order (so the last came in first), their files written but for gone.png, and the panel
    in front. `more`: other files of the `assets` folder; `before`: runs before the panel shows;
    `picked`: what Import Files… gets from the file dialog. */
export async function open(
  assets: object[] = FILES,
  clips: object[] = [],
  more: Record<string, Buffer> = {},
  before?: (a: AppHarness, dir: string) => Promise<unknown>,
  picked?: string[],
): Promise<AppHarness> {
  const tracks = [
    { id: "main", name: "Main", kind: "visual", clips: clips.filter((c) => !("asset" in c)) },
    { id: "sound", name: "Sound", kind: "audio", clips: clips.filter((c) => "asset" in c) },
  ];
  const dir = project({
    ...timelineProject(tracks, { durationFrames: 300 }),
    assets: [...assets].reverse(),
  });
  const files: Record<string, Buffer> = {
    "images/photo.png": pngFile(30, 20),
    "images/broken.png": Buffer.from("no picture"),
    "audio/voice.wav": wavFile(1),
    ...more,
  };
  for (const [name, bytes] of Object.entries(files)) {
    const at = join(dir, "assets", name);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, bytes);
  }
  const a = await openTimeline(dir, clips.length > 0, undefined, picked);
  // openTimeline waits for a clip's lane only when there are clips
  await a.waitFor(`!!document.querySelector('${TL} .k-tl-head[data-track="sound"]')`);
  await before?.(a, dir);
  await a.ui("window.__kineticTest.api.runCommand('window.show.assets').then(() => 0)");
  await a.waitFor(`!!document.querySelector('${PANEL}')`);
  await a.waitFor(`${STORE}.checksSettled`, { label: "the preview's worker has read the files" });
  await a.settle();
  return a;
}
export type Point = [number, number];
export const centre = async (a: AppHarness, js: string): Promise<Point> =>
  (await a.ui(`(() => { const r = ${js}.getBoundingClientRect();
    return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`)) as Point;

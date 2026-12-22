/**
 * What stops an export before it starts, or for want of room while it writes (#442), and the words
 * for it. `RenderHost.checkExport` asks both checks; `exportMp4` asks them too. Electron-free.
 */
import { lstat } from "node:fs/promises";
import { dirname } from "node:path";
import { named, type Sentence, say } from "@kinetic/engine";
import type { Refusal } from "@kinetic/project";
import type { VideoSpec } from "../worker/protocol.js";
import { partialState } from "./export-partial.js";
import { freeBytes, RESERVE } from "./free-space.js";

type Refused = Refusal & { fix: Sentence };

/** An export that can't start or go on, for a reason that is nobody's mistake. */
export class ExportRefusedError extends Error {
  constructor(readonly refusal: Refused) {
    super(refusal.message);
    this.name = "ExportRefusedError";
  }
}

/** How many bytes the video may take, from its frames alone: the bitrate Mediabunny gives H.264 at
    `QUALITY_HIGH` where it can't aim at a quality (a test compares them). A simple video takes far
    less. Sound (#435) adds its own bitrate here. */
export function estimatedBytes({ width, height, fps, total }: VideoSpec): number {
  const bitrate = 3e6 * ((width * height) / (1920 * 1080)) ** 0.95 * 0.3 * Math.exp(2.5538 * 0.75);
  return Math.ceil((bitrate / 8) * (total / fps));
}

/** Room that may not do: what was free, and what the video may take beside the reserve. */
export interface LowSpace {
  free: number;
  estimate: number;
}

const mb = (bytes: number) => say`${Math.floor(bytes / 1e6)} MB`;
const LEAVES = say`Kinetic leaves ${mb(RESERVE)} free`;

/** No room for the video. `left`: the bytes free, or the system's error when a write failed. */
export function noSpace(left: number | string, when: "before" | "writing"): ExportRefusedError {
  const drive = say`the drive that \`out_file\` is on`;
  const why =
    typeof left === "number"
      ? say`${drive} has only ${mb(left)} free, and ${LEAVES}`
      : say`${drive} has no room left (${named(left)})`;
  return new ExportRefusedError({
    code: "export.noSpace",
    message:
      when === "before"
        ? say`The export can't start: ${why}. Nothing was written.`
        : say`The export stopped: ${why}. The unfinished video was not kept, and a video already there is unchanged.`,
    field: "out_file",
    fix: say`Give \`out_file\` on another drive, or ask the user to free space on this one. Then export again.`,
  });
}

/** Refuses an export to `out` that has no room, and says when room may run short. The file already
    at `out` stays until the swap, so its size is no room; a leftover of a killed export is, as the
    export removes it first. */
export async function checkSpace(out: string, video: VideoSpec): Promise<LowSpace | undefined> {
  const now = await freeBytes(dirname(out));
  if (now === undefined) return undefined;
  const estimate = estimatedBytes(video);
  if (now >= estimate + RESERVE) return undefined;
  const free = now + (await leftoverBytes(`${out}.partial`).catch(() => 0));
  if (free < RESERVE) throw noSpace(free, "before");
  return free < estimate + RESERVE ? { free, estimate } : undefined;
}

const leftoverBytes = async (partial: string) =>
  (await partialState(partial)) === "stale" ? (await lstat(partial)).blocks * 512 : 0;

/** What the checks add to the `warnings` of an export that was saved. */
export const checkWarnings = (r: { space?: LowSpace; software?: true }): Sentence[] => [
  ...(r.space
    ? [
        say`Space was short: the drive had ${mb(r.space.free)} free when the export started. A video like this can take about ${mb(r.space.estimate)}, and ${LEAVES}.`,
      ]
    : []),
  ...(r.software
    ? [
        say`The graphics hardware didn't pass a short encoding test in time, so the video was encoded without it, which is slower.`,
      ]
    : []),
];

/** H.264 takes no odd size, on any machine. */
export const hasOddSize = ({ width, height }: VideoSpec) => width % 2 === 1 || height % 2 === 1;

/** No encoder made a video of this size and rate. */
export function noEncoder(video: VideoSpec): ExportRefusedError {
  const { width, height, fps } = video;
  const odd = hasOddSize(video);
  return new ExportRefusedError({
    code: "export.noEncoder",
    message: odd
      ? say`An MP4 needs an even width and height, and the project is ${width} × ${height} px. Nothing was written.`
      : say`This computer can't encode the project's ${width} × ${height} px at ${fps} fps as H.264: a short test must work first, and it failed, also without the graphics hardware. Nothing was written.`,
    fix: odd
      ? say`Make the project's width and height even numbers. Then export again.`
      : say`Export once more. If it fails again, tell the user: a graphics driver update, a restart or a smaller project size can help.`,
  });
}

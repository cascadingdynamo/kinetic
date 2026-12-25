/**
 * What stops an export before it starts, or while it writes its file (#442), and the words for it.
 * `RenderHost.checkExport` asks the checks before it starts, and `exportMp4` again. Electron-free.
 */
import { access, constants, lstat, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { named, projectLength, quoted, resolveSound, type Sentence, say } from "@kinetic/engine";
import type { Refusal } from "@kinetic/project";
import { SOUND_BITRATE, soundIn } from "../shared/export-sound.js";
import { heardWarnings, soundNotRead, soundUnchecked } from "../shared/sound-words.js";
import type { BrokenSound, ExportSound, VideoSpec } from "../worker/protocol.js";
import { CannotWriteError, partialState } from "./export-partial.js";
import { freeBytes, isFull, RESERVE } from "./free-space.js";
import { isAbsent } from "./output-guard.js";

/** Milliseconds that a phase of an export, or a disk it reads from, may give nothing. */
export const STALL_MS = 30_000;

type Refused = Refusal & { fix: Sentence };

/** An export that can't start or go on, for a reason that is nobody's mistake. */
export class ExportRefusedError extends Error {
  constructor(
    readonly refusal: Refused,
    /** The app's own code for it, where the refusal's says less. */
    readonly inApp: string = refusal.code,
  ) {
    super(refusal.message);
    this.name = "ExportRefusedError";
  }
}

/** How many bytes the video may take, from its frames alone: the bitrate Mediabunny gives H.264 at
    `QUALITY_HIGH` where it can't aim at a quality (a test compares them). A simple video takes far
    less. */
export function estimatedBytes({ width, height, fps, total }: VideoSpec, sound = false): number {
  const bitrate = 3e6 * ((width * height) / (1920 * 1080)) ** 0.95 * 0.3 * Math.exp(2.5538 * 0.75);
  return Math.ceil(((bitrate + (sound ? SOUND_BITRATE : 0)) / 8) * (total / fps));
}

/** `soundIn` of a project. Solo is the Preview's alone, so it doesn't count here. */
export function soundOf(
  project: Parameters<typeof resolveSound>[0],
  range = { first: 0, last: projectLength(project) - 1 },
): ExportSound | undefined {
  return soundIn(resolveSound(project), project.settings.fps, range);
}

/** What the lines that name the sounds (`exportSoundProblems`) stand under. */
export const SOUNDS_STOPPED = say`The export can't use all of the project's sounds, so there is no video.`;

/** What went into a video's sound track. */
export interface MixedInto {
  /** Audio clips. */
  clips: number;
  /** Samples that were too loud and cut off at full level. */
  cut: number;
  broken: BrokenSound[];
  /** What the saved file's own sound is; null: it couldn't be read back. */
  heard: HeardSound | null;
}

/** `silent`: nothing in it can be heard. `wronglySilent`: and something in the mix can. `unlike`:
    the project's frames, first and last, where it isn't what was mixed. */
export interface HeardSound {
  silent: boolean;
  wronglySilent: boolean;
  unlike: { first: number; last: number }[];
}

/** The project's frames that `moments` (0.1 s each, in order) of a video from frame `first` on touch,
    joined where they meet. */
export function framesAt(moments: readonly number[], first: number, video: VideoSpec) {
  const { fps, total } = video;
  const spans: HeardSound["unlike"] = [];
  for (const moment of moments) {
    const from = first + Math.min(Math.floor((moment * fps) / 10), total - 1);
    const to = first + Math.min(Math.ceil(((moment + 1) * fps) / 10), total) - 1;
    const before = spans.at(-1);
    if (before && from <= before.last + 1) before.last = Math.max(before.last, to);
    else spans.push({ first: from, last: to });
  }
  return spans;
}

/** What the command line and agents hear of it, and the one line that says the same. */
export const soundFacts = (sound: MixedInto | null | undefined) =>
  sound
    ? {
        clips: sound.clips,
        cut_samples: sound.cut,
        silent: sound.heard?.silent ?? null,
        unlike_mix:
          sound.heard?.unlike.map(({ first, last }) => ({ from_frame: first, to_frame: last })) ??
          null,
      }
    : null;
export function soundLine(sound: ReturnType<typeof soundFacts>): Sentence {
  if (!sound) return say`It has no sound track: nothing is heard in what was exported.`;
  const { clips, cut_samples: cut, silent, unlike_mix: unlike } = sound;
  const loud = cut
    ? say` ${cut} sample${cut === 1 ? " was" : "s were"} too loud and cut off at full level.`
    : "";
  // what is wrong is a warning (`checkWarnings`)
  const right =
    unlike?.length === 0 && !silent
      ? say` Read back from the file, nothing unlike the mix was found.`
      : "";
  return say`It has the sound of ${clips} audio clip${clips === 1 ? "" : "s"}.${loud}${right}`;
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

/** What a drive gives that fails or was just pulled out. */
const DRIVE_FAILS = ["EIO", "ENXIO", "ENODEV"];
/** How often, and how long apart, its folder is looked for after such an error: the system can take
    a moment to notice that the drive is gone. */
const [LOOKS, LOOK_EVERY_MS] = [10, 100];

/** Whether `folder` isn't on its drive `dev` any more. An empty folder can stay where a drive was. */
const isGone = (folder: string, dev: number) =>
  stat(folder).then(
    (now) => now.dev !== dev,
    (e: NodeJS.ErrnoException) => isAbsent(e) || DRIVE_FAILS.includes(e.code ?? ""),
  );

const folderGone = () =>
  new ExportRefusedError(
    {
      code: "export.cannotWrite",
      message: say`The export stopped: the folder for \`out_file\` is gone. Its drive was disconnected, or the folder was moved or deleted. The export didn't touch the project, and only a finished video ever replaces one that is there. An unfinished video, its name ending in .partial, may still be in that folder. The next export to the same file removes it, or stops when it can't tell that it is Kinetic's: another name works then.`,
      field: "out_file",
      fix: say`Ask the user to connect the drive again, or give \`out_file\` in another folder. Then export again.`,
    },
    "export.noFolder",
  );
const videoOpen = (code: string) =>
  new ExportRefusedError(
    {
      code: "export.cannotWrite",
      message: say`The export stopped: \`out_file\` couldn't be replaced (${named(code)}). The file that is there may be open in another program, or locked. It is unchanged, and the new video was not saved.`,
      field: "out_file",
      fix: say`Give \`out_file\` another name, or ask the user to close or unlock the file that is there. Then export again.`,
    },
    "export.videoOpen",
  );

/** What stopped the export to `out`, whose folder was on the drive `dev`, when `error` is a failed
    write and a look at the disk tells: no room, the folder gone, or the video that is there not
    to be replaced. Undefined for the rest: the error then speaks for itself. */
export async function whyNotSaved(
  out: string,
  dev: number,
  error: unknown,
): Promise<ExportRefusedError | undefined> {
  const { code = "", syscall, dest } = error as NodeJS.ErrnoException & { dest?: string };
  if (isFull(error)) return noSpace(code, "writing");
  // a cancel, a refusal, or a page that stopped
  if (syscall === undefined && !(error instanceof CannotWriteError)) return undefined;
  const folder = dirname(out);
  for (let looks = DRIVE_FAILS.includes(code) ? LOOKS : 0; ; looks--) {
    if (await isGone(folder, dev)) return folderGone();
    if (looks === 0) break;
    await pause(LOOK_EVERY_MS);
  }
  const refused =
    syscall === "rename" && dest === out && ["EBUSY", "EPERM", "EACCES"].includes(code);
  if (!refused) return undefined;
  const looks = Promise.all([lstat(out), access(folder, constants.W_OK)]);
  const [there] = await looks.catch(() => []);
  return there?.isFile() ? videoOpen(code) : undefined;
}

/** Refuses an export to `out` that has no room, and says when room may run short. The file already
    at `out` stays until the swap, so its size is no room; a leftover of a killed export is, as the
    export removes it first. */
export async function checkSpace(
  out: string,
  video: VideoSpec,
  sound = false,
): Promise<LowSpace | undefined> {
  const now = await freeBytes(dirname(out));
  if (now === undefined) return undefined;
  const estimate = estimatedBytes(video, sound);
  if (now >= estimate + RESERVE) return undefined;
  const free = now + (await leftoverBytes(`${out}.partial`).catch(() => 0));
  if (free < RESERVE) throw noSpace(free, "before");
  return free < estimate + RESERVE ? { free, estimate } : undefined;
}

const leftoverBytes = async (partial: string) =>
  (await partialState(partial)) === "stale" ? (await lstat(partial)).blocks * 512 : 0;

type Checked = {
  space?: LowSpace;
  software?: true;
  soundUnchecked?: true;
  sound?: MixedInto | null;
};
/** The `warnings` of an export that was saved: what the checks and its sound add. */
export const checkWarnings = (r: Checked): Sentence[] => [...madeHow(r), ...soundWrong(r)];

/** How it was made, that its sound wasn't checked, or that it is silent as its mix is: no known fault of
    the file. A sound that broke, which can be why, is told by `soundWrong`. */
export const madeHow = (r: Checked): Sentence[] => [
  ...(r.sound?.heard?.silent && !r.sound.heard.wronglySilent
    ? heardWarnings({ silent: true, unlike: [] })
    : []),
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
  // what was read back says more than the encoder's test did
  ...(r.sound?.heard
    ? []
    : r.soundUnchecked
      ? [soundUnchecked()]
      : r.sound
        ? [soundNotRead()]
        : []),
];

/** Where the video's sound isn't the project's. */
export const soundWrong = (r: Checked): Sentence[] => [
  ...(r.sound?.heard
    ? heardWarnings({ silent: r.sound.heard.wronglySilent, unlike: r.sound.heard.unlike })
    : []),
  ...(r.sound?.broken ?? []).map(
    ({ clipId, asset, frame }) =>
      say`Audio clip ${quoted(clipId)} is silent in the video from frame ${frame} on: no more of its sound could be read (asset ${quoted(asset)}).`,
  ),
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

/** Neither the computer's own encoder nor Kinetic's made AAC. A code of its own, as
    another video size doesn't help. */
export const noSoundEncoder = () =>
  new ExportRefusedError({
    code: "export.noSoundEncoder",
    message: say`This computer can't encode the project's sound as AAC: a short test must work first, and it failed, also with the encoder that comes with Kinetic. Nothing was written.`,
    fix: say`Export once more. If it fails again, tell the user. With every audio track muted, the video can be made without sound.`,
  });

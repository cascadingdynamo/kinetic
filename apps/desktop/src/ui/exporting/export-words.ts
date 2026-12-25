/** Exporting in words: why one didn't start or failed, by its code (main's own message can hold
    words meant for agents), how long a video is, and how large. */
import { SOUND_RATE } from "@kinetic/engine";
import { roomToFree } from "../../shared/disk-room.js";
import type { ExportState } from "../../shared/exports.js";
import { currentLocale, t, type UiText, userText } from "../../shared/strings/index.js";
import type { NoticeError } from "../look/kit/Notice.js";

/** What is wrong with the name, said at its field; undefined for any other problem. */
export function nameWords(code: string | undefined) {
  if (code === "export.badName")
    return { what: t("export.name.bad"), fix: t("export.name.bad.fix") };
  if (code === "export.nameTooLong")
    return { what: t("export.name.long"), fix: t("export.name.long.fix") };
  return undefined;
}

/** What went wrong and what to do. `missing`: the bytes to free, where they are known. */
export function problemWords(code: string, missing?: number): NoticeError {
  switch (code) {
    case "export.running":
      return { what: t("export.problem.running"), fix: t("export.problem.running.fix") };
    case "export.notSaved":
      return { what: t("export.problem.unsaved"), fix: t("export.problem.unsaved.fix") };
    case "export.codeNotSaved":
      return { what: t("export.problem.code"), fix: t("export.problem.code.fix") };
    case "export.noPlace":
    case "export.noFolder":
      return { what: t("export.problem.folder"), fix: t("export.problem.folder.fix") };
    case "export.cannotWrite":
      return { what: t("export.problem.write"), fix: t("export.problem.write.fix") };
    case "export.folderThere":
      return { what: t("export.problem.taken"), fix: t("export.problem.taken.fix") };
    case "export.inUse":
      return { what: t("export.problem.inUse"), fix: t("export.problem.inUse.fix") };
    case "export.notHere":
      return { what: t("export.problem.notHere"), fix: t("export.problem.notHere.fix") };
    case "export.cannotCheck":
      return { what: t("export.problem.unchecked"), fix: t("export.problem.unchecked.fix") };
    case "export.nothing":
      return { what: t("export.problem.empty"), fix: t("export.problem.empty.fix") };
    case "export.blocked":
      return { what: t("export.problem.blocked"), fix: t("export.problem.blocked.fix") };
    case "export.badRange":
      return { what: t("export.problem.range"), fix: t("export.problem.range.fix") };
    case "export.closed":
      return { what: t("export.problem.closed"), fix: t("export.problem.closed.fix") };
    case "export.noSpace":
      return { what: t("export.problem.space"), fix: spaceFix(missing) };
    default:
      return { what: t("export.problem.other"), fix: t("export.problem.other.fix") };
  }
}

function spaceFix(missing: number | undefined) {
  if (missing === undefined) return t("export.problem.space.fix");
  const room = roomToFree(missing);
  return "gb" in room
    ? t("export.problem.space.fixGB", room)
    : t("export.problem.space.fixMB", room);
}

/** Why an export that had started failed, and what to do. */
export function failureWords(code: string): NoticeError & { fix: UiText<"errorFix"> } {
  switch (code) {
    case "export.noSpace":
      return { what: t("export.failed.space"), fix: t("export.failed.space.fix") };
    case "export.noFolder":
      return { what: t("export.failed.gone"), fix: t("export.failed.gone.fix") };
    case "export.videoOpen":
      return { what: t("export.failed.open"), fix: t("export.failed.open.fix") };
    case "export.cannotWrite":
      return { what: t("export.failed.write"), fix: t("export.failed.write.fix") };
    case "export.nameTaken":
      return { what: t("export.failed.taken"), fix: t("export.failed.taken.fix") };
    case "export.noEncoder":
      return { what: t("export.failed.encoder"), fix: t("export.failed.encoder.fix") };
    case "export.noSoundEncoder":
      return { what: t("export.failed.soundEncoder"), fix: t("export.failed.soundEncoder.fix") };
    case "export.badSounds":
      return { what: t("export.failed.sounds"), fix: t("export.failed.sounds.fix") };
    case "export.blocked":
      return { what: t("export.problem.blocked"), fix: t("export.problem.blocked.fix") };
    default:
      return { what: t("export.failed.other"), fix: t("export.failed.other.fix") };
  }
}

type Done = Extract<ExportState, { state: "done" }>;
/** 0.1 s of both sides, 9,600 samples: if distortion cuts 1 in 10, that is a full second of it. */
const MOST_CUT = 2 * SOUND_RATE * 0.1;
/** Whether so much of the sound was cut off that it may be heard: over 1 in 1,000 samples, or over
    `MOST_CUT` in a long video. Loud music has a few that nobody hears.
    shortcut: neither limit was judged by ear, and where the samples are isn't known; needs how far
    over each moment was, from the mix, once that isn't enough. */
const tooLoud = ({ sound, frames, fps }: Done) =>
  sound !== null && sound.cut > Math.min(MOST_CUT, ((2 * SOUND_RATE * frames) / fps) * 0.001);

/** Why the finished video isn't all it should be, a line for each reason; none when it is. */
export const problemLines = (s: Done): UiText<"notice">[] => [
  ...(s.failedClips > 0 ? [t("export.done.clips", { count: s.failedClips })] : []),
  ...(s.unlikeFrames ? [t("export.done.frames", { count: s.unlikeFrames })] : []),
  ...(s.sound?.wronglySilent ? [t("export.done.silent")] : []),
  ...(s.sound?.unlike ? [t("export.done.unlike", { count: s.sound.unlike })] : []),
  ...(s.sound?.broken ? [t("export.done.broken", { count: s.sound.broken })] : []),
  ...(tooLoud(s) ? [t("export.done.loud")] : []),
];
/** What is worth knowing of it and no problem. */
export const factLines = (s: Done): UiText<"description">[] => [
  ...(s.unlikeFrames === null ? [t("export.done.frames.unchecked")] : []),
  ...(s.sound?.unlike === null ? [t("export.done.sound.unchecked")] : []),
  // a sound that broke can be why the mix is silent: that isn't the project's
  ...(s.sound?.silent && !s.sound.wronglySilent && !s.sound.broken
    ? [t("export.done.silent.same")]
    : []),
  ...(s.sound?.cut && !tooLoud(s) ? [t("export.done.cut")] : []),
];

/** How a finished export is told, the same in the toast, the status bar and to a screen reader.
    "warn": there is something to read about it. */
export function doneWords(s: Done) {
  const name = userText(s.name);
  if (problemLines(s).length > 0)
    return {
      tone: "warn",
      toast: t("export.done.flawed", { name }),
      status: t("export.done.flawed.status", { name }),
    } as const;
  if (s.asked !== undefined) {
    const names = { name, asked: userText(s.asked) };
    return {
      tone: "warn",
      toast: t("export.done.beside", names),
      status: t("export.done.beside.status", names),
    } as const;
  }
  return {
    tone: "ok",
    toast: t("export.done", { name }),
    status: t("export.done.status", { name }),
  } as const;
}

/** "42%", as the language writes it. */
export const percentText = (percent: number) =>
  userText(new Intl.NumberFormat(currentLocale(), { style: "percent" }).format(percent / 100));

/** A file's size, in tenths: "7.6 MB", "1.8 GB"; never "0 MB". */
export function videoBytes(bytes: number) {
  const tenths = (unit: number) =>
    new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: 1 }).format(
      Math.max(0.1, bytes / unit),
    );
  // from what would round to 1,000 MB on
  return bytes >= 999.95e6
    ? t("export.size.gb", { gb: tenths(1e9) })
    : t("export.size.mb", { mb: tenths(1e6) });
}

/** How long `frames` last: "4 s", "9.97 s", "2 min 5 s". */
export function videoTime(frames: number, fps: number) {
  const number = (n: number) =>
    new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: 2 }).format(n);
  const hundredths = Math.round((frames / fps) * 100);
  const m = Math.floor(hundredths / 6000);
  const s = number((hundredths % 6000) / 100);
  return m === 0 ? t("export.time.seconds", { s }) : t("export.time.minutes", { m: number(m), s });
}

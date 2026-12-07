/**
 * Time as the user chose to see it (the `kinetic.editing.timeFormat` setting, #53): one formatter
 * for every place that shows time (the ruler, the readouts, Go to frame, the status bar) and the
 * parser Go to frame reads typing with. Time is whole frames (hard rule 1): a format only says
 * how a frame is written. Every format counts whole frames per second (29.97 counts 30), so a
 * written time always reads back to the frame it came from.
 *
 * - `seconds` (the default): "1.50s", two decimals (three above 100 fps, so every frame has its
 *   own text); past an hour it keeps counting seconds ("3601.50s").
 * - `timecode`: "00:00:01:15", hours:minutes:seconds:frames into the second.
 * - `frames`: the frame number, "45".
 */

export const TIME_FORMATS = ["seconds", "timecode", "frames"] as const;
export type TimeFormat = (typeof TIME_FORMATS)[number];

/** The setting's id (declared in settings/core.ts). */
export const TIME_FORMAT_ID = "kinetic.editing.timeFormat";

/** Whole frames per second: a fractional rate counts its rounded whole. */
export function framesPerSecond(fps: number): number {
  return Math.max(1, Math.round(fps));
}

/** Decimals a seconds time shows: enough that no two frames read the same. */
function secondDecimals(perSecond: number): number {
  return perSecond > 100 ? 3 : 2;
}

const pad = (n: number, width: number) => String(n).padStart(width, "0");

/**
 * `frame` written in `format`. `style: "label"` is a ruler's label, which sits on whole seconds:
 * a seconds label on a whole second drops its decimals ("2s"); any other keeps them all ("1.50s",
 * "8.80s" beside "8.83s"), so labels side by side are one width. The others are as shown elsewhere.
 */
export function formatTime(
  frame: number,
  fps: number,
  format: TimeFormat,
  style: "full" | "label" = "full",
): string {
  const f = Math.max(0, Math.round(frame));
  const perSecond = framesPerSecond(fps);
  if (format === "frames") return String(f);
  if (format === "seconds") {
    const s = (f / perSecond).toFixed(secondDecimals(perSecond));
    return `${style === "label" ? s.replace(/\.0+$/, "") : s}s`;
  }
  const seconds = Math.floor(f / perSecond);
  const ff = f % perSecond;
  const hh = Math.floor(seconds / 3600);
  const mm = Math.floor(seconds / 60) % 60;
  const ss = seconds % 60;
  return `${pad(hh, 2)}:${pad(mm, 2)}:${pad(ss, 2)}:${pad(ff, String(perSecond - 1).length)}`;
}

/** A time readout holds room for at least this long a project (an hour), so a length that follows
    the clips never widens it as an edit crosses a digit; a longer project widens it once. */
export const READOUT_SECONDS = 60 * 60;

/** The frame a readout holds room for: the last frame, or an hour's worth when that is more. */
export const readoutFrame = (last: number, fps: number): number =>
  Math.max(last, READOUT_SECONDS * fps);

/**
 * The characters the widest time from frame 0 to `last` takes in `format`: a readout holds this
 * much room, so its width never follows the time (every format is widest at its last frame).
 */
export function timeChars(last: number, fps: number, format: TimeFormat): number {
  return formatTime(Math.max(0, last), fps, format).length;
}

const FRAMES = /^\d+$/;
const TIMECODE = /^(\d+):(\d{1,2}):(\d{1,2}):(\d{1,3})$/;
/** m:ss.ff, the Preview readout's format before the setting: still read, so old habits work. */
const MINUTES = /^(\d+):(\d{1,2})(?:\.(\d{1,3}))?$/;
const SECONDS = /^(\d+(?:\.\d+)?)\s*s$/i;

const clamp = (n: number, last: number) => Math.min(Math.max(0, last), Math.max(0, n));

/**
 * The frame `text` names, in any of the formats whatever the setting is: a frame number ("45"),
 * seconds with an s ("1.5s", "2 s"), timecode ("00:00:01:15") or the older m:ss.ff ("0:01.15"),
 * each with an optional sign in front. One rule, as Go to frame: a well-formed time that is
 * negative or past the end is clamped to 0..last; anything else is undefined. A fractional frame
 * number ("12.5"), a comma ("1,000", which could mean a thousand or one) and a field past its
 * range ("00:00:60:00") are refused, never rounded; seconds are rounded to the nearest frame.
 */
export function parseTime(text: string, fps: number, last: number): number | undefined {
  const t = text.trim();
  // One sign in front, in every format: a negative time is well formed, and clamps to 0.
  const sign = t[0] === "-" ? -1 : 1;
  const n = unsigned(t[0] === "-" || t[0] === "+" ? t.slice(1) : t, framesPerSecond(fps));
  return n === undefined ? undefined : clamp(sign * n, last);
}

/** The frame an unsigned time names (before clamping), or undefined if it is not a time. */
function unsigned(t: string, perSecond: number): number | undefined {
  if (FRAMES.test(t)) return Number(t);
  const tc = TIMECODE.exec(t);
  if (tc) {
    const [hh, mm, ss, ff] = tc.slice(1).map(Number) as [number, number, number, number];
    // a field past its range is not a time (not a time out of range): refused
    if (mm >= 60 || ss >= 60 || ff >= perSecond) return undefined;
    return ((hh * 60 + mm) * 60 + ss) * perSecond + ff;
  }
  const ms = MINUTES.exec(t);
  if (ms) {
    const ss = Number(ms[2]);
    const ff = Number(ms[3] ?? 0);
    if (ss >= 60 || ff >= perSecond) return undefined;
    return (Number(ms[1]) * 60 + ss) * perSecond + ff;
  }
  const s = SECONDS.exec(t);
  if (s) return Math.round(Number(s[1]) * perSecond);
  return undefined;
}

/** An example time for an error that tells what to type, in the user's format (seconds for
    frames, whose example is the range itself): two seconds and a third, or the last frame if
    shorter. */
export function timeExample(fps: number, last: number, format: TimeFormat): string {
  const perSecond = framesPerSecond(fps);
  const f = Math.min(last, perSecond * 2 + Math.floor(perSecond / 3));
  return formatTime(f, fps, format === "frames" ? "seconds" : format);
}

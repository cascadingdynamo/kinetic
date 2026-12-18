/**
 * Which file an agent's export may write: a new `.mp4`, or one this server made itself. Nothing
 * else is ever written over, whatever the agent asks. The exporting power checks it before it
 * renders and once more right before the video is put there (powers.ts).
 */

import type { BigIntStats } from "node:fs";
import { lstat, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { named, quoted, type Sentence, say, shortened } from "@kinetic/engine";
import { isRefusal, type Problem, type Refusal } from "@kinetic/project";
import { dropSecondName } from "../export-partial.js";
import { outputProblem } from "../output-guard.js";
import { confine } from "./projects.js";
import { quote } from "./quote.js";

type Refused = Refusal & { fix: Sentence };

/** The videos this server made: each file as it left it. */
export type Made = Map<string, BigIntStats>;

const statsOf = (file: string) => lstat(file, { bigint: true }).catch(() => null);
/** The changed time too: a program can put the size and the modified time back. */
const unchanged = (a: BigIntStats, b: BigIntStats) =>
  (["dev", "ino", "size", "mtimeNs", "ctimeNs", "birthtimeNs"] as const).every(
    (k) => a[k] === b[k],
  );

/** Notes the video now at `file` as this server's. */
export async function noteMade(made: Made, file: string): Promise<void> {
  const now = await statsOf(file);
  if (now) made.set(file, now);
}

/** Drops a second name left beside this server's own video, and notes the video's new changed time.
    Only while nothing else about it changed: an edit made meanwhile stays the user's. */
export async function dropOwnSecondName(made: Made, file: string): Promise<void> {
  const [was, before] = [made.get(file), await statsOf(file)];
  if (!was || !before || !unchanged(was, before) || !(await dropSecondName(file))) return;
  const now = await statsOf(file);
  if (now && unchanged({ ...was, ctimeNs: now.ctimeNs } as BigIntStats, now)) made.set(file, now);
}

/** Names that are a device in every folder of Windows, whatever follows the first dot. */
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³])\s*(\.|$)/i;
/** Whether Windows would take a part of `path` for another file, a stream or a device. */
const oddOnWindows = (path: string) =>
  path
    .replace(/^[a-z]:/i, "")
    .split(/[\\/]/)
    .some((p) => p !== "." && p !== ".." && (/[:]|[. ]$/.test(p) || DEVICE.test(p)));

/** Where `path` leads, also when only its folder is there. */
const realOf = (path: string) =>
  realpath(path).catch(async () =>
    join(await realpath(dirname(path)).catch(() => dirname(path)), basename(path)),
  );

/** `given` with another number, for a file that isn't there yet. `file`: where `given` leads. */
async function freeName(given: string, file: string): Promise<string> {
  // as it was written: on Windows `join` would turn its slashes round
  const folder = given.slice(0, given.lastIndexOf(basename(given)));
  const stem = basename(given, extname(given));
  for (let n = 2; ; n++) {
    const name = `${stem}-${n}.mp4`;
    if (!(await statsOf(join(dirname(file), name)))) return folder + name;
  }
}

const field = "out_file";

/** Why `given` can't be a video's name, told without a look at the disk; else null. */
export function badName(given: string, platform: NodeJS.Platform): Refused | null {
  if (given.includes("\0"))
    return {
      code: "export.badName",
      message: say`${quote(given.replaceAll("\0", "\\0"), 200)} holds a NUL character, which no file name can.`,
      field,
      accepted: ["draft.mp4"],
      fix: say`Give \`${field}\` without that character.`,
    };
  if (platform === "win32" && oddOnWindows(given))
    return {
      code: "export.badName",
      message: say`${quote(given, 200)} has a name that Windows takes for something else.`,
      field,
      accepted: ["draft.mp4"],
      fix: say`Give \`${field}\` without a colon, a device's name such as NUL or COM1, or a part that ends in a dot or a space.`,
    };
  if (!/[^\\/]\.mp4$/i.test(given)) {
    const stem = basename(given, extname(given)).replace(/^\.*$/, "video");
    return {
      code: "export.notMp4",
      message: say`${quote(given, 200)} doesn't end in ".mp4": an export is always an MP4 video.`,
      field,
      accepted: [join(dirname(given), `${stem}.mp4`)],
      fix: say`Give \`${field}\` as a name that ends in .mp4.`,
    };
  }
  return null;
}

/** The real path of the file `given` (from `project`, or in full; no `badName`) when an export may
    write it, and whether as a new file. It looks at what is there, also outside the project. */
export async function exportFile(
  project: string,
  given: string,
  o: {
    /** The path was found to leave the project, and the user allows that. */
    outside: boolean;
    overwrite: boolean;
    made: Made;
    json: unknown;
  },
): Promise<{ file: string; as: "new" | "replace" } | Refused> {
  let file = await confine(project, given, field);
  if (isRefusal(file)) {
    if (!o.outside || file.code !== "path.outside") return file;
    // links followed as far as they lead: the checks below are of the file itself
    file = await realOf(resolve(project, given));
  }
  if (!(await stat(dirname(file)).catch(() => null))?.isDirectory())
    return {
      code: "export.noFolder",
      message: say`There is no folder for ${quote(given, 200)}.`,
      field,
      accepted: [basename(given)],
      fix: say`Give \`${field}\` in a folder that is there${isAbsolute(given) ? "" : ", or only a name: the video is then saved in the project folder"}.`,
    };
  // a link to nothing is refused below, as a file that isn't this server's
  const problem = (await statsOf(file))?.isSymbolicLink()
    ? null
    : await outputProblem(file, { dir: project, json: o.json });
  if (problem?.retry)
    return {
      code: "export.cannotWrite",
      message: say`${problem.why}. This check must pass before Kinetic can save the video.`,
      field,
      fix: say`${problem.retry} If that fails, tell the user.`,
    };
  if (problem)
    return {
      code: "export.inUse",
      message: say`The project or Kinetic needs ${quote(given, 200)} itself: a video is never saved there.`,
      field,
      // not beside it: that may be a folder of Kinetic's own
      accepted: [await freeName(basename(given), join(project, basename(given)))],
      fix: say`Give \`${field}\` another name.`,
    };
  // only now: the check above takes a while, and a change made during it is the user's
  const there = await statsOf(file);
  if (there === null) return { file, as: "new" };
  const accepted = [await freeName(given, file)];
  const made = o.made.get(file);
  const own = made !== undefined && unchanged(made, there);
  if (own && o.overwrite) return { file, as: "replace" };
  if (!own && o.overwrite)
    return {
      code: "export.notYours",
      message: say`${quote(given, 200)} is no video this server made, or was changed since: it is never replaced.`,
      field,
      accepted,
      fix: say`Give \`${field}\` another name, such as the one listed. Only the user replaces this file.`,
    };
  return {
    code: "export.exists",
    message: say`${quote(given, 200)} is there already.`,
    field,
    accepted,
    fix: say`Give \`${field}\` another name, such as the one listed${own ? ", or `overwrite`: true to replace this server's own video" : ""}.`,
  };
}

/** For a yes to a path outside the project that turned out to be `file`, or to replace a video. */
export const notAsAsked = (given: string, file: string): Refused => ({
  code: "approval.notAsAsked",
  message: say`${quote(given, 200)} isn't what Kinetic's question said: it leads to another place, or a video is there now. Nothing was exported.`,
  field,
  accepted: [file],
  fix: say`Give \`${field}\` as the path listed: Kinetic then asks about that one.`,
});

export const NOTHING_TO_EXPORT: Refused = {
  code: "export.nothing",
  message: say`There is nothing to export: the project is 0 frames long, so add a clip first.`,
  fix: say`Add a clip, or set a length, with edit. Then export again.`,
};
/** For a project that can't be drawn at all, because of `why`: the project's words, so given as
    data under the sentence. */
export const blocked = (why: Sentence): Refused & { wrong: Sentence[] } => ({
  code: "export.blocked",
  message: say`The project cannot be rendered. Fix what is wrong first.`,
  wrong: [shortened(why, 300)],
  fix: say`Call check: it says what is wrong. Correct that, or tell the user. Then export again.`,
});

/** Why an export that threw `error` made no video, when that is nothing wrong in Kinetic. */
export function failureOf(error: unknown): Refused | null {
  if (!(error instanceof Error)) return null;
  const { name, message } = error;
  if (name === "NothingToExportError") return NOTHING_TO_EXPORT;
  if (name === "RenderBlockedError") {
    const { problems } = error as Error & { problems?: readonly Problem[] };
    return blocked(
      problems?.find((p) => p.severity === "error")?.message ?? say`${quoted(message)}`,
    );
  }
  if (message.startsWith("cannot write") || "syscall" in error) {
    // not the message itself: it is for a person at a command line, with paths and what to delete
    const why = (error as NodeJS.ErrnoException).code ?? /\((E[A-Z]+)\)$/.exec(message)?.[1];
    return {
      code: "export.cannotWrite",
      message: say`The video couldn't be saved as \`out_file\`${why ? say` (${named(why)})` : ""}. Its folder must be writable and the disk have room, its name not too long, and no other export or file in the way.`,
      fix: say`If the name is taken or too long, try another. Otherwise check the project and output folders, wait for any export to the same file and try again. If that fails, tell the user.`,
    };
  }
  return null;
}

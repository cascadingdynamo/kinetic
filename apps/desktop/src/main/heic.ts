/** Turns a HEIC photo into a JPEG or PNG with the converter that is part of macOS. */
import { execFile } from "node:child_process";
import { dirname } from "node:path";
import { promisify } from "node:util";

/** Writes the photo at `from` to `to`. It says nothing about how that went: whoever calls it looks
    at what is at `to`. Both are full paths. */
export type ConvertHeic = (
  from: string,
  to: string,
  format: "jpeg" | "png",
  signal?: AbortSignal,
) => Promise<void>;

/** A 48-megapixel photo takes well under a second. */
const LONGEST = 60_000;

const withSips: ConvertHeic = async (from, to, format, signal) => {
  const quality = format === "jpeg" ? ["-s", "formatOptions", "90"] : [];
  // no shell. Its failure is ignored, as it also ends well after writing half a picture.
  await promisify(execFile)(
    "/usr/bin/sips",
    ["-s", "format", format, ...quality, from, "--out", to],
    { cwd: dirname(to), env: {}, timeout: LONGEST, killSignal: "SIGKILL", signal },
  ).catch(() => {});
};

/** Null where the system brings no converter. */
export const systemHeic = (platform: NodeJS.Platform = process.platform): ConvertHeic | null =>
  platform === "darwin" ? withSips : null;

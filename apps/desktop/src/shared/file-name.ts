/**
 * How long a file or folder name may be, for every place the app turns a name into one (#215).
 * Linux and macOS (APFS) allow 255 UTF-8 bytes; Windows (NTFS) 255 UTF-16 units. A code point
 * never takes more UTF-16 units than UTF-8 bytes, so a name within the byte limit fits Windows
 * too: one rule on every OS, and a project made on one machine can be copied to another.
 */

import { isAsarName } from "./asar-name.js";

/** The longest file name, in UTF-8 bytes. */
export const FILE_NAME_MAX = 255;

const utf8 = new TextEncoder();

/** Whether `name` (one path segment, with any suffix the app adds) fits a file name on every OS. */
export function fileNameFits(name: string): boolean {
  return utf8.encode(name).length <= FILE_NAME_MAX;
}

/**
 * `name` followed by `suffix`, with `name` cut short (between whole characters) when the two
 * would not fit: for a temp file beside a file whose name the user chose. Nothing may look such a
 * temp file up by the full name, since it can be cut.
 */
export function fitFileName(name: string, suffix: string): string {
  if (fileNameFits(name + suffix)) return name + suffix;
  let room = FILE_NAME_MAX - utf8.encode(suffix).length;
  let kept = "";
  for (const ch of name) {
    room -= utf8.encode(ch).length;
    if (room < 0) break;
    kept += ch;
  }
  return kept + suffix;
}

const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³])\s*(\.|$)/i;
/** Whether `name` is a device in every folder of Windows, whatever follows the first dot. */
export const isDeviceName = (name: string): boolean => DEVICE.test(name);

/** What Windows allows in no name, and the slashes; the control characters nobody can type. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it finds
const NOT_IN_A_NAME = /[<>:"/\\|?*\u0000-\u001f\u007f]/g;
/** The longest ending kept whole when a name is cut. */
const LONGEST_ENDING = 16;

/**
 * The name for a copy of a file called `name`: as it is wherever Windows, macOS and Linux all
 * take it, else as close as they allow. `n` from 2 gives the names to try when it is taken:
 * `photo-2.jpg`, `photo-3.jpg`.
 */
export function copyName(name: string, n = 1): string {
  // composed letters: Linux keeps apart two spellings of one name that a Mac takes for the same
  let safe = name.toWellFormed().normalize("NFC").replace(NOT_IN_A_NAME, "_");
  safe = safe.replace(/[. ]+$/, "") || "file";
  if (isDeviceName(safe)) safe = `_${safe}`;
  if (isAsarName(safe)) safe = safe.replace(/\.(?=asar$)/i, "-");
  const dot = safe.lastIndexOf(".");
  const ending = dot > 0 && safe.length - dot <= LONGEST_ENDING ? safe.slice(dot) : "";
  const stem = safe.slice(0, safe.length - ending.length);
  // cut before the ending; without one, the cut itself may leave a dot or a space at the end
  return fitFileName(stem, `${n > 1 ? `-${n}` : ""}${ending}`).replace(/[. ]+$/, "");
}

/** Two names that are one file on Windows or a Mac give the same key. */
export const nameKey = (name: string): string => name.normalize("NFC").toLowerCase();

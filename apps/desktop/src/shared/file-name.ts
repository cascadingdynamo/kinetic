/**
 * How long a file or folder name may be, for every place the app turns a name into one (#215).
 * Linux and macOS (APFS) allow 255 UTF-8 bytes; Windows (NTFS) 255 UTF-16 units. A code point
 * never takes more UTF-16 units than UTF-8 bytes, so a name within the byte limit fits Windows
 * too: one rule on every OS, and a project made on one machine can be copied to another.
 */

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

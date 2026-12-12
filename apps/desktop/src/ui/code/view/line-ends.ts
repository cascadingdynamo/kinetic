/**
 * A code view's line ends. CodeMirror's document joins its lines with "\n" whatever the text it
 * was given, so a CRLF file (Windows editors, git's `autocrlf`) would come back LF on its first
 * save: every line changed, unasked. The view notes the file's line end (`lineEndOf`), shows its
 * text with "\n" (`toShown`) and gives it back with the noted end (`toTold`) on `getDoc`,
 * `onChange` and `onSave`. A file that mixes both is told back with the end most of its lines
 * use, so only the others change; a lone CR (an old Mac line end) comes back LF.
 */

export type LineEnd = "\r\n" | "\n";

/** The line end most of the text's lines use: CRLF only when more lines end CRLF than LF (a
    tie, or no line end at all, is LF), so one stray line never turns a whole file over. */
export function lineEndOf(text: string): LineEnd {
  const crlf = text.match(/\r\n/g)?.length ?? 0;
  const lf = (text.match(/\n/g)?.length ?? 0) - crlf;
  return crlf > lf ? "\r\n" : "\n";
}

/** The text as the view holds it: "\n" line ends (a lone CR is a line end to CodeMirror too). */
export const toShown = (text: string): string => text.replace(/\r\n?/g, "\n");

/** The view's text with `end` as its line ends, as the file has them. */
export const toTold = (shown: string, end: LineEnd): string =>
  end === "\n" ? shown : shown.replace(/\n/g, "\r\n");

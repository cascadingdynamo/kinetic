/**
 * A code view's line ends. CodeMirror's document joins its lines with "\n" whatever the text it
 * was given, so a CRLF file (Windows editors, git's `autocrlf`) would come back LF on its first
 * save: every line changed, unasked. The view notes the file's line end (`lineEndOf`), shows its
 * text with "\n" (`toShown`) and gives it back with the noted end (`toTold`) on `getDoc`,
 * `onChange` and `onSave`. A file that mixes both is told back with CRLF throughout.
 */

export type LineEnd = "\r\n" | "\n";

/** CRLF when the text has a CRLF line end; LF otherwise (none at all included). */
export const lineEndOf = (text: string): LineEnd => (text.includes("\r\n") ? "\r\n" : "\n");

/** The text as the view holds it: "\n" line ends. */
export const toShown = (text: string): string => text.replace(/\r\n/g, "\n");

/** The view's text with `end` as its line ends, as the file has them. */
export const toTold = (shown: string, end: LineEnd): string =>
  end === "\n" ? shown : shown.replace(/\n/g, "\r\n");

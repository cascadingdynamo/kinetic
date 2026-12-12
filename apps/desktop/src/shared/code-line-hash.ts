/** FNV-1a over the line's UTF-16 units, excluding its line break. Only for detecting stale
    markers when the preview still runs an older build. */
export function codeLineHash(line: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < line.length; i++) hash = Math.imul(hash ^ line.charCodeAt(i), 0x01000193);
  return hash >>> 0;
}

/** esbuild omits a leading byte order mark from diagnostic text. Compare the
    same source lines in a retained build and the current editor. */
export function codeLines(source: string): string[] {
  return source.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
}

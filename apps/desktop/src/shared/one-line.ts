/** Text for one line of the UI: the first line, trimmed, at most `max` characters (ending in an ellipsis when cut). */
export function oneLine(text: string, max: number): string {
  const line = text.split(/\r?\n/, 1)[0]?.trim() ?? "";
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}

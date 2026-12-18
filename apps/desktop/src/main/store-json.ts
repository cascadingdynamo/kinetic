import { jsonBytes } from "@kinetic/engine";

/** Prefer two-space indentation. Use one line if needed, or refuse if neither fits. */
export function jsonTextWithin(data: unknown, maxBytes: number): string | undefined {
  // Measure shared values before expanding them. Reserve one byte for the final LF.
  if (jsonBytes(data, maxBytes - 1) >= maxBytes) return undefined;
  const compact = `${JSON.stringify(data)}\n`;
  let room = maxBytes - Buffer.byteLength(compact);
  if (room < 0) return undefined;

  // Indenting a deeply nested value can multiply its size a thousandfold. Count just
  // the added whitespace in the compact text before allocating the indented string.
  let indent = 0;
  let quoted = false;
  for (let i = 0; i < compact.length; i++) {
    const c = compact[i];
    if (c === "\\") i++;
    else if (c === '"') quoted = !quoted;
    else if (!quoted) {
      if (c === "{" || c === "[") {
        // No line breaks inside an empty container.
        if (compact[i + 1] === "}" || compact[i + 1] === "]") {
          i++;
          continue;
        }
        indent += 2;
      } else if (c === "}" || c === "]") indent -= 2;
      else if (c !== "," && c !== ":") continue;
      // One space after each colon, a newline and indentation elsewhere.
      room -= c === ":" ? 1 : 1 + indent;
      if (room < 0) return compact;
    }
  }
  return `${JSON.stringify(data, null, 2)}\n`;
}

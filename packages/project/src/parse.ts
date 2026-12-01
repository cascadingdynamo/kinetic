import type { Problem } from "./problems.js";

export function parseProjectText(
  text: string,
  file?: string,
): { json: unknown } | { problem: Problem } {
  try {
    return { json: JSON.parse(text) as unknown };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const pos = /position (\d+)/.exec(message);
    let line = 1;
    let column = 1;
    if (pos) {
      const offset = Math.min(Number(pos[1]), text.length);
      for (let i = 0; i < offset; i++) {
        if (text[i] === "\n") {
          line++;
          column = 1;
        } else column++;
      }
    }
    const problem: Problem = {
      severity: "error",
      code: "json-syntax",
      message: `Invalid JSON: ${message}`,
      path: [],
      line,
      column,
    };
    if (file !== undefined) problem.file = file;
    return { problem };
  }
}

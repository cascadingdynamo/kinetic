import { TraceMap, traceSegment } from "@jridgewell/trace-mapping";
import type { ClipError } from "@kinetic/engine";
import { codeFileRefusal } from "../shared/code-files.js";
import { codeLineHash, codeLines } from "../shared/code-line-hash.js";

function inlineMap(code: string): TraceMap | null {
  const marker = "//# sourceMappingURL=data:application/json;base64,";
  const offset = code.lastIndexOf(marker);
  if (offset < 0) return null;
  const bytes = Uint8Array.from(atob(code.slice(offset + marker.length)), (c) => c.charCodeAt(0));
  return new TraceMap(new TextDecoder().decode(bytes));
}

function mapFrame(
  map: TraceMap,
  lines: Map<number, string[]>,
  lineNumber: number,
  column: number,
): ClipError["location"] {
  if (
    !Number.isSafeInteger(lineNumber) ||
    !Number.isSafeInteger(column) ||
    lineNumber < 1 ||
    column < 1
  )
    return;
  const segment = traceSegment(map, lineNumber - 1, column - 1);
  if (!segment || segment.length === 1) return;
  const [, index, row, col] = segment;
  if (![index, row, col].every(Number.isSafeInteger)) return;
  // Check the raw source before any path normalization. Never follow a source URL.
  const path = map.sources[index];
  if (!path || /%2f/i.test(path)) return;
  const file = decodeURIComponent(path);
  if (codeFileRefusal(file)) return;
  let source = lines.get(index);
  if (!source) {
    const text = map.sourcesContent?.[index];
    if (text == null) return;
    source = codeLines(text);
    lines.set(index, source);
  }
  const line = source[row];
  if (line === undefined || col < 0 || col > line.length) return;
  return {
    file,
    line: row + 1,
    column: col + 1,
    lineHash: codeLineHash(line),
  };
}

/** V8 prints a bare URL or a function name followed by (URL:line:column). Only this load's
    object URL identifies frames in the bundle. The URL stays in the stack after revocation. */
export function renderLocator(code: string, url: string) {
  let map: TraceMap | null | undefined;
  const lines = new Map<number, string[]>();
  let last: { frame: string; location: ClipError["location"] } | undefined;
  return (error: unknown): ClipError["location"] => {
    try {
      if (!(error instanceof Error)) return;
      const stack = error.stack;
      if (typeof stack !== "string") return;
      for (const frame of stack.split("\n").slice(1)) {
        if (last?.frame === frame) return last.location;
        const match = /^\s*at (?:[^()]* \()?([^()\s]+):(\d+):(\d+)\)?$/.exec(frame);
        if (!match || match[1] !== url) continue;
        if (map === undefined) {
          map = null;
          map = inlineMap(code);
        }
        if (!map || map.sourceRoot) return;
        // A bundled dependency may throw above the first frame in the project's code.
        let location: ClipError["location"];
        try {
          location = mapFrame(map, lines, Number(match[2]), Number(match[3]));
        } catch {
          // A malformed path or segment needn't hide the caller.
          continue;
        }
        if (!location) continue;
        last = { frame, location };
        return location;
      }
    } catch {
      // A hostile stack getter or malformed map leaves an ordinary unlocated clip error.
      return;
    }
  };
}

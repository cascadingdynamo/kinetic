import { codeLineHash, codeLines } from "../../shared/code-line-hash.js";
import { codeLocation } from "../checks/code-location.js";
import { heldBack, subscribeGrace } from "../checks/grace.js";
import { type CheckEntry, listChecks, subscribeChecks } from "../checks/registry.js";
import type { CodeViewHandle } from "./load.js";

/** Read a document only when a located error belongs to it. Last-good playback
    can still report a line from a version that is no longer in the editor. */
export function errorsIn(file: string, read: () => string, entries: readonly CheckEntry[]) {
  const errors: { line: number; message: string }[] = [];
  let lines: string[] | undefined;
  for (const entry of entries) {
    const at = codeLocation(entry);
    if (!at || at.file !== file || entry.severity !== "error" || heldBack(entry)) continue;
    lines ??= codeLines(read());
    const source = lines[at.line - 1];
    if (source === undefined || (at.lineHash !== undefined && codeLineHash(source) !== at.lineHash))
      continue;
    errors.push({ line: at.line, message: entry.message });
  }
  return errors;
}

/** Coalesce changes and read the active file at dispatch, outside CodeMirror updates. */
export function watchErrors(view: CodeViewHandle, file: () => string | undefined) {
  let disposed = false;
  let pending = false;
  function refresh() {
    if (pending || disposed) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      if (disposed) return;
      const name = file();
      view.setErrors(name ? errorsIn(name, view.getDoc, listChecks()) : []);
    });
  }
  const checks = subscribeChecks(refresh);
  const grace = subscribeGrace(refresh);
  refresh();
  return {
    refresh,
    dispose() {
      disposed = true;
      checks();
      grace();
    },
  };
}

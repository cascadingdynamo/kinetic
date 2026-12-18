/**
 * The Code Editor's one session (`session.ts`) wired to the app: reads and changes through main
 * (`window.kinetic.code`) and the history (`applyCodeChange`, your track), told of every code
 * change written (`onCodeApplied`); a refused save says so in the editor window while it is open
 * (a toast naming the file) and in Output (main's words). Its own module, so the window's kind
 * (`window.ts`) and its content (`CodeEditorView.tsx`) both read it.
 */
import type { ShownRefusal } from "../../shared/bridge.js";
import { t, userText } from "../../shared/strings/index.js";
import { mergeCodeText } from "../code/load.js";
import { applyCodeChange, onCodeApplied, recordOutsideCode, setSnapshotGuard } from "../history.js";
import { appendOutput } from "../output/log.js";
import { useStore } from "../store.js";
import { runInWindow } from "../window-scope.js";
import { getWindow } from "../windows/index.js";
import { createEditorSession, type EditorSession } from "./session.js";
import { nameOf, saveRefusedText } from "./words.js";

export const CODE_EDITOR_WINDOW = "code-editor";

/** The window's files and saves (one window, one session). */
export const codeEditor: EditorSession = createEditorSession({
  read: (file) => window.kinetic.code.read(file),
  apply: (change, current) =>
    applyCodeChange(change, { by: "you", ...(current ? { current } : {}) }),
  merge: mergeCodeText,
  outside: recordOutsideCode,
  notice(file) {
    say(() => useStore.getState().toast(t("codeEditor.outside", { file: userText(nameOf(file)) })));
  },
  onApplied: onCodeApplied,
  say: (file, refusal) => {
    say(() => useStore.getState().toast(saveRefusedText(file, refusal.code), "bad"));
    sayOutput(file, refusal);
  },
});

/** Says it in the editor window while it is open, else where the app says things. */
export function say(fn: () => void): void {
  if (getWindow(CODE_EDITOR_WINDOW)) runInWindow(CODE_EDITOR_WINDOW, fn);
  else fn();
}

function sayOutput(file: string, r: ShownRefusal): void {
  appendOutput({
    level: "warn",
    source: "Code",
    text: `Save of ${file} not done (${r.code}): ${r.message}`,
  });
}

setSnapshotGuard(() => codeEditor.unsavedFiles().length === 0);

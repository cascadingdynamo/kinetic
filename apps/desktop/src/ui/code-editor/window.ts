/**
 * The Code Editor window (plan Task 48; ADR 0016): one tool window at most (`single`), opened by
 * Edit in the Code panel's header, Edit in Code Editor (a command, the palette) or Go to File in
 * the window, or brought to the front with that file active. Its tabs and saves are the session
 * (`session.ts`, `codeEditor`); this file wires it to the app:
 *
 * - **Keep on top**: offered (`keepOnTop`), off when it opens, never saved (the window layer).
 * - **Closing it** (its X, Alt+F4, Close Code Editor): the typing is saved first; when a save was
 *   refused, it asks in the editor window "Close without saving?" (a question there blocks every
 *   window), and Cancel keeps it open. Closed by main on its own, nothing is asked.
 * - **The ending** (a quit, a restart, a closed main window): one shared step (`onEnding`) hands
 *   over the typing and waits for its saves; a save refused fails the step (a restart stops,
 *   nothing lost; a quit goes on and the log says so). The window layer has blurred the editor
 *   first, so its pending typing is told.
 * - **Another project** (Close Project, Open): the typing is saved first, asking as above when a
 *   save was refused (`onProjectLeaving`); once the project changes, the window closes.
 */
import { t, userText } from "../../shared/strings/index.js";
import { commandStatesChanged } from "../commands/registry.js";
import { confirm } from "../look/kit/confirm.js";
import { onProjectLeaving } from "../project.js";
import { onEnding } from "../shell/app-ending.js";
import { useStore } from "../store.js";
import { onWindowClosed, runInWindow } from "../window-scope.js";
import {
  closeWindow,
  getWindow,
  openWindow,
  registerWindowKind,
  subscribeWindows,
} from "../windows/index.js";
import { CodeEditorView } from "./CodeEditorView.js";
import { CODE_EDITOR_WINDOW, codeEditor, say } from "./editor.js";
import { openRefusedText } from "./words.js";

export { CODE_EDITOR_WINDOW, codeEditor };

/** Opens the Code Editor (or brings it to the front), with `file` active when given. */
export async function bringCodeEditor(file?: string | null): Promise<void> {
  if (file) {
    const r = await codeEditor.open(file);
    if ("refusal" in r) say(() => useStore.getState().toast(openRefusedText(file), "bad"));
  }
  await openWindow(CODE_EDITOR_WINDOW);
}

/** Saves the typing; when a save was refused, asks (in the editor window) whether to go on
    without it. True to go on. */
async function savedOrDropped(kind: "close" | "project"): Promise<boolean> {
  if (await codeEditor.settled()) return true;
  const unsaved = codeEditor.get().tabs.filter((tab) => tab.dirty);
  const first = unsaved[0]?.file ?? "";
  const ask = () =>
    confirm({
      title:
        kind === "close"
          ? t("codeEditor.unsaved.close.title")
          : t("codeEditor.unsaved.project.title"),
      body: t("codeEditor.unsaved.body", {
        count: unsaved.length,
        file: userText(first.slice(first.lastIndexOf("/") + 1)),
      }),
      action:
        kind === "close"
          ? t("codeEditor.unsaved.close.action")
          : t("codeEditor.unsaved.project.action"),
      variant: "danger",
    });
  return getWindow(CODE_EDITOR_WINDOW) ? await runInWindow(CODE_EDITOR_WINDOW, ask) : await ask();
}

/** Registers the Code Editor's window kind and its part of the ending; returns the removal. */
export function registerCodeEditorWindow(): () => void {
  const offKind = registerWindowKind({
    id: CODE_EDITOR_WINDOW,
    title: () => t("codeEditor.title"),
    component: CodeEditorView,
    single: true,
    keepOnTop: true,
    chrome: "tool",
    size: { default: { width: 960, height: 680 }, min: { width: 480, height: 320 } },
    remember: "state",
    onCloseRequest: async (key) => {
      if (await savedOrDropped("close")) await closeWindow(key);
    },
  });
  const offClosed = onWindowClosed((key) => {
    if (key === CODE_EDITOR_WINDOW) codeEditor.reset();
  });
  const offEnding = onEnding(async () => {
    if (!(await codeEditor.settled())) throw new Error("typing in the Code Editor not saved");
  });
  const offLeaving = onProjectLeaving(() => savedOrDropped("project"));
  // its files are the open project's: another project (or none) closes it
  let dir = useStore.getState().project?.dir ?? null;
  const offProject = useStore.subscribe((s) => {
    const now = s.project?.dir ?? null;
    if (now === dir) return;
    dir = now;
    codeEditor.reset();
    if (getWindow(CODE_EDITOR_WINDOW)) void closeWindow(CODE_EDITOR_WINDOW);
  });
  // Keep on Top's check follows the window layer
  const offWindows = subscribeWindows(commandStatesChanged);
  return () => {
    offWindows();
    offProject();
    offLeaving();
    offEnding();
    offClosed();
    offKind();
  };
}

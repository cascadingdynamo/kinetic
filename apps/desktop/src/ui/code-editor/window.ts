/**
 * The Code Editor window (plan Task 48; ADR 0016): one tool window at most (`single`), opened by
 * Edit in the Code panel's header, Edit in Code Editor (a command, the palette) or Go to File in
 * the window, or brought to the front with that file active. Its tabs and saves are the session
 * (`session.ts`, `codeEditor`); this file wires it to the app:
 *
 * - **Keep on top**: offered (`keepOnTop`), off when it opens, never saved (the window layer).
 * - **Closing it** (its X, Alt+F4, Close Code Editor): the typing is saved first (a refused save
 *   tried once more); when a save stays refused, it asks in the editor window "Close without
 *   saving?" (a question there blocks every window), and Cancel keeps it open. Closed by main on
 *   its own, nothing is asked.
 * - **Typing a save can't keep** joins Task 20's held close (`registerUnsavedSource`): the user's
 *   own quit and leaving the project ask the one "… without saving changes?" question first,
 *   naming the file.
 * - **The ending** (a quit, a restart, a closed main window): one shared step (`onEnding`) hands
 *   over the typing, tries each refused save once more and waits for its saves; what is still
 *   refused fails the step (a restart stops, nothing lost; a quit goes on), named in Output and
 *   the log. The window layer has blurred the editor first, so its pending typing is told.
 * - **Another project** (Close Project, Open, New Project): the typing is saved first
 *   (`onProjectLeaving`), then the project's one question asks about what is still refused;
 *   once the project changes, the window closes.
 */
import { t, userText } from "../../shared/strings/index.js";
import { commandStatesChanged } from "../commands/registry.js";
import { confirm } from "../look/kit/confirm.js";
import { appendOutput } from "../output/log.js";
import { onProjectLeaving } from "../project.js";
import { onEnding } from "../shell/app-ending.js";
import { registerUnsavedSource } from "../shell/unsaved-ending.js";
import { useStore } from "../store.js";
import { onWindowClosed } from "../window-scope.js";
import {
  closeWindow,
  getWindow,
  openWindow,
  registerWindowKind,
  subscribeWindows,
} from "../windows/index.js";
import { askInEditor, openCodeFile } from "./actions.js";
import { CodeEditorView } from "./CodeEditorView.js";
import { CODE_EDITOR_WINDOW, codeEditor } from "./editor.js";
import { nameOf } from "./words.js";

export { CODE_EDITOR_WINDOW, codeEditor };

/** Opens the Code Editor (or brings it to the front), with `file` active when given. */
export async function bringCodeEditor(file?: string | null): Promise<void> {
  if (file) await openCodeFile(file);
  await openWindow(CODE_EDITOR_WINDOW);
}

/** Saves the typing (a refused save tried once more); when a save stays refused, asks in the
    editor window whether to close without it. True to close. */
async function savedOrDropped(): Promise<boolean> {
  if (await codeEditor.settled()) return true;
  const unsaved = codeEditor.get().tabs.filter((tab) => tab.dirty);
  return askInEditor(() =>
    confirm({
      title: t("codeEditor.unsaved.close.title"),
      body: t("codeEditor.unsaved.body", {
        count: unsaved.length,
        file: userText(nameOf(unsaved[0]?.file ?? "")),
      }),
      action: t("codeEditor.unsaved.close.action"),
      variant: "danger",
    }),
  );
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
      if (await savedOrDropped()) await closeWindow(key);
    },
  });
  const offClosed = onWindowClosed((key) => {
    if (key === CODE_EDITOR_WINDOW) codeEditor.reset();
  });
  const offEnding = onEnding(async () => {
    if (await codeEditor.settled()) return;
    const files = codeEditor
      .get()
      .tabs.filter((tab) => tab.dirty)
      .map((tab) => tab.file);
    for (const file of files)
      appendOutput({
        level: "error",
        source: "Code",
        text: `Typing in ${file} not saved: the app ended while its save was refused`,
      });
    throw new Error(`typing in the Code Editor not saved: ${files.join(", ")}`);
  });
  // its typing saved first; the project's one question then asks about what a save refused
  const offLeaving = onProjectLeaving(async () => {
    await codeEditor.settled();
    return true;
  });
  const offUnsaved = registerUnsavedSource({
    files: () => codeEditor.failedFiles(),
    subscribe: codeEditor.subscribe,
    discard: () => codeEditor.acceptLoss(),
  });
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
    offUnsaved();
    offLeaving();
    offEnding();
    offClosed();
    offKind();
  };
}

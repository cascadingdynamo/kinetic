/**
 * The Code Editor's commands (plan Task 48). Edit in Code Editor opens the window from anywhere
 * (the Code panel's pencil, the palette, the View menu) with the file the Code panel shows, else
 * the selected clip's component file, else as it was. The rest act in the editor window only
 * (`windows: ["code-editor"]`): Go to File (Ctrl+P), New, Rename and Delete Code File, Close File
 * (Ctrl+W) and Keep on Top.
 */
import { t } from "../../shared/strings/index.js";
import { commandStatesChanged, registerCommand } from "../commands/registry.js";
import { fileOf, followedClip } from "../panels/code/follow.js";
import { codeViewer } from "../panels/code/viewer.js";
import { useStore } from "../store.js";
import { keepOnTop, setKeepOnTop } from "../windows/index.js";
import { closeTab, deleteCodeFile } from "./actions.js";
import { editorAsks } from "./asks.js";
import { bringCodeEditor, CODE_EDITOR_WINDOW, codeEditor } from "./window.js";

/** The file Edit opens: the Code panel's, else the selected clip's component file, else none. */
async function fileToEdit(): Promise<string | null> {
  const shown = fileOf(codeViewer.get().shows);
  if (shown) return shown;
  const s = useStore.getState();
  const clip = s.project ? followedClip(s.selection, s.project.load.project) : null;
  if (!clip) return null;
  const at = await window.kinetic.project.locateClip({ ...clip, kind: "component" });
  return at?.file.startsWith("components/") ? at.file : null;
}

const IN_EDITOR = [CODE_EDITOR_WINDOW];
/** The active tab's file, when it is there to act on. */
const activeFile = (): string | null => {
  const { tabs, active } = codeEditor.get();
  return tabs.find((tab) => tab.file === active && !tab.gone)?.file ?? null;
};

export function registerCodeEditorCommands(): () => void {
  const offs = [
    registerCommand({
      id: "code.edit",
      get title() {
        return t("command.code.edit");
      },
      get does() {
        return t("command.code.edit.does");
      },
      category: "View",
      needsProject: true,
      opens: true,
      run: async () => bringCodeEditor(await fileToEdit()),
    }),
    registerCommand({
      id: "codeEditor.goToFile",
      get title() {
        return t("command.codeEditor.goToFile");
      },
      get does() {
        return t("command.codeEditor.goToFile.does");
      },
      category: "File",
      shortcut: "Ctrl+P",
      needsProject: true,
      windows: IN_EDITOR,
      opens: true,
      run: () => editorAsks.set({ files: true }),
    }),
    registerCommand({
      id: "codeEditor.newFile",
      get title() {
        return t("command.codeEditor.newFile");
      },
      get does() {
        return t("command.codeEditor.newFile.does");
      },
      category: "File",
      needsProject: true,
      windows: IN_EDITOR,
      opens: true,
      run: () => editorAsks.set({ name: { kind: "new" } }),
    }),
    registerCommand({
      id: "codeEditor.renameFile",
      get title() {
        return t("command.codeEditor.renameFile");
      },
      get does() {
        return t("command.codeEditor.renameFile.does");
      },
      category: "File",
      needsProject: true,
      windows: IN_EDITOR,
      when: () => activeFile() !== null,
      opens: true,
      run: () => {
        const file = activeFile();
        if (file) editorAsks.set({ name: { kind: "rename", file } });
      },
    }),
    registerCommand({
      id: "codeEditor.deleteFile",
      get title() {
        return t("command.codeEditor.deleteFile");
      },
      get does() {
        return t("command.codeEditor.deleteFile.does");
      },
      category: "File",
      needsProject: true,
      windows: IN_EDITOR,
      when: () => activeFile() !== null,
      run: async () => {
        const file = activeFile();
        if (file) await deleteCodeFile(file);
      },
    }),
    registerCommand({
      id: "codeEditor.closeFile",
      get title() {
        return t("command.codeEditor.closeFile");
      },
      get does() {
        return t("command.codeEditor.closeFile.does");
      },
      category: "File",
      shortcut: "Ctrl+W",
      needsProject: true,
      windows: IN_EDITOR,
      when: () => codeEditor.get().active !== null,
      run: async () => {
        const file = codeEditor.get().active;
        if (file) await closeTab(file);
      },
    }),
    registerCommand({
      id: "codeEditor.keepOnTop",
      get title() {
        return t("command.codeEditor.keepOnTop");
      },
      category: "View",
      needsProject: true,
      windows: IN_EDITOR,
      checked: () => keepOnTop(CODE_EDITOR_WINDOW),
      run: () => setKeepOnTop(CODE_EDITOR_WINDOW, !keepOnTop(CODE_EDITOR_WINDOW)),
    }),
  ];
  const offTabs = codeEditor.subscribe(commandStatesChanged);
  return () => {
    offTabs();
    for (const off of offs) off();
  };
}

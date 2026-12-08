/**
 * What the Code Editor does with a tab that may hold typing a save couldn't keep (review 48B C1,
 * I2), shared by its commands, its tabs and its status bar: closing a tab or deleting its file
 * saves the typing first and, when a save stays refused, asks in the editor window (the kit's one
 * `confirm`) before dropping it; another program's change is settled by Keep My Version or Use
 * the File on Disk (after a question). Opening a file it can't read says why (a toast).
 */
import { t, userText } from "../../shared/strings/index.js";
import { confirm } from "../look/kit/confirm.js";
import { useStore } from "../store.js";
import { runInWindow } from "../window-scope.js";
import { getWindow } from "../windows/index.js";
import { CODE_EDITOR_WINDOW, codeEditor, say } from "./editor.js";
import { nameOf, openRefusedText, saveRefusedText } from "./words.js";

/** Asks in the editor window while it is open (a question there blocks every window). */
export function askInEditor(ask: () => Promise<boolean>): Promise<boolean> {
  return getWindow(CODE_EDITOR_WINDOW) ? runInWindow(CODE_EDITOR_WINDOW, ask) : ask();
}

const fileWords = (file: string) => userText(nameOf(file));

/** Closes `file`'s tab; typing a refused save holds asks first. */
export async function closeTab(file: string): Promise<void> {
  if ("closed" in (await codeEditor.close(file))) return;
  const yes = await askInEditor(() =>
    confirm({
      title: t("codeEditor.unsaved.tab.title", { file: fileWords(file) }),
      body: t("codeEditor.unsaved.tab.body"),
      action: t("codeEditor.unsaved.tab.action"),
      variant: "danger",
    }),
  );
  if (yes) await codeEditor.close(file, { drop: true });
}

/** Deletes `file` (one history entry); typing a refused save holds asks first. */
export async function deleteCodeFile(file: string): Promise<void> {
  const r = await codeEditor.remove(file);
  if (!("unsaved" in r)) return;
  const yes = await askInEditor(() =>
    confirm({
      title: t("codeEditor.unsaved.delete.title", { file: fileWords(file) }),
      body: t("codeEditor.unsaved.delete.body"),
      action: t("codeEditor.unsaved.delete.action"),
      variant: "danger",
    }),
  );
  if (yes) await codeEditor.remove(file, { drop: true });
}

/** Opens `file` in a tab; one it can't read says so. True when it is open. */
export async function openCodeFile(file: string): Promise<boolean> {
  const r = await codeEditor.open(file);
  if (!("refusal" in r)) return true;
  say(() => useStore.getState().toast(openRefusedText(file), "bad"));
  return false;
}

/** Another program changed `file`: the typing is written over it (one history entry). */
export async function keepMine(file: string): Promise<void> {
  const r = await codeEditor.keepMine(file);
  if ("refusal" in r)
    say(() => useStore.getState().toast(saveRefusedText(file, r.refusal.code), "bad"));
}

/** Another program changed `file`: after a question, the typing is dropped for the disk's text. */
export async function takeDisk(file: string): Promise<void> {
  const yes = await askInEditor(() =>
    confirm({
      title: t("codeEditor.changed.disk.title", { file: fileWords(file) }),
      body: t("codeEditor.changed.disk.body"),
      action: t("codeEditor.changed.disk.action"),
      variant: "danger",
    }),
  );
  if (!yes) return;
  const r = await codeEditor.takeDisk(file);
  if ("refusal" in r) say(() => useStore.getState().toast(openRefusedText(file), "bad"));
}

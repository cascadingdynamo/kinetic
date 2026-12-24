/** One save boundary for project changes and user quits. Both drain pending
    typing first, then the app asks its one question about outstanding writes. */
import { focusModality, type Modality, restoreFocus } from "../look/kit/focus-modality.js";
import { appendOutput } from "../output/log.js";
import { isSwitchingProject, onProjectLeaving, subscribeProjectSwitch } from "../project.js";
import { onEnding } from "../shell/app-ending.js";
import { registerUnsavedSource } from "../unsaved-sources.js";
import type { EditorSession } from "./session.js";

export function registerEditorSaves(editor: EditorSession): () => void {
  const flush = async () => {
    await editor.settled();
  };
  const leave = onProjectLeaving(async () => {
    await flush();
    return true;
  });
  const unsaved = registerUnsavedSource({
    files: editor.unsavedFiles,
    flush,
    savedForVideo: editor.settled,
    subscribe: editor.subscribe,
    discard: editor.acceptLoss,
  });
  const ending = onEnding(async () => {
    if (await editor.settled()) return;
    // typing the user chose to quit without is no failed save
    const held = editor.unsavedFiles();
    if (held.length === 0) return;
    const files = editor
      .get()
      .tabs.filter((tab) => tab.dirty && held.includes(tab.file))
      .map((tab) => tab.file);
    for (const file of files)
      appendOutput({
        level: "error",
        source: "Code",
        text: `Typing in ${file} not saved: the app ended while its save was refused`,
      });
    throw new Error(`typing in the Code Editor not saved: ${files.join(", ")}`);
  });
  return () => {
    leave();
    unsaved();
    ending();
  };
}

/** Capture focus synchronously before inert sends it to the body. A cancelled
    or failed switch keeps the editor open and returns its keyboard position. */
export function trackEditorSwitch(root: HTMLElement): () => void {
  const doc = root.ownerDocument;
  let back: { el: Element; how: Modality | undefined } | undefined;
  const follow = () => {
    const switching = isSwitchingProject();
    const active = doc.activeElement;
    if (switching && active && root.contains(active))
      back = { el: active, how: focusModality(active) };
    root.toggleAttribute("inert", switching);
    if (!switching && back) {
      if (doc.activeElement === doc.body) restoreFocus(back.el, back.how);
      back = undefined;
    }
  };
  follow();
  return subscribeProjectSwitch(follow);
}

/** One save boundary for project changes and user quits. Both drain pending
    typing first, then the app asks its one question about outstanding writes. */
import { focusModality, type Modality, restoreFocus } from "../look/kit/focus-modality.js";
import { isSwitchingProject, onProjectLeaving, subscribeProjectSwitch } from "../project.js";
import { registerUnsavedSource } from "../shell/unsaved-ending.js";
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
    subscribe: editor.subscribe,
    discard: editor.acceptLoss,
  });
  return () => {
    leave();
    unsaved();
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

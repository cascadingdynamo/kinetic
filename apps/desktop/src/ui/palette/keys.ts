/**
 * The palette's own keys, shared by its two stages (Palette.tsx's list, AskStage.tsx).
 */

/** Ctrl+K (Cmd+K too, as commands match it): the key that opens the palette closes it, in either
    stage (the field keeps it from the shortcut handler, so each stage answers it). */
export function isCloseKey(e: { ctrlKey: boolean; metaKey: boolean; key: string }): boolean {
  return (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k";
}

/** Tab and Shift+Tab: the palette's one field keeps the keyboard in both stages. */
export function isTabKey(e: { key: string }): boolean {
  return e.key === "Tab";
}

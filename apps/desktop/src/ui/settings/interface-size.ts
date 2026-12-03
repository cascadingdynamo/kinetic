/**
 * Interface Size follows its setting: whenever the value in use changes (the Settings dialog, its
 * reset and Undo, Reset All, an import and its Undo), the page's zoom changes with it. Main sets
 * the zoom at start; the dialog also zooms live while the slider is dragged, before it saves.
 */
import { getValue, subscribeSettings } from "./registry.js";

export const UI_SCALE_ID = "kinetic.appearance.uiScale";

let following = false;

/** Starts following the setting (once; later calls do nothing). */
export function followInterfaceSize(): void {
  if (following) return;
  following = true;
  let last = getValue(UI_SCALE_ID);
  subscribeSettings(() => {
    const now = getValue(UI_SCALE_ID);
    if (now === last || typeof now !== "number") return;
    last = now;
    window.kinetic.window.setZoom(now).catch(() => {});
  });
}

/** Zooms the page to `scale` now, without saving (the slider while it is dragged). */
export function previewInterfaceSize(scale: number): void {
  window.kinetic.window.setZoom(scale).catch(() => {});
}

/**
 * The cue: when a command (not a click or a key on the control) puts the focus on a control, the
 * control's own focus ring fades in once, so the eye finds it. Opacity only, over `--k-dur`,
 * ease-out; the control's fill, size and place never change and it never repeats. Under reduced
 * motion `--k-dur` is 0: there is no cue and the ring simply shows. The ring is drawn by
 * `.k-cue-ring` (kit.css), which `InlineNumber`'s own cue shares; `cueMs` is the one length of it.
 * The ring's geometry is a snapshot taken at the start, good for the ~150 ms fade.
 */

import { motionMs } from "../motion.js";
import { isHTMLElement } from "./host-window.js";

/** Fallback if the cue's fade never reports its end (animationend). */
const CUE_GRACE_MS = 60;

/**
 * Calls `done` once when the cue's fade on `el` (or on its pseudo-element) ends: on `animationend`,
 * or `ms` plus a short grace later if that never comes. Returns a cancel that stops both. How
 * the cue ended is left on `el` as `data-cue-end` (`animationend` or `timer`; none while one runs
 * or when it was cancelled), so a test can tell a cue that ran its course from one cut short.
 */
export function cueEnd(el: HTMLElement, ms: number, done: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  delete el.dataset.cueEnd;
  const end = (via: "animationend" | "timer") => {
    cancel();
    el.dataset.cueEnd = via;
    done();
  };
  const cancel = () => {
    clearTimeout(timer);
    el.removeEventListener("animationend", onEnd);
  };
  const onEnd = (e: AnimationEvent) => {
    if (e.target === el) end("animationend");
  };
  el.addEventListener("animationend", onEnd);
  timer = setTimeout(() => end("timer"), ms + CUE_GRACE_MS);
  return cancel;
}

/** How long a cue lasts; 0 under reduced motion (then there is none). */
export function cueMs(): number {
  return motionMs("--k-dur");
}

/**
 * Cues a control that has just been focused: a ring over its own, fading in once, then gone; the
 * control's real ring is hidden meanwhile (`[data-cue]`) and is plain again after. Returns at
 * once; with reduced motion, or a control with no box, it does nothing.
 */
export function cueFocus(el: HTMLElement): void {
  const ms = cueMs();
  const host = el.offsetParent;
  if (ms <= 0 || !isHTMLElement(host)) return;
  const ring = el.ownerDocument.createElement("span");
  ring.className = "k-cue-ring";
  ring.setAttribute("data-cue-ring", "");
  ring.setAttribute("aria-hidden", "true");
  // A scrolled pane between the control and the host (the Settings pane) has moved the control
  // from where its offsets say; the host's own scroll needs no care, the ring is in its content.
  // Offsets, not screen boxes: they hold while a dialog's open animation scales the host.
  let x = el.offsetLeft;
  let y = el.offsetTop;
  for (let a = el.parentElement; a && a !== host; a = a.parentElement) {
    x -= a.scrollLeft;
    y -= a.scrollTop;
  }
  ring.style.cssText = `left:${x}px;top:${y}px;width:${el.offsetWidth}px;height:${el.offsetHeight}px`;
  el.setAttribute("data-cue", "");
  host.append(ring);
  cueEnd(ring, ms, () => {
    ring.remove();
    el.removeAttribute("data-cue");
  });
}

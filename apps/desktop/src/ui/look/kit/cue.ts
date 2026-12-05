/**
 * The cue: when a command (not a click or a key on the control) puts the focus on a control, the
 * control's own focus ring fades in once, so the eye finds it. Opacity only, over `--k-dur`,
 * ease-out; the control's fill, size and place never change and it never repeats. Under reduced
 * motion `--k-dur` is 0: there is no cue and the ring simply shows. The ring is drawn by
 * `.k-cue-ring` (kit.css), which `InlineNumber`'s own cue shares; `cueMs` is the one length of it.
 */
import { motionMs } from "../motion.js";

/** Fallback if the cue's fade never reports its end (animationend). */
const CUE_GRACE_MS = 60;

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
  if (ms <= 0 || !(host instanceof HTMLElement)) return;
  const ring = document.createElement("span");
  ring.className = "k-cue-ring";
  ring.setAttribute("data-cue-ring", "");
  ring.setAttribute("aria-hidden", "true");
  ring.style.cssText = `left:${el.offsetLeft}px;top:${el.offsetTop}px;width:${el.offsetWidth}px;height:${el.offsetHeight}px`;
  el.setAttribute("data-cue", "");
  host.append(ring);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const end = () => {
    clearTimeout(timer);
    ring.remove();
    el.removeAttribute("data-cue");
  };
  ring.addEventListener("animationend", end, { once: true });
  timer = setTimeout(end, ms + CUE_GRACE_MS);
}

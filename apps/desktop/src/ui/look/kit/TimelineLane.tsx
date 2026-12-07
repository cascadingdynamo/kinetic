/**
 * TimelineLane: one track's lane behind its clips (plan Task 28; look pick T3 A). A line under
 * it; `refused` tints it while something dragged over it can't go there (another kind of track,
 * a locked one). The tint is the only change: nothing moves. Its top is the caller's number in
 * pixels (`y`, the Timeline's scene), reaching the CSS as a custom property.
 */
import type { CSSProperties } from "react";

export interface TimelineLaneProps {
  /** The lane's top, in pixels from the lanes' top. */
  y: number;
  refused?: boolean;
}

export function TimelineLane({ y, refused = false }: TimelineLaneProps) {
  return (
    <div
      className={refused ? "k-tllane k-tllane--refused" : "k-tllane"}
      aria-hidden="true"
      style={{ "--k-tllane-y": y } as CSSProperties}
    />
  );
}

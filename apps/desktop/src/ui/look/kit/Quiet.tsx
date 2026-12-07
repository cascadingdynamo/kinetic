/**
 * Quiet: a part of a form that is switched off but still editable (a switched-off modifier's
 * rows; review R4). Its names and values are one colour step down (`--k-quiet-name`,
 * `--k-quiet-value`, each still 4.5:1 or more on the panel), its boxes keep their look, so it
 * never reads as disabled (a disabled field has no box at all). The pointer or the focus in it
 * brings it to full strength. It takes no room of its own (`display: contents`): its children
 * lay out as its parent's.
 */
import type { ReactNode } from "react";

export function Quiet({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <div className="k-quiet" data-quiet={on || undefined}>
      {children}
    </div>
  );
}

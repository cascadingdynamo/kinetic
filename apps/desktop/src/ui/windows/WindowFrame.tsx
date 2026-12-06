/**
 * What every extra window mounts (ADR 0016): the kind's component, plus the window's own key
 * handling, keystroke and focus tracking (each window's keys and focus are its own document's),
 * and `hostWindowContext`, so a component below that asks `useHostWindow()` gets this window. The frame is
 * plumbing only: the title area, the palette and toasts of a `"tool"` window come later (plan
 * Tasks 5, 6 and 9); a `"bare"` window (the clean preview) gets nothing but its component.
 */

import { useEffect } from "react";
import { installKeyHandler } from "../commands/registry.js";
import { trackFocusModality } from "../look/kit/focus-modality.js";
import { hostWindowContext } from "../look/kit/host-window.js";
import { trackKeystrokes } from "../look/kit/keystroke.js";
import type { WindowKind } from "./registry.js";
import "./windows.css";

export function WindowFrame({
  kind,
  windowKey,
  props,
  win,
}: {
  // biome-ignore lint/suspicious/noExplicitAny: a kind of any props type
  kind: WindowKind<any>;
  windowKey: string;
  props: unknown;
  /** The window it is drawn in. */
  win: Window;
}) {
  useEffect(() => {
    trackFocusModality(win);
    trackKeystrokes(win);
    return installKeyHandler(win);
  }, [win]);
  const Content = kind.component;
  return (
    <hostWindowContext.Provider value={win}>
      <div className="k-window" data-chrome={kind.chrome}>
        <Content {...(props as object)} windowKey={windowKey} />
      </div>
    </hostWindowContext.Provider>
  );
}

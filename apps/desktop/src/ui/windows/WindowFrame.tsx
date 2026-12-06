/**
 * What every extra window mounts (ADR 0016): the kind's component, plus the window's own key
 * handling and focus tracking (each window's keys and focus are its own document's). The frame is
 * plumbing only: the title area, the palette and toasts of a `"tool"` window come later (plan
 * Tasks 5, 6 and 9); a `"bare"` window (the clean preview) gets nothing but its component.
 */
import { useEffect, useRef } from "react";
import { installKeyHandler } from "../commands/registry.js";
import { trackFocusModality } from "../look/kit/focus-modality.js";
import type { WindowKind } from "./registry.js";
import "./windows.css";

export function WindowFrame({
  kind,
  windowKey,
  props,
}: {
  // biome-ignore lint/suspicious/noExplicitAny: a kind of any props type
  kind: WindowKind<any>;
  windowKey: string;
  props: unknown;
}) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const win = frame.current?.ownerDocument.defaultView;
    if (!win) return;
    trackFocusModality(win);
    return installKeyHandler(win);
  }, []);
  const Content = kind.component;
  return (
    <div ref={frame} className="k-window" data-chrome={kind.chrome}>
      <Content {...(props as object)} windowKey={windowKey} />
    </div>
  );
}

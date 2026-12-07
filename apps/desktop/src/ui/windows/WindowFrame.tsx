/**
 * What every extra window mounts (ADR 0016): the kind's component, plus the window's own key
 * handling (the shortcuts of this window's scope, `Command.windows`), keystroke and focus
 * tracking (each window's keys and focus are its own document's), and `hostWindowContext`, so a
 * component below that asks `useHostWindow()` gets this window. A `"tool"` window also gets its
 * own command overlays (the palette, Ctrl+K), its own toasts and the blocked layer while a
 * question in another window holds (`BlockedScrim`); its title area comes later (plan Tasks 6
 * and 9). A `"bare"` window (the clean preview) gets its keys and the blocked layer only.
 */

import { useEffect, useRef } from "react";
import { installKeyHandler } from "../commands/registry.js";
import { listenForUserInput } from "../extension-host/user-action.js";
import { focusTopDialog, TABBABLE } from "../look/kit/Dialog.js";
import { setFocusFallback, trackFocusModality } from "../look/kit/focus-modality.js";
import { hostWindowContext } from "../look/kit/host-window.js";
import { trackKeystrokes } from "../look/kit/keystroke.js";
import { BlockedScrim, useBlockedContent } from "../shell/BlockedScrim.js";
import { Overlays } from "../shell/Overlays.js";
import { Toasts } from "../shell/Toasts.js";
import { useStore } from "../store.js";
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
    // where the last press landed, in every window (user-action.ts); a press in a popped-out
    // window counts once its own activation is read there too (#316, Release B)
    listenForUserInput(win);
    return installKeyHandler(win, windowKey);
  }, [win, windowKey]);
  const content = useRef<HTMLDivElement>(null);
  useBlockedContent(windowKey, content);
  // where the keyboard goes when focus would land on this window's body: its top dialog, else its
  // first control (never another window's: review F7)
  useEffect(
    () =>
      setFocusFallback(() => {
        if (focusTopDialog(win.document)) return true;
        const first = content.current?.querySelector<HTMLElement>(TABBABLE);
        first?.focus();
        return first !== null && first !== undefined && win.document.activeElement === first;
      }, win.document),
    [win],
  );
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  const Content = kind.component;
  const tool = kind.chrome === "tool";
  return (
    <hostWindowContext.Provider value={win}>
      <div className="k-window" data-chrome={kind.chrome} ref={content}>
        <Content {...(props as object)} windowKey={windowKey} />
        {tool && <Overlays windowKey={windowKey} />}
        {tool && <Toasts toasts={toasts} onDismiss={dismiss} windowKey={windowKey} />}
      </div>
      <BlockedScrim windowKey={windowKey} />
    </hostWindowContext.Provider>
  );
}

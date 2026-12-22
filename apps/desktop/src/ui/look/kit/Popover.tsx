/**
 * Popover: a small sheet that a control at the window's bottom right opens (the status bar's job).
 * It has one width and no fixed height: it grows upward from its opener with its text, and
 * scrolls when the window is too low (its buttons stick to its end, so they always show). It
 * isn't modal.
 * The sheet itself takes the focus when it opens (`label` is what is read), so no key runs an
 * action by accident; Tab goes on to the actions. Escape, a press outside and Tab past its ends
 * close it, and the focus goes back to where it was. `inline` draws it in place, open and without
 * focus (the showcase).
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { focusModality, giveFocusBack, keepFocusAcross } from "./focus-modality.js";
import { hostWindow, isNode } from "./host-window.js";
import type { Text } from "./text.js";

export interface PopoverProps {
  open: boolean;
  onClose: () => void;
  /** The sheet's accessible name. */
  label: Text<"title" | "aria" | "status">;
  /** The control that opens it. */
  opener?: ReactNode;
  children: ReactNode;
  inline?: boolean;
}

export function Popover({ open, onClose, label, opener, children, inline = false }: PopoverProps) {
  const root = useRef<HTMLSpanElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open || inline) return;
    const win = hostWindow(root.current);
    const away = (e: PointerEvent) => {
      if (!isNode(e.target) || !root.current?.contains(e.target)) close.current();
    };
    win.addEventListener("pointerdown", away, true);
    return () => win.removeEventListener("pointerdown", away, true);
  }, [open, inline]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears the keys and the focus of the opener and the sheet it holds
    <span
      ref={root}
      className={inline ? "k-popover-anchor k-popover-anchor--inline" : "k-popover-anchor"}
      onKeyDown={(e) => {
        if (!open || inline || e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      onBlur={(e) => {
        // nowhere: another app came to the front, or the focused button is gone
        const to = e.relatedTarget;
        if (open && !inline && to && !e.currentTarget.contains(to)) onClose();
      }}
    >
      {opener}
      {open && (
        <Sheet label={label} inline={inline}>
          {children}
        </Sheet>
      )}
    </span>
  );
}

function Sheet({
  label,
  inline,
  children,
}: Pick<PopoverProps, "label" | "children"> & { inline: boolean }) {
  const sheet = useRef<HTMLDivElement>(null);
  const had = useRef(false);
  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el || inline) return;
    const doc = el.ownerDocument;
    const before = doc.activeElement;
    const how = focusModality(before);
    el.focus();
    return () => {
      if (!doc.activeElement || doc.activeElement === doc.body || el.contains(doc.activeElement)) {
        giveFocusBack(before, how);
        // the opener can go with its sheet, right after this: the keyboard mustn't
        keepFocusAcross(() => {}, doc);
      }
    };
  }, [inline]);
  // a button that had the focus went with what it was for (Cancel, once the work is done)
  useLayoutEffect(() => {
    const el = sheet.current;
    if (el && had.current && el.ownerDocument.activeElement === el.ownerDocument.body) el.focus();
  });
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: its role is set, and it only watches the focus
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: both roles take a name
    <div
      ref={sheet}
      role={inline ? "group" : "dialog"}
      aria-label={label}
      className="k-popover"
      tabIndex={-1}
      onFocus={() => {
        had.current = true;
      }}
      onBlur={(e) => {
        if (e.relatedTarget) had.current = false;
      }}
    >
      {children}
    </div>
  );
}

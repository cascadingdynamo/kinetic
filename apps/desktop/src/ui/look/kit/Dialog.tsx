/**
 * Dialog: a modal sheet for a focused task (settings, crash report, shortcut list). Built on the
 * native <dialog> (showModal), which traps focus and makes the page behind it inert. Escape, the
 * close button and `onClose` all close it; focus returns to what had it before, reached as it was
 * then (a button clicked to open it still lets Space play after Esc closes it). An element marked `data-autofocus` gets focus first.
 * `lightDismiss` (the quick value box) also closes on a press outside the sheet. `bare` (the
 * quick value box too) has no header: no title bar and no close X; `title` is then its accessible
 * name only, and Esc or a light dismiss close it.
 * `size="settings"` is one fixed width and height (`--k-dialog-settings-w`, `-h`), clamped to the
 * window, whatever it shows, with a body that has no padding of its own (the caller lays it out
 * and scrolls inside it): switching what it shows never resizes it. `actions` go in the header,
 * between the title and the close X (a segmented control, say).
 */
import { type ReactNode, useEffect, useId, useRef } from "react";
import { t } from "../../../shared/strings/index.js";
import { CloseIcon } from "../icons.js";
import { focusModality, type Modality, restoreFocus } from "./focus-modality.js";
import { IconButton } from "./IconButton.js";
import type { Text } from "./text.js";

export interface DialogProps {
  open: boolean;
  title: Text<"title" | "confirm">;
  onClose: () => void;
  children: ReactNode;
  /** Buttons at the bottom, right-aligned; the primary action goes last. */
  footer?: ReactNode;
  /** A wider sheet, for reading text (a report). */
  wide?: boolean;
  /** Lets many footer buttons wrap onto a second row instead of overflowing. */
  footerWrap?: boolean;
  /** Shown in place, open and not modal (the showcase): it never takes the page's focus. */
  inline?: boolean;
  /** "settings": one fixed size from tokens, clamped to the window; the body has no padding. */
  size?: "settings";
  /** Controls in the header, after the title and before the close X. */
  actions?: ReactNode;
  /**
   * Light dismiss (the quick value box): a press outside the sheet closes it, as Esc does, and a
   * press on the sheet outside a text field leaves the focus in the field.
   */
  lightDismiss?: boolean;
  /** No header (title bar, close X): the title only names it. The quick value box. */
  bare?: boolean;
  /** The id of the element that describes the dialog (its sentence), for a screen reader. */
  describedBy?: string;
  /** The X stays in place but can't be used (an action is running); Escape is held by `onClose`. */
  closeDisabled?: boolean;
  /** "alertdialog": a question that needs an answer (the kit's `ConfirmDialog`). */
  role?: "alertdialog";
  /** An action is running: announced as busy, and the focus is kept inside (on the dialog
      itself when the control that had it is now disabled). */
  busy?: boolean;
}

export function Dialog({
  open,
  title,
  onClose,
  children,
  footer,
  wide,
  footerWrap,
  inline = false,
  size,
  actions,
  lightDismiss = false,
  bare = false,
  describedBy,
  closeDisabled,
  role,
  busy,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const opener = useRef<{ el: Element | null; how: Modality | undefined }>({
    el: null,
    how: undefined,
  });

  // The latest `open`, and where focus was inside, for the native close below.
  const wanted = useRef(open);
  wanted.current = open;
  const lastFocus = useRef<HTMLElement | null>(null);

  // The control that had the focus may be disabled now (a Cancel while an action runs): the
  // dialog itself keeps it, so Escape and Tab still act inside the dialog.
  useEffect(() => {
    const d = ref.current;
    if (!d || !busy || inline) return;
    const at = document.activeElement;
    if (!at || at === document.body || !d.contains(at) || (at as HTMLButtonElement).disabled)
      d.focus();
  }, [busy, inline]);

  useEffect(() => {
    const d = ref.current;
    if (!d || inline) return;
    if (open && !d.open) {
      opener.current = { el: document.activeElement, how: focusModality(document.activeElement) };
      d.showModal();
      // Focus starts on the safe, closing action, not the close X.
      d.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    if (!open && d.open) {
      d.close();
      // The browser puts focus back on the opener (or nowhere); unless something else took it,
      // the opener gets it back as it was reached.
      const now = document.activeElement;
      if (now === null || now === document.body || now === opener.current.el)
        restoreFocus(opener.current.el, opener.current.how);
      opener.current = { el: null, how: undefined };
    }
  }, [open, inline]);

  return (
    <dialog
      ref={ref}
      className={[
        "k-dialog",
        wide && "k-dialog--wide",
        size && `k-dialog--${size}`,
        inline && "k-dialog--inline",
      ]
        .filter(Boolean)
        .join(" ")}
      open={inline || undefined}
      // only while the title and sentence are on the page: a closed dialog renders neither, and a
      // name or description that points at nothing is read as an empty one. A bare dialog has no
      // title element: its title is the name, as text.
      aria-labelledby={!bare && (open || inline) ? titleId : undefined}
      aria-label={bare && (open || inline) ? title : undefined}
      aria-describedby={open || inline ? describedBy : undefined}
      aria-busy={busy || undefined}
      {...(role ? { role } : {})}
      tabIndex={-1}
      onFocus={(e) => {
        lastFocus.current = e.target as HTMLElement;
      }}
      // Chromium closes a modal dialog on a second Escape without asking (no user activation, so
      // `cancel` is not cancelable). When it closes while the app still wants it open, open it
      // again where focus was.
      onClose={() => {
        const d = ref.current;
        if (!d || inline || !wanted.current || d.open) return;
        d.showModal();
        const back = lastFocus.current;
        if (back && d.contains(back)) back.focus();
        else d.querySelector<HTMLElement>("[data-autofocus]")?.focus();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={
        lightDismiss
          ? (e) => {
              // The dialog itself is only hit outside its sheet: on the backdrop.
              if (e.target === e.currentTarget) {
                e.preventDefault();
                onClose();
              } else if (!(e.target as Element).closest("input, textarea, select")) {
                e.preventDefault();
              }
            }
          : undefined
      }
    >
      {(open || inline) && (
        // The sheet, not the <dialog>, rises in: a transformed dialog would be the containing
        // block of a tooltip placed in it while it animates, and the tooltip would land off its
        // control.
        <div className="k-dialog-sheet">
          {!bare && (
            <header className="k-dialog-head">
              <h2 id={titleId} className="k-dialog-title">
                {title}
              </h2>
              {actions}
              <IconButton
                icon={<CloseIcon />}
                label={t("kit.dialog.close")}
                tooltip={false}
                onClick={onClose}
                disabled={closeDisabled ?? false}
              />
            </header>
          )}
          <div className="k-dialog-body">{children}</div>
          {footer && (
            <footer className={footerWrap ? "k-dialog-foot k-foot-wrap" : "k-dialog-foot"}>
              {footer}
            </footer>
          )}
        </div>
      )}
    </dialog>
  );
}

/**
 * Dialog: a modal sheet for a focused task (settings, crash report, shortcut list). Built on the
 * native <dialog> (showModal), which traps focus and makes the page behind it inert. Escape, the
 * close button and `onClose` all close it; focus returns to what had it before, reached as it was
 * then (a button clicked to open it still lets Space play after Esc closes it). When focus would
 * otherwise land on the page itself (the opener is gone, or was nothing), it goes to the shell's
 * fallback instead (`giveFocusBack`: the topmost open dialog, the active panel, else the main
 * region). An element marked `data-autofocus` gets focus first.
 * The rest of a keystroke under way when it opens or closes (its keypress, repeats, keyup) does
 * not act in it or on the opener (`keystroke.ts`): a dialog opened by Enter is not also answered by
 * that Enter, and the Enter that closes it does not click the button the focus returns to.
 * `size="settings"` is one fixed width and height (`--k-dialog-settings-w`, `-h`), clamped to the
 * window, whatever it shows, with a body that has no padding of its own (the caller lays it out
 * and scrolls inside it): switching what it shows never resizes it. `actions` go in the header,
 * between the title and the close X (a segmented control, say).
 */
import { type ReactNode, useEffect, useId, useRef } from "react";
import { t } from "../../../shared/strings/index.js";
import { CloseIcon } from "../icons.js";
import { focusModality, giveFocusBack, type Modality } from "./focus-modality.js";
import { IconButton } from "./IconButton.js";
import { endHeldKeystrokes } from "./keystroke.js";
import type { Text } from "./text.js";

export interface DialogProps {
  open: boolean;
  title: Text<"title">;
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
}

/** How many dialogs have been shown: each one's `data-open-order`. */
let shown = 0;

/** What can take the focus in a dialog when nothing is marked `data-autofocus`. */
const TABBABLE =
  "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

/**
 * Puts the keyboard in the topmost open modal dialog (the one shown last): its `data-autofocus`
 * control, else its first control, else the dialog itself. For the shell's focus fallback: a
 * dialog over another closes and what opened it is gone, so the one underneath takes the focus.
 * Returns whether one took it.
 */
export function focusTopDialog(root: ParentNode = document): boolean {
  let top: HTMLDialogElement | undefined;
  for (const d of root.querySelectorAll<HTMLDialogElement>("dialog[open]"))
    if (
      d.matches(":modal") &&
      Number(d.dataset.openOrder ?? 0) >= Number(top?.dataset.openOrder ?? -1)
    )
      top = d;
  if (!top) return false;
  const target =
    top.querySelector<HTMLElement>("[data-autofocus]") ??
    top.querySelector<HTMLElement>(TABBABLE) ??
    top;
  target.focus({ preventScroll: true });
  return top.contains(document.activeElement);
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
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const opener = useRef<{ el: Element | null; how: Modality | undefined }>({
    el: null,
    how: undefined,
  });

  useEffect(() => {
    const d = ref.current;
    if (!d || inline) return;
    if (open && !d.open) {
      opener.current = { el: document.activeElement, how: focusModality(document.activeElement) };
      // The key that opened it (Enter in the palette, a shortcut) ends outside: its keypress
      // would otherwise click the button focused below (Settings' Done closed Settings at once).
      endHeldKeystrokes();
      d.showModal();
      // the order dialogs were shown in: the last is on top (the top layer is not DOM order)
      d.dataset.openOrder = String(++shown);
      // Focus starts on the safe, closing action, not the close X.
      d.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    if (!open && d.open) {
      // The key that closed it (Enter in its field, Escape) ends here too: its keypress or keyup
      // must not activate the opener the focus goes back to.
      endHeldKeystrokes();
      d.close();
      // The browser puts focus back on the opener (or nowhere); unless something else took it,
      // the opener gets it back as it was reached.
      const now = document.activeElement;
      if (now === null || now === document.body || now === opener.current.el)
        giveFocusBack(opener.current.el, opener.current.how);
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
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {(open || inline) && (
        // The sheet, not the <dialog>, rises in: a transformed dialog would be the containing
        // block of a tooltip placed in it while it animates, and the tooltip would land off its
        // control.
        <div className="k-dialog-sheet">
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
            />
          </header>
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

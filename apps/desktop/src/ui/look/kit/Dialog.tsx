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
 * `lightDismiss` (the command palette) also closes on a press outside the sheet. `bare` (the
 * command palette too) has no header: no title bar and no close X; `title` is then its accessible
 * name only, and Esc or a light dismiss close it.
 * `place="top"` (the palette) anchors the sheet's top edge under the menu bar
 * (`--k-palette-top`): it grows and shrinks downward with what it shows, and never reaches past the
 * window's bottom less `--k-palette-bottom`, so what it holds must shrink to fit a short window.
 * `size="settings"` is one fixed width and height (`--k-dialog-settings-w`, `-h`), clamped to the
 * window, whatever it shows, with a body that has no padding of its own (the caller lays it out
 * and scrolls inside it): switching what it shows never resizes it. `actions` go in the header,
 * between the title and the close X (a segmented control, say).
 */

import { type ReactNode, useEffect, useId, useRef } from "react";
import { t } from "../../../shared/strings/index.js";
import { CloseIcon } from "../icons.js";
import { focusModality, giveFocusBack, type Modality } from "./focus-modality.js";
import { hostDocument } from "./host-window.js";
import { IconButton } from "./IconButton.js";
import { endHeldKeystrokes } from "./keystroke.js";
import type { Text } from "./text.js";

/** The class for a window drawn as a dialog (Settings' window): the kit's fields on it look as
    they do in a dialog (kit.css: InlineNumber's box takes a dialog field's fill). */
export const DIALOG_SURFACE_CLASS = "k-dialog-surface";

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
  /** "top": the top edge stays under the menu bar and the sheet grows downward (the palette). */
  place?: "top";
  /** Controls in the header, after the title and before the close X. */
  actions?: ReactNode;
  /**
   * Light dismiss (the command palette): a press outside the sheet closes it, as Esc does, and a
   * press on the sheet outside a text field leaves the focus in the field.
   */
  lightDismiss?: boolean;
  /** No header (title bar, close X): the title only names it. The command palette. */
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

/** How many dialogs have been shown: each one's `data-open-order`. */
let shown = 0;

/** What may take the focus in a dialog when nothing is marked `data-autofocus`. */
/** What Tab reaches. */
export const TABBABLE =
  "button:not([disabled]), [href], input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";
/** The dialog's close X: the fallback's choice only when no other control takes the focus. */
const CLOSE_X = "[data-dialog-close]";

/**
 * Puts the keyboard in the topmost open modal dialog (the one shown last): its `data-autofocus`
 * control, else its first control that takes the focus other than the close X (a hidden input or
 * a control not drawn is passed over), else the X, else the dialog itself (made focusable with
 * tabindex -1 if it is not). For the shell's focus fallback: a dialog over another closes and
 * what opened it is gone, so the one underneath takes the focus. Returns whether one took it.
 */
export function focusTopDialog(root: ParentNode = hostDocument(null)): boolean {
  let top: HTMLDialogElement | undefined;
  for (const d of root.querySelectorAll<HTMLDialogElement>("dialog[open]"))
    if (
      d.matches(":modal") &&
      Number(d.dataset.openOrder ?? 0) >= Number(top?.dataset.openOrder ?? -1)
    )
      top = d;
  if (!top) return false;
  const controls = [...top.querySelectorAll<HTMLElement>(TABBABLE)];
  const candidates = [
    ...top.querySelectorAll<HTMLElement>("[data-autofocus]"),
    ...controls.filter((c) => !c.matches(CLOSE_X)),
    ...controls.filter((c) => c.matches(CLOSE_X)),
  ];
  for (const c of candidates) {
    c.focus({ preventScroll: true });
    if (c.ownerDocument.activeElement === c) return true;
  }
  if (!top.hasAttribute("tabindex")) top.tabIndex = -1;
  top.focus({ preventScroll: true });
  return top.contains(top.ownerDocument.activeElement);
}

/**
 * Whether the focus, just after `dialog` closed, still needs giving back: it is on nothing, the
 * page, the opener, or still in the closed dialog (Chromium restores nothing when the page itself
 * had the focus at the open, as after a command run from a menu or a script).
 */
export function focusLeftBehind(
  now: Element | null,
  dialog: Element,
  opener: Element | null,
): boolean {
  return now === null || now === now.ownerDocument.body || now === opener || dialog.contains(now);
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
  place,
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
    const at = d.ownerDocument.activeElement;
    if (!at || at === d.ownerDocument.body || !d.contains(at) || (at as HTMLButtonElement).disabled)
      d.focus();
  }, [busy, inline]);

  useEffect(() => {
    const d = ref.current;
    if (!d || inline) return;
    if (open && !d.open) {
      const was = d.ownerDocument.activeElement;
      opener.current = { el: was, how: focusModality(was) };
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
      if (focusLeftBehind(d.ownerDocument.activeElement, d, opener.current.el))
        giveFocusBack(opener.current.el, opener.current.how);
      opener.current = { el: null, how: undefined };
    }
  }, [open, inline]);

  // Taken off the page while open, the browser fires no `toggle`: said here, for what follows a
  // window's dialogs (the Mac's menu bar, shell/system-menu.ts).
  useEffect(() => {
    const doc = ref.current?.ownerDocument;
    return () => void doc?.dispatchEvent(new Event("toggle"));
  }, []);

  return (
    <dialog
      ref={ref}
      className={[
        "k-dialog",
        wide && "k-dialog--wide",
        size && `k-dialog--${size}`,
        place && `k-dialog--${place}`,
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
                data-dialog-close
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

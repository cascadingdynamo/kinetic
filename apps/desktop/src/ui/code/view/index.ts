/**
 * The shared code view (plan Tasks 25 and 48): one CodeMirror 6 setup that the docked Code viewer
 * (read) and the Code Editor window (edit) both mount. Its own bundle (`dist/code-view.js`, built
 * by build.mjs), loaded on first use through `ui/code/load.ts`, so start-up pays nothing for it.
 * It imports only CodeMirror, Lezer and its own folder (an arch rule): the page's strings, store
 * and kit are reached through what the loader passes in.
 *
 * - **read**: no caret and nothing to type into (the content isn't editable), but the text can be
 *   selected and copied; the keyboard can reach it to scroll (`tabindex`), and it is a read-only
 *   text box to assistive tech (`aria-readonly`).
 * - **edit**: full editing with the editor's own fine-grained undo. `onChange` and `onSave` never
 *   fire mid-composition (IME and dictation tools, #249): `gate.ts`.
 * - **Any window's document** (pop-out model A, ADR 0016): everything it touches comes from the
 *   parent element's own document; its timers are the page's (the main window runs unthrottled).
 * - **setDoc** applies the new text as the lines that changed (`diff.ts`), keeping local Undo
 *   only for displaced typing. The cursor, selection and scroll stay where they were (spike
 *   report: a whole replacement sends the cursor to 0). One that comes while a composition is
 *   open is never shown over it: handed back to `onOutsideHeld` once the user's text was told.
 * - **Line ends** (`line-ends.ts`): a CRLF file is shown with "\n" and given back with CRLF.
 * - **open** shows another file in the same view (its text, language and name), at its top: the
 *   code area never goes away between two files (no blank, no content shift).
 * - **scrollMark** / `onScroll` / `scrollTo`: where the view is scrolled to, given to the next
 *   view of the same text (a docked panel that remounts keeps its place). `onScroll` reports it
 *   while the view is on the page: once a dock has taken the view out, its scroller reads 0.
 *   `scrollTo` is applied once the view has a size (a panel can be made before it is laid out),
 *   unless `open` or `setDoc` shows another text first: the mark was for the text it was made on.
 */
import { history, isolateHistory } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { bracketMatching, foldGutter, indentOnInput } from "@codemirror/language";
import {
  Compartment,
  EditorState,
  type Extension,
  Prec,
  type StateEffect,
  Transaction,
} from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { LENDS_SHORTCUTS } from "../../commands/lends-shortcuts.js";
import { textChanges } from "./diff.js";
import { createEditGate } from "./gate.js";
import { EDIT_KEYS, READ_KEYS } from "./keys.js";
import { lineEndOf, toShown, toTold } from "./line-ends.js";
import { errorNumbers, type LineError, showErrors } from "./markers.js";
import { codeTheme } from "./theme.js";

/** The pause in typing after which an edit view asks to save (plan Task 48, owner answer 2). */
export const SAVE_PAUSE_MS = 500;

/** Where a view was scrolled to (`scrollMark`), for `scrollTo`; meaningful only on the same
    text. */
export type ScrollMark = StateEffect<unknown>;

/** A file as a view shows it: its text, language and accessible name. */
export interface CodeViewFile {
  /** The text to show. */
  doc: string;
  language: "typescript" | "javascript";
  /** The accessible name of the code (the file's name, from the strings: the caller's words). */
  label: string;
}

export interface CodeViewOptions extends CodeViewFile {
  mode: "read" | "edit";
  /** Where to scroll to at start: a `scrollMark` taken on this same text. */
  scrollTo?: ScrollMark;
  /** The user (or a key, or `open`) scrolled the view: where it is now. */
  onScroll?: (mark: ScrollMark) => void;
  /** CodeMirror's own words (fold markers, announcements), in the page's language. */
  phrases: Record<string, string>;
  /** Inclusive, one-based lines in the new text, before onChange. Includes
      composition updates without sharing their unfinished text. */
  onTypingLines?: (ranges: readonly { from: number; to: number }[], composing: boolean) => void;
  /** The user changed the text (edit mode; never mid-composition). */
  onChange?: (doc: string) => void;
  /** Time to save: a pause in typing, the view losing the keyboard, `flush` or `destroy` (edit
      mode). */
  onSave?: (doc: string) => void;
  /**
   * An outside text `setDoc` gave while a composition was open (edit mode), handed back once it
   * ends, after the user's composed text was told (`onChange`): the view never shows it over the
   * user's typing. The owner decides (Task 26: both kept, or a notice and one Undo); without
   * this the outside text is not shown.
   */
  onOutsideHeld?: (doc: string) => void;
  /** Hold outside reconciliation from IME start until the composed text is delivered. */
  onComposition?: (open: boolean) => void;
}

export interface CodeViewHandle {
  /** Replace the one-based gutter findings until the text changes or another file opens. */
  setErrors(errors: readonly LineError[]): void;
  /** Shows `doc` in place: the cursor, selection and scroll stay where they can.
      Only a replacement that displaced typing gets a local Undo. "held" while a
      composition is open: it is handed to `onOutsideHeld` once that ends. */
  setDoc(doc: string, recoverTyping?: boolean): "shown" | "held";
  /** Shows another file in this view, at its top (what was pending for the last one is told
      and saved first, as `destroy` does). */
  open(file: CodeViewFile): void;
  /** Same document under a new name. Keep the selection and local undo history. */
  rename(file: Pick<CodeViewFile, "label" | "language">): void;
  /** Where the view is scrolled to now, for a later view's `scrollTo`. */
  scrollMark(): ScrollMark;
  /** The text shown now, with the file's own line ends. */
  getDoc(): string;
  /** Saves pending edits, leaving an active composition undisturbed. */
  flush(): void;
  focus(): void;
  /** Tells and saves what is pending (and hands an outside text it held to `onOutsideHeld`),
      then removes the view. */
  destroy(): void;
}

export { mergeCode } from "./diff.js";

export type CreateCodeView = (parent: HTMLElement, o: CodeViewOptions) => CodeViewHandle;

/**
 * Chromium runs its native Undo on the last edited contenteditable even after the keyboard left
 * it (spike): Ctrl+Z elsewhere, with nothing in the app's history, undid the editor's typing.
 * History input reaches the editor only while it has the keyboard.
 */
const nativeUndoGuard = Prec.highest(
  EditorView.domEventHandlers({
    beforeinput(e, view) {
      if ((e.inputType === "historyUndo" || e.inputType === "historyRedo") && !view.hasFocus) {
        e.preventDefault();
        return true;
      }
      return false;
    },
  }),
);

/** Whether the page's colour scheme (tokens.css `color-scheme`) is dark where `el` sits. Read
    once, at mount (#42): a theme switch while a view is open needs a remount, or a CodeMirror
    compartment that swaps `codeTheme` in place. */
function isDark(el: HTMLElement): boolean {
  const view = el.ownerDocument.defaultView;
  const scheme = view?.getComputedStyle(el.ownerDocument.documentElement).colorScheme ?? "";
  return !/\blight\b/.test(scheme) || /\bdark\b/.test(scheme);
}

export function createCodeView(parent: HTMLElement, o: CodeViewOptions): CodeViewHandle {
  const edit = o.mode === "edit";
  let view: EditorView | undefined;
  /** The file's line end: the view holds "\n" only, and gives the text back with this. */
  let end = lineEndOf(o.doc);
  const told = () => toTold(view?.state.doc.toString() ?? toShown(o.doc), end);
  const gate = createEditGate({
    read: told,
    composing: () => view?.compositionStarted ?? false,
    onChange: o.onChange,
    onSave: o.onSave,
    delayMs: SAVE_PAUSE_MS,
    timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as number) },
  });
  /** An outside text that came mid-composition: handed back once it ends. */
  let heldDoc: string | undefined;

  let composing = false;
  const composition = (open: boolean) => {
    if (composing === open) return;
    composing = open;
    o.onComposition?.(open);
  };
  const showDoc = (doc: string, recoverTyping = false) => {
    if (!view) return;
    end = lineEndOf(doc);
    const changes = textChanges(view.state.doc.toString(), toShown(doc));
    if (changes.length === 0) return;
    view.dispatch({
      changes,
      // An overlapping outside save is one local Undo. It must neither join the
      // previous typing nor send a new save of the remote text.
      annotations: [
        recoverTyping && edit ? isolateHistory.of("full") : Transaction.addToHistory.of(false),
        Transaction.remote.of(true),
      ],
    });
  };
  const afterComposition = () => {
    if (view?.compositionStarted) return;
    // the user's composed text is told first; the outside text is the owner's to decide on
    gate.settle();
    composition(false);
    if (heldDoc !== undefined) {
      const doc = heldDoc;
      heldDoc = undefined;
      o.onOutsideHeld?.(doc);
    }
  };

  const dark = isDark(parent);
  const identity = new Compartment();
  const fileExtensions = (f: Pick<CodeViewFile, "label" | "language">): Extension[] => [
    javascript({ typescript: f.language === "typescript" }),
    EditorView.contentAttributes.of({ "aria-label": f.label }),
  ];
  const common = (f: CodeViewFile): Extension[] => [
    lineNumbers(),
    errorNumbers,
    foldGutter(),
    identity.of(fileExtensions(f)),
    codeTheme(dark),
    EditorState.phrases.of(o.phrases),
    EditorView.editorAttributes.of({ "data-mode": o.mode }),
  ];
  const modeOnly: Extension[] = edit
    ? [
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        EditorState.allowMultipleSelections.of(true),
        keymap.of(EDIT_KEYS),
        nativeUndoGuard,
        // the app's Ctrl shortcuts the editor doesn't use still run (registry.ts)
        EditorView.contentAttributes.of({ [LENDS_SHORTCUTS]: "" }),
        EditorView.updateListener.of((u) => {
          const typed = u.transactions.some(
            (tr) => tr.docChanged && tr.annotation(Transaction.remote) !== true,
          );
          if (!typed) return afterComposition();
          if (o.onTypingLines) {
            const ranges: { from: number; to: number }[] = [];
            // One range per change, even for a paste spanning thousands of lines.
            u.changes.iterChangedRanges((_oldFrom, _oldTo, from, to) => {
              ranges.push({
                from: u.state.doc.lineAt(from).number,
                to: u.state.doc.lineAt(to).number,
              });
            });
            o.onTypingLines(ranges, composing || u.view.compositionStarted);
          }
          gate.edited();
        }),
        EditorView.domEventHandlers({
          compositionstart: () => {
            composition(true);
            return false;
          },
          compositionend: () => {
            // CodeMirror applies the composition's last text just after this event
            setTimeout(afterComposition, 0);
            return false;
          },
          blur: () => {
            gate.blurred();
            return false;
          },
        }),
      ]
    : [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        keymap.of(READ_KEYS),
        // reachable by the keyboard, to scroll and select; nothing to type into
        EditorView.contentAttributes.of({ tabindex: "0", "aria-readonly": "true" }),
      ];

  const stateOf = (f: CodeViewFile) =>
    EditorState.create({ doc: toShown(f.doc), extensions: [...common(f), ...modeOnly] });
  view = new EditorView({
    state: stateOf(o),
    parent,
    // the parent's own document: a pop-out window's, not the page's
    root: parent.ownerDocument,
  });
  const v = view;
  // a scroll mark is measured: applied once the view has a size, so a view made before its
  // panel is laid out doesn't clamp it to the top
  let sized: ResizeObserver | undefined;
  if (o.scrollTo) {
    const to = o.scrollTo;
    const apply = () => v.dispatch({ effects: to });
    if (v.scrollDOM.clientHeight > 0) apply();
    else {
      const RO = parent.ownerDocument.defaultView?.ResizeObserver;
      sized = RO
        ? new RO(() => {
            if (v.scrollDOM.clientHeight === 0) return;
            sized?.disconnect();
            sized = undefined;
            apply();
          })
        : undefined;
      sized?.observe(v.scrollDOM);
    }
  }
  const onScroll = o.onScroll;
  const scrolled = onScroll ? () => onScroll(v.scrollSnapshot()) : undefined;
  if (scrolled) v.scrollDOM.addEventListener("scroll", scrolled, { passive: true });
  /** Drops a scroll mark not applied yet: it was for the text the view was made with, so another
      file or text shown before the view had a size must not get it (a background dock tab). */
  const dropPendingScroll = () => {
    sized?.disconnect();
    sized = undefined;
  };
  /** Tells and saves what is pending, and hands back an outside text held for a composition. */
  const settleAll = () => {
    gate.flush();
    composition(false);
    if (heldDoc !== undefined) {
      const doc = heldDoc;
      heldDoc = undefined;
      o.onOutsideHeld?.(doc);
    }
  };

  return {
    setErrors(errors) {
      view?.dispatch({
        effects: showErrors.of(errors),
        annotations: Transaction.addToHistory.of(false),
      });
    },
    setDoc(doc, recoverTyping) {
      dropPendingScroll();
      if (v.compositionStarted) {
        heldDoc = doc;
        return "held";
      }
      showDoc(doc, recoverTyping);
      gate.replaced();
      return "shown";
    },
    open(f) {
      dropPendingScroll();
      settleAll();
      end = lineEndOf(f.doc);
      v.setState(stateOf(f));
      v.dispatch({ effects: EditorView.scrollIntoView(0, { y: "start" }) });
    },
    rename(f) {
      v.dispatch({ effects: identity.reconfigure(fileExtensions(f)) });
    },
    scrollMark: () => v.scrollSnapshot(),
    getDoc: told,
    flush() {
      // A background tab closing can flush this view without ending the IME.
      // Only open/destroy can commit an unfinished composition.
      if (!v.compositionStarted && !composing) settleAll();
    },
    focus: () => v.focus(),
    destroy() {
      // pending typing is saved (no caller has to remember to flush first), and an outside text
      // held for an open composition is handed back, never dropped
      settleAll();
      gate.dispose();
      dropPendingScroll();
      if (scrolled) v.scrollDOM.removeEventListener("scroll", scrolled);
      v.destroy();
      view = undefined;
    },
  };
}

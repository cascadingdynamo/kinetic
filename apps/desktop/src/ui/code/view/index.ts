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
 * - **setDoc** applies the new text as the lines that changed (`diff.ts`), kept out of the
 *   editor's undo, so the cursor, the selection and the scroll stay where they were (spike
 *   report: a whole replacement sends the cursor to 0). One that comes while a composition is
 *   open is never shown over it: handed back to `onOutsideHeld` once the user's text was told.
 * - **Line ends** (`line-ends.ts`): a CRLF file is shown with "\n" and given back with CRLF.
 */
import { history } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { bracketMatching, foldGutter, indentOnInput } from "@codemirror/language";
import { EditorState, type Extension, Prec, Transaction } from "@codemirror/state";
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
import { codeTheme } from "./theme.js";

/** The pause in typing after which an edit view asks to save (plan Task 48, owner answer 2). */
export const SAVE_PAUSE_MS = 500;

export interface CodeViewOptions {
  /** The text to show. */
  doc: string;
  language: "typescript" | "javascript";
  mode: "read" | "edit";
  /** The accessible name of the code (the file's name, from the strings: the caller's words). */
  label: string;
  /** CodeMirror's own words (fold markers, announcements), in the page's language. */
  phrases: Record<string, string>;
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
}

export interface CodeViewHandle {
  /** Shows `doc` in place: the cursor, selection and scroll stay where they can (not undoable
      in the editor: an outside change belongs to the shared history). "held" while a
      composition is open: it is handed to `onOutsideHeld` once that ends. */
  setDoc(doc: string): "shown" | "held";
  /** The text shown now, with the file's own line ends. */
  getDoc(): string;
  /** Tells and saves what is pending now, and stays open. */
  flush(): void;
  focus(): void;
  /** Tells and saves what is pending (and hands an outside text it held to `onOutsideHeld`),
      then removes the view. */
  destroy(): void;
}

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

  const showDoc = (doc: string) => {
    if (!view) return;
    end = lineEndOf(doc);
    const changes = textChanges(view.state.doc.toString(), toShown(doc));
    if (changes.length === 0) return;
    view.dispatch({
      changes,
      annotations: [Transaction.addToHistory.of(false), Transaction.remote.of(true)],
    });
  };
  const afterComposition = () => {
    if (view?.compositionStarted) return;
    // the user's composed text is told first; the outside text is the owner's to decide on
    gate.settle();
    if (heldDoc !== undefined) {
      const doc = heldDoc;
      heldDoc = undefined;
      o.onOutsideHeld?.(doc);
    }
  };

  const common: Extension[] = [
    lineNumbers(),
    foldGutter(),
    javascript({ typescript: o.language === "typescript" }),
    codeTheme(isDark(parent)),
    EditorState.phrases.of(o.phrases),
    EditorView.contentAttributes.of({ "aria-label": o.label }),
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
          if (typed) gate.edited();
          else afterComposition();
        }),
        EditorView.domEventHandlers({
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

  view = new EditorView({
    state: EditorState.create({ doc: toShown(o.doc), extensions: [...common, ...modeOnly] }),
    parent,
    // the parent's own document: a pop-out window's, not the page's
    root: parent.ownerDocument,
  });
  const v = view;

  return {
    setDoc(doc) {
      if (v.compositionStarted) {
        heldDoc = doc;
        return "held";
      }
      showDoc(doc);
      return "shown";
    },
    getDoc: told,
    flush: () => gate.flush(),
    focus: () => v.focus(),
    destroy() {
      // pending typing is saved: no caller has to remember to flush first
      gate.flush();
      // an outside text held for an open composition is handed back, never dropped
      if (heldDoc !== undefined) {
        const doc = heldDoc;
        heldDoc = undefined;
        o.onOutsideHeld?.(doc);
      }
      gate.dispose();
      v.destroy();
      view = undefined;
    },
  };
}

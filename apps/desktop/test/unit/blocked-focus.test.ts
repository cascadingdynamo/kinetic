/**
 * A window blocked by a question in another window (review F2): it is never a dead end for the
 * keyboard (its gaining the focus sends the focus to the question's window, with no text), and
 * its focus comes back where it was, as it was reached, once the question ends.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { holdClose } from "../../src/ui/look/kit/close-guard.js";
import { focusedByKeyboard, noteFocus } from "../../src/ui/look/kit/focus-modality.js";
import { trackBlockedFocus } from "../../src/ui/shell/BlockedScrim.js";
import { MAIN_WINDOW, setWindowScope } from "../../src/ui/window-scope.js";

const XHTML = "http://www.w3.org/1999/xhtml";

/** A window with a document whose active element moves as elements are focused. */
function fakeWindow() {
  const win = new EventTarget();
  const attrs = new Set<string>();
  const doc = {
    nodeType: 9,
    defaultView: win,
    activeElement: null as unknown,
    body: null as unknown,
  };
  const el = (name: string) => {
    const e = {
      name,
      nodeType: 1,
      namespaceURI: XHTML,
      isConnected: true,
      ownerDocument: doc,
      // an element in inert content can't take the focus
      focus: () => {
        if (!attrs.has("inert")) doc.activeElement = e;
      },
    };
    return e;
  };
  doc.body = el("body");
  doc.activeElement = doc.body;
  const content = {
    ownerDocument: doc,
    contains: (e: unknown) => e !== doc.body,
    attrs,
    toggleAttribute: (name: string, on: boolean) => {
      if (on) attrs.add(name);
      else attrs.delete(name);
      // inert content can't keep the focus
      if (on && name === "inert") doc.activeElement = doc.body;
      return on;
    },
  };
  return { win, doc, el, content: content as unknown as HTMLElement, attrs };
}

const offs: (() => void)[] = [];
afterEach(() => {
  for (const o of offs.splice(0).reverse()) o();
});

function scope(focus: (key: string) => void) {
  offs.push(
    setWindowScope({
      current: () => "settings",
      kindOf: (k) => k,
      documentOf: () => undefined,
      drawsUi: () => true,
      focus,
    }),
  );
}

describe("a blocked window (review F2)", () => {
  it("gaining the focus sends it to the question's window and the question", () => {
    const focusWin = vi.fn();
    scope(focusWin);
    const main = fakeWindow();
    offs.push(trackBlockedFocus(MAIN_WINDOW, main.content));
    const question = vi.fn();
    const release = holdClose(question, { in: "settings" });
    main.win.dispatchEvent(new Event("focus"));
    expect(focusWin).toHaveBeenCalledWith("settings");
    expect(question).toHaveBeenCalledOnce();
    release();
    // free again: its focus is its own
    main.win.dispatchEvent(new Event("focus"));
    expect(focusWin).toHaveBeenCalledOnce();
  });

  it("its focus comes back where it was, reached as before, when the question ends", () => {
    scope(() => {});
    const main = fakeWindow();
    const button = main.el("button");
    button.focus();
    noteFocus(button, "keyboard");
    offs.push(trackBlockedFocus(MAIN_WINDOW, main.content));
    const release = holdClose(() => {}, { in: "settings" });
    expect(main.attrs.has("inert")).toBe(true);
    expect(main.doc.activeElement).toBe(main.doc.body);
    noteFocus(button, "pointer");
    release();
    expect(main.attrs.has("inert")).toBe(false);
    expect(main.doc.activeElement).toBe(button);
    expect(focusedByKeyboard(button)).toBe(true);
  });

  it("the window the question is in is not blocked: nothing moves", () => {
    const focusWin = vi.fn();
    scope(focusWin);
    const settings = fakeWindow();
    offs.push(trackBlockedFocus("settings", settings.content));
    const release = holdClose(() => {}, { in: "settings" });
    settings.win.dispatchEvent(new Event("focus"));
    expect(focusWin).not.toHaveBeenCalled();
    release();
  });
});

it("a failed project switch makes the editor inert before leaving and returns keyboard focus", async () => {
  const { trackEditorSwitch } = await import("../../src/ui/code-editor/leaving.js");
  const { closeProject } = await import("../../src/ui/project.js");
  const editor = fakeWindow();
  const code = editor.el("code");
  code.focus();
  offs.push(trackEditorSwitch(editor.content));
  const closing = closeProject();
  try {
    expect(editor.attrs.has("inert")).toBe(true);
    expect(editor.doc.activeElement).toBe(editor.doc.body);
  } finally {
    await closing.catch(() => {});
  }
  expect(editor.attrs.has("inert")).toBe(false);
  expect(editor.doc.activeElement).toBe(code);
});

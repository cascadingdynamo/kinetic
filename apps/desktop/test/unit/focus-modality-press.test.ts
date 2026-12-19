/**
 * A pointer press makes the focused element count as pointer-focused (issue #271): a control the
 * keyboard reached earlier keeps the focus when the press lands on something that takes none (a
 * Timeline clip, the Preview, a panel's empty space), and Space after that click must play, not
 * act on the control. The real window: `test/integration/app-space-after-click.test.ts`.
 */
import { getEventListeners } from "node:events";
import { describe, expect, it } from "vitest";
import { layout } from "../../src/ui/layout/api.js";
import {
  focusedByKeyboard,
  keepFocusAcross,
  trackFocusModality,
} from "../../src/ui/look/kit/focus-modality.js";

type Listener = (e: { key?: string; target?: unknown }) => void;

/** A window as the tracker reads it: its listeners, and the page's focused element. */
function fakeWindow() {
  const heard: Record<string, Listener[]> = {};
  const document = { activeElement: null as object | null };
  const win = {
    document,
    addEventListener(type: string, f: Listener) {
      if (!heard[type]) heard[type] = [];
      heard[type].push(f);
    },
  };
  const fire = (type: string, e: { key?: string; target?: unknown } = {}) => {
    for (const f of heard[type] ?? []) f(e);
  };
  return { win, document, fire };
}

describe("a pointer press and the focus it leaves in place", () => {
  it("makes the keyboard-focused element count as pointer-focused", () => {
    const { win, document, fire } = fakeWindow();
    trackFocusModality(win as unknown as Window);
    const loop = {};
    fire("keydown", { key: "Tab" });
    document.activeElement = loop;
    fire("focusin", { target: loop });
    expect(focusedByKeyboard(loop)).toBe(true);
    // a click on something that takes no focus: the focus stays on Loop
    fire("pointerdown");
    expect(focusedByKeyboard(loop)).toBe(false);
  });

  it("leaves keyboard focus that came after the press", () => {
    const { win, document, fire } = fakeWindow();
    trackFocusModality(win as unknown as Window);
    fire("pointerdown");
    const field = {};
    fire("keydown", { key: "Tab" });
    document.activeElement = field;
    fire("focusin", { target: field });
    expect(focusedByKeyboard(field)).toBe(true);
  });
});

/** A control replaced in a later frame, as Full Screen Preview can do. */
function delayedReplacement(duplicates?: "before" | "after") {
  const { win, document, fire } = fakeWindow();
  const frames: Array<() => void> = [];
  const buttons: object[] = [];
  const doc = Object.assign(document, {
    body: { ownerDocument: document },
    defaultView: { requestAnimationFrame: (f: () => void) => frames.push(f) },
    querySelectorAll: () => buttons,
  });
  const button = () => ({
    nodeType: 1,
    namespaceURI: "http://www.w3.org/1999/xhtml",
    tagName: "BUTTON",
    id: "",
    isConnected: true,
    ownerDocument: doc,
    closest: () => null,
    getAttribute: (name: string) => (name === "aria-label" ? "Loop" : null),
    getRootNode: () => doc,
    focus() {
      doc.activeElement = this;
      fire("focusin", { target: this });
    },
  });
  trackFocusModality(win as unknown as Window);
  const old = button();
  buttons.push(old);
  if (duplicates === "before") buttons.push(button());
  fire("pointerdown");
  old.focus();
  fire("keydown", { key: "f" });
  keepFocusAcross(() => {}, doc as unknown as Document);
  const frame = () => frames.shift()?.();
  frame(); // still the old button
  const next = button();
  old.isConnected = false;
  doc.activeElement = doc.body;
  buttons.splice(0, buttons.length, next);
  if (duplicates === "after") buttons.push(button());
  return { doc, old, next, fire, frame };
}

describe("focus during a delayed redraw", () => {
  it.each(["before", "after"] as const)(
    "does not guess which button to restore when names repeat %s the redraw",
    (when) => {
      const { doc, frame } = delayedReplacement(when);
      frame();
      expect(doc.activeElement).toBe(doc.body);
    },
  );

  it("unmounting the old Full Screen Preview keeps the new one's Tab handler", () => {
    const ownerDocument = new EventTarget() as Document;
    const mount = () => layout.mountCoveringBody({ ownerDocument } as HTMLElement);
    const old = mount();
    const current = mount();
    old?.();
    const remaining = getEventListeners(ownerDocument, "keydown");
    current?.();
    expect(remaining).toHaveLength(1);
    expect(getEventListeners(ownerDocument, "keydown")).toHaveLength(0);
  });

  it("a blur while the original control can still take focus cancels a pending redraw", () => {
    const { doc, old, frame } = delayedReplacement();
    old.isConnected = true; // focus left it before the replacement
    keepFocusAcross(
      () => {
        old.isConnected = false;
      },
      doc as unknown as Document,
    );
    frame();
    expect(doc.activeElement).toBe(doc.body);
  });

  it("a second rebuild while focus is between controls keeps the pending target", () => {
    const { doc, next, frame } = delayedReplacement();
    keepFocusAcross(() => {}, doc as unknown as Document);
    frame();
    expect(doc.activeElement).toBe(next);
    expect(focusedByKeyboard(next)).toBe(false);
  });

  it("follows the control when it finally moves and keeps its pointer modality", () => {
    const { doc, next, frame } = delayedReplacement();
    frame();
    expect(doc.activeElement).toBe(next);
    expect(focusedByKeyboard(next)).toBe(false);
  });

  it.each(["pointerdown", "focusin"])(
    "a later %s cancels even if focus ends on the page",
    (event) => {
      const { doc, fire, frame } = delayedReplacement();
      fire(event, { target: {} });
      keepFocusAcross(() => {}, doc as unknown as Document);
      frame();
      expect(doc.activeElement).toBe(doc.body);
    },
  );
});

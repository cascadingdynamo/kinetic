/**
 * A pointer press makes the focused element count as pointer-focused (issue #271): a control the
 * keyboard reached earlier keeps the focus when the press lands on something that takes none (a
 * Timeline clip, the Preview, a panel's empty space), and Space after that click must play, not
 * act on the control. The real window: `test/integration/app-space-after-click.test.ts`.
 */
import { getEventListeners } from "node:events";
import { describe, expect, it, onTestFinished } from "vitest";
import { layout } from "../../src/ui/layout/api.js";
import {
  focusedByKeyboard,
  giveFocusBack,
  keepFocusAcross,
  setFocusFallback,
  trackFocusModality,
} from "../../src/ui/look/kit/focus-modality.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";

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

function redrawWindow(scoped = false) {
  const { win, document, fire } = fakeWindow();
  const frames: Array<() => void> = [];
  const buttons: object[] = [];
  const panel = { getAttribute: () => "timeline", querySelectorAll: () => buttons };
  const detached = { ...panel, querySelectorAll: () => [] };
  const row = { getAttribute: () => "track:t0" };
  const doc = Object.assign(document, {
    body: { ownerDocument: document },
    defaultView: { requestAnimationFrame: (f: () => void) => frames.push(f) },
    querySelectorAll: (tag: string) => (tag === "[data-panel-body]" ? [panel] : buttons),
  });
  const button = () => ({
    nodeType: 1,
    namespaceURI: "http://www.w3.org/1999/xhtml",
    tagName: "BUTTON",
    id: "",
    isConnected: true,
    inert: false,
    hidden: false,
    ownerDocument: doc,
    checkVisibility() {
      return this.isConnected && !this.hidden;
    },
    closest(selector: string) {
      if (selector === "[inert]") return this.inert ? panel : null;
      if (selector === "[data-out]") return this.hidden ? panel : null;
      if (!scoped) return null;
      if (selector === "[data-focus-scope]") return row;
      return this.isConnected ? panel : detached;
    },
    getAttribute: (name: string) => (name === "aria-label" ? "Loop" : null),
    getRootNode: () => doc,
    focus() {
      if (this.hidden) return;
      doc.activeElement = this;
      fire("focusin", { target: this });
    },
  });
  trackFocusModality(win as unknown as Window);
  return { button, buttons, doc, fire, frame: () => frames.shift()?.() };
}

/** A control replaced in a later frame, as Full Screen Preview can do. */
function delayedReplacement(duplicates?: "before" | "after") {
  const { button, buttons, doc, fire, frame } = redrawWindow();
  const old = button();
  buttons.push(old);
  if (duplicates === "before") buttons.push(button());
  fire("pointerdown");
  old.focus();
  fire("keydown", { key: "f" });
  keepFocusAcross(() => {}, doc as unknown as Document);
  frame(); // still the old button
  const next = button();
  old.isConnected = false;
  doc.activeElement = doc.body;
  buttons.splice(0, buttons.length, next);
  if (duplicates === "after") buttons.push(button());
  return { doc, old, next, fire, frame };
}

describe("repeated controls belong to the project that had focus", () => {
  function focusedRow() {
    const { button, buttons, doc, fire, frame } = redrawWindow(true);
    const page = doc as unknown as Document;
    const host = () => Object.assign(new EventTarget(), button(), { closest: () => null });
    const fallback = host();
    const uncovered = host();
    let session: number | null = 1;
    onTestFinished(
      setFocusFallback(
        () => {
          const target = fallback.isConnected ? fallback : uncovered;
          if (target.inert) return false;
          target.focus();
          return true;
        },
        page,
        () => session,
      ),
    );
    const first = button();
    buttons.push(first);
    fire("keydown", { key: "Tab" });
    first.focus();
    const remove = () => {
      first.isConnected = false;
      buttons.pop();
      doc.activeElement = doc.body;
    };
    const change = (next: number | null) => {
      session = next;
    };
    return { button, buttons, doc, page, first, fallback, uncovered, frame, remove, change };
  }

  it("a new project between frames waits for the fallback instead of restoring its row", () => {
    const { button, buttons, doc, page, fallback, frame, remove, change } = focusedRow();
    onTestFinished(setOnScreenQuery(() => true));
    keepFocusAcross(remove, page);
    expect(doc.activeElement).toBe(doc.body);
    change(2);
    buttons.push(button());
    fallback.inert = true;
    frame();
    expect(doc.activeElement).toBe(doc.body);
    fallback.inert = false;
    frame();
    expect(doc.activeElement).toBe(fallback);
  });

  it.each([1, 2])("checks the session before returning to a covered button in %s", (to) => {
    const { doc, page, first, fallback, uncovered, change } = focusedRow();
    keepFocusAcross(() => {
      first.inert = true;
      doc.activeElement = doc.body;
    }, page);
    expect(doc.activeElement).toBe(fallback);
    change(to);
    keepFocusAcross(() => {
      first.inert = false;
      fallback.isConnected = false;
      doc.activeElement = doc.body;
    }, page);
    expect(doc.activeElement).toBe(to === 1 ? first : uncovered);
  });

  it.each([1, 2, null])("checks the detached opener's original session on return to %s", (to) => {
    const { button, buttons, doc, first, fallback, remove, change } = focusedRow();
    remove();
    change(to);
    const next = button();
    buttons.push(next);
    expect(giveFocusBack(first)).toBe(true);
    expect(doc.activeElement).toBe(to === 1 ? next : fallback);
  });

  it("a retained opener belongs to the new project only once focused there", () => {
    const { doc, first, fallback, change } = focusedRow();
    doc.activeElement = doc.body;
    change(2);
    expect(giveFocusBack(first)).toBe(true);
    expect(doc.activeElement).toBe(fallback);
    first.focus();
    doc.activeElement = doc.body;
    expect(giveFocusBack(first)).toBe(true);
    expect(doc.activeElement).toBe(first);
  });
});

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

  // the Preview's Export: with its word and as its icon, one of them hidden
  it.each([0, 1])("goes to the twin in sight, not the one kept hidden to be measured: %s", (i) => {
    const { button, buttons, doc, frame } = redrawWindow();
    const twins = () => [0, 1].map((n) => Object.assign(button(), { hidden: n !== i }));
    const old = twins();
    buttons.push(...old);
    old[i]?.focus();
    const next = twins();
    // the redraw has room for the other form
    for (const b of next) b.hidden = !b.hidden;
    keepFocusAcross(
      () => {
        for (const b of old) b.isConnected = false;
        doc.activeElement = doc.body;
        buttons.splice(0, 2, ...next);
      },
      doc as unknown as Document,
    );
    frame();
    expect(doc.activeElement).toBe(next[1 - i]);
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

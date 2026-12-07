/**
 * A pointer press makes the focused element count as pointer-focused (issue #271): a control the
 * keyboard reached earlier keeps the focus when the press lands on something that takes none (a
 * Timeline clip, the Preview, a panel's empty space), and Space after that click must play, not
 * act on the control. The real window: `test/integration/app-space-after-click.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { focusedByKeyboard, trackFocusModality } from "../../src/ui/look/kit/focus-modality.js";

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

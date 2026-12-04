/** KeyButton: what a screen reader hears (a toggle named Keyframe, described by its easing), and the arrows at the ends. */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KeyButton, type KeyButtonProps } from "../../src/ui/look/kit/KeyButton.js";

const no = () => {};
const render = (p: Partial<KeyButtonProps>) =>
  renderToStaticMarkup(
    h(KeyButton, {
      state: "off",
      easing: "linear",
      onToggle: no,
      onPrev: no,
      onNext: no,
      hasPrev: true,
      hasNext: true,
      ...p,
    }),
  );
/** The opening tag of the button named `name`. */
const button = (html: string, name: string) =>
  new RegExp(`<button[^>]*aria-label="${name}"[^>]*>`).exec(html)?.[0] ?? "";

describe("KeyButton diamond", () => {
  it("is always named Keyframe, pressed only on a keyframe", () => {
    for (const state of ["off", "between", "on-key"] as const) {
      const b = button(render({ state }), "Keyframe");
      expect(b, state).not.toBe("");
      expect(b.includes('aria-pressed="true"'), state).toBe(state === "on-key");
      expect(b.includes('aria-pressed="false"'), state).toBe(state !== "on-key");
    }
  });
  it("is described by its easing on a keyframe", () => {
    for (const [easing, word] of [
      ["linear", "Linear"],
      ["eased", "Eased"],
      ["hold", "Hold"],
      ["custom", "Custom"],
    ] as const)
      expect(button(render({ state: "on-key", easing }), "Keyframe")).toContain(
        `aria-description="${word}"`,
      );
  });
  it("says Between Keyframes between two, and nothing with none", () => {
    expect(button(render({ state: "between" }), "Keyframe")).toContain(
      'aria-description="Between Keyframes"',
    );
    expect(button(render({ state: "off" }), "Keyframe")).not.toContain("aria-description");
  });
});

describe("KeyButton arrows", () => {
  const prev = (p: Partial<KeyButtonProps>) => button(render(p), "Previous Keyframe");
  const next = (p: Partial<KeyButtonProps>) => button(render(p), "Next Keyframe");
  it("are named and live with keyframes on both sides", () => {
    expect(prev({})).not.toContain("disabled");
    expect(next({})).not.toContain("disabled");
  });
  it("are aria-disabled at the ends, not disabled, so a focused arrow keeps the focus", () => {
    expect(prev({ hasPrev: false })).toContain('aria-disabled="true"');
    expect(prev({ hasPrev: false })).not.toMatch(/\sdisabled(=|\s|>)/);
    expect(next({ hasNext: false })).toContain('aria-disabled="true"');
    expect(next({ hasNext: false })).not.toMatch(/\sdisabled(=|\s|>)/);
  });
  it("the whole control disabled disables all three for real", () => {
    const html = render({ disabled: true });
    for (const n of ["Previous Keyframe", "Keyframe", "Next Keyframe"])
      expect(button(html, n)).toMatch(/\sdisabled(=|\s|>)/);
  });
  it("the diamond stays live at both ends", () => {
    expect(button(render({ hasPrev: false, hasNext: false }), "Keyframe")).not.toContain(
      "disabled",
    );
  });
});

/**
 * The Inspector's keyframe control (`panels/inspector/key-cell.tsx`, M3 Task 33): the diamond's
 * state for the selected clips' value at the playhead (off with no keys, filled on a key, hollow
 * between keys and outside them), its arrows only where there is a key to go to, and the row's
 * name on the group so the diamond reads as this value's. The clicks are tested in the real
 * window (`app-inspector.test.ts`, Keyframes).
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Text } from "../../src/ui/look/kit/text.js";
import type { RowContext } from "../../src/ui/panels/inspector/fields.js";
import { KeyCell, KeySlot } from "../../src/ui/panels/inspector/key-cell.js";

const keyed = (...frames: number[]) => ({
  keyframes: frames.map((frame, i) => ({ id: `k${i}`, frame, value: i, easing: "easeOutCubic" })),
});
const ctxAt = (frame: number, ...xs: unknown[]): RowContext => ({
  clips: xs.map((x, i) => ({ clip: { id: `c${i}`, transform: { x } }, visual: true })),
  frame,
  length: 300,
  problems: [],
  assets: [],
  playhead: () => frame,
  focus: () => {},
  lit: () => false,
});
const render = (ctx: RowContext) =>
  renderToStaticMarkup(
    h(KeyCell, { ctx, path: ["transform", "x"], interp: "number", name: "X" as Text<"label"> }),
  );
const diamond = (html: string) => /<button[^>]*data-state="([^"]+)"/.exec(html)?.[1];
const arrow = (html: string, name: string) =>
  new RegExp(`<button[^>]*aria-label="${name}(?:, Frame [0-9]+)?"[^>]*>`).exec(html)?.[0] ?? "";

describe("the keyframe control's state", () => {
  it("is off for a static value, its arrows' room kept but hidden", () => {
    const html = render(ctxAt(10, 5));
    expect(diamond(html)).toBe("off");
    expect(html).not.toContain("data-animated");
  });

  it("names each available arrow's destination, including frame zero", () => {
    const html = render(ctxAt(5, keyed(0, 10)));
    expect(html).toContain('aria-label="Previous Keyframe, Frame 0"');
    expect(html).toContain('aria-label="Next Keyframe, Frame 10"');
  });

  it("treats an invalid empty key list as off", () => {
    expect(diamond(render(ctxAt(0, keyed())))).toBe("off");
  });

  it("is on a key at a key's frame", () => {
    expect(diamond(render(ctxAt(10, keyed(10, 30))))).toBe("on-key");
  });

  it("is between keys between them, and outside them", () => {
    expect(diamond(render(ctxAt(20, keyed(10, 30))))).toBe("between");
    expect(diamond(render(ctxAt(5, keyed(10, 30))))).toBe("between");
    expect(diamond(render(ctxAt(40, keyed(10, 30))))).toBe("between");
  });

  it("keeps animation state but skips unreachable keys like the keyboard commands", () => {
    const row = render(ctxAt(70, keyed(70, 400)));
    expect(diamond(row)).toBe("on-key");
    expect(arrow(row, "Next Keyframe")).toContain('aria-disabled="true"');
    const outside = render(ctxAt(70, keyed(300)));
    expect(diamond(outside)).toBe("between");
    expect(arrow(outside, "Next Keyframe")).toContain('aria-disabled="true"');
    const last = render(ctxAt(70, keyed(299), keyed(400)));
    expect(arrow(last, "Next Keyframe")).not.toContain("aria-disabled");
  });

  it("offers an arrow only toward a key", () => {
    const before = render(ctxAt(5, keyed(10, 30)));
    expect(arrow(before, "Previous Keyframe")).toContain('aria-disabled="true"');
    expect(arrow(before, "Next Keyframe")).not.toContain("aria-disabled");
    const after = render(ctxAt(40, keyed(10, 30)));
    expect(arrow(after, "Next Keyframe")).toContain('aria-disabled="true"');
    expect(arrow(after, "Previous Keyframe")).not.toContain("aria-disabled");
  });

  it("several clips: on a key only when every clip has one at the playhead", () => {
    expect(diamond(render(ctxAt(10, keyed(10), keyed(10, 20))))).toBe("on-key");
    expect(diamond(render(ctxAt(10, keyed(10), 5)))).toBe("between");
  });

  it("is a group named by its row, so the diamond reads as the value's", () => {
    expect(render(ctxAt(0, 5))).toMatch(/<span[^>]*role="group"[^>]*aria-label="X"/);
  });

  it("a row without one keeps its room", () => {
    expect(renderToStaticMarkup(h(KeySlot))).toBe('<span class="k-insp-key"></span>');
  });
});

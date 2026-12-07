/**
 * The kit TimelineClip's states (plan Task 37): a colour label is a tint of the whole body (a class
 * the kit's CSS turns into a quiet mix of the label's hue, never a stripe), an off clip is hatched
 * and dimmed, and the name sits in its fixed-width label with the full name in the tooltip and
 * the accessible name. The computed look is pinned in app-timeline-clip-states.test.ts.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { userText } from "../../src/shared/strings/index.js";
import { TimelineClip, type TimelineClipProps } from "../../src/ui/look/kit/TimelineClip.js";

const base: TimelineClipProps = {
  id: "c",
  name: userText("A long clip name that the label cuts"),
  label: userText("A long clip name that the label cuts, Main, 0 to 30"),
  x: 0,
  w: 60,
  y: 0,
  selected: false,
  enabled: true,
  keys: [],
  onSelect: () => {},
};
const html = (p: Partial<TimelineClipProps>) =>
  renderToStaticMarkup(h(TimelineClip, { ...base, ...p }));
const classOf = (s: string) => /class="(k-tlclip[^"]*)"/.exec(s)?.[1] ?? "";

describe("the kit TimelineClip", () => {
  it("a tint is a class of the clip's own; no tint, none", () => {
    expect(classOf(html({ tint: "teal" })).split(" ")).toContain("k-tlclip--tint-teal");
    expect(classOf(html({}))).not.toMatch(/tint/);
  });

  it("an off clip is marked off, its tint kept", () => {
    const c = classOf(html({ enabled: false, tint: "red" })).split(" ");
    expect(c).toContain("k-tlclip--off");
    expect(c).toContain("k-tlclip--tint-red");
  });

  it("the full name is the label's text and the button's accessible name holds it", () => {
    const s = html({});
    expect(s).toContain('<span class="k-tlclip-name">A long clip name that the label cuts</span>');
    expect(s).toContain('aria-label="A long clip name that the label cuts, Main, 0 to 30"');
  });
});

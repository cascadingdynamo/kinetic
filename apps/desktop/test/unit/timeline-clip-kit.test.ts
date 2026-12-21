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

  it("every clip reserves the group badge's slot after its name; only a grouped one fills it", () => {
    const slot = /<span class="k-tlclip-group"[^>]*>(.*?)<\/span><\/span>/;
    const plain = html({});
    const grouped = html({ grouped: true });
    // the slot is there either way (nothing shifts when a clip joins a group)
    expect(plain).toMatch(/class="k-tlclip-group"/);
    expect(grouped).toMatch(/class="k-tlclip-group"/);
    expect(slot.exec(plain)?.[1] ?? "").toBe("");
    expect(grouped).toMatch(/class="k-tlclip-group"[^>]*><svg/);
    // a picture: the accessible name says Grouped (clipLabel), so the badge is hidden from it
    expect(grouped).toMatch(/class="k-tlclip-group" aria-hidden="true"/);
  });

  it("a mate of the pointed-at clip is ringed; nothing else is", () => {
    expect(classOf(html({ mate: true })).split(" ")).toContain("k-tlclip--mate");
    expect(classOf(html({}))).not.toMatch(/mate/);
  });

  it("describes only its own values, and no arrow keys where it has no keyframes (#685)", () => {
    const names = [userText("X"), userText("Opacity")];
    const row = [{ id: "k", frame: 0, x: 10, shape: "linear" as const, selected: false }];
    const said = (p: Partial<TimelineClipProps>) =>
      /aria-description="([^"]*)"/.exec(html({ keyRowNames: names, ...p }))?.[1];
    // closed beside an open clip: its track has row names, the clip has no keys
    expect(said({ keyRows: [] })).toBeUndefined();
    expect(said({ keyRows: [null, null] })).toBeUndefined();
    expect(said({ keys: row, keyRows: [null, row] })).toMatch(/arrows.*Opacity/);
    expect(said({ keys: row, keyRows: [null, row] })).not.toContain("X");
    // open, its keys out of view: the arrows still reach them
    expect(said({ keyRows: [[], null] })).toMatch(/arrows.*X/);
  });

  it("an audio clip's waveform is drawn under the name, centred, one column per height (Task 39)", () => {
    const s = html({ wave: { heights: [0, 1, 0.5], span: 3 } });
    expect(s).toMatch(/<svg class="k-tlclip-wave" aria-hidden="true"[^>]*viewBox="0 0 3 2"/);
    // the shape: tops left to right, then bottoms back
    expect(s).toContain('d="M0.5 1L1.5 0L2.5 0.5L2.5 1.5L1.5 2L0.5 1Z"');
    // a flat file: only the centre line
    expect(html({ wave: { heights: [0, 0], span: 2 } })).toMatch(/class="k-tlclip-wave-mid"/);
    expect(html({})).not.toMatch(/k-tlclip-wave/);
  });
});

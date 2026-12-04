/**
 * How a palette entry becomes a kit MenuRow (ui/palette/row.ts). Named after the owner's picks
 * (spec "The Menu row", 2026-12-04).
 */
import { describe, expect, it } from "vitest";
import { userText as u } from "../../src/shared/strings/index.js";
import type { PaletteEntry } from "../../src/ui/palette/entries.js";
import { rowLook, rowTip } from "../../src/ui/palette/row.js";

const base = (extra: Partial<PaletteEntry> = {}): PaletteEntry => ({
  id: "command:test",
  kind: "command",
  title: u("Loop Playback") as never,
  section: u("Playback") as never,
  sectionOrder: 0,
  gutter: null,
  opens: false,
  asks: false,
  does: () => u("Turns Loop Playback on"),
  run: () => {},
  ...extra,
});

describe("a palette entry as a Menu row", () => {
  it("Left gutter: a check for on/off and one-of commands, or the kind icon.", () => {
    expect(rowLook(base({ gutter: { check: true } }), false)).toMatchObject({
      gutter: "check",
      checked: true,
    });
    expect(rowLook(base({ gutter: { check: false } }), false)).toMatchObject({
      gutter: "check",
      checked: false,
    });
    const icon = rowLook(base({ gutter: { icon: "setting" } }), false);
    expect(icon.gutter).toBe("setting");
    expect(icon.checked).toBeUndefined();
    expect(rowLook(base(), false).gutter).toBeNull();
  });

  it("After the title, small and dim: the opens-elsewhere arrow, then the setting's current value.", () => {
    expect(rowLook(base({ opens: true, value: "110%", source: "Kit" }), false)).toMatchObject({
      opens: true,
      value: "110%",
      source: "Kit",
    });
  });

  it("Unavailable rows are dimmed, with a reason: the description is the reason", () => {
    const r = rowLook(base({ unavailable: u("Needs the Code panel on screen") }), false);
    expect(r.dimmed).toBe(true);
    expect(r.description).toBe("Needs the Code panel on screen");
    const ok = rowLook(base(), false);
    expect(ok.dimmed).toBe(false);
    expect(ok.description).toBe("Turns Loop Playback on");
  });

  it("the area is in the tooltip only when filtered; a second key and the entry's own words follow", () => {
    expect(rowTip(base(), false)).toBeUndefined();
    expect(rowTip(base(), true)).toBe("In the Playback group");
    expect(rowTip(base({ altShortcuts: ["Ctrl+Y"], tip: u("Added by Kit") }), true)).toBe(
      "In the Playback group\nAlso Ctrl+Y\nAdded by Kit",
    );
  });

  it("a setting's place in Settings stands in for the group, filtered or not", () => {
    const e = base({ where: u("In Settings at Appearance") });
    expect(rowTip(e, false)).toBe("In Settings at Appearance");
    expect(rowTip(e, true)).toBe("In Settings at Appearance");
  });
});

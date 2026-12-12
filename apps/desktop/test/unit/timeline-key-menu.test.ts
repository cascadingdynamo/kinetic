import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { frameDraft, KeyMenu, keyByArrow } from "../../src/ui/panels/timeline/key-menu.js";
import { keyEditIsCurrent, resolveKeyEdit } from "../../src/ui/panels/timeline/model/key-edits.js";
import { buildTimeline } from "../../src/ui/panels/timeline/model/model.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

const doc = timelineDoc();
const model = buildTimeline(doc);
const keys = model.clips.get("b")?.keys ?? [];
function selectedPair() {
  const result = resolveKeyEdit(model, doc, "k2", ["k1", "k2"]);
  if (!result) throw new Error("missing edit");
  return result;
}
const edit = selectedPair();
describe("Timeline keyboard and key menu", () => {
  it("keeps an equivalent save echo but refuses changed values, timings and collisions", () => {
    const fresh = JSON.parse(JSON.stringify(doc));
    const x = fresh.tracks[0].clips[1].transform.x.keyframes;
    const current = () => keyEditIsCurrent(edit, buildTimeline(fresh), fresh);
    expect(current()).toBe(true);
    x[0].value = 8;
    expect(current()).toBe(false);
    x[0].value = 0;
    x[1].frame = 78;
    expect(current()).toBe(false);
    x[1].frame = 75;
    x[2].frame = 85;
    expect(current()).toBe(false);
    x[2].frame = 120;
    expect(current()).toBe(true);
    x.pop();
    expect(current()).toBe(false);
    x.pop();
    expect(current()).toBe(false);
  });
  it("visits all rows including coincident frames from the clip button", () => {
    expect(keyByArrow(keys, [], 1)?.id).toBe("k1");
    expect(keyByArrow(keys, [], -1)?.id).toBe("k5");
    expect(keyByArrow(keys, ["k1", "k2"], 1)?.id).toBe("k4");
    expect(keyByArrow(keys, ["k2", "k4"], -1)?.id).toBe("k2");
    expect(keyByArrow(keys, ["k5"], 1)?.id).toBe("k1");
  });
  it("accepts only whole project frames and refuses to shift the group before zero", () => {
    for (const raw of ["", "-1", "1e2", "3.4", "14", "9007199254740992"])
      expect(frameDraft(edit, raw)).toEqual("invalid");
    expect(frameDraft(edit, "120")).toBe("occupied");
    expect(frameDraft(edit, " 76 ")).toMatchObject([
      { payload: { key: "k2", frame: 76 } },
      { payload: { key: "k1", frame: 61 } },
    ]);
  });
  it("renders the frame field, named extras, checked custom and hold-only options", () => {
    const render = (discrete: boolean, more = false) =>
      renderToStaticMarkup(
        createElement(KeyMenu, {
          at: { x: 0, y: 0 },
          edit: {
            ...edit,
            pressed: {
              ...edit.pressed,
              key: { ...edit.pressed.key, easing: { cubicBezier: [0, 0, 1, 1] } },
            },
          },
          discrete,
          onClose: vi.fn(),
          commit: vi.fn(),
          more,
        }),
      );
    expect(render(false)).toContain('value="75"');
    expect(render(false)).toContain('class="k-field-enter"');
    expect(render(false)).toMatch(/aria-checked="true"[^>]*>.*?Custom/);
    expect(render(false)).toContain('aria-haspopup="menu"');
    expect(render(true)).not.toContain("Linear");
    expect(render(true)).toContain("Hold");
    expect(render(false, true).match(/role="menuitemradio"/g)).toHaveLength(6);
  });
});

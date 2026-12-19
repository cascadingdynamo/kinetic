import {
  BUILTIN_SETS,
  DEVICES,
  type Device,
  writeZoneSetFile,
  ZONE_LIMITS,
  type ZoneSet,
} from "@kinetic/project";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { registerCommand } from "../../src/ui/commands/registry.js";
import { hostWindowContext } from "../../src/ui/look/kit/host-window.js";
import {
  addArea,
  addScreen,
  anchor,
  editArea,
  editScreen,
  moveArea,
  openDraft,
  removeArea,
  removeScreen,
  screenOf,
} from "../../src/ui/safe-zones/editor/draft.js";
import { Screens } from "../../src/ui/safe-zones/editor/Fields.js";
import { history, keyAction, step } from "../../src/ui/safe-zones/editor/history.js";
import { composition, coverage, preview } from "../../src/ui/safe-zones/editor/preview.js";
import { session } from "../../src/ui/safe-zones/editor/session.js";
import { ZoneEditor } from "../../src/ui/safe-zones/editor/ZoneEditor.js";

function itemAt<T>(items: readonly T[], index = 0): T {
  const item = items[index];
  if (!item) throw new Error("Missing test fixture");
  return item;
}

const size = { w: 200, h: 100 };
const screen: Device = {
  ...size,
  id: itemAt(DEVICES).id,
  name: "Custom",
  src: "measured",
  insets: { top: 10, bottom: 5, left: 0, right: 0 },
};
const fixture: ZoneSet = {
  id: "user.studio",
  name: "Studio",
  app: "studio",
  viewer: "Portrait",
  fit: "height",
  basis: "measured",
  summary: "Test",
  sources: [{ src: "published", note: "Source" }],
  devices: [screen],
  screens: [screen.id, itemAt(DEVICES, 1).id],
  videoArea: { bottom: 5 },
  regions: [
    {
      id: "controls",
      label: "Controls",
      h: { edge: "right", near: 20, far: 50 },
      v: { edge: "top", near: 0, far: 10 },
      note: "A note",
      ghost: "buttons",
      src: "measured",
    },
  ],
};

describe("Safe Zones editor drafts", () => {
  it("starts blank at video size, with a valid file as soon as an area is added", () => {
    const initial = openDraft(null, size);
    expect(initial.set.regions).toEqual([]);
    expect(screenOf(initial)).toMatchObject(size);
    expect(writeZoneSetFile(initial.set, DEVICES).ok).toBe(false);
    const a = addArea(initial, { x: 90, y: 80 }, { x: 50, y: 20 });
    expect(a.set.regions[0]).toMatchObject({
      id: a.selected,
      h: { edge: "left", near: 50, far: 90 },
      v: { edge: "top", near: 20, far: 80 },
    });
    expect(writeZoneSetFile(a.set, DEVICES).ok).toBe(true);
    expect(initial.set.regions).toEqual([]);
    expect(removeArea(a)).toEqual(initial);
  });
  it("opens every built-in as an independent, ungrouped copy and leaves the original alone", () => {
    for (const builtIn of BUILTIN_SETS) {
      const original = structuredClone(builtIn);
      const copy = openDraft(builtIn, size);
      expect(copy.set.id).toBe("draft");
      expect(copy.set.name).not.toBe(builtIn.name);
      expect(copy.set.app).toBeUndefined();
      expect(copy.set.viewer).toBeUndefined();
      expect(copy.set.regions).toEqual(builtIn.regions);
      expect(writeZoneSetFile(copy.set, DEVICES).ok).toBe(true);
      editArea(copy, { label: "Changed" });
      expect(builtIn).toEqual(original);
    }
  });
  it("retains user fields and uses each set's own device before the built-in with the same id", () => {
    const old = openDraft(fixture, size);
    expect(screenOf(old)).toEqual(screen);
    const revised = editArea(old, { sometimes: true });
    expect(revised.set).toEqual({
      ...fixture,
      regions: [{ ...fixture.regions[0], sometimes: true }],
    });
    const custom = editScreen(revised, { w: 202.5 });
    expect(screenOf(custom).w).toBe(202.5);
    expect(custom.set.regions).toEqual(revised.set.regions);
    expect(screenOf(old).w).toBe(200);
    const phone = { ...old, screen: itemAt(fixture.screens, 1) };
    expect(screenOf(phone)).toBe(DEVICES[1]);
    const extra = addScreen(phone);
    expect(screenOf(extra).id).not.toBe(phone.screen);
    expect(extra.set.screens).toHaveLength(3);
    expect(removeScreen(extra).set).toEqual(fixture);
    expect(writeZoneSetFile(extra.set, DEVICES).ok).toBe(true);
    const alone = openDraft(null, size);
    expect(removeScreen(alone)).toBe(alone);
  });
  it("preserves axes and on-screen position across anchors, resizes and motion with system insets", () => {
    const d = openDraft(fixture, size);
    const fields = (state: typeof d) => itemAt(state.set.regions);
    const shifted = moveArea(d, "move", -15, 25);
    expect(fields(shifted)).toMatchObject({
      h: { edge: "right", near: 35, far: 65 },
      v: { edge: "top", near: 15, far: 35 },
    });
    expect(fields(anchor(shifted, "bottom")).v).toEqual({ edge: "bottom", near: 50, far: 70 });
    expect(fields(anchor(shifted, "left")).h).toEqual({ edge: "left", near: 135, far: 165 });
    expect(fields(anchor(shifted, "width")).h).toBeNull();
    expect(fields(anchor(shifted, "height")).v).toBeNull();
    expect(fields(moveArea(d, "nw", -1000, -1000))).toMatchObject({
      h: { edge: "right", near: 20, far: 200 },
      v: fields(d).v,
    });
    const fractional = editArea(d, { h: { edge: "right", near: 1.25, far: 350.5 } });
    expect(fields(moveArea(fractional, "s", 0, 12)).h).toEqual(fields(fractional).h);
  });
  it("nudges an area through a system inset without stretching it", () => {
    const d = openDraft(fixture, size);
    const down = moveArea(d, "move", 0, 1);
    expect(preview(down, size, true).areas[0]).toMatchObject({ y0: 1, y1: 21 });
    expect(preview(moveArea(down, "move", 0, 1), size, true).areas[0]).toMatchObject({
      y0: 2,
      y1: 22,
    });
    expect(preview(moveArea(d, "n", 0, 1), size, true).areas[0]).toMatchObject({
      y0: 1,
      y1: 20,
    });
  });
  it("disables built-in screen edits that would exceed the device limit, keeping local edits", () => {
    const devices = [
      screen,
      ...Array.from({ length: ZONE_LIMITS.devices - 1 }, (_, i) => ({ ...screen, id: `d${i}` })),
    ];
    const own = openDraft({ ...fixture, devices }, size);
    const other = { ...own, screen: itemAt(fixture.screens, 1) };
    const controls = (d: typeof own) =>
      renderToStaticMarkup(h(Screens, { editor: session(d) })).match(/<input\b[^>]*>/g);
    expect(writeZoneSetFile(other.set, DEVICES).ok).toBe(true);
    expect(controls(other)).toHaveLength(7);
    expect(controls(other)?.every((input) => input.includes("disabled"))).toBe(true);
    expect(editScreen(other, { w: 300 })).toBe(other);
    expect(controls(own)?.every((input) => !input.includes("disabled"))).toBe(true);
    expect(screenOf(editScreen(own, { w: 300 })).w).toBe(300);
  });
  it("selects a new unique id after deletion, and stops at the format limit", () => {
    const d = addArea(addArea(openDraft(null, size)));
    const next = addArea(removeArea({ ...d, selected: itemAt(d.set.regions).id }));
    expect(next.selected).not.toBe(d.selected);
    let full = next;
    while (full.set.regions.length < ZONE_LIMITS.regions) full = addArea(full);
    expect(addArea(full)).toBe(full);
    expect(writeZoneSetFile(full.set, DEVICES).ok).toBe(true);
  });
});

it("clears a pending number reverted by the kit on blur while confirming dismissal", async () => {
  const s = session(openDraft(fixture, size));
  const h = host();
  const decision = Promise.withResolvers<boolean>();
  h.discard.mockReturnValueOnce(decision.promise);
  s.typing("invalid");
  const close = s.run("close", h);
  s.typing(null);
  decision.resolve(false);
  expect(await close).toBe(false);
  expect(s.read().invalidNumber).toBe(false);
  expect(s.read().dirty).toBe(false);
});

describe("preserving a draft through edge cases", () => {
  it("marks an invalid typed number pending without exporting the previous value", async () => {
    const s = session(openDraft(fixture, size));
    const h = host();
    s.typing("height");
    expect(s.read().invalidNumber).toBe(true);
    await s.run("save", h);
    await s.run("export", h);
    expect(h.onSave).not.toHaveBeenCalled();
    expect(h.onExport).not.toHaveBeenCalled();
    await s.flush();
    expect(s.read().dirty).toBe(true);
    s.typing("32.5");
    expect(s.read().invalidNumber).toBe(false);
    s.typing(null);
    expect(s.read().dirty).toBe(false);
  });

  it("adding then removing the same screen doesn't leave a spurious unsaved change", () => {
    const s = session(openDraft(fixture, size));
    s.change(addScreen(s.draft()));
    s.change(removeScreen(s.draft()));
    expect(s.read().dirty).toBe(false);
  });

  it("can draw partly within an inset using the edge that describes the exact shape", () => {
    const d = addArea(openDraft(fixture, size), { x: 70, y: 2 }, { x: 90, y: 8 });
    expect(preview(d, size, true).areas.at(-1)).toEqual({
      id: d.selected,
      x0: 70,
      x1: 90,
      y0: 2,
      y1: 8,
    });
  });

  it("can re-anchor the hidden axis of a region clipped off this screen", () => {
    const d = editArea(openDraft(fixture, size), { h: { edge: "left", near: 500, far: 600 } });
    const other = anchor(d, "right");
    expect(other.set.regions[0]?.h).toEqual({ edge: "right", near: 500, far: 600 });
    expect(other.set.regions[0]?.v).toEqual(d.set.regions[0]?.v);
  });
});

function host() {
  return {
    onSave: vi.fn(async (_set: ZoneSet) => true),
    onExport: vi.fn(async (_set: ZoneSet) => {}),
    discard: vi.fn(async () => false),
    onClose: vi.fn(),
  };
}

describe("the editor's boundary with the library", () => {
  it("keeps an invalid name in the draft, asks before discarding it and never writes it", async () => {
    const h = host();
    const s = session(openDraft(fixture, size));
    s.change({ ...s.draft(), set: { ...fixture, name: " " } }, "preview");
    expect(s.read().dirty).toBe(true);
    await s.run("save", h);
    await s.run("export", h);
    expect(h.onSave).not.toHaveBeenCalled();
    expect(h.onExport).not.toHaveBeenCalled();
    expect(await s.run("close", h)).toBe(false);
    expect(h.discard).toHaveBeenCalledOnce();
    expect(s.draft().set.name).toBe(" ");
    expect(h.onClose).not.toHaveBeenCalled();
    s.change("cancel");
    expect(s.read().dirty).toBe(false);
    expect(await s.run("close", h)).toBe(true);
    expect(h.discard).toHaveBeenCalledOnce();
  });
  it("holds unsent field input, and never loses the draft after an export, cancellation or failed save", async () => {
    const h = host();
    const s = session(openDraft(fixture, size));
    s.typing("12");
    expect(s.read().dirty).toBe(true);
    expect(await s.run("close", h)).toBe(false);
    s.typing(null);
    s.change(editArea(s.draft(), { label: "  Revised  " }));
    await s.run("export", h);
    expect(h.onExport.mock.calls[0]?.[0].regions[0]?.label).toBe("Revised");
    h.onSave.mockResolvedValueOnce(false);
    expect(await s.run("save", h)).toBe(false);
    h.onSave.mockRejectedValueOnce(new Error("Read only"));
    expect(await s.run("save", h)).toBe(false);
    expect(s.read().busy).toBe(false);
    expect(s.read().dirty).toBe(true);
    expect(h.onClose).not.toHaveBeenCalled();
    h.discard.mockResolvedValueOnce(true);
    expect(await s.run("close", h)).toBe(true);
    expect(h.onClose).toHaveBeenCalledOnce();
  });
  it("blocks duplicate saves, edits and dismissal until the host answers and flushes", async () => {
    const h = host();
    const gate = Promise.withResolvers<boolean>();
    h.onSave.mockReturnValueOnce(gate.promise);
    const s = session(openDraft(fixture, size));
    s.change(editArea(s.draft(), { label: "Changed" }));
    const saved = s.run("save", h);
    expect(s.read().busy).toBe(true);
    expect(await s.run("save", h)).toBe(false);
    expect(await s.run("close", h)).toBe(false);
    s.change("undo");
    expect(s.draft().set.regions[0]?.label).toBe("Changed");
    let flushed = false;
    const done = s.flush().then(() => {
      flushed = true;
    });
    expect(flushed).toBe(false);
    gate.resolve(true);
    await done;
    expect(await saved).toBe(true);
    expect(s.read().busy).toBe(false);
    expect(s.read().dirty).toBe(false);
    expect(h.onClose).toHaveBeenCalledOnce();
    expect(h.onSave).toHaveBeenCalledOnce();
  });
  it("uses the fitted area origin when a crop extends past one edge of the screen", () => {
    const c = composition(size, { w: 200, h: 100 }, 1.2, { x: 20, y: 10, w: 160, h: 70 });
    expect(c.screen).toEqual({ x: 20, y: 15, ...size });
    expect(c.video).toEqual({ x: 0, y: 0, w: 240, h: 120 });
    expect(c.content).toEqual({ w: 240, h: 120 });
  });
  it("renders native kit controls, one clear-area view and no invented sample", () => {
    const render = (initial: ZoneSet | null) =>
      renderToStaticMarkup(
        h(
          hostWindowContext.Provider,
          { value: { devicePixelRatio: 1 } as Window },
          h(ZoneEditor, {
            initial,
            video: size,
            videoArea: () => ({ x: 0, y: 0, w: 200, h: 90 }),
            ...host(),
          }),
        ),
      );
    const blank = render(null);
    expect(blank).toContain("Draw Area");
    expect(blank).toContain("Add Area");
    expect(blank).not.toContain("Area 1");
    const own = render(fixture);
    expect(own).toContain("Controls");
    expect(own).toContain("Always");
    expect(own).toContain("Sometimes");
    expect(own).toContain("Avoid Optional Areas");
    expect(own.match(/k-inline-num--scrub\b/g)).toHaveLength(4);
    expect(own).not.toContain("Safest");
    expect(own).toContain("Save");
    expect(own).toContain("Export");
  });
});

describe("one exact coverage preview", () => {
  it("keeps a center box local, unions overlapping boxes and includes optional areas only when requested", () => {
    const first = addArea(openDraft(null, size), { x: 50, y: 30 }, { x: 100, y: 60 });
    const both = editArea(addArea(first, { x: 80, y: 40 }, { x: 110, y: 70 }), { sometimes: true });
    const all = preview(both, size, true);
    expect(all.boxes).toEqual([
      expect.objectContaining({ x0: 50, x1: 100, y0: 30, y1: 60 }),
      expect.objectContaining({ x0: 80, x1: 110, y0: 40, y1: 70 }),
    ]);
    expect(all.empty).toBe(false);
    expect(preview(both, size, false).boxes).toHaveLength(1);
    expect(preview(both, size, false).areas).toHaveLength(2);
    expect(preview(editArea(both, { sometimes: false }), size, false).boxes).toHaveLength(2);
  });
  it("never confuses bounding boxes with coverage or double-counts overlaps", () => {
    const left = { x0: 0, x1: 120, y0: 0, y1: 100 };
    const upper = { x0: 100, x1: 200, y0: 0, y1: 55 };
    const lower = { x0: 100, x1: 200, y0: 55, y1: 100 };
    expect(coverage(size, [left, upper, lower])).toBe(true);
    expect(coverage(size, [left, upper, { ...lower, y0: 55.01 }])).toBe(false);
    expect(coverage(size, [left, upper, { ...lower, x0: 120.01 }])).toBe(false);
    expect(coverage(size, [upper, upper, upper, upper])).toBe(false);
  });
  it("uses the actual crop on either axis, including an asymmetric fitted video area", () => {
    const d = openDraft(fixture, size);
    const video = { w: 100, h: 100 };
    const h = preview(d, video, true);
    expect(h.scale).toBeCloseTo(0.9);
    expect(h.crop).toEqual({ x: 0, y: 0 });
    expect(h.areas).toEqual([{ id: "controls", x0: 150, x1: 180, y0: 0, y1: 20 }]);
    expect(h.boxes).toEqual([]);
    const w = preview({ ...d, set: { ...d.set, fit: "width" } }, video, true);
    expect(w.crop.y).toBeCloseTo(27.5);
    expect(w.boxes).toContainEqual({ x0: 0, y0: 0, x1: 100, y1: 27.5 });
    const cover = preview({ ...d, set: { ...d.set, fit: "cover" } }, { w: 300, h: 100 }, true);
    expect(cover.crop.x).toBeCloseTo(35 / 0.9);
    expect(cover.boxes).toContainEqual({ x0: 0, y0: 0, x1: cover.crop.x, y1: 100 });
  });
  it("keeps areas fully outside this screen editable through the list", () => {
    const hidden = editArea(openDraft(fixture, size), { h: { edge: "left", near: 500, far: 600 } });
    expect(preview(hidden, size, true).areas).toEqual([]);
    expect(hidden.set.regions).toHaveLength(1);
    expect(preview(editArea(hidden, { h: null }), size, true).areas).toHaveLength(1);
  });
});

describe("editor keyboard and history", () => {
  it("groups a drag into one change and drops cancelled motion, without undoing selection", () => {
    const d = openDraft(fixture, size);
    const start = history(d);
    const choice = step(start, { ...d, screen: itemAt(fixture.screens, 1) });
    expect(choice.past).toHaveLength(0);
    const first = step(start, moveArea(d, "move", 4, 4), "preview");
    const then = step(first, moveArea(d, "move", 8, 8), "preview");
    expect(step(then, "cancel")).toEqual(start);
    const kept = step(then, "commit");
    expect(kept.past).toHaveLength(1);
    const undo = step(kept, "undo");
    expect(undo.now).toEqual(d);
    expect(step(undo, "redo").now).toEqual(kept.now);
    expect(step(undo, removeArea(d)).future).toEqual([]);
    expect(step(step(undo, removeArea(d)), "undo").now).toEqual(d);
  });
  it("uses local undo only outside editing fields and never deletes from incidental focus", ({
    onTestFinished,
  }) => {
    const key = {
      key: "Delete",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      isComposing: false,
      defaultPrevented: false,
    };
    expect(keyAction(key, "field")).toBeUndefined();
    expect(keyAction(key, "control")).toBeUndefined();
    expect(keyAction(key, "row")).toBe("remove");
    expect(keyAction({ ...key, key: "Backspace" }, "canvas")).toBe("remove");
    expect(keyAction({ ...key, isComposing: true }, "row")).toBeUndefined();
    expect(keyAction({ ...key, altKey: true }, "canvas")).toBeUndefined();
    expect(keyAction({ ...key, key: "ArrowLeft", shiftKey: true }, "canvas")).toEqual({
      dx: -10,
      dy: 0,
    });
    expect(keyAction({ ...key, key: "ArrowUp" }, "control")).toBeUndefined();
    const command = { title: "Test", category: "Edit" as const, when: () => false, run: vi.fn() };
    onTestFinished(registerCommand({ ...command, id: "app.undo", shortcut: "Ctrl+Z" }));
    onTestFinished(
      registerCommand({
        ...command,
        id: "app.redo",
        shortcut: "Ctrl+Shift+Z",
        altShortcuts: ["Ctrl+Y", "Ctrl+R"],
      }),
    );
    const undo = { ...key, key: "z", metaKey: true };
    expect(keyAction(undo, "field")).toBeUndefined();
    expect(keyAction(undo, "control")).toBe("undo");
    expect(keyAction({ ...undo, shiftKey: true }, "canvas")).toBe("redo");
    expect(keyAction({ ...key, key: "y", ctrlKey: true }, "row")).toBe("redo");
    expect(keyAction({ ...key, key: "y", ctrlKey: true }, "field")).toBeUndefined();
    expect(keyAction({ ...undo, key: "r" }, "control")).toBe("redo");
    expect(command.run).not.toHaveBeenCalled();
    expect(keyAction({ ...undo, defaultPrevented: true }, "canvas")).toBeUndefined();
  });
});

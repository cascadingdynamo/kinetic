import {
  BUILTIN_SETS,
  DEVICES,
  type Device,
  writeZoneSetFile,
  ZONE_LIMITS,
  type ZoneSet,
} from "@kinetic/project";
import { createElement as h, type MouseEvent, type PointerEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../src/shared/strings/index.js";
import { registerCommand } from "../../src/ui/commands/registry.js";
import { hostWindowContext } from "../../src/ui/look/kit/host-window.js";
import * as numbers from "../../src/ui/look/kit/InlineNumber.js";
import * as rows from "../../src/ui/look/kit/RowButton.js";
import * as segments from "../../src/ui/look/kit/SegmentedControl.js";
import * as textField from "../../src/ui/look/kit/TextField.js";
import * as viewport from "../../src/ui/look/kit/Viewport.js";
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
import { Areas, NameField, Screens } from "../../src/ui/safe-zones/editor/Fields.js";
import { history, keyAction, step } from "../../src/ui/safe-zones/editor/history.js";
import { coverage, preview } from "../../src/ui/safe-zones/editor/preview.js";
import { Stage } from "../../src/ui/safe-zones/editor/Stage.js";
import { type EditorSession, session } from "../../src/ui/safe-zones/editor/session.js";
import { ZoneEditor } from "../../src/ui/safe-zones/editor/ZoneEditor.js";

/** Markup never runs effects, and there is no DOM to mount in. Keep them for a test to run. */
const effects = vi.hoisted((): (() => unknown)[] => []);
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const useEffect: typeof react.useEffect = (effect, deps) => {
    effects.push(effect);
    react.useEffect(effect, deps);
  };
  return { ...react, useEffect };
});
beforeEach(() => {
  effects.length = 0;
});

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
    // Each side moves the area there. What shows keeps its size, system bar included.
    expect(fields(anchor(shifted, "bottom")).v).toEqual({ edge: "bottom", near: 0, far: 15 });
    expect(fields(anchor(shifted, "left")).h).toEqual({ edge: "left", near: 0, far: 30 });
    expect(fields(anchor(shifted, "width")).h).toBeNull();
    expect(fields(anchor(shifted, "height")).v).toBeNull();
    expect(fields(moveArea(d, "nw", -1000, -1000))).toMatchObject({
      h: { edge: "right", near: 20, far: 200 },
      v: fields(d).v,
    });
    const fractional = editArea(d, { h: { edge: "right", near: 1.25, far: 350.5 } });
    expect(fields(moveArea(fractional, "s", 0, 12)).h).toEqual(fields(fractional).h);
  });
  it.each(["nw", "ne", "sw", "se"] as const)(
    "keeps the untouched axis of a fractional or clipped area when resizing from %s",
    (handle) => {
      const base = addArea(openDraft(null, size), { x: 20, y: 20 }, { x: 50, y: 50 });
      for (const [near, far] of [
        [10, 10.5],
        [199.5, 220],
      ] as const) {
        const h = { edge: "left", near, far } as const;
        const v = { edge: "top", near: near / 2, far: far / 2 } as const;
        const vertical = moveArea(editArea(base, { h }), handle, 0, 5);
        const horizontal = moveArea(editArea(base, { v }), handle, 5, 0);
        expect(itemAt(vertical.set.regions).h).toEqual(h);
        expect(itemAt(horizontal.set.regions).v).toEqual(v);
        expect(itemAt(vertical.set.regions).v).not.toEqual(itemAt(base.set.regions).v);
        expect(itemAt(horizontal.set.regions).h).not.toEqual(itemAt(base.set.regions).h);
      }
    },
  );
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
  it("retains an axis when neither edge can express a nudge between the bars", () => {
    const d = editArea(openDraft(fixture, size), { v: { edge: "top", near: 0, far: 88 } });
    const moved = moveArea(d, "move", 1, 1);
    expect(preview(moved, size, true).areas[0]).toMatchObject({ x0: 151, y0: 0, y1: 98 });
    expect(moved.set.regions[0]?.v).toEqual(d.set.regions[0]?.v);
  });
  it.each(BUILTIN_SETS.map((set) => [set.name, set] as const))(
    "moves to the real edge of every screen, at one size on the current one: %s",
    (_name, builtIn) => {
      const opened = openDraft(builtIn, size);
      const screens = opened.set.screens.map((id) => screenOf({ ...opened, screen: id }));
      const box = (d: typeof opened, id: string) => {
        const regions = d.set.regions.filter((a) => a.id === d.selected);
        return itemAt(preview({ ...d, screen: id, set: { ...d.set, regions } }, size, true).areas);
      };
      for (const { id, w, h: tall } of screens) {
        const full = anchor(anchor({ ...opened, screen: id }, "width"), "height");
        for (const edge of ["left", "right", "top", "bottom"] as const) {
          const d = anchor(full, edge);
          for (const s of screens) {
            const { x0, x1, y0, y1 } = box(d, s.id);
            expect({ left: x0, right: s.w - x1, top: y0, bottom: s.h - y1 }[edge]).toBe(0);
          }
        }
        let d = anchor(anchor(full, "top"), "left");
        for (let i = 0; i < 10; i++) {
          d = anchor(anchor(d, i % 2 ? "top" : "bottom"), i % 2 ? "left" : "right");
          const { x0, x1, y0, y1 } = box(d, id);
          expect([x1 - x0, y1 - y0]).toEqual([Math.round(w / 3), Math.round(tall / 3)]);
        }
        expect(writeZoneSetFile(d.set, DEVICES).ok).toBe(true);
      }
    },
  );
  it.each([
    [90, 0, 56, [90, 56]], // taller than the bar: its exact size here
    [35, 0, 1, [35, 1]],
    [34, 0, 1, [35, 1]], // no taller: the bar and 1 pt, so it still shows without a bar
    [10, 0, 1, [35, 1]],
    [50, 1, 50, [84, 50]], // the screen without a bar is the current one
  ])("never vanishes: %i pt high, on screen %i", (height, current, far, sizes) => {
    const { set, ...blank } = openDraft(null, { w: 400, h: 800 });
    const screens = ["bar", "none"];
    const devices = screens.map((id, i) => ({
      ...screenOf({ set, ...blank }),
      id,
      name: id,
      insets: { top: 0, bottom: i ? 0 : 34, left: 0, right: 0 },
    }));
    const d = { ...blank, set: { ...set, screens, devices }, screen: itemAt(screens, current) };
    const moved = anchor(addArea(d, { x: 40, y: 100 }, { x: 140, y: 100 + height }), "bottom");
    expect(moved.set.regions[0]?.v).toEqual({ edge: "bottom", near: 0, far });
    const heights = screens.map((screen) => {
      const { y0, y1 } = itemAt(preview({ ...moved, screen }, size, true).areas);
      return y1 - y0;
    });
    expect(heights).toEqual(sizes);
    expect(writeZoneSetFile(moved.set, DEVICES).ok).toBe(true);
  });
  it("keeps what shows of an area the screen clips", () => {
    const d = editArea(openDraft(fixture, size), { h: { edge: "left", near: 150, far: 300 } });
    expect(anchor(d, "right").set.regions[0]?.h).toEqual({ edge: "right", near: 0, far: 50 });
  });
  it("leaves no rounding noise in a fractional area", () => {
    const d = editArea(openDraft(fixture, size), {
      h: { edge: "left", near: 10.1, far: 20.3 },
      v: { edge: "top", near: 10.1, far: 60.3 },
    });
    expect(anchor(d, "right").set.regions[0]?.h).toEqual({ edge: "right", near: 0, far: 10.2 });
    expect(anchor(d, "bottom").set.regions[0]?.v).toEqual({ edge: "bottom", near: 0, far: 45.2 });
  });
  it("changes the vertical anchor even when the horizontal span is off screen", () => {
    const h = { edge: "left" as const, near: 250, far: 270 };
    const d = editArea(openDraft(fixture, size), { h, v: null });
    expect(anchor(d, "top").set.regions[0]).toMatchObject({
      h,
      v: { edge: "top", near: 0, far: 23 },
    });
    expect(anchor(d, "bottom").set.regions[0]).toMatchObject({
      h,
      v: { edge: "bottom", near: 0, far: 28 },
    });
  });
  it.each([
    ["left", "width", { x0: 0, x1: 67 }],
    ["right", "width", { x0: 133, x1: 200 }],
    ["top", "height", { y0: 0, y1: 33 }],
    ["bottom", "height", { y0: 67, y1: 100 }],
  ] as const)("takes a third of the screen at the %s after Full", (edge, full, expected) => {
    const d = anchor(anchor(openDraft(fixture, size), full), edge);
    expect(preview(d, size, true).areas[0]).toMatchObject(expected);
    expect(writeZoneSetFile(d.set, DEVICES).ok).toBe(true);
  });
  it("restores a responsive full axis after shrinking and resizing back to the edge", () => {
    const d = anchor(openDraft(fixture, size), "height");
    const smaller = moveArea(d, "s", 0, -20);
    expect(preview(smaller, size, true).areas[0]?.y1).toBe(80);
    const back = moveArea(smaller, "s", 0, 20);
    expect(back.set.regions[0]?.v).toBeNull();
    expect(preview(editScreen(back, { h: 180 }), size, true).areas[0]?.y1).toBe(180);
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
    s.change(addScreen);
    s.change(removeScreen);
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

  it.each(["left", "right"] as const)(
    "brings an area off this screen into view at the %s",
    (edge) => {
      const d = editArea(openDraft(fixture, size), { h: { edge: "left", near: 500, far: 600 } });
      const moved = anchor(d, edge);
      expect(moved.set.regions[0]?.h).toEqual({ edge, near: 0, far: 100 });
      expect(moved.set.regions[0]?.v).toEqual(d.set.regions[0]?.v);
    },
  );
});

function host() {
  return {
    onSave: vi.fn(async (_set: ZoneSet) => true),
    onExport: vi.fn(async (_set: ZoneSet) => {}),
    discard: vi.fn(async () => false),
    onClose: vi.fn(),
  };
}

/** Exercise the real stage press, capture listeners and draft, without an app window. */
function pressStage(
  editor: EditorSession,
  focus = vi.fn<() => void>(),
  activate = vi.fn<() => void>(),
  host: object = {},
) {
  const view = vi.spyOn(viewport, "Viewport");
  try {
    renderToStaticMarkup(
      h(
        hostWindowContext.Provider,
        { value: Object.assign(host, { devicePixelRatio: 1 }) as Window },
        h(Stage, {
          editor,
          video: size,
          full: false,
          draw: false,
          showing: true,
          show: vi.fn(),
          setDraw: vi.fn(),
          activate,
        }),
      ),
    );
    const { onPress } = itemAt(view.mock.calls)[0];
    const port = Object.assign(new EventTarget(), {
      nodeType: 1,
      ownerDocument: { defaultView: new EventTarget() },
      focus,
    });
    const selected = editor.draft().selected;
    const target = {
      nodeType: 1,
      namespaceURI: "http://www.w3.org/1999/xhtml",
      dataset: { zoneArea: selected },
      closest: (selector: string) =>
        selector === "[data-zone-screen]" || selected ? target : null,
      getBoundingClientRect: () => ({ width: 200, height: 100, left: 0, top: 0 }),
    };
    const point = { pointerId: 1, clientX: selected ? 160 : 50, clientY: 10, buttons: 1 };
    onPress?.({
      ...point,
      currentTarget: port,
      target,
      isPrimary: true,
      button: 0,
      preventDefault: vi.fn(),
    } as unknown as PointerEvent<HTMLDivElement>);
    return (type: string, clientX = 170, clientY = 10, buttons = 1) =>
      type === "Escape"
        ? port.ownerDocument.defaultView.dispatchEvent(
            Object.assign(new Event("keydown", { cancelable: true }), { key: type }),
          )
        : port.dispatchEvent(
            Object.assign(new Event(type), { ...point, clientX, clientY, buttons }),
          );
  } finally {
    view.mockRestore();
  }
}

function areaControls(editor: EditorSession) {
  const row = vi.spyOn(rows, "RowButton");
  const name = vi.spyOn(textField, "TextField");
  const field = vi.spyOn(numbers, "InlineNumber");
  try {
    renderToStaticMarkup(h(Areas, { editor, activate: vi.fn() }));
    const offset = itemAt(field.mock.calls)[0];
    const width = itemAt(field.mock.calls, 1)[0];
    if (offset.name === undefined || width.name === undefined)
      throw new Error("Expected editable points");
    return { row: itemAt(row.mock.calls)[0], label: itemAt(name.mock.calls)[0], offset, width };
  } finally {
    field.mockRestore();
    row.mockRestore();
    name.mockRestore();
  }
}

function FieldPress({
  field,
  target,
}: {
  field: numbers.InlineNumberFieldProps;
  target: EventTarget;
}) {
  const { type: Field, props } = numbers.InlineNumber(field);
  const view = Field(props);
  view.props.children[0].props.onPointerDown({
    currentTarget: target,
    button: 0,
    pointerId: 1,
    clientX: 0,
    preventDefault: vi.fn(),
  });
  return view;
}

/** Leave the pointer still until another control has handled its key. */
function pressNumber(field: numbers.InlineNumberFieldProps) {
  const target = Object.assign(new EventTarget(), {
    nodeType: 1,
    ownerDocument: { defaultView: new EventTarget() },
  });
  renderToStaticMarkup(h(FieldPress, { field, target }));
  return () => {
    for (const type of ["pointermove", "pointerup"])
      target.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, clientX: 4 }));
  };
}

describe("editor input and pointer capture", () => {
  it.each(["anchor", "Undo", "typed", "maximum"])(
    "drops a pending number press across a change to its %s",
    (change) => {
      const initial = addArea(openDraft(null, size), { x: 20, y: 20 }, { x: 40, y: 40 });
      const editor = session(initial);
      if (change === "Undo") areaControls(editor).width.onCommit(80, "typed");
      if (change === "maximum")
        areaControls(editor).width.onCommit(ZONE_LIMITS.points - 21, "typed");
      const { offset, width } = areaControls(editor);
      const release = pressNumber(change === "anchor" ? offset : width);
      switch (change) {
        case "anchor":
          editor.change((d) => anchor(d, "right"));
          break;
        case "Undo":
          editor.change("undo");
          break;
        case "typed":
          width.onDraftChange?.("51");
          width.onCommit(51, "typed");
          width.onDraftChange?.(null);
          break;
        case "maximum":
          offset.onCommit(21, "step");
          break;
      }
      const kept = editor.read().edits;
      release();
      expect(editor.read().edits).toEqual(kept);
      expect(editor.read().checked.ok).toBe(true);
      expect(editor.dragging).toBe(false);
    },
  );
  it.each([200, 400])("never moves a pending press to another screen of width %i", (w) => {
    const a = openDraft(fixture, size);
    const b = editScreen(addScreen(a), { w });
    const editor = session({ ...b, screen: a.screen });
    const field = vi.spyOn(numbers, "InlineNumber");
    try {
      renderToStaticMarkup(h(Screens, { editor }));
      const width = itemAt(field.mock.calls)[0];
      if (width.name === undefined) throw new Error("Expected a screen width");
      const release = pressNumber(width);
      editor.change((d) => ({ ...d, screen: b.screen }));
      release();
      expect(editor.draft()).toEqual(b);
      expect(editor.read().edits.past).toHaveLength(0);
    } finally {
      field.mockRestore();
    }
  });
  it.each([-1, 1])("steps to the committed limit when an offset previews a delta of %i", (by) => {
    const editor = session(openDraft(fixture, size));
    const { offset } = areaControls(editor);
    offset.onGestureStart?.(vi.fn());
    offset.onCommit(20 + by, "scrub");
    const { width } = areaControls(editor);
    width.onCommit(width.max ?? 0, "step");
    offset.onGestureEnd?.(false);
    expect(itemAt(editor.draft().set.regions).h).toMatchObject({
      near: 20,
      far: ZONE_LIMITS.points,
    });
    expect(editor.read().checked.ok).toBe(true);
  });
  it("does not step from a held move when focus enters the number field", () => {
    const editor = session(openDraft(fixture, size));
    const send = pressStage(editor);
    send("pointermove");
    const { offset } = areaControls(editor);
    offset.onCommit(offset.value + 1, "step");
    send("pointercancel");
    expect(itemAt(editor.draft().set.regions).h).toMatchObject({ near: 21, far: 51 });
  });
  it("keeps a held canvas move as its own change when the fit switches by keyboard", async () => {
    const editor = session(openDraft(fixture, size));
    const controls = vi.spyOn(segments, "SegmentedControl");
    try {
      const send = pressStage(editor);
      send("pointermove");
      itemAt(controls.mock.calls)[0].onChange("cover");
      send("pointercancel");
      const library = host();
      await editor.run("save", library);
      expect(library.onSave.mock.calls[0]?.[0]).toMatchObject({ fit: "cover" });
      expect(library.onSave.mock.calls[0]?.[0].regions[0]?.h?.near).toBe(10);
      expect(editor.read().edits.past).toHaveLength(2);
    } finally {
      controls.mockRestore();
    }
  });
  it("keeps a held move as one change when a row is selected during it", () => {
    const initial = addArea(openDraft(fixture, size));
    const editor = session(initial);
    const send = pressStage(editor);
    send("pointermove");
    areaControls(editor).row.onClick({} as MouseEvent<HTMLButtonElement>);
    send("pointerup");
    expect(editor.draft().selected).toBe("controls");
    expect(editor.draft().set).not.toEqual(initial.set);
    expect(editor.read().edits.past).toHaveLength(1);
    editor.change("undo");
    expect(editor.draft().set).toEqual(initial.set);
  });
  it.each(["pointercancel", "lostpointercapture", "a release out of reach", "window blur"])(
    "keeps a drawn area as one undoable change after %s",
    (interruption) => {
      const original = openDraft(null, size);
      const editor = session(original);
      const send = pressStage(editor);
      send("pointermove", 90, 60);
      send("pointermove", 100, 70);
      if (interruption === "window blur") editor.interruptDrag();
      else if (interruption === "a release out of reach") send("pointermove", 150, 90, 0);
      else send(interruption);
      send("pointermove", 180, 90);
      send("pointerup", 180, 90);
      send("Escape");
      expect(editor.dragging).toBe(false);
      // a move with no button held is the release, where that move was
      const end =
        interruption === "a release out of reach" ? { x1: 150, y1: 90 } : { x1: 100, y1: 70 };
      expect(preview(editor.draft(), size, true).areas).toMatchObject([{ x0: 50, y0: 10, ...end }]);
      expect(editor.read().edits.past).toHaveLength(1);
      editor.change("undo");
      expect(editor.draft()).toEqual(original);
    },
  );
  it.each(["pointercancel", "lostpointercapture"])(
    "shows the list of areas after %s kept a drawing",
    (interruption) => {
      const activate = vi.fn();
      const send = pressStage(session(openDraft(null, size)), undefined, activate);
      send("pointermove", 100, 70);
      expect(activate).not.toHaveBeenCalled();
      send(interruption);
      expect(activate).toHaveBeenCalledOnce();
    },
  );
  it.each(["Escape before it draws", "Escape", "pointercancel before it draws"])(
    "leaves the sidebar as it was after %s",
    (interruption) => {
      const activate = vi.fn();
      const send = pressStage(session(openDraft(null, size)), undefined, activate);
      if (!interruption.includes("before")) send("pointermove", 100, 70);
      send(interruption.startsWith("Escape") ? "Escape" : "pointercancel");
      expect(activate).not.toHaveBeenCalled();
    },
  );
  it("interrupts a drawing when its window loses focus, until the stage is gone", () => {
    const editor = session(openDraft(null, size));
    const window = new EventTarget();
    const send = pressStage(editor, undefined, undefined, window);
    const cleanups = effects.map((effect) => effect());
    send("pointermove", 100, 70);
    expect(editor.dragging).toBe(true);
    window.dispatchEvent(new Event("blur"));
    expect(editor.dragging).toBe(false);
    expect(editor.read().edits.now.set.regions).toHaveLength(1);
    for (const cleanup of cleanups) if (typeof cleanup === "function") cleanup();
    editor.beginDrag();
    window.dispatchEvent(new Event("blur"));
    expect(editor.dragging).toBe(true);
  });
  it("moves an area to the side already chosen when that side is pressed again", () => {
    const drawn = addArea(openDraft(null, size), { x: 40, y: 20 }, { x: 140, y: 60 });
    const editor = session(drawn);
    const controls = vi.spyOn(segments, "SegmentedControl");
    try {
      renderToStaticMarkup(h(Areas, { editor, activate: vi.fn() }));
      const side = itemAt(controls.mock.calls, 1)[0];
      expect(side.value).toBe("left");
      side.onRepeat?.("left");
      expect(editor.draft().set.regions[0]?.h).toEqual({ edge: "left", near: 0, far: 100 });
      side.onRepeat?.("left");
      expect(editor.read().edits.past).toHaveLength(1);
      editor.change("undo");
      expect(editor.draft()).toEqual(drawn);
    } finally {
      controls.mockRestore();
    }
  });
  it("cancels a drawn area only on Escape", () => {
    const original = openDraft(null, size);
    const editor = session(original);
    const send = pressStage(editor);
    send("pointermove", 100, 70);
    expect(editor.draft().set.regions).toHaveLength(1);
    send("Escape");
    send("pointerup", 100, 70);
    expect(editor.draft()).toEqual(original);
    expect(editor.read().edits.past).toHaveLength(0);
  });
  it("adds nothing when a press is interrupted before it draws", () => {
    const original = openDraft(null, size);
    const editor = session(original);
    pressStage(editor)("pointercancel");
    expect(editor.draft()).toEqual(original);
    expect(editor.read().edits.past).toHaveLength(0);
  });
  it("saves an area still being drawn", async () => {
    const editor = session(openDraft(null, size));
    pressStage(editor)("pointermove", 100, 70);
    const library = host();
    await editor.run("save", library);
    expect(library.onSave.mock.calls[0]?.[0].regions).toHaveLength(1);
  });
  it("puts a moved area back after Escape", () => {
    const editor = session(openDraft(fixture, size));
    const send = pressStage(editor);
    send("pointermove");
    send("Escape");
    expect(editor.draft().set).toEqual(fixture);
    expect(editor.read().edits.past).toHaveLength(0);
  });
  it.each(["pointercancel", "lostpointercapture", "window blur"])(
    "keeps a moved area as one undoable change after %s",
    (interruption) => {
      const editor = session(openDraft(fixture, size));
      const send = pressStage(editor);
      send("pointermove");
      if (interruption === "window blur") editor.interruptDrag();
      else send(interruption);
      send("pointerup");
      expect(editor.dragging).toBe(false);
      expect(editor.draft().set.regions[0]?.h?.near).toBe(10);
      expect(editor.read().edits.past).toHaveLength(1);
      editor.change("undo");
      expect(editor.draft().set).toEqual(fixture);
    },
  );
  it("applies a label typed over a drawing to the new area, never the previous one", () => {
    const original = openDraft(fixture, size);
    const editor = session(original);
    const drag = editor.beginDrag(undefined, true);
    drag?.(addArea(original));
    const { label } = areaControls(editor);
    label.onChange("Drawn");
    label.onEnter?.();
    drag?.("cancel");
    expect(editor.draft().set.regions).toMatchObject([
      { ...fixture.regions[0] },
      { label: "Drawn" },
    ]);
    expect(editor.read().edits.past).toHaveLength(2);
  });
  it("keeps just the name if typing interrupts a width scrub", () => {
    const editor = session(openDraft(fixture, size));
    const { label, width } = areaControls(editor);
    const cancel = vi.fn();
    width.onGestureStart?.(cancel);
    width.onCommit(55, "scrub");
    label.onChange("New name");
    expect(cancel).toHaveBeenCalledOnce();
    label.onEnter?.();
    width.onCommit(width.value, "scrub");
    width.onGestureEnd?.(false);
    expect(editor.draft().set.regions).toEqual([{ ...fixture.regions[0], label: "New name" }]);
    expect(editor.read().edits.past).toHaveLength(1);
    editor.change("undo");
    expect(editor.draft().set).toEqual(fixture);
  });
  it("applies a number typed over a drawing to the new area, never the previous one", () => {
    const original = openDraft(fixture, size);
    const editor = session(original);
    const drag = editor.beginDrag(undefined, true);
    drag?.(addArea(original));
    const { width } = areaControls(editor);
    width.onDraftChange?.("75");
    width.onCommit(75, "typed");
    width.onDraftChange?.(null);
    drag?.("cancel");
    expect(editor.draft().set.regions[0]).toEqual(fixture.regions[0]);
    const { near = 0, far = 0 } = editor.draft().set.regions[1]?.h ?? {};
    expect(far - near).toBe(75);
    expect(editor.read().edits.past).toHaveLength(2);
  });
  it("keeps the committed width when a step on the same axis interrupts its scrub", () => {
    const editor = session(openDraft(fixture, size));
    const { width } = areaControls(editor);
    width.onGestureStart?.(vi.fn());
    width.onCommit(55, "scrub");
    areaControls(editor).offset.onCommit(21, "step");
    width.onGestureEnd?.(true);
    expect(itemAt(editor.draft().set.regions).h).toEqual({ edge: "right", near: 21, far: 51 });
    expect(editor.read().edits.past).toHaveLength(1);
  });
  it("tracks what the number field still has pending when the focus stays put", () => {
    const editor = session(openDraft(fixture, size));
    const { offset } = areaControls(editor);
    offset.onDraftChange?.("invalid");
    expect(editor.read().invalidNumber).toBe(true);
    offset.onDraftChange?.(null);
    expect(editor.read().invalidNumber).toBe(false);
    expect(editor.read().dirty).toBe(false);
  });
  it("never resurrects a deletion made before the drag threshold", () => {
    const s = session(openDraft(fixture, size));
    const send = pressStage(s);
    s.change(removeArea);
    send("pointermove");
    send("pointerup");
    expect(s.draft().set.regions).toEqual([]);
    s.change("undo");
    expect(s.draft().set).toEqual(fixture);
  });
  it("keeps the in-flight position when dismissal takes capture, even after declining", async () => {
    const s = session(openDraft(fixture, size));
    const h = host();
    const decision = Promise.withResolvers<boolean>();
    h.discard.mockReturnValueOnce(decision.promise);
    const send = pressStage(s);
    send("pointermove");
    expect(s.draft().set.regions[0]?.h?.near).toBe(10);
    const closing = s.run("close", h);
    send("lostpointercapture");
    decision.resolve(false);
    expect(await closing).toBe(false);
    expect(h.discard).toHaveBeenCalledOnce();
    await s.run("save", h);
    expect(h.onSave.mock.calls[0]?.[0].regions[0]?.h?.near).toBe(10);
    expect(s.read().edits.live).toBeUndefined();
  });
  it("drops numeric scrub previews on the same interrupted dismissal", async () => {
    const editor = session(openDraft(fixture, size));
    const field = vi.spyOn(numbers, "InlineNumber");
    try {
      renderToStaticMarkup(h(Screens, { editor }));
      const width = itemAt(field.mock.calls)[0];
      if (width.name === undefined) throw new Error("Expected an editable screen width");
      width.onGestureStart?.(vi.fn());
      width.onCommit(240, "scrub");
      expect(screenOf(editor.draft()).w).toBe(240);
      const close = editor.run("close", host());
      width.onCommit(200, "scrub");
      width.onGestureEnd?.(false);
      expect(await close).toBe(false);
      expect(editor.read().edits.live).toBeUndefined();
      expect(screenOf(editor.draft()).w).toBe(200);
    } finally {
      field.mockRestore();
    }
  });
  it("protects a committed move when a drag previews the original position at dismissal", async () => {
    const editor = session(openDraft(fixture, size));
    const h = host();
    editor.change((d) => moveArea(d, "move", -10, 0));
    const send = pressStage(editor);
    send("pointermove");
    expect(editor.draft().set).toEqual(fixture);
    expect(editor.read().dirty).toBe(true);
    expect(await editor.run("close", h)).toBe(false);
    expect(h.discard).toHaveBeenCalledOnce();
    // the held drag stays as its own change, over the committed move
    expect(editor.draft().set).toEqual(fixture);
    editor.change("undo");
    expect(editor.draft().set.regions[0]?.h?.near).toBe(30);
    editor.change("undo");
    expect(editor.draft().set).toEqual(fixture);
  });
  it("commits a released drag once, with the previous position available to Undo", () => {
    const editor = session(openDraft(fixture, size));
    const send = pressStage(editor);
    send("pointermove", 168);
    send("pointermove", 170);
    send("pointerup");
    send("lostpointercapture");
    expect(editor.draft().set.regions[0]?.h?.near).toBe(10);
    expect(editor.read().edits.past).toHaveLength(1);
    editor.change("undo");
    expect(editor.draft().set).toEqual(fixture);
  });
  it("never draws using stale dimensions after a number commits on focus change", () => {
    const s = session(openDraft(null, size));
    const first = pressStage(
      s,
      vi.fn(() => s.change((d) => editScreen(d, { w: 400 }))),
    );
    first("pointermove", 150, 60);
    first("pointerup");
    expect(s.draft().set.regions).toEqual([]);
    const next = pressStage(s);
    next("pointermove", 150, 60);
    next("pointerup");
    expect(preview(s.draft(), size, true).areas[0]).toMatchObject({ x0: 100, x1: 300 });
  });
  it("commits a name on Enter while keeping keyboard focus in the field", () => {
    const editor = session(openDraft(fixture, size));
    const field = vi.spyOn(textField, "TextField");
    try {
      renderToStaticMarkup(
        h(NameField, {
          editor,
          label: t("zoneEditor.setName"),
          value: fixture.name,
          edit: (d, name) => ({ ...d, set: { ...d.set, name } }),
        }),
      );
      const props = itemAt(field.mock.calls)[0];
      const blur = vi.fn(props.onBlur);
      if (props.inputRef && typeof props.inputRef === "object")
        props.inputRef.current = { blur } as unknown as HTMLInputElement;
      props.onChange("Revised");
      props.onEnter?.();
      expect(blur).not.toHaveBeenCalled();
      expect(editor.read().edits.now.set.name).toBe("Revised");
      props.onBlur?.();
      expect(editor.read().edits.past).toHaveLength(1);
    } finally {
      field.mockRestore();
    }
  });
});

describe("the editor's boundary with the library", () => {
  it("protects a requested save that failed even if the freshly imported draft was unchanged", async () => {
    const h = host();
    const s = session(openDraft(fixture, size));
    h.onSave.mockResolvedValueOnce(false);
    expect(await s.run("save", h)).toBe(false);
    await s.flush();
    expect(s.read().dirty).toBe(true);
    expect(await s.run("close", h)).toBe(false);
    expect(h.discard).toHaveBeenCalledOnce();
    expect(h.onClose).not.toHaveBeenCalled();
  });
  it("keeps an invalid name in the draft, asks before discarding it and never writes it", async () => {
    const h = host();
    const s = session(openDraft(fixture, size));
    s.change((d) => ({ ...d, set: { ...fixture, name: " " } }), "preview");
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
    s.change((d) => editArea(d, { label: "  Revised  " }));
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
    s.change((d) => editArea(d, { label: "Changed" }));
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
  it("renders native kit controls, one clear-area view and no invented sample", () => {
    const render = (initial: ZoneSet | null) =>
      renderToStaticMarkup(
        h(
          hostWindowContext.Provider,
          { value: { devicePixelRatio: 1 } as Window },
          h(ZoneEditor, {
            initial,
            video: size,
            ...host(),
          }),
        ),
      );
    const blank = render(null);
    expect(blank).toContain("Draw Area");
    expect(blank).toContain("Add Area");
    expect(blank).not.toContain("Area 1");
    const own = render(fixture);
    expect(own.match(/k-zone-box k-zone-video/g)).toHaveLength(1);
    expect(own.match(/aria-label="Screen Preview"/g)).toHaveLength(1);
    expect(own).not.toContain('aria-label="Safe Zones"');
    expect(own).toContain("Controls");
    expect(own).toContain("Always");
    expect(own).toContain("Sometimes");
    expect(own).toContain("Avoid Optional Areas");
    expect(own.match(/k-inline-num--scrub\b/g)).toHaveLength(4);
    expect(own).not.toContain("Safest");
    expect(own).toContain("Save");
    expect(own).toContain("Export");
    // While editing insets the video area can collapse even when width still sets a valid scale.
    const collapsed = render({ ...fixture, fit: "width", videoArea: { top: 90 } });
    expect(collapsed).not.toContain("k-zone-scene");
    expect(collapsed).not.toMatch(/NaN|Infinity/);
  });
});

describe("one exact coverage preview", () => {
  it.each(["contain", "width", "cover", "height"] as const)(
    "fits a landscape video on the selected portrait screen with %s, drawing in screen points",
    (fit) => {
      const video = { w: 1920, h: 1080 };
      const portrait = {
        ...screen,
        w: 360,
        h: 720,
        insets: { left: 20, right: 10, top: 40, bottom: 30 },
      };
      const opened = openDraft(
        {
          ...fixture,
          fit,
          devices: [portrait],
          screens: fixture.screens.toReversed(),
          videoArea: { left: 70, right: 20, top: 80, bottom: 30 },
        },
        video,
      );
      const d = { ...opened, screen: portrait.id };
      const drawn = addArea(d, { x: 250, y: 345 }, { x: 280, y: 375 });
      const view = preview(drawn, video, true);
      expect(view.areas).toEqual([
        { id: "controls", x0: 300, x1: 330, y0: 0, y1: 50 },
        { id: drawn.selected, x0: 250, x1: 280, y0: 345, y1: 375 },
      ]);
      // The fitted area runs from (90, 120) to (330, 660). Controls above it stay editable.
      if (fit === "width" || fit === "contain") {
        expect(view.composition).toEqual({
          content: { w: 360, h: 720 },
          screen: { x: 0, y: 0, w: 360, h: 720 },
          video: { x: 90, y: 322.5, w: 240, h: 135 },
        });
        expect(view.drawing?.veilRects).toEqual([
          { id: drawn.selected, x0: 1280, x1: 1520, y0: 180, y1: 420 },
        ]);
      } else {
        expect(view.composition).toEqual({
          content: { w: 960, h: 720 },
          screen: { x: 270, y: 0, w: 360, h: 720 },
          video: { x: 0, y: 120, w: 960, h: 540 },
        });
        expect(view.drawing?.veilRects).toEqual([
          { id: drawn.selected, x0: 1040, x1: 1100, y0: 450, y1: 510 },
        ]);
        expect(view.drawing?.crop?.x).toEqual([720, 1200]);
      }
    },
  );
  it("keeps both the screen and a video extending past only its right edge in view", () => {
    const d = openDraft({ ...fixture, videoArea: { left: 70, bottom: 5 } }, size);
    expect(preview(d, size, true).composition).toEqual({
      content: { w: 225, h: 100 },
      screen: { x: 0, y: 0, ...size },
      video: { x: 45, y: 0, w: 180, h: 90 },
    });
  });
  it("keeps a center box local, unions overlapping boxes and includes optional areas only when requested", () => {
    const first = addArea(openDraft(null, size), { x: 50, y: 30 }, { x: 100, y: 60 });
    const both = editArea(addArea(first, { x: 80, y: 40 }, { x: 110, y: 70 }), { sometimes: true });
    const all = preview(both, size, true);
    expect(all.drawing?.veilRects).toEqual([
      expect.objectContaining({ x0: 50, x1: 100, y0: 30, y1: 60 }),
    ]);
    expect(all.drawing?.hatch).not.toBe("");
    expect(all.empty).toBe(false);
    expect(preview(both, size, false).drawing?.hatch).toBe("");
    expect(preview(both, size, false).areas).toHaveLength(2);
    const always = preview(editArea(both, { sometimes: false }), size, false);
    expect(always.drawing?.veilRects).toHaveLength(2);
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
    expect(h.composition?.video).toEqual({ x: 55, y: 0, w: 90, h: 90 });
    expect(h.crop).toEqual({ x: 0, y: 0 });
    expect(h.areas).toEqual([{ id: "controls", x0: 150, x1: 180, y0: 0, y1: 20 }]);
    expect(h.drawing?.veilRects).toEqual([]);
    const w = preview({ ...d, set: { ...d.set, fit: "width" } }, video, true);
    expect(w.crop.y).toBeCloseTo(27.5);
    expect(w.composition?.screen).toEqual({ x: 0, y: 55, ...size });
    expect(w.drawing?.crop?.y[0]).toBeCloseTo(27.5);
    const cover = preview({ ...d, set: { ...d.set, fit: "cover" } }, { w: 300, h: 100 }, true);
    expect(cover.crop.x).toBeCloseTo(35 / 0.9);
    expect(cover.drawing?.crop?.x[0]).toBe(cover.crop.x);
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

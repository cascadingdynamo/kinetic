/* The panel-drag state machine, with fake geometry: idle → pressed → (5 px) → home | aiming. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMPASS_DELAY_MS,
  createDragMachine,
  type DragDeps,
  type DragEnd,
  type DragHandlers,
  type OverlayView,
} from "../../src/ui/layout/drag.js";
import { COMPASS_CHOICES } from "../../src/ui/layout/regions.js";

// Two lone panels side by side: A (0..100) and B (100..200). Lifting A, B fills the dock.
const box = (group: string, x: number, w: number, panels: string[], moved = false) => ({
  group,
  x,
  y: 0,
  w,
  h: 100,
  panels,
  moved,
});
const CURRENT = [box("gA", 0, 100, ["a"]), box("gB", 100, 100, ["b"])];
const LIFTED = [box("gB", 0, 200, ["b"])];

function setup(opts: { lone?: boolean } = {}) {
  const lone = opts.lone ?? true;
  const views: (OverlayView | null)[] = [];
  const ends: DragEnd[] = [];
  let handlers: DragHandlers | null = null;
  const off = vi.fn();
  const deps: DragDeps = {
    begin: vi.fn(() => ({
      dock: { x: 0, y: 0, w: 200, h: 100 },
      current: CURRENT,
      lifted: lone ? LIFTED : CURRENT,
      home: lone ? { x: 0, y: 0, w: 100, h: 100 } : null,
    })),
    title: (id) => id.toUpperCase(),
    choices: vi.fn((_panel: string, group: string) =>
      COMPASS_CHOICES.filter((c) => c.k === "stack" || c.k === "right").map((choice) => ({
        choice,
        label: choice.k === "stack" ? "Stack with B" : "New column right",
        plan: {
          signature: `${group}:${choice.k}`,
          boxes: [box(group, 0, 200, ["b", "a"], true)],
          moved: box(group, 0, 200, ["b", "a"], true),
        },
      })),
    ),
    render: (v) => views.push(v),
    end: (e) => ends.push(e),
    listen: (h) => {
      handlers = h;
      return off;
    },
  };
  const m = createDragMachine(deps);
  const pt = (x: number, y: number, pointerId = 1) => ({ pointerId, clientX: x, clientY: y });
  const tabEl = {} as HTMLElement;
  const press = (x = 10, y = 10) => m.press(pt(x, y), "a", tabEl);
  const lastView = () => views.at(-1) ?? null;
  const h = () => {
    if (!handlers) throw new Error("not listening");
    return handlers;
  };
  return { m, deps, views, ends, off, pt, press, lastView, h };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("drag state machine", () => {
  it("under 5 px is a click, no drag", () => {
    const t = setup();
    t.press(10, 10);
    expect(t.m.state().kind).toBe("pressed");
    t.m.move(t.pt(13, 13)); // 4.2 px
    expect(t.m.state().kind).toBe("pressed");
    t.m.release(t.pt(13, 13));
    expect(t.m.state().kind).toBe("idle");
    expect(t.deps.begin).not.toHaveBeenCalled();
    expect(t.views).toEqual([]);
    expect(t.ends).toEqual([]);
    expect(t.off).toHaveBeenCalled();
  });

  it("lone panel starts in home; release there → no change", () => {
    const t = setup();
    t.press(10, 10);
    t.m.move(t.pt(30, 40));
    expect(t.m.state().kind).toBe("home");
    const v = t.lastView();
    // nothing real moves: the outlines are the current layout, the panel's spot dashed
    expect(v?.boxes.map((b) => [b.key, b.x, b.w, b.kind])).toEqual([
      ["gA", 0, 100, "home"],
      ["gB", 100, 100, "plain"],
    ]);
    expect(v?.boxes[0]?.label).toBe("A stays here · release to keep");
    expect(v?.compass).toBeNull();
    expect(v?.ghost).toMatchObject({ title: "A" });
    vi.advanceTimersByTime(COMPASS_DELAY_MS * 2);
    expect(t.lastView()?.compass).toBeNull();
    t.m.release(t.pt(30, 40));
    expect(t.ends).toEqual([{ kind: "cancel", panelId: "a", reason: "no-choice" }]);
    expect(t.m.state().kind).toBe("idle");
  });

  it("leaving home switches to lifted geometry", () => {
    const t = setup();
    t.press(10, 10);
    t.m.move(t.pt(30, 40));
    t.m.move(t.pt(150, 50));
    expect(t.m.state()).toEqual({ kind: "aiming", group: "gB", choice: null });
    // the outlines close the gap: B now fills the dock, and it is the hovered target
    expect(t.lastView()?.boxes.map((b) => [b.key, b.x, b.w, b.kind])).toEqual([
      ["gB", 0, 200, "hover"],
    ]);
    // the compass waits for a pause on the panel
    expect(t.lastView()?.compass).toBeNull();
    vi.advanceTimersByTime(COMPASS_DELAY_MS);
    const c = t.lastView()?.compass;
    expect(c?.group).toBe("gB");
    expect(c?.buttons.map((b) => b.k)).toEqual(["stack", "right"]);
    // the compass sits on the part of B outside A's home spot (100..200): centre 150
    expect(c?.buttons[0]).toMatchObject({ x: 150, y: 50 });
    expect(t.m.state()).toEqual({ kind: "aiming", group: "gB", choice: "stack" });
    expect(c?.hot).toBe("stack");
    // hovering shows the whole result, the moved panel's box labelled
    const moved = t.lastView()?.boxes.find((b) => b.kind === "moved");
    expect(moved?.label).toContain("Stack with B");
    t.m.move(t.pt(180, 50));
    expect(t.m.state()).toEqual({ kind: "aiming", group: "gB", choice: "right" });
    t.m.release(t.pt(180, 50));
    expect(t.ends).toEqual([
      {
        kind: "apply",
        panelId: "a",
        choice: { k: "right", side: "right", scope: "panel", group: "gB" },
      },
    ]);
    expect(t.m.state().kind).toBe("idle");
  });

  it("a panel sharing its group has no home and aims at the current layout", () => {
    const t = setup({ lone: false });
    t.press(10, 10);
    t.m.move(t.pt(30, 40));
    expect(t.m.state()).toEqual({ kind: "aiming", group: "gA", choice: null });
  });

  it("release with no choice → cancel", () => {
    const t = setup();
    t.press(10, 10);
    t.m.move(t.pt(150, 50));
    // released before the compass pause: no choice yet
    t.m.release(t.pt(150, 50));
    expect(t.ends).toEqual([{ kind: "cancel", panelId: "a", reason: "no-choice" }]);
    vi.advanceTimersByTime(COMPASS_DELAY_MS * 2);
    expect(t.views.at(-1)?.compass ?? null).toBeNull();
  });

  it.each([
    ["Esc", (h: DragHandlers) => h.key({ key: "Escape" } as KeyboardEvent), "esc"],
    ["blur", (h: DragHandlers) => h.blur(), "blur"],
    [
      "pointercancel",
      (h: DragHandlers) => h.cancel({ pointerId: 1 } as PointerEvent),
      "pointercancel",
    ],
  ] as const)("%s → cancel", (_name, fire, reason) => {
    const t = setup();
    t.press(10, 10);
    t.m.move(t.pt(150, 50));
    vi.advanceTimersByTime(COMPASS_DELAY_MS);
    expect(t.m.state()).toMatchObject({ choice: "stack" });
    fire(t.h());
    expect(t.ends).toEqual([{ kind: "cancel", panelId: "a", reason }]);
    expect(t.m.state().kind).toBe("idle");
    expect(t.off).toHaveBeenCalled();
    // a late release does nothing
    t.m.release(t.pt(150, 50));
    expect(t.ends).toHaveLength(1);
  });

  it("a layout change or resize mid-drag → cancel; before the threshold it is ignored", () => {
    const t = setup();
    t.press(10, 10);
    t.h().changed(); // e.g. the pressed tab becoming active
    expect(t.m.state().kind).toBe("pressed");
    t.m.move(t.pt(150, 50));
    vi.advanceTimersByTime(COMPASS_DELAY_MS);
    t.h().changed();
    expect(t.ends).toEqual([{ kind: "cancel", panelId: "a", reason: "layout-changed" }]);
    expect(t.m.state().kind).toBe("idle");
    t.m.release(t.pt(150, 50));
    expect(t.ends).toHaveLength(1);
  });

  it("other keys and other pointers are ignored", () => {
    const t = setup();
    t.press(10, 10);
    t.m.move(t.pt(150, 50, 2));
    expect(t.m.state().kind).toBe("pressed");
    t.m.move(t.pt(150, 50));
    t.h().key({ key: "Shift" } as KeyboardEvent);
    expect(t.m.state().kind).toBe("aiming");
  });

  it("cancel before the drag starts ends quietly", () => {
    const t = setup();
    t.press(10, 10);
    t.h().blur();
    expect(t.m.state().kind).toBe("idle");
    expect(t.ends).toEqual([]);
  });

  it("choices are asked once per group per drag", () => {
    const t = setup();
    t.press(10, 10);
    t.m.move(t.pt(150, 50));
    vi.advanceTimersByTime(COMPASS_DELAY_MS);
    t.m.move(t.pt(30, 40));
    t.m.move(t.pt(150, 50));
    vi.advanceTimersByTime(COMPASS_DELAY_MS);
    expect(t.deps.choices).toHaveBeenCalledTimes(1);
  });
});

describe("drag state machine: an error inside the drag ends it cleanly", () => {
  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

  it("a throw in begin: the drag ends with a cancel, stops listening, and the next press works", () => {
    const err = quiet();
    const t = setup();
    (t.deps.begin as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new Error("boom");
    });
    t.press(10, 10);
    expect(() => t.m.move(t.pt(30, 40))).not.toThrow();
    expect(t.ends).toEqual([{ kind: "cancel", panelId: "a", reason: "error" }]);
    expect(t.off).toHaveBeenCalled();
    expect(t.m.state().kind).toBe("idle");
    expect(err).toHaveBeenCalledTimes(1);
    // later moves do nothing, and a new drag runs normally
    t.m.move(t.pt(50, 50));
    expect(t.ends).toHaveLength(1);
    t.press(10, 10);
    t.m.move(t.pt(30, 40));
    expect(t.m.state().kind).toBe("home");
    err.mockRestore();
  });

  it("a throw while aiming (render, choices) or on release ends it the same way", () => {
    const err = quiet();
    for (const where of ["render", "choices", "release"] as const) {
      const t = setup();
      t.press(10, 10);
      t.m.move(t.pt(30, 40));
      if (where === "render") {
        t.deps.render = () => {
          throw new Error("render");
        };
        expect(() => t.m.move(t.pt(150, 50))).not.toThrow();
      } else if (where === "choices") {
        (t.deps.choices as ReturnType<typeof vi.fn>).mockImplementation(() => {
          throw new Error("changed in place");
        });
        t.m.move(t.pt(150, 50));
        expect(() => vi.advanceTimersByTime(COMPASS_DELAY_MS * 2)).not.toThrow(); // the timer
      } else {
        t.m.move(t.pt(150, 50));
        vi.advanceTimersByTime(COMPASS_DELAY_MS * 2);
        t.deps.end = vi.fn((e: DragEnd) => {
          if (e.kind === "apply") throw new Error("apply");
          t.ends.push(e);
        });
        t.m.move(t.pt(190, 50)); // the right edge: New column right
        expect(() => t.m.release(t.pt(190, 50))).not.toThrow();
      }
      expect(t.m.state().kind, where).toBe("idle");
      expect(t.off, where).toHaveBeenCalled();
      expect(t.ends.at(-1), where).toEqual({ kind: "cancel", panelId: "a", reason: "error" });
    }
    err.mockRestore();
  });

  it("handlers a failed detach left behind do nothing to a later drag", () => {
    const err = quiet();
    const t = setup();
    t.press(10, 10);
    t.m.move(t.pt(30, 40));
    const stale = t.h();
    t.off.mockImplementationOnce(() => {
      throw new Error("off");
    });
    t.m.cancel("esc");
    const ended = t.ends.length;
    // the next drag
    t.press(10, 10);
    t.m.move(t.pt(30, 40));
    expect(t.m.state().kind).toBe("home");
    stale.key({ key: "Escape" } as KeyboardEvent);
    stale.blur();
    stale.cancel(t.pt(30, 40));
    stale.changed();
    stale.move(t.pt(150, 50));
    stale.up(t.pt(150, 50));
    expect(t.m.state().kind).toBe("home");
    expect(t.ends).toHaveLength(ended);
    err.mockRestore();
  });

  it("a throw while the listeners detach still ends the drag", () => {
    const err = quiet();
    const t = setup();
    t.press(10, 10);
    t.m.move(t.pt(30, 40));
    t.off.mockImplementationOnce(() => {
      throw new Error("off");
    });
    expect(() => t.m.cancel("esc")).not.toThrow();
    expect(t.m.state().kind).toBe("idle");
    expect(t.ends.at(-1)).toEqual({ kind: "cancel", panelId: "a", reason: "error" });
    err.mockRestore();
  });
});

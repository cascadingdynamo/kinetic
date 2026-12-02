/* The panel drag, ported from spikes/docking-approach-c (the owner-approved model, spec §8.3).
   A state machine with its geometry and side effects passed in, so it is tested with fake boxes:

     idle → pressed → (5 px) → home | aiming(group, choice | null) → idle

   - Nothing real moves until drop: the overlay draws outlines of the layout over a scrim.
   - A panel alone in its group keeps its spot as a neutral, dashed "home": releasing there changes
     nothing. Away from home the outlines show the lifted layout (the gap closed), which is what
     the pointer aims at.
   - The whole hovered panel is the target. After a short pause a compass marks its regions
     (centre = stack, halfway = beside, near the edge = span); the region under the pointer is the
     choice, and the overlay shows that choice's whole future layout.
   - Release applies exactly that; Esc, window blur, pointercancel or a release with no choice
     cancel, and nothing changes. */
import type { Box } from "./dockview-adapter.js";
import {
  type Button,
  buildCompass,
  type Choice,
  type ChoiceKey,
  type Compass,
  pickRegion,
  type Rect,
} from "./regions.js";

/** Pointer travel (px) that turns a press into a drag; less is a click. */
export const DRAG_THRESHOLD = 5;
/** Pause on a panel before its compass appears (ms). */
export const COMPASS_DELAY_MS = 110;
/** Where the ghost sits relative to the pointer. */
export const GHOST_OFFSET = { x: 14, y: 12 };

export type Pointer = Pick<PointerEvent, "pointerId" | "clientX" | "clientY">;

/** A choice aimed at a group (the shape layout.applyChoice takes). */
export type AimedChoice = Pick<Choice, "k" | "side" | "scope"> & { group: string };

/** A choice's measured result: every group's future box, the moved panel's flagged. */
export interface PlanLike {
  boxes: Box[];
  moved: Box;
  signature: string;
}

export interface PlannedChoice {
  choice: Choice;
  plan: PlanLike;
  /** short words for the result (interim; the visual labels are a check-in 2 item) */
  label: string;
}

export interface DragGeometry {
  /** the dock, in window coordinates (the scrim covers it) */
  dock: Rect;
  /** the layout as it is */
  current: Box[];
  /** the layout without the dragged panel (equal to `current` when it shares its group) */
  lifted: Box[];
  /** the dragged panel's own spot when it is alone in its group, else null */
  home: Rect | null;
}

export type OverlayBoxKind = "plain" | "hover" | "home" | "moved";
export interface OverlayBox extends Rect {
  /** stable per group (the moved panel's box: "moved"), so outlines animate between views */
  key: string;
  label: string;
  kind: OverlayBoxKind;
}
export interface OverlayView {
  scrim: Rect | null;
  boxes: OverlayBox[];
  /** the hovered panel's compass; `box` is the region it divides */
  compass: { group: string; box: Rect; buttons: Button[]; hot: ChoiceKey | null } | null;
  ghost: { title: string; hint: string; x: number; y: number } | null;
}

export type CancelReason =
  | "no-choice"
  | "esc"
  | "blur"
  | "pointercancel"
  | "layout-changed"
  /** something threw inside the drag (logged); it ends like any cancel, nothing half-done */
  | "error";
export type DragEnd =
  | { kind: "apply"; panelId: string; choice: AimedChoice }
  | { kind: "cancel"; panelId: string; reason: CancelReason };

export interface DragHandlers {
  move(e: Pointer): void;
  up(e: Pointer): void;
  cancel(e: Pick<PointerEvent, "pointerId">): void;
  key(e: Pick<KeyboardEvent, "key">): void;
  blur(): void;
  /** The layout or the window changed under the drag: what it measured is stale. */
  changed(): void;
}

export interface DragDeps {
  /** The drag has started (threshold crossed): mark it and measure what it aims at. */
  begin(panelId: string, tabEl: HTMLElement): DragGeometry;
  title(panelId: string): string;
  /** The useful choices for dropping `panelId` on `group` (no-ops and duplicates left out). */
  choices(panelId: string, group: string): PlannedChoice[];
  /** Draws the overlay (null hides it). */
  render(view: OverlayView | null): void;
  /** The drag is over: apply the choice, or snap the ghost back. Only called after `begin`. */
  end(e: DragEnd): void;
  /** Listens to window events for the length of the press; returns the unsubscribe. */
  listen(h: DragHandlers): () => void;
}

export type DragState =
  | { kind: "idle" }
  | { kind: "pressed" }
  | { kind: "home" }
  | { kind: "aiming"; group: string | null; choice: ChoiceKey | null };

interface Session {
  pointerId: number;
  panelId: string;
  tabEl: HTMLElement;
  x0: number;
  y0: number;
  px: number;
  py: number;
  geo: DragGeometry | null;
  /** `begin` was called (it marks the page), so the drag must end through `end` */
  begun: boolean;
  state: DragState;
  /** group whose pause timer runs or whose compass shows */
  hoverGroup: string | null;
  compass: Compass | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  planned: Map<string, PlannedChoice[]>;
  off: () => void;
}

const inside = (r: Rect, x: number, y: number) =>
  x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

const titles = (deps: Pick<DragDeps, "title">, b: Box, skip?: string) =>
  b.panels
    .filter((p) => p !== skip)
    .map((p) => deps.title(p))
    .join(" · ");

/** The overlay for a planned result: every group's future outline, the moved one labelled. */
export function planView(
  deps: Pick<DragDeps, "title">,
  panelId: string,
  plan: PlanLike,
  label: string,
  dock: Rect | null,
): OverlayView {
  return {
    scrim: dock,
    boxes: plan.boxes.map((b) => ({
      key: b.moved ? "moved" : b.group,
      x: b.x,
      y: b.y,
      w: b.w,
      h: b.h,
      kind: b.moved ? "moved" : "plain",
      label: b.moved ? `${deps.title(panelId)} · ${label}` : titles(deps, b),
    })),
    compass: null,
    ghost: null,
  };
}

export function createDragMachine(deps: DragDeps) {
  let s: Session | null = null;

  const ghost = (x: Session, hint: string): OverlayView["ghost"] => ({
    title: deps.title(x.panelId),
    hint,
    x: x.px + GHOST_OFFSET.x,
    y: x.py + GHOST_OFFSET.y,
  });

  const plannedFor = (x: Session, group: string): PlannedChoice[] => {
    let p = x.planned.get(group);
    if (!p) {
      p = deps.choices(x.panelId, group);
      x.planned.set(group, p);
    }
    return p;
  };

  function update(x: Session): void {
    const geo = x.geo;
    if (!geo) return;
    // Home: over its own spot, a lone panel implies nothing. Release = leave it where it is.
    if (geo.home && inside(geo.home, x.px, x.py)) {
      clearTimeout(x.timer);
      x.hoverGroup = null;
      x.compass = null;
      x.state = { kind: "home" };
      const title = deps.title(x.panelId);
      deps.render({
        scrim: geo.dock,
        boxes: geo.current.map((b) => {
          const home = b.panels.includes(x.panelId);
          return {
            key: b.group,
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            kind: home ? "home" : "plain",
            label: home ? `${title} stays here · release to keep` : titles(deps, b),
          };
        }),
        compass: null,
        ghost: ghost(x, "Release to keep it where it is"),
      });
      return;
    }
    const over = geo.lifted.find((b) => inside(b, x.px, x.py)) ?? null;
    const group = over?.group ?? null;
    if (group !== x.hoverGroup) {
      x.hoverGroup = group;
      x.compass = null;
      clearTimeout(x.timer);
      if (over) {
        x.timer = setTimeout(
          guard(() => {
            if (s !== x || x.hoverGroup !== over.group) return;
            const choices = plannedFor(x, over.group).map((p) => p.choice);
            x.compass = buildCompass(over, geo.home, choices);
            update(x);
          }),
          COMPASS_DELAY_MS,
        );
      }
    }
    const hot = x.compass ? pickRegion(x.compass, x.px, x.py) : null;
    const pick =
      hot && group ? (plannedFor(x, group).find((p) => p.choice.k === hot.k) ?? null) : null;
    x.state = { kind: "aiming", group, choice: pick ? pick.choice.k : null };
    const compass =
      x.compass && group
        ? {
            group,
            box: x.compass.box,
            buttons: x.compass.buttons,
            hot: pick ? pick.choice.k : null,
          }
        : null;
    const hint = !group
      ? "Move over a panel"
      : !x.compass
        ? ""
        : pick
          ? "Release to move it here · toward an edge for wider options"
          : "No change here";
    if (pick) {
      deps.render({
        ...planView(deps, x.panelId, pick.plan, pick.label, geo.dock),
        compass,
        ghost: ghost(x, hint),
      });
      return;
    }
    deps.render({
      scrim: geo.dock,
      boxes: geo.lifted.map((b) => ({
        key: b.group,
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
        kind: b.group === group ? "hover" : "plain",
        label: titles(deps, b, x.panelId),
      })),
      compass,
      ghost: ghost(x, hint),
    });
  }

  /** The session whose `end` is running, so an error inside it can still end it as a cancel. */
  let ending: Session | null = null;
  function finish(x: Session, e: DragEnd | null): void {
    clearTimeout(x.timer);
    s = null;
    // set before `off`, so a throw there (or in `end`) still lets `fail` end the drag
    ending = x;
    x.off();
    if (!x.begun || !e) {
      ending = null;
      return;
    }
    deps.end(e);
    ending = null;
  }
  /** The drag boundary: anything that throws inside the drag (a measure, a plan, the overlay,
      applying the drop) is logged and ends the drag as a cancel, so no listener, cursor, lifted
      tab or overlay is left behind and the next press starts fresh. */
  function fail(err: unknown): void {
    console.error("drag: ended after an error", err);
    const x = s ?? ending;
    ending = null;
    if (!x) return;
    clearTimeout(x.timer);
    if (s === x) {
      s = null;
      try {
        x.off();
      } catch (e) {
        console.error(e);
      }
    }
    if (!x.begun) return;
    try {
      deps.end({ kind: "cancel", panelId: x.panelId, reason: "error" });
    } catch (e) {
      console.error(e);
    }
  }
  const guard =
    <A extends unknown[]>(fn: (...a: A) => void) =>
    (...a: A): void => {
      try {
        fn(...a);
      } catch (err) {
        fail(err);
      }
    };

  const machine = {
    state(): DragState {
      return s ? s.state : { kind: "idle" };
    },

    press: guard((e: Pointer, panelId: string, tabEl: HTMLElement): void => {
      if (s) machine.cancel("pointercancel");
      const x: Session = {
        pointerId: e.pointerId,
        panelId,
        tabEl,
        x0: e.clientX,
        y0: e.clientY,
        px: e.clientX,
        py: e.clientY,
        geo: null,
        begun: false,
        state: { kind: "pressed" },
        hoverGroup: null,
        compass: null,
        timer: undefined,
        planned: new Map(),
        off: () => {},
      };
      s = x;
      // Every handler acts only for its own drag: if `off` failed partway, the ones it left
      // attached must not move, release or cancel a later drag.
      const mine = () => s === x;
      x.off = deps.listen({
        move: (ev) => {
          if (mine()) machine.move(ev);
        },
        up: (ev) => {
          if (mine()) machine.release(ev);
        },
        cancel: (ev) => {
          if (mine() && ev.pointerId === x.pointerId) machine.cancel("pointercancel");
        },
        key: (ev) => {
          if (mine() && ev.key === "Escape") machine.cancel("esc");
        },
        blur: () => {
          if (mine()) machine.cancel("blur");
        },
        changed: () => {
          // before the threshold nothing is measured yet (and a tab press may activate it)
          if (mine() && x.geo) machine.cancel("layout-changed");
        },
      });
    }),

    move: guard((e: Pointer): void => {
      const x = s;
      if (!x || e.pointerId !== x.pointerId) return;
      x.px = e.clientX;
      x.py = e.clientY;
      if (!x.geo) {
        if (Math.hypot(x.px - x.x0, x.py - x.y0) < DRAG_THRESHOLD) return; // a click, not a drag
        x.begun = true;
        x.geo = deps.begin(x.panelId, x.tabEl);
      }
      update(x);
    }),

    release: guard((e: Pointer): void => {
      const x = s;
      if (!x || e.pointerId !== x.pointerId) return;
      // a plain click: Dockview activates the tab itself
      if (!x.geo) {
        finish(x, null);
        return;
      }
      const st = x.state;
      const group = st.kind === "aiming" ? st.group : null;
      const pick =
        st.kind === "aiming" && st.choice && group
          ? plannedFor(x, group).find((p) => p.choice.k === st.choice)
          : undefined;
      if (!pick || !group) {
        finish(x, { kind: "cancel", panelId: x.panelId, reason: "no-choice" });
        return;
      }
      const c = pick.choice;
      finish(x, {
        kind: "apply",
        panelId: x.panelId,
        choice: {
          k: c.k,
          ...(c.side ? { side: c.side } : {}),
          ...(c.scope ? { scope: c.scope } : {}),
          group,
        },
      });
    }),

    cancel: guard((reason: CancelReason): void => {
      if (s) finish(s, { kind: "cancel", panelId: s.panelId, reason });
    }),
  };
  return machine;
}

export type DragMachine = ReturnType<typeof createDragMachine>;

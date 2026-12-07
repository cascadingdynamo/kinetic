/**
 * The drag overlay (design §5.5): draws the track grammar's view (drag.ts's `OverlayView`) and
 * nothing else. Bottom to top: the body scrims, the bands, the faint tracks, the hovered seam's
 * reach with its caps, the home outline, the tab wash, the slot, the neighbours' hairlines, the
 * dashed keep, the bar, the chip in the target strip and the ghost. Shapes only, no words: the
 * result reaches assistive tech through the announcement (the kit's `Announce`, outside the
 * hidden overlay) and the tab menu.
 *
 * It lives in its own React root on top of the dock and below menus, so a menu's hover preview
 * shows too. Each drawn box carries `data-rect` (its planned box) for the integration tests; the
 * ghost carries `data-at`.
 */

import {
  type CSSProperties,
  useLayoutEffect,
  useReducer,
  useRef,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { hostDocument } from "../look/kit/host-window.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { motionMs, reducedMotion } from "../look/motion.js";
import type { Rect } from "./dock-tree.js";
import type { OverlayView, Track } from "./drag.js";

/** What the overlay draws: the drag's view, or a menu's preview, which has no home outline. */
export type DrawnView = Omit<OverlayView, "home"> & {
  home: OverlayView["home"] | null;
  /** a menu's preview: the marks jump from one item's drop to the next (no slide, no grow) */
  still?: boolean;
};
type Slot = NonNullable<OverlayView["slot"]>;
type Chip = NonNullable<OverlayView["chip"]>;

/** Nothing drawn but what the caller adds. */
export const EMPTY_VIEW: DrawnView = {
  scrims: [],
  bands: [],
  tracks: [],
  reach: null,
  home: null,
  wash: null,
  slot: null,
  afters: [],
  keep: null,
  bar: null,
  chip: null,
  ghost: null,
};

/** The one place a measured box becomes a style: every mark is placed by a transform and sized. */
export const boxStyle = (r: { x: number; y: number; w?: number; h?: number }): CSSProperties => ({
  transform: `translate(${r.x}px, ${r.y}px)`,
  width: r.w,
  height: r.h,
});

const rectAttr = (r: Rect) => `${r.x},${r.y},${r.w},${r.h}`;
const cx = (...parts: (string | false)[]) => parts.filter(Boolean).join(" ");

/** Extra wait after the snap-back transition before the ghost is removed. */
const SNAP_GRACE_MS = 10;

/** Where a fresh slot starts: a sliver on its edge on the seam, so it grows out of the bar. */
export function slotStart(s: Slot): Rect {
  if (s.edge === "top") return { x: s.x, y: s.y, w: s.w, h: 0 };
  if (s.edge === "bottom") return { x: s.x, y: s.y + s.h, w: s.w, h: 0 };
  if (s.edge === "left") return { x: s.x, y: s.y, w: 0, h: s.h };
  return { x: s.x + s.w, y: s.y, w: 0, h: s.h };
}

/** Does this slot start its grow? Only a fresh slot, once per slot object: the machine reuses the
    same object, `fresh` still true, on every frame that only moves the ghost, and those must not
    restart it. Never under reduced motion (it appears at full size). */
export function growStart(seen: { current: object | null }, slot: Slot): boolean {
  return slot !== seen.current && slot.fresh && !reducedMotion();
}

/** A tab that makes room: only its class and one custom property are touched. */
export interface RoomTab {
  classList: Pick<DOMTokenList, "add" | "remove">;
  style: Pick<CSSStyleDeclaration, "setProperty" | "removeProperty">;
}
/** Shifts `tabs` right by `w` with a transform (no layout change, so nothing else moves);
    returns the undo. */
export function makeRoom(tabs: RoomTab[], w: number): () => void {
  const shift = boxStyle({ x: w, y: 0 }).transform as string;
  for (const t of tabs) {
    t.classList.add("is-making-room");
    t.style.setProperty("--k-room", shift);
  }
  return () => {
    for (const t of tabs) {
      t.classList.remove("is-making-room");
      t.style.removeProperty("--k-room");
    }
  };
}

/** A group's tab strip as the dock shows it: its box, and each tab with its box. */
export interface StripTabs {
  rect: Rect;
  tabs: { el: RoomTab; rect: Rect }[];
}
export interface OverlayDeps {
  /** the strip of `group`, read when a chip is drawn in it; null when it can't be found */
  strip(group: string): StripTabs | null;
}

function TrackMarks({ t, reach }: { t: Track; reach: boolean }) {
  return (
    <div className={reach ? "k-seam-reach" : "k-seam-track"} data-o={t.o}>
      <div
        className="k-drag-mark k-seam-line"
        data-rect={rectAttr(t.line)}
        style={boxStyle(t.line)}
      />
      {t.ticks.map((k) => (
        <div
          key={rectAttr(k)}
          className="k-drag-mark k-seam-tick"
          data-rect={rectAttr(k)}
          style={boxStyle(k)}
        />
      ))}
      {t.caps.map((k) => (
        <div
          key={rectAttr(k)}
          className="k-drag-mark k-seam-cap"
          data-rect={rectAttr(k)}
          style={boxStyle(k)}
        />
      ))}
    </div>
  );
}

/** The planned group's box. A fresh slot is drawn first as a sliver on the bar's line, then (one
    synchronous re-render later, before paint) at full size with its transition on, so it grows. */
function SlotMark({ slot, still = false }: { slot: Slot; still?: boolean }) {
  const seen = useRef<object | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const start = growStart(seen, slot);
  useLayoutEffect(() => {
    if (seen.current === slot) return;
    seen.current = slot;
    if (!start) return;
    void ref.current?.offsetWidth; // the start box is laid out before the full one replaces it
    redraw();
  }, [slot, start]);
  return (
    <div
      ref={ref}
      className={cx("k-drag-mark k-drag-slot", !start && !still && "is-live")}
      data-edge={slot.edge}
      data-rect={rectAttr(slot)}
      style={boxStyle(start ? slotStart(slot) : slot)}
    />
  );
}

/** Plays a CSS animation class again on the same element: off, a layout, on. */
export function replay(
  el: { classList: Pick<DOMTokenList, "add" | "remove">; offsetWidth: number },
  cls: string,
): void {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

/** The bar. One element for the whole drag, so it keeps its transition; a new bump (a new
    `bumps`) replays the nudge on it. */
function BarMark({
  bar,
  live,
  bump,
}: {
  bar: NonNullable<OverlayView["bar"]>;
  live: boolean;
  bump: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const played = useRef(bar.bumps);
  useLayoutEffect(() => {
    if (!bump || bar.bumps === played.current) return;
    played.current = bar.bumps;
    if (ref.current) replay(ref.current, "is-bump");
  }, [bump, bar.bumps]);
  return (
    <div
      ref={ref}
      className={cx("k-drag-mark k-drag-bar", live && "is-live", bump && "is-bump")}
      data-o={bar.o}
      data-bump={bar.bump}
      data-rect={rectAttr(bar)}
      style={boxStyle(bar)}
    />
  );
}

/** The chip in the target strip, as wide as the dragged tab; the tabs from its index on make
    room for it. Placed after the first render, once the strip has been read. */
function ChipMark({ chip, strip }: { chip: Chip; strip: OverlayDeps["strip"] }) {
  const [at, setAt] = useReducer((_: Rect | null, r: Rect | null) => r, null as Rect | null);
  useLayoutEffect(() => {
    const s = strip(chip.group);
    if (!s) {
      setAt(null);
      return;
    }
    const next = s.tabs[chip.index];
    const last = s.tabs.at(-1);
    const x = next ? next.rect.x : last ? last.rect.x + last.rect.w : s.rect.x;
    setAt({ x, y: s.rect.y, w: chip.w, h: s.rect.h });
    return makeRoom(
      s.tabs.slice(chip.index).map((t) => t.el),
      chip.w,
    );
  }, [chip, strip]);
  return (
    <div
      className={cx("k-drag-mark k-drag-chip", !at && "is-unplaced")}
      data-group={chip.group}
      data-index={chip.index}
      {...(at ? { "data-rect": rectAttr(at), style: boxStyle(at) } : {})}
    >
      {chip.title}
    </div>
  );
}

const noStrip: OverlayDeps["strip"] = () => null;

/** The overlay's markup for one view (exported for the tests, which render it on the server). */
export function DragLayer({
  view,
  returning,
  said,
  saidN = 0,
  strip = noStrip,
}: {
  view: DrawnView | null;
  returning: boolean;
  said: string;
  /** how many results have been said (a repeat of the same sentence is said again) */
  saidN?: number;
  strip?: OverlayDeps["strip"];
}) {
  const bump = !!view?.bar && view.bar.bump !== 0 && !reducedMotion();
  return (
    <>
      {view && (
        <div className="k-drag-overlay" aria-hidden="true">
          {view.scrims.map((r) => (
            <div
              key={rectAttr(r)}
              className="k-drag-mark k-drag-scrim"
              data-rect={rectAttr(r)}
              style={boxStyle(r)}
            />
          ))}
          {view.bands.map((b) => (
            <div
              key={rectAttr(b.rect)}
              className={cx("k-drag-mark k-seam-band", b.on && "is-on")}
              data-rect={rectAttr(b.rect)}
              style={boxStyle(b.rect)}
            />
          ))}
          {view.tracks.map((t) => (
            <TrackMarks key={rectAttr(t.line)} t={t} reach={false} />
          ))}
          {view.reach?.map((t) => (
            <TrackMarks key={rectAttr(t.line)} t={t} reach />
          ))}
          {view.home && (
            <div
              className={cx("k-drag-mark k-drag-home", view.home.on && "is-on")}
              data-rect={rectAttr(view.home)}
              style={boxStyle(view.home)}
            />
          )}
          {view.wash && (
            <div
              className="k-drag-mark k-drag-wash"
              data-rect={rectAttr(view.wash)}
              style={boxStyle(view.wash)}
            />
          )}
          {view.slot && <SlotMark slot={view.slot} still={!!view.still} />}
          {view.afters.map((a) => (
            <div
              key={`${a.o}${rectAttr(a)}`}
              className="k-drag-mark k-drag-after"
              data-o={a.o}
              data-rect={rectAttr(a)}
              style={boxStyle(a)}
            />
          ))}
          {view.keep && (
            <div
              className="k-drag-mark k-drag-keep"
              data-o={view.keep.o}
              data-rect={rectAttr(view.keep)}
              style={boxStyle(view.keep)}
            />
          )}
          {view.bar && (
            <BarMark bar={view.bar} live={!view.still && !view.slot?.fresh} bump={bump} />
          )}
          {view.chip && <ChipMark chip={view.chip} strip={strip} />}
          {view.ghost && (
            <div
              className={cx(
                "k-drag-mark k-drag-ghost",
                view.ghost.void && "is-void",
                returning && "is-returning",
              )}
              data-at={`${view.ghost.x},${view.ghost.y}`}
              style={boxStyle(view.ghost)}
            >
              {view.ghost.title}
            </div>
          )}
        </div>
      )}
      <Announce nth={saidN}>{said}</Announce>
    </>
  );
}

interface OverlayState {
  view: DrawnView | null;
  /** the ghost is flying back to its tab */
  returning: boolean;
  /** the last result sentence, for screen readers */
  said: string;
  /** how many sentences have been said */
  saidN: number;
}
type Sub = (cb: () => void) => () => void;

function Root({
  get,
  subscribe,
  strip,
}: {
  get: () => OverlayState;
  subscribe: Sub;
  strip: OverlayDeps["strip"];
}) {
  const { view, returning, said, saidN } = useSyncExternalStore(subscribe, get);
  return <DragLayer view={view} returning={returning} said={said} saidN={saidN} strip={strip} />;
}

export interface Overlay {
  render(view: DrawnView | null): void;
  /** Takes the chip away now, and with it the room its strip made (the tabs' transforms): a drop
      must move and measure the tabs at their own places, or the moved tab and the ghost flying
      to it would be off by the chip's width, then jump. Everything else drawn stays. */
  dropChip(): void;
  /** Flies the ghost back to `to` (its tab) and hides everything (the drag was cancelled). */
  snapBack(to: { x: number; y: number } | null): void;
  /** Says what a drop or a move did, politely, to screen readers. Nothing is shown. */
  announce(sentence: string): void;
  dispose(): void;
}

export function createOverlay(deps: OverlayDeps = { strip: noStrip }): Overlay {
  // the dock's drag layer: docking happens in the main window (ADR 0016)
  const doc = hostDocument(null);
  const host = doc.createElement("div");
  host.className = "k-drag-layer";
  doc.body.append(host);
  const root = createRoot(host);
  let state: OverlayState = { view: null, returning: false, said: "", saidN: 0 };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const set = (s: Partial<OverlayState>) => {
    state = { ...state, ...s };
    for (const cb of listeners) cb();
  };
  const subscribe: Sub = (cb) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  };
  root.render(<Root get={() => state} subscribe={subscribe} strip={deps.strip} />);
  return {
    render(view) {
      clearTimeout(timer);
      set({ view, returning: false });
    },
    dropChip() {
      const view = state.view;
      if (!view?.chip) return;
      // synchronously: the chip's layout effect gives the room back before the caller goes on
      flushSync(() => set({ view: { ...view, chip: null } }));
    },
    snapBack(to) {
      clearTimeout(timer);
      const ghost = state.view?.ghost;
      if (!ghost || !to || reducedMotion()) return set({ view: null, returning: false });
      // Read the duration first: a missing token throws here, before the ghost is marked as
      // returning, so it can never be left stuck on screen.
      const wait = motionMs("--k-dur-snap") + SNAP_GRACE_MS;
      set({ view: { ...EMPTY_VIEW, ghost: { ...ghost, ...to, void: false } }, returning: true });
      timer = setTimeout(() => set({ view: null, returning: false }), wait);
    },
    announce(sentence) {
      set({ said: sentence, saidN: state.saidN + 1 });
    },
    dispose() {
      clearTimeout(timer);
      root.unmount();
      host.remove();
    },
  };
}

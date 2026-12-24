/**
 * The Timeline panel (plan Tasks 27 and 28; look picks T1 A to T4 A, 2026-12-06): a track header
 * column and a time area under one ruler, where a press selects and a drag moves or trims
 * (`use-lanes-pointer.ts`); the keyboard twins are commands (`commands.ts`).
 *
 * - The header column has a fixed width; each track's name sits in a fixed-width label with an
 *   ellipsis (the full name in its tooltip), then three toggles in fixed slots (#55): Hide Track
 *   (Mute Track on an audio track), Solo Track and Lock Track. Hide, mute and lock are each one
 *   undoable change (`setTrackMeta`), saved in project.json; solo is this computer's view only
 *   (`ui/solo.ts`). A track the Preview doesn't draw or play (hidden, muted, or another track of
 *   its kind soloed) has a dim name. A change a lock refuses flashes that track's Lock Track
 *   toggle (`lock-cue.ts`). Toggling changes no size: nothing moves.
 * - The ruler is the kit Scrubber through the time area's window (the Viewport's view on x), so
 *   its ticks are the lanes' frames; the playhead is the same one the Preview's scrub bar moves.
 * - The time area pans and zooms with the kit Viewport on x (Ctrl+wheel or a pinch zooms around
 *   the pointer, Shift+wheel or a sideways scroll pans, the middle button drags; a wheel over
 *   the ruler does the same); the page scrolls the tracks up and down. Only what shows is drawn
 *   (`scene.ts`).
 * - A click selects what is under the pointer (`hitTest`, then `selectionAfterClick`: Shift adds,
 *   Ctrl toggles; an empty lane picks its track, below the lanes clears). The keyboard selects a
 *   focused clip with Enter or Space. A clip of a group selects its group; a second click (or
 *   Enter) on it, its group then being the whole selection, selects it alone. With more than one clip selected, the corner shows a count.
 *
 * - Add (`AddMenu.tsx`): the corner's +, A, and Shift+F10 or the Menu key with no key chosen open it
 *   under the +, for the playhead; a right-click or a double-click where no clip is opens it at the
 *   pointer, for the frame and lane under it, with an outline where a clip would go.
 *
 * Nothing moves when the selection, the playhead or a badge changes: the corner's badge slot, the
 * header's slots and the ruler's row keep their room. Only the lanes' part scrolls, with a stable
 * scrollbar gutter; the ruler's row never does, and pads that much so both stay the same width.
 */
import "../panel.css";
import "./timeline.css";
import {
  type CSSProperties,
  memo,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { silencedBy, trackShown } from "../../../shared/solo.js";
import { listText, t, userText } from "../../../shared/strings/index.js";
import type { TimeFormat } from "../../../shared/time-format.js";
import { CommandButton } from "../../commands/CommandButton.js";
import { runCommand } from "../../commands/registry.js";
import { keySchema } from "../../editing/key-schema.js";
import {
  applyBatch,
  gestureInProgress,
  onTrackLockRefused,
  subscribeGesture,
} from "../../history.js";
import {
  EyeIcon,
  EyeOffIcon,
  KeyframeIcon,
  LockIcon,
  MagnetIcon,
  PlusIcon,
  SelectionIcon,
  SoloIcon,
  SpeakerIcon,
  SpeakerOffIcon,
} from "../../look/icons.js";
import { Badge, BadgeSlot } from "../../look/kit/Badge.js";
import { Button } from "../../look/kit/Button.js";
import { EmptyState } from "../../look/kit/EmptyState.js";
import { hostWindow } from "../../look/kit/host-window.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { endHeldKeystrokes } from "../../look/kit/keystroke.js";
import { Scrubber } from "../../look/kit/Scrubber.js";
import { TimelineClip } from "../../look/kit/TimelineClip.js";
import { TimelineLane } from "../../look/kit/TimelineLane.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import { KEY_ROW_HEIGHT } from "../../look/kit/timeline-geometry.js";
import { useIsCut } from "../../look/kit/use-is-cut.js";
import { useViewport, Viewport } from "../../look/kit/Viewport.js";
import { Announce, VisuallyHidden } from "../../look/kit/VisuallyHidden.js";
import type { Point, View } from "../../look/kit/viewport-math.js";
import { pageComponents, subscribePageComponents } from "../../page-components.js";
import { getProjectSelection, setProjectSelection } from "../../selection.js";
import { useTimeFormat } from "../../settings/time-format.js";
import { setTrackSolo, useSoloTracks } from "../../solo.js";
import { useStore } from "../../store.js";
import { type ClipValue, clipValues } from "../inspector/clip-values.js";
import { isOnScreen } from "../on-screen.js";
import { useRangeBrackets } from "../play-range.js";
import { usePlayheadScrub } from "../playhead-scrub.js";
import { AddMenu } from "./AddMenu.js";
import { newClipLength } from "./add-clip.js";
import { clipLabel } from "./clip-label.js";
import { extentAt, extentOf, type HeldExtent, holdExtent, lastEndOf } from "./extent.js";
import { KeyMenu, keyByArrow } from "./key-menu.js";
import { cueLock, useLockCue } from "./lock-cue.js";
import { useMagnet } from "./magnet.js";
import { framesPx, frameUnderX, frameX, lineX } from "./model/frames.js";
import { hitTest } from "./model/hit-test.js";
import { askedOutline, type Dragged, dropPlace, refusesAll } from "./model/import-clips.js";
import { type KeyEdit, keyEditIsCurrent, resolveKeyEdit } from "./model/key-edits.js";
import { type PointerPlace, placeAt } from "./model/landing.js";
import { keyX, keyY, layoutLanes } from "./model/lanes.js";
import { groupOf } from "./model/model.js";
import { selectionAfterClick } from "./model/select.js";
import { alignRows, litRows, type ValuesOf, valueNameAt } from "./model/value-rows.js";
import {
  type DrawnClip,
  type DrawnLane,
  matesOf,
  playheadKeyFrame,
  TIMELINE_DIMS,
  timelineScene,
} from "./scene.js";
import { setTrackFlag } from "./track-toggles.js";
import { EDGE_PX, KEY_PX, useLanesPointer } from "./use-lanes-pointer.js";
import { useTimelineModel } from "./use-model.js";
import { setTimelineViewport, timelineViewport } from "./viewport-handle.js";
import { useWave } from "./waveform/use-wave.js";

/** The zoom's limits, in pixels a frame: out to the whole length (fit; before the box is measured,
    a whole hour of 60 fps in 2000 px), in to 64 px a frame. */
const MIN_PPF = 2000 / (60 * 60 * 60);
const MAX_PPF = 64;

export function TimelinePanel() {
  const project = useStore((s) => s.project);
  // each opened project gets a fresh body: Fit, and the extent of that project (`extent.ts`)
  const opens = useStore((s) => s.opens);
  if (!project)
    return (
      <div className="k-panel" data-panel-body="timeline">
        <EmptyState title={t("timeline.empty.title")} />
      </div>
    );
  return <TimelineBody key={opens} />;
}

const NO_ROWS: ReadonlySet<number> = new Set();

const keyAnnouncement = (name: string, frame: number) =>
  t("timeline.key.selected", { name, frame });

function TimelineBody() {
  const doc = useStore((s) => s.project?.load.project);
  // the project length can be 0 (no clips while it matches its final clip): the ruler needs one
  const length = useStore((s) => s.project?.length ?? 1);
  const frames = Math.max(length, 1);
  const fps = useStore((s) => s.project?.fps ?? 30);
  const selection = useStore((s) => s.selection);
  const format = useTimeFormat();

  const saved = useTimelineModel(doc);
  const components = useSyncExternalStore(subscribePageComponents, pageComponents);
  const schema = useMemo(() => keySchema(components), [components]);
  const selectedKeys = useMemo(() => new Set(selection.keyframes), [selection.keyframes]);
  // Expansion is a view choice. Selecting a different clip should never move a lane.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  // the Inspector's values name the rows and order them
  const valuesOf = useCallback<ValuesOf>((clip) => clipValues(clip, components), [components]);
  const { model, rows } = useMemo(
    () => alignRows(saved, expanded, valuesOf),
    [saved, expanded, valuesOf],
  );
  const layout = useMemo(() => layoutLanes(model, TIMELINE_DIMS, expanded), [model, expanded]);
  const lit = useMemo(
    () => litRows(model, expanded, selectedKeys),
    [model, expanded, selectedKeys],
  );
  const keyed = selection.clips.filter((id) => model.clips.get(id)?.rows.length);
  const showing = keyed.length > 0 && keyed.every((id) => expanded.has(id));
  const toggleRows = () => {
    const next = new Set(expanded);
    for (const id of keyed) {
      if (showing) next.delete(id);
      else next.add(id);
    }
    setExpanded(next);
  };
  const selected = useMemo(() => new Set(selection.clips), [selection.clips]);

  // The lanes' extent: the project's end and a tail of room after it, held still while a gesture
  // lasts (a drag's preview changes the length when it fits the final clip), grown when the
  // project needs more room, and shrunk only by Zoom to Fit (`refit`) or a fresh panel
  // (`extent.ts`).
  const gesturing = useSyncExternalStore(subscribeGesture, gestureInProgress);
  const lastEnd = useMemo(() => lastEndOf(model), [model]);
  const [refit, setRefit] = useState(0);
  const held = useRef<HeldExtent | null>(null);
  held.current = holdExtent(
    held.current,
    extentOf({ length, lastEnd, fps }),
    gesturing,
    refit,
    fps,
  );
  const { grew } = held.current;
  const extent = extentAt(held.current, fps);

  // The time area's zoom and pan: this panel's own, while it is mounted. Kept in time and not in
  // frames, so that a new frame rate moves nothing on the screen.
  const [pxPerSecond, setPxPerSecond] = useState<number | "fit">("fit");
  const [middle, setMiddle] = useState<number | null>(null); // the second at the box's centre
  // zooming out stops at the whole length (fit); MIN_PPF only until the box is measured
  const [floor, setFloor] = useState(MIN_PPF);
  const vp = useViewport({
    axis: "x",
    min: floor,
    max: MAX_PPF,
    content: { w: extent, h: 1 },
    unit: fps,
    scale: pxPerSecond === "fit" ? "fit" : pxPerSecond / fps,
    onScale: (s) => setPxPerSecond(s === "fit" ? s : s * fps),
    center: middle === null ? null : { x: middle * fps, y: 0 },
    onCenter: (c) => setMiddle(c && c.x / fps),
  });
  useLayoutEffect(() => {
    if (vp.fitScale > 0 && Number.isFinite(vp.fitScale)) setFloor(Math.min(vp.fitScale, MAX_PPF));
  }, [vp.fitScale]);
  // Zoom to Fit also fits the extent to the project again: the one way it shrinks while shown
  const fit = vp.fit;
  const fitAll = useCallback(() => {
    setRefit((n) => n + 1);
    fit();
  }, [fit]);
  // a swipe or a wheel over the ruler moves the lanes, as over them
  const ruler = useRef<HTMLDivElement>(null);
  const { onWheel } = vp;
  useLayoutEffect(() => {
    const el = ruler.current;
    el?.addEventListener("wheel", onWheel, { passive: false });
    return () => el?.removeEventListener("wheel", onWheel);
  }, [onWheel]);
  // The part of the lanes the page shows (their width is the Viewport's box).
  const body = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState({ h: 0, top: 0 });
  useLayoutEffect(() => {
    const scroller = body.current;
    if (!scroller) return;
    const measure = () =>
      setShown((was) =>
        was.h === scroller.clientHeight && was.top === scroller.scrollTop
          ? was
          : { h: scroller.clientHeight, top: scroller.scrollTop },
      );
    measure();
    // its own window's observer and frames: the Timeline may be in a pop-out (ADR 0016)
    const win = hostWindow(scroller);
    const ro = new win.ResizeObserver(measure);
    ro.observe(scroller);
    // one measure an animation frame, however many scroll events come in it
    let queued = 0;
    const onScroll = () => {
      if (queued) return;
      queued = win.requestAnimationFrame(() => {
        queued = 0;
        measure();
      });
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      ro.disconnect();
      win.cancelAnimationFrame(queued);
      scroller.removeEventListener("scroll", onScroll);
    };
  }, []);

  const view: View = useMemo(() => ({ scale: vp.scale, offset: vp.offset }), [vp.scale, vp.offset]);
  // The extent grew (a gesture's end, a key's edit, an undo, an agent's edit, an outside save): at
  // Fit every lane would shrink, so the view keeps its scale and place instead (zoomed in by as
  // much; Zoom to Fit gives the whole again). Before paint: the rescaled view is never drawn.
  // Frame 0 sits at the box's left edge at Fit and zoomed in alike (the kit's Fit on axis x), so
  // nothing moves. With no clips there was nothing to hold still: the first one is fitted whole.
  const nowShown = {
    view,
    size: vp.size,
    fps,
    fitted: pxPerSecond === "fit",
    clips: model.clips.size,
  };
  const shownView = useRef(nowShown);
  useLayoutEffect(() => {
    const was = shownView.current;
    if (grew === 0 || was.clips === 0 || !was.fitted || !(was.view.scale > 0)) return;
    if (was.size.w === 0) return; // a hidden tab: its scale is a placeholder, so Fit stays
    setPxPerSecond(was.view.scale * was.fps);
    setMiddle((was.size.w / 2 - was.view.offset.x) / was.view.scale / was.fps);
  }, [grew]);
  useLayoutEffect(() => {
    shownView.current = nowShown;
  });
  // not the playhead: playing redraws only the ruler, the line and the clips it meets
  const scene = useMemo(
    () =>
      timelineScene({
        model,
        layout,
        view,
        width: vp.size.w,
        scrollTop: shown.top,
        viewHeight: shown.h,
        selected,
        selectedKeys,
        schema,
      }),
    [model, layout, view, vp.size.w, shown, selected, selectedKeys, schema],
  );
  // one function for every clip and every render, so a memoised clip stays as it was
  const modelRef = useRef(model);
  modelRef.current = model;
  // the clip the pointer is on: its group's other clips are ringed (owner pick B), hover only
  const [pointed, setPointed] = useState<string | null>(null);
  const mates = useMemo(() => matesOf(scene.clips, pointed), [scene.clips, pointed]);
  const onClipKey = useCallback((id: string, keys: { shift: boolean; ctrl: boolean }) => {
    const m = modelRef.current.clips.get(id);
    const track = m ? modelRef.current.tracks[m.track]?.id : undefined;
    if (!m || !track) return;
    setProjectSelection(
      selectionAfterClick(
        getProjectSelection(),
        { kind: "clip", clip: id, track, frame: m.from },
        keys,
        (c) => groupOf(modelRef.current, c),
      ),
    );
  }, []);

  // Selection can include keys past a trim. Only the keyboard traversal is
  // limited to drawn frames. Moving the selection includes those hidden peers.
  const [menu, setMenu] = useState<{
    edit: KeyEdit;
    at: Point;
    doc: unknown;
    selection: typeof selection;
    interpolation: ReturnType<typeof schema>;
  } | null>(null);
  const openMenu = useCallback(
    (id: string, point?: Point) => {
      const bounds = body.current?.querySelector(".k-tl-lanes")?.getBoundingClientRect();
      if (!bounds || doc !== useStore.getState().project?.load.project || gestureInProgress())
        return;
      const before = getProjectSelection();
      const edit = resolveKeyEdit(model, doc, id, before.keyframes);
      if (!edit) return;
      const { clip, path, key } = edit.pressed;
      const box = model.clips.get(clip);
      const lane = box && layout.lanes[box.track];
      if (!box || !lane) return;
      if (!before.keyframes.includes(id))
        setProjectSelection({ clips: [...groupOf(model, clip)], keyframes: [id] });
      const at = point ?? {
        x:
          bounds.left +
          frameX(view, box.from) +
          keyX(
            (key.frame - box.from) * view.scale,
            (box.end - box.from) * view.scale,
            TIMELINE_DIMS,
          ),
        y:
          bounds.top +
          keyY(
            lane,
            TIMELINE_DIMS,
            expanded.has(clip) ? box.keys.find((k) => k.id === id)?.row : undefined,
          ),
      };
      setMenu({
        edit,
        at,
        doc,
        selection: getProjectSelection(),
        interpolation: schema(box.source, path),
      });
    },
    [doc, model, layout, view, expanded, schema],
  );
  // the Add menu: at the + for the playhead, or where the pointer asked
  const plus = useRef<HTMLSpanElement>(null);
  const [add, setAdd] = useState<{ at: Point; above?: boolean; place?: PointerPlace } | null>(null);
  const closeAdd = useCallback(() => setAdd(null), []);
  const openAdd = useCallback(() => {
    const el = plus.current;
    if (!el || gestureInProgress()) return;
    // a held A's repeats type nothing into the filter, a held Enter's on the + add nothing
    endHeldKeystrokes();
    // on the side with more room, so it never covers the + (the Timeline is often at the bottom)
    const r = el.getBoundingClientRect();
    const above = r.top > hostWindow(el).innerHeight - r.bottom;
    setAdd({ at: { x: r.left, y: above ? r.top : r.bottom }, above });
  }, []);
  // the last drawn lanes, for a reveal a frame after the change
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const nowRef = useRef({ model, view, width: 0 });
  nowRef.current = { model, view, width: vp.size.w };
  const { panBy } = vp;
  /** Pans until frame `from` is in the middle, unless enough of what goes up to frame `to` shows
      already: all of it, or as much as an edge to take hold of. */
  const panTo = useCallback(
    (from: number, to: number) => {
      const { view, width } = nowRef.current; // no width: a hidden tab
      const [x, end] = [frameX(view, from), frameX(view, to)];
      const seen = Math.min(end, width) - Math.max(x, 0);
      if (width > 0 && seen < Math.min(EDGE_PX, end - x)) panBy(width / 2 - x, 0);
    },
    [panBy],
  );
  const focusClip = useCallback((id: string) => {
    // the clip's button: its box can't take the focus
    const el = body.current?.querySelector<HTMLElement>(`[data-clip="${CSS.escape(id)}"] button`);
    el?.focus({ preventScroll: true });
    return !!el;
  }, []);
  const reveal = useCallback(
    (track: string, clip?: string, focus = true) => {
      let tries = 6;
      // from the next frame on: the menu it was run from has given the focus back by then, and a
      // lane scrolled into view draws its clips a frame or two later
      const step = () => {
        const scroller = body.current;
        if (!scroller) return;
        const lane = layoutRef.current.lanes.find((l) => l.track === track);
        if (lane) {
          const below = lane.y + lane.height - scroller.clientHeight;
          if (lane.y < scroller.scrollTop) scroller.scrollTop = lane.y;
          else if (below > scroller.scrollTop) scroller.scrollTop = below;
        }
        const box = clip === undefined ? undefined : nowRef.current.model.clips.get(clip);
        if (box) panTo(box.from, box.end);
        const done = lane && (clip === undefined || (focus ? focusClip(clip) : box));
        if (!done && --tries > 0) hostWindow(scroller).requestAnimationFrame(step);
      };
      hostWindow(body.current).requestAnimationFrame(step);
    },
    [focusClip, panTo],
  );
  /** Files dragged over the lanes from outside: where they would go. */
  const [drag, setDrag] = useState<{ place: PointerPlace; what: Dragged } | null>(null);
  const dragFiles = useCallback(
    (at: Point | null, what: Dragged) => {
      const scroller = body.current;
      const lanes = scroller?.querySelector(".k-tl-lanes")?.getBoundingClientRect();
      // a Preview in full screen covers it, and it keeps its boxes
      const place =
        at &&
        scroller &&
        lanes &&
        isOnScreen("timeline") &&
        what.pictures + what.sounds + what.unknown > 0
          ? dropPlace(at, lanes, scroller.getBoundingClientRect(), layout, view, fps)
          : null;
      if (!place) {
        setDrag(null);
        return null;
      }
      const lane = model.tracks.find((x) => x.id === place.track);
      setDrag((d) =>
        d?.place.track === place.track &&
        d.place.frame === place.frame &&
        d.place.fps === place.fps &&
        JSON.stringify(d.what) === JSON.stringify(what)
          ? d
          : { place, what },
      );
      return lane && refusesAll(lane, what) ? "refused" : place;
    },
    [layout, model, view, fps],
  );
  useLayoutEffect(
    () =>
      setTimelineViewport({
        zoomBy: vp.zoomBy,
        stepBy: vp.stepBy,
        fit: fitAll,
        keyMenu: () => {
          const id = getProjectSelection().keyframes.at(-1);
          if (id) openMenu(id);
        },
        addMenu: openAdd,
        reveal,
        focusClip,
        dragFiles,
      }),
    [vp.zoomBy, vp.stepBy, fitAll, openMenu, openAdd, reveal, focusClip, dragFiles],
  );
  // Both the saved document and its worker component table may arrive
  // again after a nudge. Keep the user's draft and menu focus if the values
  // it edits, occupied frames and interpolation are unchanged.
  useLayoutEffect(() => {
    if (!menu) return;
    const { clip, path } = menu.edit.pressed;
    const box = model.clips.get(clip);
    if (
      gesturing ||
      selection !== menu.selection ||
      !box ||
      schema(box.source, path) !== menu.interpolation ||
      (doc !== menu.doc && !keyEditIsCurrent(menu.edit, model, doc))
    )
      setMenu(null);
  }, [menu, doc, selection, model, schema, gesturing]);
  const [announcement, announce] = useState<ReturnType<typeof keyAnnouncement> | null>(null);
  /** The menu a key asks for: a chosen key's (the focused clip's first), else Add. */
  const menuByKey = (at: Element) => {
    const id = at.closest<HTMLElement>("[data-clip]")?.dataset.clip;
    const own = id ? model.clips.get(id)?.keys : undefined;
    const chosen = getProjectSelection().keyframes;
    const key = chosen.findLast((k) => own?.some((mark) => mark.id === k)) ?? chosen.at(-1);
    if (key) openMenu(key);
    else openAdd();
  };
  const clipKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.altKey || event.metaKey || gesturing) return;
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) menuByKey(event.target as Element);
      return;
    }
    const id = (event.target as Element).closest<HTMLElement>("[data-clip]")?.dataset.clip;
    const box = id ? model.clips.get(id) : undefined;
    if (!box?.keys.length) return;
    const before = getProjectSelection();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const mark = keyByArrow(box.keys, before.keyframes, event.key === "ArrowDown" ? 1 : -1);
      const path = mark && box.rows[mark.row];
      const track = model.tracks[box.track];
      if (!mark || !path || !track) return;
      setProjectSelection(
        selectionAfterClick(
          before,
          { kind: "keyframe", key: mark.id, clip: box.id, path, track: track.id },
          { shift: event.shiftKey, ctrl: false },
          (c) => groupOf(model, c),
        ),
      );
      panTo(mark.frame, mark.frame);
      announce(keyAnnouncement(valueNameAt(valuesOf(box.source), path), mark.frame));
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  /** A right-click opens the menu of what is under it, a double-click only Add: a key's own menu
      on a key, Add where nothing is, none on a clip. */
  const pointerMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    const lanes = (event.target as Element).closest(".k-tl-lanes");
    if (!lanes) return;
    const right = event.type === "contextmenu";
    // Chromium's own answer to Shift+F10 or the Menu key: no pointer asked
    if (right && (event.nativeEvent as PointerEvent).pointerType === "") {
      event.preventDefault();
      event.stopPropagation();
      if (!menu && !add) menuByKey(event.target as Element);
      return;
    }
    const rect = lanes.getBoundingClientRect();
    const p = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const hit = hitTest(model, layout, TIMELINE_DIMS, view, p, {
      edgePx: EDGE_PX,
      keyPx: KEY_PX,
      selectedKeys,
    });
    const at = { x: event.clientX, y: event.clientY };
    if (hit.kind === "keyframe" && right) openMenu(hit.key, at);
    else if ((hit.kind === "lane" || hit.kind === "none") && !gestureInProgress())
      setAdd({
        at,
        place: {
          track: hit.kind === "lane" ? hit.track : null,
          frame: frameUnderX(view, p.x),
          fps,
        },
      });
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  // a press selects; a press that moves drags (a move or a trim), written once at release
  const lanesPointer = useLanesPointer({ doc, model, layout, view, frames, fps });
  // the Add menu at the pointer, or files dragged over the lanes, show where a clip would go, or
  // the lane that can't take one
  const asked = drag?.place ?? add?.place;
  const askedLane = model.tracks.find((x) => x.id === asked?.track);
  const askedShow = useMemo(() => {
    if (!asked) return null;
    const length = newClipLength(fps);
    const o = askedOutline({
      model,
      layout,
      place: placeAt(asked, fps),
      what: drag?.what,
      length,
    });
    if ("refused" in o) return { ghost: null, snapX: null, refused: o.refused };
    const ghost = { x: frameX(view, o.from), w: framesPx(view, o.length), y: o.y };
    return { ghost, snapX: null, refused: null };
  }, [asked, drag, model, layout, view, fps]);
  const show = askedShow ?? lanesPointer.show;

  // a change a lock refuses, from anywhere (a key, the Inspector, an extension): its lock flashes
  useLayoutEffect(() => onTrackLockRefused(cueLock), []);
  const solo = useSoloTracks();
  // per track: whether the Preview draws or plays it, and the soloed tracks that keep it out
  const soloRead = useMemo(() => {
    const all = model.tracks.map((t) => ({ id: t.id, name: t.name, kind: t.kind, hidden: t.off }));
    return new Map(
      all.map((t) => [t.id, { shown: trackShown(t, all, solo), by: silencedBy(t, all, solo) }]),
    );
  }, [model, solo]);

  const count = selection.clips.length;
  const magnet = useMagnet();
  const empty = model.tracks.length === 0;
  return (
    <div className="k-panel k-tl" data-panel-body="timeline">
      <div className="k-tl-top">
        <div className="k-tl-corner">
          <span ref={plus} className="k-tl-plus">
            <CommandButton
              id="timeline.addMenu"
              label={t("timeline.add")}
              icon={<PlusIcon />}
              size="row"
              aria-haspopup="menu"
              aria-expanded={add !== null && !add.place}
              onClick={() => (add ? closeAdd() : openAdd())}
            />
          </span>
          {/* the magnet's state stays in view (a lasting state); N is its key */}
          <CommandButton id="timeline.magnet" icon={<MagnetIcon />} pressed={magnet} size="sm" />
          <IconButton
            size="row"
            icon={<KeyframeIcon shape="linear" mark={showing ? "on-key" : "off"} />}
            label={t("timeline.keyRows")}
            pressed={showing}
            {...(keyed.length === 0 ? { disabledReason: t("timeline.keyRows.disabled") } : {})}
            onPointerDown={keepFocus}
            onClick={toggleRows}
          />
          {/* the count, said when it changes (the badge is a picture) */}
          <Announce>{count > 1 ? t("timeline.selected", { count }) : ""}</Announce>
          <BadgeSlot>
            {count > 1 && (
              <Tooltip title={t("timeline.selected", { count })}>
                <Badge tone="dim" icon={<SelectionIcon />} count={count} name="selected" />
              </Tooltip>
            )}
          </BadgeSlot>
        </div>
        <span className="k-tl-divider" aria-hidden="true" />
        <div ref={ruler}>
          <Ruler frames={frames} fps={fps} scale={vp.scale} offset={vp.offset.x} />
        </div>
      </div>
      <Announce>{announcement ?? ""}</Announce>
      {add && (
        <AddMenu
          at={add.at}
          above={add.above ?? false}
          lane={askedLane}
          {...(add.place ? { place: add.place } : { opener: plus.current })}
          onClose={closeAdd}
        />
      )}
      {menu && (
        <KeyMenu
          at={menu.at}
          edit={menu.edit}
          discrete={menu.interpolation === "discrete"}
          onClose={() => setMenu(null)}
          commit={(calls) => {
            if (
              calls.length &&
              doc === useStore.getState().project?.load.project &&
              menu.selection === getProjectSelection() &&
              components === pageComponents() &&
              !gestureInProgress()
            )
              void applyBatch(calls, { by: "you" });
          }}
        />
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: delegates only the focused clip buttons and the lanes' shared hit targets */}
      <div
        className="k-tl-body"
        ref={body}
        onContextMenu={pointerMenu}
        onDoubleClick={pointerMenu}
        onKeyDown={clipKey}
      >
        <div className="k-tl-rows" style={{ "--k-tl-height": scene.height } as CSSProperties}>
          <div className="k-tl-heads">
            {scene.lanes.map((l) => (
              <TrackHead
                key={l.id}
                lane={l}
                soloed={solo.includes(l.id)}
                shown={soloRead.get(l.id)?.shown ?? true}
                silenced={silencedWords(l.kind, soloRead.get(l.id)?.by ?? [])}
              />
            ))}
            {scene.lanes.map((l) => {
              const names = rows.get(l.index);
              return (
                names && (
                  <RowNames
                    key={l.id}
                    y={l.y}
                    names={names}
                    lit={lit.get(l.index) ?? NO_ROWS}
                    shown={soloRead.get(l.id)?.shown ?? true}
                  />
                )
              );
            })}
          </div>
          <span className="k-tl-divider" aria-hidden="true" />
          <Viewport
            view={vp}
            className="k-tl-lanes"
            placed
            focusable="transfer"
            label={t("timeline.clips")}
            onPress={lanesPointer.onPress}
          >
            {scene.lanes.map((l) => (
              <TimelineLane key={l.id} y={l.y} refused={show.refused === l.id} />
            ))}
            {!empty && <EndLine view={view} frames={length} />}
            {scene.clips.map((c) => (
              <Clip
                key={c.id}
                clip={c}
                rowNames={rows.get(model.clips.get(c.id)?.track ?? -1)}
                fps={fps}
                format={format}
                onSelect={onClipKey}
                mate={mates.has(c.id)}
                onHover={setPointed}
              />
            ))}
            <PlayheadLine view={view} />
            {/* T3 A: an outline where the pointer asked, if it landed elsewhere; the snap line */}
            {show.ghost && (
              <span
                className="k-tl-ghost"
                aria-hidden="true"
                style={
                  {
                    "--k-tl-x": show.ghost.x,
                    "--k-tl-w": show.ghost.w,
                    "--k-tl-y": show.ghost.y,
                  } as CSSProperties
                }
              />
            )}
            {show.snapX !== null && (
              <span
                className="k-tl-snap"
                aria-hidden="true"
                style={{ "--k-tl-x": show.snapX } as CSSProperties}
              />
            )}
          </Viewport>
        </div>
        {model.clips.size === 0 && model.unread === 0 && <NoClips />}
      </div>
    </div>
  );
}

/** The empty state, over the lanes and not after them, so it adds no scroll and nothing moves when
    it goes. Only its button takes the pointer: empty tracks' lanes stay clickable under it. */
function NoClips() {
  const root = useRef<HTMLDivElement>(null);
  // pressed from the keyboard, the button leaves with the first clip: the clip takes the focus,
  // unless something has it by then (the Inspector's Text field, when it is there to take it)
  useLayoutEffect(() => {
    const el = root.current;
    return () => {
      if (!el?.contains(el.ownerDocument.activeElement)) return;
      const { ownerDocument: doc } = el;
      hostWindow(el).requestAnimationFrame(() => {
        if (doc.activeElement !== doc.body) return;
        const clip = getProjectSelection().clips.at(-1);
        if (clip) timelineViewport()?.focusClip?.(clip);
      });
    };
  }, []);
  return (
    <div className="k-tl-empty" ref={root}>
      <EmptyState
        title={t("timeline.noClips")}
        actions={
          <span className="k-tl-empty-add">
            <Button onMouseDown={keepFocus} onClick={() => void runCommand("clip.addText")}>
              {t("command.clip.addText")}
            </Button>
            <Button onMouseDown={keepFocus} onClick={() => void runCommand("file.import")}>
              {t("command.file.import")}
            </Button>
          </span>
        }
      />
    </div>
  );
}

/** The ruler: the kit Scrubber through the lanes' window, the one part that follows the playhead
    with the line and the diamonds it is on. */
function Ruler(p: { frames: number; fps: number; scale: number; offset: number }) {
  const playhead = useStore((s) => s.playback.frame);
  const format = useTimeFormat();
  const scrub = usePlayheadScrub(p.fps, format);
  // the play range's brackets (Task 38), while one is set
  const range = useRangeBrackets(scrub);
  const shown = useMemo(() => ({ scale: p.scale, offset: p.offset }), [p.scale, p.offset]);
  return (
    <Scrubber
      frames={p.frames}
      value={playhead}
      fps={p.fps}
      format={format}
      ticks="auto"
      label={t("timeline.playhead")}
      window={shown}
      {...scrub}
      {...range}
    />
  );
}

/** The playhead's line through the lanes: seen whole at the lanes' left edge (`lineX`, #301). */
function PlayheadLine({ view }: { view: View }) {
  // the line's width is the stylesheet's (a token): read once it is drawn
  const [width, setWidth] = useState(0);
  const measure = useCallback((el: HTMLSpanElement | null) => {
    if (el) setWidth(el.getBoundingClientRect().width);
  }, []);
  const x = useStore((s) => lineX(frameX(view, s.playback.frame), width));
  return (
    <span
      ref={measure}
      className="k-tl-playhead"
      data-playhead=""
      aria-hidden="true"
      style={{ "--k-tl-x": x } as CSSProperties}
    />
  );
}

/** A faint line where the project ends, so the room after the last clip reads as room (#301). */
function EndLine({ view, frames }: { view: View; frames: number }) {
  return (
    <span
      className="k-tl-end"
      data-project-end={frames}
      aria-hidden="true"
      style={{ "--k-tl-x": frameX(view, frames) } as CSSProperties}
    />
  );
}

/**
 * A drawn clip. One with keys follows the playhead only for whether it is on one of them (the
 * store gives the same answer, so nothing draws, while the playhead is between its keys).
 */
const Clip = memo(function Clip({
  clip: c,
  rowNames,
  fps,
  format,
  onSelect,
  mate,
  onHover,
}: {
  clip: DrawnClip;
  /** Its track's row names, while any of the track's clips is open. */
  rowNames: readonly ClipValue["name"][] | undefined;
  fps: number;
  format: TimeFormat;
  onSelect: (id: string, keys: { shift: boolean; ctrl: boolean }) => void;
  mate: boolean;
  onHover: (id: string | null) => void;
}) {
  const now = useStore((s) => playheadKeyFrame(c, s.playback.frame));
  // an audio clip's waveform (Task 39); none for a visual clip
  const wave = useWave(c.sound, c.w, fps);
  return (
    <TimelineClip
      id={c.id}
      name={userText(c.name)}
      label={clipLabel(
        {
          name: c.name,
          track: c.track,
          from: c.from,
          end: c.end,
          enabled: c.enabled,
          locked: c.locked,
          label: c.label,
          grouped: c.grouped,
        },
        fps,
        format,
      )}
      x={c.x}
      w={c.w}
      y={c.top}
      nameX={c.nameX}
      selected={c.selected}
      enabled={c.enabled}
      tint={c.label}
      grouped={c.grouped}
      mate={mate}
      wave={wave}
      onHover={onHover}
      keys={c.keys}
      keyRows={c.keyRows}
      keyRowNames={rowNames}
      now={now}
      onSelect={onSelect}
    />
  );
});

const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

/** What a header says while other tracks' solo keeps its track out of the Preview: "" when
    nothing does. A string, so the memoized header redraws only when the words change. */
function silencedWords(kind: string, by: readonly string[]): string {
  if (by.length === 0) return "";
  const v = { count: by.length, names: listText(by.map(userText)) };
  return kind === "audio"
    ? t("timeline.track.silenced.audio", v)
    : t("timeline.track.silenced.visual", v);
}

/**
 * The names of a track's value rows (#685), in the header beside the marks, so they stay in view
 * whatever the lanes show. A chosen key's row is lit. A picture for a screen reader: each open
 * clip's description already says the values it animates.
 */
const RowNames = memo(function RowNames({
  y,
  names,
  lit,
  shown,
}: {
  /** The track's top. */
  y: number;
  names: readonly ClipValue["name"][];
  lit: ReadonlySet<number>;
  shown: boolean;
}) {
  return (
    <div
      className="k-tl-rownames"
      aria-hidden="true"
      data-shown={shown ? undefined : "off"}
      style={{ "--k-tl-y": y, "--k-tl-row-h": KEY_ROW_HEIGHT } as CSSProperties}
    >
      {names.map((name, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two rows can share a name; the place is the row
        <RowName key={i} name={name} lit={lit.has(i)} />
      ))}
    </div>
  );
});

function RowName({ name, lit }: { name: ClipValue["name"]; lit: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const cut = useIsCut(ref, [name]);
  return (
    <span className="k-tl-rowname" data-lit={lit || undefined}>
      <Tooltip title={name} disabled={!cut} describe={false} shrink>
        {/* a right-to-left name starts, and is cut, at its own sides */}
        <span ref={ref} className="k-tl-rowname-text" dir="auto">
          {name}
        </span>
      </Tooltip>
    </span>
  );
}

/**
 * A track's header: its name, then its three toggles, each in its fixed slot: Hide Track (Mute
 * Track on an audio track), Solo Track, Lock Track. A press takes no focus (Space after a click
 * still plays); Tab reaches each, and Enter or Space toggles it. The header is a group named for
 * its track, so a screen reader says which track a toggle is on, and each toggle's state is its
 * pressed state. A cue (a lock refused a change) outlines the lock toggle once.
 *
 * The Hide (Mute) toggle's picture is the track's own flag only: a plain eye (speaker), struck
 * through only while the track is hidden (muted, pressed). Another track's solo never changes it
 * (as in a DAW, solo leaves the other tracks' mute buttons alone): a struck eye there would invite
 * a click that hides the track in the export too. Solo's effect shows in the dim name, in the
 * group's description (`silenced`: which soloed tracks keep it out) and in the status bar's solo
 * badge, so it is never told by the name's colour alone.
 */
const TrackHead = memo(function TrackHead({
  lane,
  soloed,
  shown,
  silenced,
}: {
  lane: DrawnLane;
  soloed: boolean;
  shown: boolean;
  /** What the header says while other tracks' solo keeps this one out of the Preview, or "". */
  silenced: string;
}) {
  const cue = useLockCue(lane.id);
  const describedBy = useId();
  const audio = lane.kind === "audio";
  const [Plain, Struck] = audio ? [SpeakerIcon, SpeakerOffIcon] : [EyeIcon, EyeOffIcon];
  const FlagIcon = lane.off ? Struck : Plain;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of toggles named for its track, no form
    <div
      className="k-tl-head"
      role="group"
      aria-label={userText(lane.name)}
      aria-describedby={silenced !== "" ? describedBy : undefined}
      data-track={lane.id}
      data-focus-scope={`track:${lane.id}`}
      data-shown={shown ? undefined : "off"}
      style={{ "--k-tl-y": lane.y } as CSSProperties}
    >
      <Tooltip title={userText(lane.name)}>
        <span className="k-tl-name">{lane.name}</span>
      </Tooltip>
      {silenced !== "" && (
        <VisuallyHidden id={describedBy} describes>
          {silenced}
        </VisuallyHidden>
      )}
      <span className="k-tl-slot">
        <IconButton
          size="sm"
          icon={<FlagIcon />}
          data-icon={lane.off ? "off" : "on"}
          label={audio ? t("timeline.track.mute") : t("timeline.track.hide")}
          pressed={lane.off}
          data-toggle={audio ? "mute" : "hide"}
          onMouseDown={keepFocus}
          onClick={() => void setTrackFlag(lane.id, audio ? "muted" : "hidden", !lane.off)}
        />
      </span>
      <span className="k-tl-slot">
        <IconButton
          size="sm"
          icon={<SoloIcon />}
          label={t("timeline.track.solo")}
          pressed={soloed}
          data-toggle="solo"
          onMouseDown={keepFocus}
          onClick={() => void setTrackSolo(lane.id, !soloed)}
        />
      </span>
      <span className="k-tl-slot">
        <IconButton
          size="sm"
          icon={<LockIcon />}
          label={t("timeline.track.lock")}
          pressed={lane.locked}
          data-toggle="lock"
          onMouseDown={keepFocus}
          onClick={() => void setTrackFlag(lane.id, "locked", !lane.locked)}
        />
        {/* over the toggle, never in the flow: a new number restarts the flash */}
        {cue > 0 && <span key={cue} className="k-tl-cue" data-cue-lock={cue} aria-hidden="true" />}
      </span>
    </div>
  );
});

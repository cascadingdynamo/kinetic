/**
 * The Timeline panel (plan Task 27; look picks T1 A to T4 A, 2026-12-06): a track header column
 * and a time area under one ruler. Read-only here; Task 28 adds the edits.
 *
 * - The header column has a fixed width; each track's name sits in a fixed-width label with an
 *   ellipsis (the full name in its tooltip), then three held slots for the hide, solo and lock
 *   toggles (#55). The slots are kept while empty, so the toggles arrive without moving anything;
 *   a locked track shows its state now, as a badge in the lock slot.
 * - The ruler is the kit Scrubber through the time area's window (the Viewport's view on x), so
 *   its ticks are the lanes' frames; the playhead is the same one the Preview's scrub bar moves.
 * - The time area pans and zooms with the kit Viewport on x (Ctrl+wheel or a pinch zooms around
 *   the pointer, Shift+wheel or a sideways scroll pans, the middle button drags); the page scrolls
 *   the tracks up and down. Only what shows is drawn (`scene.ts`).
 * - A click selects what is under the pointer (`hitTest`, then `selectionAfterClick`: Shift adds,
 *   Ctrl toggles; an empty lane picks its track, below the lanes clears). The keyboard selects a
 *   focused clip with Enter or Space. With more than one clip selected, the corner shows a count.
 *
 * Nothing moves when the selection, the playhead or a badge changes: the corner's badge slot, the
 * header's slots and the ruler's row keep their room, and both scrolling parts keep a stable
 * scrollbar gutter so the ruler and the lanes stay the same width.
 */
import "./timeline.css";
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { t, userText } from "../../../shared/strings/index.js";
import { LockIcon, SelectionIcon } from "../../look/icons.js";
import { Badge, BadgeSlot } from "../../look/kit/Badge.js";
import { EmptyState } from "../../look/kit/EmptyState.js";
import { Scrubber } from "../../look/kit/Scrubber.js";
import { TimelineClip } from "../../look/kit/TimelineClip.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import { useViewport, Viewport } from "../../look/kit/Viewport.js";
import type { Point, View } from "../../look/kit/viewport-math.js";
import { getProjectSelection, setProjectSelection } from "../../selection.js";
import { useTimeFormat } from "../../settings/time-format.js";
import { useStore } from "../../store.js";
import { usePlayheadScrub } from "../playhead-scrub.js";
import { hitTest } from "./model/hit-test.js";
import { layoutLanes } from "./model/lanes.js";
import { selectionAfterClick } from "./model/select.js";
import { type DrawnLane, TIMELINE_DIMS, timelineScene } from "./scene.js";
import { useTimelineModel } from "./use-model.js";
import { setTimelineViewport } from "./viewport-handle.js";

/** The zoom's limits, in pixels a frame: a whole hour of 60 fps in 2000 px, to 64 px a frame. */
const MIN_PPF = 2000 / (60 * 60 * 60);
const MAX_PPF = 64;
/** A clip edge's grab zone, and how far from a diamond's centre still hits it (pixels). */
const EDGE_PX = 6;
const KEY_PX = 6;

export function TimelinePanel() {
  const project = useStore((s) => s.project);
  if (!project)
    return (
      <div className="k-panel" data-panel-body="timeline">
        <EmptyState title={t("timeline.empty.title")} />
      </div>
    );
  return <TimelineBody />;
}

function TimelineBody() {
  const doc = useStore((s) => s.project?.load.project);
  const frames = useStore((s) => s.project?.durationFrames ?? 1);
  const fps = useStore((s) => s.project?.fps ?? 30);
  const playhead = useStore((s) => s.playback.frame);
  const selection = useStore((s) => s.selection);
  const format = useTimeFormat();
  const scrub = usePlayheadScrub(fps, format);

  const model = useTimelineModel(doc);
  const layout = useMemo(() => layoutLanes(model, TIMELINE_DIMS), [model]);
  const selected = useMemo(() => new Set(selection.clips), [selection.clips]);

  // The time area's zoom and pan: this panel's own, while it is mounted.
  const [scale, setScale] = useState<number | "fit">("fit");
  const [center, setCenter] = useState<Point | null>(null);
  const vp = useViewport({
    axis: "x",
    min: MIN_PPF,
    max: MAX_PPF,
    content: { w: Math.max(1, frames), h: 1 },
    scale,
    onScale: setScale,
    center,
    onCenter: setCenter,
  });
  useLayoutEffect(
    () => setTimelineViewport({ zoomBy: vp.zoomBy, stepBy: vp.stepBy, fit: vp.fit }),
    [vp.zoomBy, vp.stepBy, vp.fit],
  );

  // The part of the lanes the page shows (their width is the Viewport's box).
  const body = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState({ h: 0, top: 0 });
  useLayoutEffect(() => {
    const scroller = body.current;
    if (!scroller) return;
    const measure = () => setShown({ h: scroller.clientHeight, top: scroller.scrollTop });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    scroller.addEventListener("scroll", measure, { passive: true });
    return () => {
      ro.disconnect();
      scroller.removeEventListener("scroll", measure);
    };
  }, []);

  const view: View = { scale: vp.scale, offset: vp.offset };
  const scene = timelineScene({
    model,
    layout,
    view,
    width: vp.size.w,
    scrollTop: shown.top,
    viewHeight: shown.h,
    playhead,
    selected,
  });

  const onLanesDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    {
      // no focus on a press: Space after a click still plays (the owner's Space rule); a clip
      // the keyboard focused earlier lets go of it too, or Space would go to that clip
      e.preventDefault();
      const had = document.activeElement;
      if (had instanceof HTMLElement && e.currentTarget.contains(had)) had.blur();
      const r = e.currentTarget.getBoundingClientRect();
      const hit = hitTest(
        model,
        layout,
        TIMELINE_DIMS,
        view,
        { x: e.clientX - r.left, y: e.clientY - r.top },
        { edgePx: EDGE_PX, keyPx: KEY_PX },
      );
      setProjectSelection(
        selectionAfterClick(getProjectSelection(), hit, {
          shift: e.shiftKey,
          ctrl: e.ctrlKey || e.metaKey,
        }),
      );
    }
  };

  const count = selection.clips.length;
  const empty = model.tracks.length === 0;
  return (
    <div className="k-panel k-tl" data-panel-body="timeline">
      <div className="k-tl-top">
        <div className="k-tl-corner">
          <BadgeSlot>
            {count > 1 && (
              <Tooltip title={t("timeline.selected", { count })}>
                <Badge tone="dim" icon={<SelectionIcon />} count={count} name="selected" />
              </Tooltip>
            )}
          </BadgeSlot>
        </div>
        <span className="k-tl-divider" aria-hidden="true" />
        <Scrubber
          frames={frames}
          value={playhead}
          fps={fps}
          format={format}
          ticks="auto"
          label={t("timeline.playhead")}
          window={{ scale: vp.scale, offset: vp.offset.x }}
          {...scrub}
        />
      </div>
      <div className="k-tl-body" ref={body}>
        <div className="k-tl-rows" style={{ "--k-tl-height": scene.height } as CSSProperties}>
          <div className="k-tl-heads">
            {scene.lanes.map((l) => (
              <TrackHead key={l.id} lane={l} />
            ))}
          </div>
          <span className="k-tl-divider" aria-hidden="true" />
          <Viewport
            view={vp}
            className="k-tl-lanes"
            placed
            label={t("timeline.clips")}
            onPress={onLanesDown}
          >
            {scene.lanes.map((l) => (
              <div key={l.id} className="k-tl-lane" style={{ "--k-tl-y": l.y } as CSSProperties} />
            ))}
            {scene.clips.map((c) => (
              <TimelineClip
                key={c.id}
                id={c.id}
                name={userText(c.name)}
                label={userText(c.name)}
                x={c.x}
                w={c.w}
                y={c.top}
                nameX={c.nameX}
                selected={c.selected}
                enabled={c.enabled}
                keys={c.keys}
                onSelect={(keys) => {
                  const m = model.clips.get(c.id);
                  const track = m ? model.tracks[m.track]?.id : undefined;
                  if (!m || !track) return;
                  setProjectSelection(
                    selectionAfterClick(
                      getProjectSelection(),
                      { kind: "clip", clip: c.id, track, frame: m.from },
                      keys,
                    ),
                  );
                }}
              />
            ))}
            <span
              className="k-tl-playhead"
              aria-hidden="true"
              style={{ "--k-tl-x": scene.playheadX } as CSSProperties}
            />
          </Viewport>
        </div>
        {empty && (
          // over the lanes, not after them: it shows where the tracks would be, with no scroll
          <div className="k-tl-empty">
            <EmptyState title={t("timeline.noTracks")} />
          </div>
        )}
      </div>
    </div>
  );
}

/** A track's header: its name, then the three held slots (hide, solo, lock). */
function TrackHead({ lane }: { lane: DrawnLane }) {
  return (
    <div className="k-tl-head" data-track={lane.id} style={{ "--k-tl-y": lane.y } as CSSProperties}>
      <Tooltip title={userText(lane.name)}>
        <span className="k-tl-name">{lane.name}</span>
      </Tooltip>
      <span className="k-tl-slot" />
      <span className="k-tl-slot" />
      <span className="k-tl-slot">
        {lane.locked && (
          <Tooltip title={t("timeline.locked")}>
            <Badge tone="dim" icon={<LockIcon />} name="locked" />
          </Tooltip>
        )}
      </span>
    </div>
  );
}

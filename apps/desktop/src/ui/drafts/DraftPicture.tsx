/**
 * The picture in the draft review (#401): the project as it is (Current) or with the draft's changes
 * that are on (Draft), at one time: their frame rates may differ. It starts at the Preview's frame
 * and zoom and never writes them back; the session owns which version is shown. The words for a
 * screen reader say when a version's picture is there or can't be, never each frame.
 */
import { rescaleFrame } from "@kinetic/project";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DraftVersion } from "../../shared/bridge.js";
import { t, userText } from "../../shared/strings/index.js";
import { setOverlayActs } from "../commands/overlays.js";
import {
  ErrorIcon,
  ExpandIcon,
  HistoryIcon,
  PauseIcon,
  PlayIcon,
  ToEndIcon,
} from "../look/icons.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { giveFocusBack } from "../look/kit/focus-modality.js";
import { useHostWindow } from "../look/kit/host-window.js";
import { IconButton } from "../look/kit/IconButton.js";
import { Notice, type NoticeError } from "../look/kit/Notice.js";
import { Scrubber } from "../look/kit/Scrubber.js";
import { SegmentedControl } from "../look/kit/SegmentedControl.js";
import { useViewport, Viewport } from "../look/kit/Viewport.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { usePlayheadScrub } from "../panels/playhead-scrub.js";
import { nextFrame } from "../panels/preview/clock.js";
import { MAX_ZOOM, MIN_ZOOM } from "../panels/preview/format.js";
import { VIEWPORT_MOVES } from "../panels/preview/viewport-handle.js";
import { useTimeFormat } from "../settings/time-format.js";
import { clampFrame, playStartFrame, type Speed, shuttleSpeed, useStore } from "../store.js";
import { videoSizeOf } from "../video-size.js";
import { MAIN_WINDOW } from "../window-scope.js";
import { draftPictures } from "./pictures.js";
import { type draftSession, type ReviewState, type Undrawn, undrawnOf } from "./review-session.js";

export function DraftPicture({
  draft,
  session,
  state,
  explain,
}: {
  draft: { agent: string; id: string };
  session: ReturnType<typeof draftSession>;
  state: ReviewState;
  /** A refusal's words. */
  explain: (code: string, item: string) => NoticeError;
}) {
  const { look, version, busy: writing } = state;
  // where the Preview is as this opens
  const [start] = useState(() => useStore.getState());
  const project = useStore((s) => s.project);
  const files = useStore((s) => s.reads);
  const [pictures] = useState(() =>
    draftPictures(draft, {
      undrawable: session.undrawable,
      stale: () => void session.projectChanged(),
    }),
  );
  const { shown, arrived, timings, ...sides } = useSyncExternalStore(
    pictures.subscribe,
    pictures.get,
  );
  const side = sides[version];
  const undrawn = undrawnOf(state);

  const fps = side?.fps ?? timings[version]?.fps ?? project?.fps ?? 30;
  /** Where the playhead was last put, and the rate it counted at. */
  const [place, setPlace] = useState({
    frame: start.playback.frame,
    fps: start.project?.fps ?? fps,
  });
  const setFrame = (frame: number) => setPlace({ frame, fps });
  /** 0: paused. */
  const [speed, setSpeed] = useState<Speed | 0>(0);
  const playing = speed !== 0;
  /** One more for each jump: playback goes on from there. */
  const [jumps, setJumps] = useState(0);
  /** Where Play started, for Stop and Return. */
  const playStart = useRef<typeof place | null>(null);
  const both = { current: timings.current ?? project, draft: timings.draft };
  const own = both[version];
  /** `v`'s length in frames of the version shown; 0 when only rounding makes it the longer one. */
  const lengthOf = (v: typeof own) =>
    !v || (own && v !== own && v.length <= rescaleFrame(own.length, own.fps, v.fps))
      ? 0
      : rescaleFrame(v.length, v.fps, fps);
  const frames = Math.max(1, lengthOf(both.current), lengthOf(both.draft));
  const frameOf = (p: typeof place) => Math.min(rescaleFrame(p.frame, p.fps, fps), frames - 1);
  const at = frameOf(place);
  // until the draft's length is known (or can't be) the ruler could still change its scale
  const measured = useRef(false);
  measured.current ||= timings.draft !== undefined || !!undrawn;
  const past = side?.length !== undefined && at >= side.length;
  const drawn = !!side && shown?.key === side.key && !past;
  const waiting = !drawn && !past && !side?.failed;

  const canvas = useRef<HTMLCanvasElement>(null);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    // it would go on behind the dialog, and take the drawing time of this one
    start.pause();
    pictures.attach(canvas.current);
    return pictures.end;
  }, [pictures, start]);
  // the review wanted is the one on screen: else a choice is on its way
  const settled = !!look && look.wanted === look.choices;
  const drawable = settled && !undrawn;
  useEffect(() => {
    if (look)
      pictures.show({
        review: look.review,
        files,
        choices: look.choices,
        version,
        frame: at,
        fps,
        draft: drawable,
      });
  }, [pictures, look, files, version, at, fps, drawable]);
  // it can go while it has the keyboard (the draft ended elsewhere): the dialog keeps the focus
  useLayoutEffect(() => {
    const el = root.current;
    return () => {
      const doc = el?.ownerDocument;
      const had = doc?.activeElement;
      if (!doc || !el?.contains(had ?? null)) return;
      queueMicrotask(() => {
        if (!doc.activeElement || doc.activeElement === doc.body) giveFocusBack(had);
      });
    };
  }, []);

  const host = useHostWindow();
  const runs = playing && !!side?.ready && !writing;
  const now = useRef(at);
  now.current = at;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a jump starts the clock again
  useEffect(() => {
    if (!runs) return;
    const from = { startFrame: now.current, startMs: performance.now() };
    let raf = host.requestAnimationFrame(function tick() {
      const next = nextFrame({
        ...from,
        nowMs: performance.now(),
        fps,
        speed,
        duration: frames,
        loop: false,
      });
      setPlace({ frame: next.frame, fps });
      if (next.ended) setSpeed(0);
      else raf = host.requestAnimationFrame(tick);
    });
    return () => host.cancelAnimationFrame(raf);
  }, [host, runs, speed, jumps, fps, frames]);
  const format = useTimeFormat();
  const scrub = usePlayheadScrub(fps, format, {
    playing: () => playing,
    play: () => setSpeed(1),
    pause: () => setSpeed(0),
    setFrame,
  });
  const play = (next: Speed) => {
    if (!playing) {
      const frame = playStartFrame(at, next > 0 ? 1 : -1, false, null, frames - 1);
      playStart.current = { frame, fps };
      setFrame(frame);
    }
    setSpeed(next);
  };
  const toggle = () => (playing ? setSpeed(0) : play(1));
  const step = (by: number) => {
    setSpeed(0);
    setPlace((p) => ({ frame: clampFrame(frameOf(p) + by, frames), fps }));
  };
  const jump = (to: number) => {
    setFrame(to);
    setJumps((n) => n + 1);
  };

  const [zoom, setZoom] = useState(start.view.zoom);
  const [center, setCenter] = useState(start.view.center);
  const dpr = host.devicePixelRatio || 1;
  const { width, height } = shown ?? videoSizeOf(project?.load.project);
  const view = useViewport({
    axis: "xy",
    min: MIN_ZOOM / dpr,
    max: MAX_ZOOM / dpr,
    content: { w: width, h: height },
    scale: zoom === "fit" ? "fit" : zoom / dpr,
    onScale: (s) => setZoom(s === "fit" ? "fit" : s * dpr),
    center,
    onCenter: setCenter,
    leftDrag: true,
  });

  // the app's keys act on this picture, not on the Preview behind it; none while Accept writes
  useLayoutEffect(() => {
    if (writing) return;
    const second = Math.max(1, Math.round(fps));
    return setOverlayActs(MAIN_WINDOW, {
      "playback.toggle": toggle,
      "playback.stepBack": () => step(-1),
      "playback.stepForward": () => step(1),
      "playback.stepBackSecond": () => step(-second),
      "playback.stepForwardSecond": () => step(second),
      "playback.start": () => jump(0),
      // of the version shown: the longer one's last frame may have no picture here
      "playback.end": () => jump(clampFrame(frames - 1, timings[version]?.length ?? frames)),
      "playback.shuttleBack": () => play(shuttleSpeed(speed, -1)),
      "playback.shuttleStop": () => setSpeed(0),
      "playback.shuttleForward": () => play(shuttleSpeed(speed, 1)),
      "playback.stopAndReturn": () => {
        setSpeed(0);
        if (playStart.current) setPlace(playStart.current);
        playStart.current = null;
      },
      "view.zoomFit": view.fit,
      "view.zoom100": () => setZoom(1),
      ...Object.fromEntries(
        Object.entries(VIEWPORT_MOVES).map(([id, move]) => [id, () => move(view)]),
      ),
    });
  });

  const stageW = Math.round(width * view.scale);
  const stageH = Math.round(height * view.scale);

  const reasonOf = ({ code, detail }: Undrawn) =>
    code === "drafts.paused"
      ? t("drafts.picture.paused")
      : code === "drafts.crashed"
        ? t("drafts.picture.crashed")
        : code === "drafts.undrawable"
          ? detail
            ? userText(detail)
            : t("drafts.picture.stopped")
          : explain(code, detail).what;
  const nameOf = (v: DraftVersion) =>
    v === "draft" ? t("drafts.picture.draft") : t("drafts.yours");
  const off = undrawn && t("drafts.picture.off", { reason: reasonOf(undrawn) });
  const ended = t("drafts.picture.past", { version: nameOf(version) });
  const [bad, ...more] = (drawn && shown?.errors) || [];
  const clips = bad && {
    what: t("drafts.picture.clips", { clip: userText(bad.clipId), count: more.length + 1 }),
    fix: userText(more.length > 0 ? `${bad.clipId}: ${bad.message}` : bad.message),
  };
  return (
    <section
      ref={root}
      className="k-draftpic"
      aria-label={t("drafts.picture")}
      aria-busy={waiting}
      data-draft-picture={drawn ? `${version}:${shown?.frame}` : ""}
    >
      <div className="k-draftpic-head">
        <SegmentedControl
          label={t("drafts.picture.version")}
          options={[
            { value: "current", title: t("drafts.yours") },
            {
              value: "draft",
              title: t("drafts.picture.draft"),
              ...(off ? { disabled: true, disabledReason: off } : {}),
            },
          ]}
          value={version}
          keyboardFocusOnly
          onChange={session.show}
        />
        <IconButton icon={<ExpandIcon />} label={t("drafts.picture.fit")} onClick={view.fit} />
      </div>
      <div className="k-draftpic-area">
        <Viewport view={view} className="k-draftpic-viewport" onDoubleClick={view.fit}>
          <div
            className="k-draftpic-stage"
            style={{ width: stageW, height: stageH }}
            data-state={past || side?.failed || !shown ? "none" : waiting ? "old" : "drawn"}
          >
            <canvas
              ref={canvas}
              role="img"
              aria-label={t("drafts.picture.of", { version: nameOf(version) })}
            />
          </div>
        </Viewport>
        {(past || side?.failed || !shown) && (
          <div className="k-draftpic-over">
            {side?.failed ? (
              <EmptyState title={t("drafts.picture.none")} icon={<ErrorIcon />}>
                {reasonOf(side.failed)}
              </EmptyState>
            ) : (
              <EmptyState
                title={past ? t("drafts.picture.end") : t("drafts.picture.loading")}
                icon={past ? <ToEndIcon /> : <HistoryIcon />}
                {...(past ? { hint: ended } : {})}
              />
            )}
          </div>
        )}
        <div className="k-draftpic-notices">
          {state.undrawn && off && (
            <div className="k-draftpic-off" data-draft-undrawn={state.undrawn.code}>
              <Notice
                tone="bad"
                live={false}
                icon={<ErrorIcon />}
                text={{ what: t("drafts.picture.failed"), fix: userText(reasonOf(state.undrawn)) }}
                truncate
                cutTip
              />
            </div>
          )}
          {clips && (
            <div className="k-draftpic-off" data-draft-clips="">
              <Notice tone="bad" live={false} icon={<ErrorIcon />} text={clips} truncate cutTip />
            </div>
          )}
        </div>
      </div>
      <div className="k-draftpic-time">
        <IconButton
          icon={playing ? <PauseIcon /> : <PlayIcon />}
          label={playing ? t("preview.pause") : t("preview.play")}
          data-draft-play
          onClick={toggle}
        />
        <div className="k-draftpic-rulerbox" data-state={measured.current ? "shown" : "waits"}>
          <Scrubber
            className="k-draftpic-ruler"
            frames={frames}
            value={at}
            fps={fps}
            format={format}
            label={t("preview.playhead")}
            {...scrub}
          />
        </div>
      </div>
      <Announce nth={arrived?.nth ?? 0}>
        {arrived ? t("drafts.picture.arrived", { version: nameOf(arrived.version) }) : ""}
      </Announce>
      {/* on its own, so that going back from the end doesn't say again that a picture came */}
      <Announce>
        {state.undrawn && off ? off : side?.failed ? t("drafts.picture.none") : past ? ended : ""}
      </Announce>
      <Announce>{clips ? t("app.error.toast", clips) : ""}</Announce>
    </section>
  );
}

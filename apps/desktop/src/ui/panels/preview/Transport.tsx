/**
 * The Preview's transport: a scrub bar (drag or click anywhere on it; the playhead follows) and a
 * row with the time, the play controls, loop, safe area, zoom and full screen. Buttons run the
 * same commands as the keys, and their tooltips show those keys. Buttons do not take focus on a
 * mouse click, so Space after clicking one still plays (Tab still reaches them).
 */

import { describeSize } from "@kinetic/project";
import { type ReactNode, type PointerEvent as ReactPointerEvent, useRef, useState } from "react";
import { formatShortcut } from "../../commands/keys.js";
import { getCommands, runCommand } from "../../commands/registry.js";
import {
  CollapseIcon,
  ExpandIcon,
  LoopIcon,
  PauseIcon,
  PlayIcon,
  SafeAreaIcon,
  StepBackIcon,
  StepForwardIcon,
  ToEndIcon,
  ToStartIcon,
} from "../../look/icons.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { Menu, type MenuEntry } from "../../look/kit/Menu.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import { useStore } from "../../store.js";
import { formatTime } from "./clock.js";
import { SAFE_AREA_REASON, safeAreasApply, useVideoSize } from "./format.js";
import { usePreviewUi } from "./playback.js";
import { SAFE_AREAS } from "./SafeArea.js";

const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

/** A button that runs a command: its label and tooltip shortcut come from the registry. */
function CommandButton({
  id,
  icon,
  label,
  pressed,
}: {
  id: string;
  icon: ReactNode;
  label?: string;
  pressed?: boolean;
}) {
  const c = getCommands().find((x) => x.id === id);
  return (
    <IconButton
      icon={icon}
      label={label ?? c?.title ?? id}
      {...(c?.shortcut ? { shortcut: formatShortcut(c.shortcut) } : {})}
      {...(pressed === undefined ? {} : { pressed })}
      data-transport={id.split(".").pop()}
      onMouseDown={keepFocus}
      onClick={() => void runCommand(id).catch((e) => console.error(e))}
    />
  );
}

export function ScrubBar() {
  const frame = useStore((s) => s.playback.frame);
  const project = useStore((s) => s.project);
  const ref = useRef<HTMLDivElement>(null);
  const resume = useRef(false);
  const last = Math.max(0, (project?.durationFrames ?? 1) - 1);
  const fps = project?.fps ?? 30;

  const seek = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return;
    const t = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    useStore.getState().setFrame(Math.round(t * last));
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const s = useStore.getState();
    // Scrubbing holds playback; it carries on from the new spot on release.
    resume.current = s.playback.playing;
    if (s.playback.playing) s.pause();
    seek(e.clientX);
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    if (resume.current) useStore.getState().play();
    resume.current = false;
  };
  const pct = last > 0 ? (frame / last) * 100 : 0;

  return (
    <div
      ref={ref}
      className="k-scrub"
      role="slider"
      tabIndex={0}
      aria-label="Playhead"
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={frame}
      aria-valuetext={`Frame ${frame}, ${formatTime(frame, fps)}`}
      data-scrub
      onPointerDown={down}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) seek(e.clientX);
      }}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <div className="k-scrub-track">
        <div className="k-scrub-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="k-scrub-head" style={{ left: `${pct}%` }} />
    </div>
  );
}

/** A small text-or-icon button that opens a menu above itself. */
function MenuButton({
  label,
  children,
  items,
  pressed,
  className,
}: {
  label: string;
  children: ReactNode;
  items: MenuEntry[];
  pressed?: boolean;
  className?: string;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <Tooltip title={label}>
        <button
          type="button"
          className={["k-iconbtn", className].filter(Boolean).join(" ")}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={at !== null}
          {...(pressed === undefined ? {} : { "data-on": pressed })}
          onMouseDown={keepFocus}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setAt({ x: r.left, y: r.top - 4 - items.length * 30 });
          }}
        >
          {children}
        </button>
      </Tooltip>
      {at && <Menu at={at} label={label} items={items} onClose={() => setAt(null)} />}
    </>
  );
}

export function Transport({ fitScale }: { fitScale: number }) {
  const playing = useStore((s) => s.playback.playing);
  const speed = useStore((s) => s.playback.speed);
  const loop = useStore((s) => s.playback.loop);
  const dropping = useStore((s) => s.playback.dropping);
  const frame = useStore((s) => s.playback.frame);
  const project = useStore((s) => s.project);
  const zoom = useStore((s) => s.view.zoom);
  const safeArea = useStore((s) => s.view.safeArea);
  const { full } = usePreviewUi();
  const { width, height } = useVideoSize();
  const verticalOnly = !safeAreasApply(width, height);
  const fps = project?.fps ?? 30;
  const last = Math.max(0, (project?.durationFrames ?? 1) - 1);

  const dpr = window.devicePixelRatio || 1;
  const zoomPct = Math.round((zoom === "fit" ? fitScale * dpr : zoom) * 100);
  const set = (fn: () => void) => () => fn();
  const zoomItems: MenuEntry[] = [
    {
      label: zoom === "fit" ? "✓ Fit" : "Fit",
      onSelect: set(() => useStore.getState().setZoom("fit")),
    },
    ...[0.25, 0.5, 1, 2].map((z) => ({
      label: `${zoom === z ? "✓ " : ""}${z * 100}%`,
      onSelect: set(() => useStore.getState().setZoom(z)),
    })),
  ];
  const safeItems: MenuEntry[] = [
    {
      label: safeArea === "none" ? "✓ None" : "None",
      onSelect: set(() => useStore.getState().setSafeArea("none")),
    },
    ...SAFE_AREAS.map((a) => ({
      label: verticalOnly
        ? `${a.name} (${SAFE_AREA_REASON})`
        : `${safeArea === a.id ? "✓ " : ""}${a.name}`,
      disabled: verticalOnly,
      onSelect: set(() => useStore.getState().setSafeArea(a.id)),
    })),
  ];

  return (
    <div className="k-transport" data-transport-bar>
      <ScrubBar />
      <div className="k-transport-row">
        <div className="k-transport-time">
          <span className="k-timecode" data-timecode>
            {formatTime(frame, fps)}
          </span>
          <span className="k-timecode-frame">
            {frame}
            <span className="k-timecode-total"> / {last}</span>
          </span>
          <span className="k-transport-size" data-video-size title="Video size and aspect ratio">
            {describeSize(width, height)}
          </span>
          {playing && speed !== 1 && <span className="k-transport-speed">{speed}×</span>}
          {dropping && (
            <span className="k-transport-drop" role="status">
              Dropping frames
            </span>
          )}
        </div>
        <div className="k-transport-controls">
          <CommandButton id="playback.start" icon={<ToStartIcon />} />
          <CommandButton id="playback.stepBack" icon={<StepBackIcon />} />
          <CommandButton
            id="playback.toggle"
            icon={playing ? <PauseIcon /> : <PlayIcon />}
            label={playing ? "Pause" : "Play"}
          />
          <CommandButton id="playback.stepForward" icon={<StepForwardIcon />} />
          <CommandButton id="playback.end" icon={<ToEndIcon />} />
        </div>
        <div className="k-transport-tools">
          <CommandButton id="playback.loop" icon={<LoopIcon />} pressed={loop} />
          <MenuButton label="Safe area" items={safeItems} pressed={safeArea !== "none"}>
            <SafeAreaIcon />
          </MenuButton>
          <MenuButton label="Zoom" items={zoomItems} className="k-zoom-btn">
            {zoom === "fit" ? "Fit" : `${zoomPct}%`}
          </MenuButton>
          <CommandButton
            id="view.previewFullscreen"
            icon={full ? <CollapseIcon /> : <ExpandIcon />}
            label={full ? "Leave preview full screen" : "Preview full screen"}
          />
        </div>
      </div>
    </div>
  );
}

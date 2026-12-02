/**
 * The Preview's transport: a scrub bar (drag or click anywhere on it; the playhead follows) and a
 * row with the time, the play controls, loop, safe area, zoom and full screen. Buttons run the
 * same commands as the keys, and their tooltips show those keys. Buttons do not take focus on a
 * mouse click, so Space after clicking one still plays (Tab still reaches them).
 */

import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { t } from "../../../shared/strings/index.js";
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
import { InlineNumber, type InlineNumberHandle } from "../../look/kit/InlineNumber.js";
import { Menu, type MenuEntry } from "../../look/kit/Menu.js";
import { Notice } from "../../look/kit/Notice.js";
import { Announce } from "../../look/kit/VisuallyHidden.js";
import { useStore } from "../../store.js";
import { formatTime } from "./clock.js";
import { safeAreaMenu, useVideoSize } from "./format.js";
import { onFrameEditRequest } from "./frame-edit.js";
import { parseFrameInput } from "./frame-input.js";
import { usePreviewUi } from "./playback.js";

const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

/** A button that runs a command: its label and tooltip shortcut come from the registry. */
function CommandButton({
  id,
  icon,
  label,
  pressed,
  size,
}: {
  id: string;
  icon: ReactNode;
  label?: string;
  pressed?: boolean;
  size?: "sm" | "md" | "lg";
}) {
  const c = getCommands().find((x) => x.id === id);
  return (
    <IconButton
      icon={icon}
      label={label ?? c?.title ?? id}
      {...(c?.shortcut ? { shortcut: formatShortcut(c.shortcut) } : {})}
      {...(pressed === undefined ? {} : { pressed })}
      {...(size === undefined ? {} : { size })}
      data-transport={id.split(".").pop()}
      onMouseDown={keepFocus}
      onClick={() => void runCommand(id)}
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

/**
 * The frame number: plain text at rest, an editor in place on double-click, G (the
 * `playback.goTo` command) or Enter/Space with keyboard focus (#29). Opening pauses playback;
 * Enter seeks. In a narrow Preview the number is hidden, and the editor opens over the timecode.
 */
function FrameReadout({
  frame,
  fps,
  last,
  onEditingChange,
}: {
  frame: number;
  fps: number;
  last: number;
  onEditingChange: (editing: boolean) => void;
}) {
  const editor = useRef<InlineNumberHandle>(null);
  useEffect(() => onFrameEditRequest(() => editor.current?.edit()), []);
  // The accessible name holds still while playing (a name that changes 30 times a second gets
  // read out on the focused button); it catches up on pause or a seek.
  const playing = useStore((s) => s.playback.playing);
  // Numbers go in as typed and shown ("1439", not "1,439"): a comma is refused by the editor.
  const named = useRef(frame);
  if (!playing) named.current = frame;
  const goTo = getCommands().find((c) => c.id === "playback.goTo");
  return (
    <InlineNumber
      ref={editor}
      className="k-timecode-num"
      value={frame}
      min={0}
      max={last}
      parse={(text) => parseFrameInput(text, { fps, last })}
      onCommit={(n) => useStore.getState().setFrame(n)}
      onEditingChange={(on) => {
        const s = useStore.getState();
        if (on && s.playback.playing) s.pause();
        onEditingChange(on);
      }}
      valueLabel={t("preview.frame.value", { frame: String(named.current) })}
      label={t("preview.frame.edit")}
      hint={t("preview.frame.hint")}
      shortcut={goTo?.shortcut ? formatShortcut(goTo.shortcut) : undefined}
      keyShortcuts={goTo?.shortcut}
      error={{
        what: t("preview.frame.invalid.what"),
        fix: t("preview.frame.invalid.fix", { first: "0", last: String(last) }),
      }}
    />
  );
}

/** A small icon button, or one showing a short value (`text`), that opens a menu above itself. */
function MenuButton({
  label,
  children,
  text,
  items,
  pressed,
}: {
  label: string;
  items: MenuEntry[];
  pressed?: boolean;
} & ({ children: ReactNode; text?: never } | { text: string; children?: never })) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <IconButton
        {...(text === undefined ? { icon: children } : { text })}
        label={label}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        on={pressed === true}
        onMouseDown={keepFocus}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.left, y: r.top - 4 });
        }}
      />
      {at && (
        <Menu at={at} placement="above" label={label} items={items} onClose={() => setAt(null)} />
      )}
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
  const [editingFrame, setEditingFrame] = useState(false);
  const { width, height } = useVideoSize();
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
  const safeItems = safeAreaMenu(safeArea, { width, height }, (a) =>
    useStore.getState().setSafeArea(a),
  );

  return (
    <div className="k-transport" data-transport-bar>
      <ScrubBar />
      <div className="k-transport-row">
        <Announce>{dropping ? "Dropping frames" : ""}</Announce>
        <div
          className={
            editingFrame ? "k-transport-time k-transport-time--editing" : "k-transport-time"
          }
        >
          <span className="k-timecode" data-timecode>
            {formatTime(frame, fps)}
          </span>
          <span className="k-timecode-frame" data-frame-readout>
            <FrameReadout frame={frame} fps={fps} last={last} onEditingChange={setEditingFrame} />
            <span className="k-timecode-total"> / {last}</span>
          </span>
          {playing && speed !== 1 && <span className="k-transport-speed">{speed}×</span>}
          {dropping && (
            <Notice tone="warn" as="span" live={false}>
              Dropping frames
            </Notice>
          )}
        </div>
        <div className="k-transport-controls">
          <CommandButton id="playback.start" icon={<ToStartIcon />} />
          <CommandButton id="playback.stepBack" icon={<StepBackIcon />} />
          <CommandButton
            id="playback.toggle"
            icon={playing ? <PauseIcon size="lg" /> : <PlayIcon size="lg" />}
            label={playing ? "Pause" : "Play"}
            size="lg"
          />
          <CommandButton id="playback.stepForward" icon={<StepForwardIcon />} />
          <CommandButton id="playback.end" icon={<ToEndIcon />} />
        </div>
        <div className="k-transport-tools">
          <CommandButton id="playback.loop" icon={<LoopIcon />} pressed={loop} />
          <MenuButton label="Safe area" items={safeItems} pressed={safeArea !== "none"}>
            <SafeAreaIcon />
          </MenuButton>
          <MenuButton
            label="Zoom"
            items={zoomItems}
            text={zoom === "fit" ? "Fit" : `${zoomPct}%`}
          />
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

/**
 * The Preview's transport: a scrub bar (only while the Show Time Ruler setting is on, off by
 * default; drag or click anywhere on it, the playhead follows) and a row with the time, the play
 * controls, mute, loop, safe zones, zoom and full screen. Buttons run the same commands as the keys,
 * and their tooltips show those keys. Buttons do not take focus on a mouse click, so Space after
 * clicking one still plays (Tab still reaches them).
 */

import {
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  PREVIEW_MUTED_ID,
  SAFE_ZONES_SHOW_OPTIONAL_ID,
  SCRUB_BAR_ID,
} from "../../../shared/settings/core.js";
import { currentLocale, t, type UiText, userText } from "../../../shared/strings/index.js";
import { formatTime, readoutFrame, timeChars } from "../../../shared/time-format.js";
import { CommandButton } from "../../commands/CommandButton.js";
import { formatShortcut } from "../../commands/keys.js";
import {
  commandName,
  getCommands,
  isAvailable,
  runCommand,
  shortcutIn,
} from "../../commands/registry.js";
import {
  CollapseIcon,
  ExpandIcon,
  FolderIcon,
  LoopIcon,
  PauseIcon,
  PlayIcon,
  SafeZonesIcon,
  SpeakerIcon,
  SpeakerOffIcon,
  StepBackIcon,
  StepForwardIcon,
  ToEndIcon,
  ToStartIcon,
} from "../../look/icons.js";
import { giveFocusBack } from "../../look/kit/focus-modality.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { InlineNumber, type InlineNumberHandle } from "../../look/kit/InlineNumber.js";
import { keyName } from "../../look/kit/key-names.js";
import { Menu, type MenuEntry } from "../../look/kit/Menu.js";
import { MoreButton } from "../../look/kit/MoreButton.js";
import { Scrubber } from "../../look/kit/Scrubber.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import type { Text } from "../../look/kit/text.js";
import { Announce } from "../../look/kit/VisuallyHidden.js";
import { type ZoneApp, zoneChoice } from "../../safe-zones/apps.js";
import {
  loadZoneLibrary,
  whenZoneLibraryLoaded,
  zoneLibraryLoaded,
} from "../../safe-zones/library.js";
import { useTimeFormat } from "../../settings/time-format.js";
import { useSetting } from "../../settings/use-setting.js";
import { useStore } from "../../store.js";
import {
  editingName,
  fieldParse,
  registerValueHost,
  type ValueRequestInit,
} from "../../values/index.js";
import { useRangeBrackets } from "../play-range.js";
import { usePlayheadScrub } from "../playhead-scrub.js";
import { ExportButton } from "./ExportButton.js";
import { useVideoSize } from "./format.js";
import { frameType, PLAYHEAD } from "./frame-kind.js";
import { usePreviewUi } from "./playback.js";
import { useZoneApps } from "./SafeZones.js";
import { currentZoneApps, runZoneCommand } from "./safe-zones.js";
import { safeZonesMenu } from "./safe-zones-menu.js";
import { useTransportFit } from "./transport-fit.js";

/**
 * How long a chooser waits for its fresh list before it opens anyway. The open menu's list is
 * fixed (no row moves under the pointer), so a list that comes later shows on the next open.
 */
const FRESH_WAIT_MS = 150;
/**
 * The Safe Zones chooser's wait on its first open, while the app's first read of the library is
 * still out: without it the menu would open with the built-ins alone and keep them (it opens
 * upward, so sets added while it is open would push the rows above them). The button is busy
 * meanwhile.
 */
const FIRST_WAIT_MS = 1500;
/**
 * The first open's wait, which the integration tests set (window.__kineticPreview, test hooks
 * only): on a loaded runner a read can take longer than FIRST_WAIT_MS, and the test of which
 * result the first open shows must not race the clock.
 */
export const zoneChooserWait = { firstMs: FIRST_WAIT_MS };

/** The Safe Zones chooser's read on open: on the first open, the first result that comes (the
    launch's own read or this one), with the longer wait. */
const zonesBeforeOpen = (): { read: Promise<void>; waitMs: number } =>
  zoneLibraryLoaded()
    ? { read: loadZoneLibrary(), waitMs: FRESH_WAIT_MS }
    : {
        read: Promise.race([loadZoneLibrary(), whenZoneLibraryLoaded()]),
        waitMs: zoneChooserWait.firstMs,
      };

const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

/** A transport button: the registry's button, found by its last id part (`data-transport`). */
function TransportButton({ out, ...p }: ComponentProps<typeof CommandButton> & { out?: boolean }) {
  return (
    <span className="k-transport-slot" data-out={out || undefined}>
      <CommandButton {...p} data-transport={p.id.split(".").pop()} />
    </span>
  );
}

/** A zoom as the language writes a percentage ("100%", "100 %"): a number, shown as is. */
const percent = (fraction: number) =>
  userText(new Intl.NumberFormat(currentLocale(), { style: "percent" }).format(fraction));

/**
 * The Preview's scrub bar: the kit Scrubber over the project's frames. A drag holds playback and
 * carries on from the new spot on release (or from where it was, after Esc); a key on the
 * focused ruler pauses it, as the step commands (`playback.stepForward`, ...) do.
 */
/** A control's key, formatted, when its command has one in this window. */
const keyOf = (k: string | undefined): { shortcut?: string } =>
  k ? { shortcut: formatShortcut(k) } : {};

export function ScrubBar() {
  const frame = useStore((s) => s.playback.frame);
  const project = useStore((s) => s.project);
  const format = useTimeFormat();
  const box = useRef<HTMLDivElement>(null);
  // The ruler goes while it has the keyboard: the focus goes to the ruler drawn again (the
  // preview's full screen moves it), else, when the setting turned it off, to the shell's fallback
  // (the active panel) instead of the page itself.
  useLayoutEffect(() => {
    const el = box.current;
    return () => {
      const doc = el?.ownerDocument;
      const at = doc?.activeElement;
      if (!doc || !el?.contains(at ?? null)) return;
      queueMicrotask(() => {
        if (!doc.activeElement || doc.activeElement === doc.body) giveFocusBack(at);
      });
    };
  }, []);
  const fps = project?.fps ?? 30;
  const scrub = usePlayheadScrub(fps, format);
  // the play range's brackets (Task 38), while one is set
  const range = useRangeBrackets(scrub);
  return (
    <div className="k-transport-scrub" data-scrub ref={box}>
      <Scrubber
        frames={Math.max(project?.length ?? 1, 1)}
        value={frame}
        fps={fps}
        format={format}
        ticks="auto"
        label={t("preview.playhead")}
        {...scrub}
        {...range}
      />
    </div>
  );
}

/**
 * The frame number: plain text at rest, an editor in place on double-click or Enter/Space with
 * keyboard focus (#29). It is the home of the `playhead` value (frame-kind.ts): while mounted it
 * registers as its host, so G (`playback.goTo`) opens it in place, cued, named as the request
 * ("Go to Frame, editing") and applied through the request. Parsing, bounds and error words are
 * the `frame` type's, the same as the palette's ask stage's; this keeps only the look and the place.
 * Opening pauses playback; Enter seeks. In a narrow Preview the number is hidden, and the editor
 * opens over the timecode.
 */
function FrameReadout({
  frame,
  chars,
  onEditingChange,
  available,
}: {
  available: boolean;
  frame: number;
  /** Characters to hold room for: the widest frame the readout keeps room for. */
  chars: number;
  onEditingChange: (editing: boolean) => void;
}) {
  const editor = useRef<InlineNumberHandle>(null);
  // The request that opened the editor, if a command did; null for a click or a key on it.
  const [request, setRequest] = useState<ValueRequestInit<number> | null>(null);
  useEffect(
    () =>
      available
        ? registerValueHost<number>(PLAYHEAD, {
            panelId: "preview",
            open: (req) => {
              const handle = editor.current;
              if (!handle) throw new Error("the frame number is not mounted");
              setRequest(req);
              handle.edit({ cue: true });
            },
          })
        : undefined,
    [available],
  );
  // Keep the spoken frame still during playback, even when a layout change remounts the button.
  const playStart = useStore((s) => (s.playback.playing ? s.playback.playStart : null));
  // Numbers go in as typed and shown ("1439", not "1,439"): a comma is refused by the editor.
  const named = playStart ?? frame;
  // Bounds and error words, read on each render: the Transport re-renders when the project's
  // length changes.
  const field = frameType.field();
  const goTo = getCommands().find((c) => c.id === "playback.goTo");
  return (
    <InlineNumber
      ref={editor}
      className="k-timecode-num"
      value={frame}
      {...field}
      chars={chars}
      format={frameType.format}
      parse={fieldParse(frameType)}
      // Two commit paths, one result: G's request applies through its own `apply` (which sets the
      // frame), a click edit sets it directly. Keep them equivalent; a change to one is a change
      // to both.
      onCommit={(n) => (request ? request.apply(n) : useStore.getState().setFrame(n))}
      onEditingChange={(on) => {
        const s = useStore.getState();
        if (on && s.playback.playing) s.pause();
        if (!on) setRequest(null);
        onEditingChange(on);
      }}
      valueLabel={t("preview.frame.value", { frame: String(named) })}
      label={request ? editingName(request.title) : t("preview.frame.edit")}
      hint={t("preview.frame.hint")}
      shortcut={goTo ? keyOf(shortcutIn(goTo).shortcut).shortcut : undefined}
    />
  );
}

function ownsChooser(trigger: HTMLElement) {
  return (
    trigger.checkVisibility({ visibilityProperty: true }) &&
    !trigger.closest("[data-navigation-only]")
  );
}

/**
 * A small icon button, or one showing a short value (`text`) or an icon and a name (`caption`),
 * that opens a menu above itself. Click, Enter, Space or Up opens it. `beforeOpen` runs first
 * (e.g. reading a library again); the menu opens once it is done, or after its wait
 * (FRESH_WAIT_MS unless it gives its own), with the button busy meanwhile.
 */
function useChooser({
  label,
  tip,
  children,
  text,
  caption,
  items,
  pressed,
  width,
  beforeOpen,
  onOpenChange,
}: {
  label: UiText<"menu">;
  /** A tooltip that says more than the name (the zoom's gesture); default: the name. */
  tip?: Text<"tooltip">;
  items: MenuEntry[];
  pressed?: boolean;
  width?: "chooser";
  beforeOpen?: () => Promise<void> | { read: Promise<void>; waitMs: number };
  /** Called just before the menu shows (true) and when it closes (false). */
  onOpenChange?: (open: boolean) => void;
} & (
  | { children: ReactNode; text?: never; caption?: Text<"label"> }
  | { text: Text<"label">; children?: never; caption?: never }
)) {
  const [at, setAt] = useState<{ x: number; y: number; trigger: HTMLElement } | null>(null);
  const [busy, setBusy] = useState(false);
  // An open still waiting for beforeOpen: a second click or key then does nothing (no second
  // read or wait, the busy state holds until the menu opens).
  const pending = useRef(false);
  const open = async (el: HTMLElement) => {
    if (pending.current) return;
    // Already open: its list stays as it is (onOpenChange is not called again).
    if (at) return;
    pending.current = true;
    try {
      if (beforeOpen) {
        const before = beforeOpen();
        const { read, waitMs } =
          before instanceof Promise ? { read: before, waitMs: FRESH_WAIT_MS } : before;
        let timer: ReturnType<typeof setTimeout> | undefined;
        // busy only for a long wait: a short one would flash the cursor on every open
        setBusy(waitMs > FRESH_WAIT_MS);
        await Promise.race([
          read.catch(() => {}),
          new Promise<void>((done) => {
            timer = setTimeout(done, waitMs);
          }),
        ]);
        clearTimeout(timer);
        setBusy(false);
      }
      if (!ownsChooser(el)) return;
      const r = el.getBoundingClientRect();
      onOpenChange?.(true);
      setAt({ x: r.left, y: r.top - 4, trigger: el });
    } finally {
      pending.current = false;
    }
  };
  useLayoutEffect(() => {
    if (at && !ownsChooser(at.trigger)) {
      setAt(null);
      onOpenChange?.(false);
    }
  });
  const look =
    text === undefined
      ? { icon: children, ...(caption === undefined ? {} : { caption }) }
      : { text };
  const common = {
    ...look,
    label,
    "aria-haspopup": "menu" as const,
    "aria-expanded": at !== null,
    on: pressed === true,
    "aria-busy": busy || undefined,
    onMouseDown: keepFocus,
    onClick: (e: ReactMouseEvent<HTMLButtonElement>) => void open(e.currentTarget),
    onKeyDown: (e: ReactKeyboardEvent<HTMLButtonElement>) => {
      if (e.key !== "ArrowUp" || at) return;
      e.preventDefault();
      void open(e.currentTarget);
    },
  };
  return {
    open,
    view: tip ? (
      // the tip says more than the name: its own tooltip, the button's name unchanged
      <Tooltip title={tip}>
        <IconButton {...common} tooltip={false} />
      </Tooltip>
    ) : (
      <IconButton {...common} />
    ),
    menu: at && (
      <Menu
        at={at}
        placement="above"
        label={label}
        items={items}
        {...(width ? { width } : {})}
        onClose={() => {
          setAt(null);
          onOpenChange?.(false);
        }}
      />
    ),
  };
}

function commandItem(id: string, label?: UiText<"menu">): MenuEntry {
  const c = getCommands().find((item) => item.id === id);
  if (!c) throw new Error(`Missing transport command ${id}`);
  return {
    label: label ?? commandName(c),
    ...keyOf(shortcutIn(c).shortcut),
    ...(c.checked ? { checked: c.checked(), toggle: true } : {}),
    disabled: !isAvailable(c),
    onSelect: () => void runCommand(id),
  };
}

export function Transport({ fitScale }: { fitScale: number }) {
  const playing = useStore((s) => s.playback.playing);
  const speed = useStore((s) => s.playback.speed);
  const loop = useStore((s) => s.playback.loop);
  const dropping = useStore((s) => s.playback.dropping);
  const frame = useStore((s) => s.playback.frame);
  const project = useStore((s) => s.project);
  const zoom = useStore((s) => s.view.zoom);
  const safeZones = useStore((s) => s.view.safeZones);
  const showOptional = useSetting<boolean>(SAFE_ZONES_SHOW_OPTIONAL_ID);
  const showScrub = useSetting<boolean>(SCRUB_BAR_ID);
  const muted = useSetting<boolean>(PREVIEW_MUTED_ID);
  const zoneApps = useZoneApps();
  // The chooser's list is fixed while it is open: a library read that ends later (slower than
  // its wait, FRESH_WAIT_MS or FIRST_WAIT_MS) shows on the next open, so no row moves under the
  // pointer.
  const [openApps, setOpenApps] = useState<ZoneApp[] | null>(null);
  const { full } = usePreviewUi();
  const [editingFrame, setEditingFrame] = useState(false);
  const { width, height } = useVideoSize();
  const format = useTimeFormat();
  const fps = project?.fps ?? 30;
  const last = Math.max(0, (project?.length ?? 1) - 1);
  const widest = readoutFrame(last, fps);

  const dpr = window.devicePixelRatio || 1;
  const zoomPct = Math.round((zoom === "fit" ? fitScale * dpr : zoom) * 100);
  const set = (fn: () => void) => () => fn();
  const zoomItems: MenuEntry[] = (["fit", 0.25, 0.5, 1, 2] as const).map((z) => ({
    label: z === "fit" ? t("preview.zoom.fit") : percent(z),
    checked: zoom === z,
    onSelect: set(() => useStore.getState().setZoom(z)),
  }));
  const chosenApp = zoneChoice(zoneApps, safeZones, { width, height }).app;
  const safeItems = safeZonesMenu({
    apps: openApps ?? zoneApps,
    state: safeZones,
    showOptional,
    video: { width, height },
    folderIcon: <FolderIcon />,
    run: (id) => void runZoneCommand(id),
  });

  const { row, fit } = useTransportFit();
  const more = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number; fit: typeof fit } | null>(null);
  const zones = useChooser({
    label: t("preview.safeZones"),
    caption: chosenApp ? userText(chosenApp.name) : t("preview.safeZones.noneValue"),
    items: safeItems,
    pressed: chosenApp !== null,
    width: "chooser",
    beforeOpen: zonesBeforeOpen,
    onOpenChange: (on) => setOpenApps(on ? currentZoneApps() : null),
    children: <SafeZonesIcon />,
  });
  const zoomMenu = useChooser({
    label: t("preview.zoom"),
    tip: t("preview.zoom.tip", { ctrl: keyName("Ctrl") }),
    items: zoomItems,
    text: zoom === "fit" ? t("preview.zoom.fitValue") : percent(zoomPct / 100),
  });
  const fullscreen = full
    ? t("command.view.exitPreviewFullscreen")
    : t("command.view.previewFullscreen");
  const overflow: MenuEntry[] = [];
  if (!fit.readout) overflow.push(commandItem("playback.goTo"));
  if (!fit.steps)
    overflow.push(commandItem("playback.stepBack"), commandItem("playback.stepForward"));
  if (!fit.ends) overflow.push(commandItem("playback.start"), commandItem("playback.end"));
  if (!fit.mute) overflow.push(commandItem("playback.mute"));
  if (!fit.tools) {
    overflow.push(
      commandItem("playback.loop"),
      {
        label: t("preview.safeZones"),
        onSelect: () => more.current && void zones.open(more.current),
      },
      {
        label: t("preview.zoom"),
        onSelect: () => more.current && void zoomMenu.open(more.current),
      },
      commandItem("view.previewFullscreen", fullscreen),
    );
  }
  if (fit.export === "menu") overflow.push(commandItem("file.export"));
  // someone who hears nothing sees why, also where the button itself had no room
  const mutedInMore = muted && !fit.mute;
  const moreName = mutedInMore
    ? t("preview.more.muted", { count: overflow.length })
    : t("preview.more", { count: overflow.length });
  useLayoutEffect(() => {
    if (at && at.fit !== fit) setAt(null);
  }, [fit, at]);

  return (
    <div className="k-transport" data-transport-bar>
      {showScrub && <ScrubBar />}
      <div
        className="k-transport-row"
        ref={row}
        data-lean={!fit.detail || undefined}
        data-tiny={!fit.time || undefined}
        data-compact={!fit.readout || undefined}
      >
        {/* seen as the status bar's badge (E26); said here, where playback is */}
        <Announce>{dropping ? t("status.dropping") : ""}</Announce>
        <div
          className={
            "k-transport-time" +
            (editingFrame ? " k-transport-time--editing" : "") +
            // the frame number beside it already says it: the time shows only where it is hidden
            (format === "frames" ? " k-transport-time--frames" : "")
          }
        >
          {/* held as wide as an hour's time (or the project's, when longer): a longer time, or a
              length that follows the clips, never moves or widens anything (readoutFrame) */}
          <span
            className="k-timecode-room"
            style={{ "--k-timecode-room": timeChars(widest, fps, "timecode") } as CSSProperties}
          >
            <span
              className="k-timecode"
              data-timecode
              style={{ "--k-timecode-ch": timeChars(widest, fps, format) } as CSSProperties}
            >
              {formatTime(frame, fps, format)}
            </span>
          </span>
          <span className="k-timecode-frame" data-frame-readout>
            <FrameReadout
              available={fit.time}
              frame={frame}
              chars={String(widest).length}
              onEditingChange={setEditingFrame}
            />
            <span
              className="k-timecode-total"
              style={{ "--k-total-ch": String(widest).length + 3 } as CSSProperties}
            >
              {" "}
              / {last}
            </span>
          </span>
          <span className="k-transport-speed">{playing && speed !== 1 && <>{speed}×</>}</span>
        </div>
        <div className="k-transport-controls">
          <TransportButton id="playback.start" out={!fit.ends} icon={<ToStartIcon />} />
          <TransportButton id="playback.stepBack" out={!fit.steps} icon={<StepBackIcon />} />
          <TransportButton
            id="playback.toggle"
            icon={playing ? <PauseIcon size="lg" /> : <PlayIcon size="lg" />}
            label={playing ? t("preview.pause") : t("preview.play")}
            size="lg"
          />
          <TransportButton id="playback.stepForward" out={!fit.steps} icon={<StepForwardIcon />} />
          <TransportButton id="playback.end" out={!fit.ends} icon={<ToEndIcon />} />
        </div>
        <div className="k-transport-tools">
          <TransportButton
            id="playback.mute"
            out={!fit.mute}
            icon={muted ? <SpeakerOffIcon /> : <SpeakerIcon />}
            pressed={muted}
          />
          <div className="k-transport-options" data-out={!fit.tools || undefined}>
            <TransportButton id="playback.loop" icon={<LoopIcon />} pressed={loop} />
            {zones.view}
            {zoomMenu.view}
            <TransportButton
              id="view.previewFullscreen"
              icon={full ? <CollapseIcon /> : <ExpandIcon />}
              label={fullscreen}
            />
          </div>
          <ExportButton shows={fit.export} />
          <div
            className="k-transport-more"
            data-navigation-only={fit.tools || undefined}
            data-out={overflow.length === 0 || undefined}
            data-more-compact=""
          >
            <MoreButton
              ref={more}
              count={overflow.length}
              label={moreName}
              {...(mutedInMore ? { state: <SpeakerOffIcon /> } : {})}
              expanded={at !== null}
              onOpen={() => {
                const r = more.current?.getBoundingClientRect();
                if (r) setAt({ x: r.right, y: r.top, fit });
              }}
            />
          </div>
          {zones.menu}
          {zoomMenu.menu}
          {at && at.fit === fit && (
            <Menu
              at={at}
              align="end"
              placement="above"
              label={moreName}
              items={overflow}
              onClose={() => setAt(null)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

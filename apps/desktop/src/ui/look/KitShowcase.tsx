/**
 * The kit on one page (shown at `#kit`), for reviewing the look with the owner and for screenshot
 * checks at 1280x800 and 4K. Not a product screen.
 */

import { formatColor } from "@kinetic/engine";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { t, userText } from "../../shared/strings/index.js";
import {
  AgentIcon,
  AlertIcon,
  BellIcon,
  BellOffIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  CodeIcon,
  CollapseIcon,
  ComputerIcon,
  EditIcon,
  ErrorIcon,
  ExpandIcon,
  ExportIcon,
  ExtensionIcon,
  EyeIcon,
  EyeOffIcon,
  FileMissingIcon,
  FilterIcon,
  FolderIcon,
  FontIcon,
  HistoryIcon,
  ImageIcon,
  InfoIcon,
  KeepOnTopIcon,
  KeyframeIcon,
  LayoutIcon,
  LinkIcon,
  LockIcon,
  LoopIcon,
  MagnetIcon,
  MoreIcon,
  OpensIcon,
  OutsideIcon,
  PanelIcon,
  PauseIcon,
  PersonIcon,
  PinIcon,
  PlayIcon,
  PlusIcon,
  ResetIcon,
  RestartIcon,
  SafeZonesIcon,
  SearchIcon,
  SelectClipIcon,
  SelectionIcon,
  SettingsIcon,
  ShieldAlertIcon,
  SoloIcon,
  SoundIcon,
  SpeakerIcon,
  SpeakerOffIcon,
  StepBackIcon,
  StepForwardIcon,
  StopIcon,
  ToEndIcon,
  ToStartIcon,
  UnsavedIcon,
} from "./icons.js";
import { Badge, BadgeSlot } from "./kit/Badge.js";
import { BadgeGroup, BadgeWordsProvider } from "./kit/BadgeGroup.js";
import { Button } from "./kit/Button.js";
import { CardPicker } from "./kit/CardPicker.js";
import { Checkbox } from "./kit/Checkbox.js";
import { ColorField } from "./kit/ColorField.js";
import { ConfirmDialog } from "./kit/ConfirmDialog.js";
import { Dialog } from "./kit/Dialog.js";
import { DialogFoot } from "./kit/DialogFoot.js";
import { EmptyState } from "./kit/EmptyState.js";
import { Fieldset } from "./kit/Fieldset.js";
import { FileTabs } from "./kit/FileTabs.js";
import { FoldHeader } from "./kit/FoldHeader.js";
import { HeaderRow } from "./kit/HeaderRow.js";
import { IconButton } from "./kit/IconButton.js";
import { InlineNumber } from "./kit/InlineNumber.js";
import { Kbd } from "./kit/Kbd.js";
import { KeyButton } from "./kit/KeyButton.js";
import { KeyCaps } from "./kit/KeyCaps.js";
import { Menu } from "./kit/Menu.js";
import { MenuRow, type MenuRowProps } from "./kit/MenuRow.js";
import { MORE_COMPACT, MoreButton } from "./kit/MoreButton.js";
import { Notice } from "./kit/Notice.js";
import { NumberField } from "./kit/NumberField.js";
import { Popover } from "./kit/Popover.js";
import { ProgressBar } from "./kit/ProgressBar.js";
import { Quiet } from "./kit/Quiet.js";
import { RowButton } from "./kit/RowButton.js";
import { Scrubber } from "./kit/Scrubber.js";
import { SearchField } from "./kit/SearchField.js";
import { SectionList } from "./kit/SectionList.js";
import { SectionSwitch } from "./kit/SectionSwitch.js";
import { SegmentedControl, SegmentSelect } from "./kit/SegmentedControl.js";
import { Select } from "./kit/Select.js";
import { Slider } from "./kit/Slider.js";
import { StatusItem } from "./kit/StatusItem.js";
import { TextField } from "./kit/TextField.js";
import { TimelineClip, Wave } from "./kit/TimelineClip.js";
import { TimelineLane } from "./kit/TimelineLane.js";
import { Toast, type ToastAction, ToastStack } from "./kit/Toast.js";
import { Toggle } from "./kit/Toggle.js";
import { Tooltip } from "./kit/Tooltip.js";
import type { Text } from "./kit/text.js";
import { useViewport, Viewport } from "./kit/Viewport.js";
import { Announce, VisuallyHidden } from "./kit/VisuallyHidden.js";

/** Sample words: the showcase shows the kit, not app copy, so its words are data, not strings keys. */
const u = userText;

type Safe = "none" | "tiktok" | "shorts" | "reels";

/** The CardPicker's samples: shapes at real template sizes, some names longer than a card. */
const WIDE = { width: 1920, height: 1080 };
const TALL = { width: 1080, height: 1920 };
const SQUARE = { width: 1080, height: 1080 };
const FEED = { width: 1080, height: 1350 };
const TWO_CARDS = [
  { id: "blank", name: u("Blank"), shape: WIDE },
  { id: "example", name: u("Example"), shape: TALL },
];
const MANY_CARDS = [
  ...TWO_CARDS,
  ...(
    [
      ["Product reveal, vertical", TALL],
      ["Title card", WIDE],
      ["Lower third", WIDE],
      ["Countdown", SQUARE],
      ["Quote card", FEED],
      ["Kinetic type", TALL],
      ["Chart story", WIDE],
      ["Podcast clip", SQUARE],
      ["End screen", WIDE],
      ["Logo sting", SQUARE],
      ["Recipe steps", TALL],
      ["Map flyover", WIDE],
      ["Before and after", SQUARE],
      ["Event promo", FEED],
      ["Tutorial intro", WIDE],
      ["Sale banner", WIDE],
      ["Testimonial", FEED],
      ["Weather report", WIDE],
      ["Score update", TALL],
      ["Credits roll", WIDE],
      ["Photo slideshow", SQUARE],
      ["Album teaser", SQUARE],
      ["Channel trailer", WIDE],
      ["Year in review", TALL],
      ["Launch countdown", TALL],
      ["Subscribe reminder", TALL],
      ["Talking points", WIDE],
      ["Split screen", WIDE],
    ] as const
  ).map(([name, shape]) => ({ id: name, name: u(name), shape })),
];
/** A Menu row of the showcase: every gutter, mark and key case, as the palette shows them. */
type SampleRow = Omit<
  MenuRowProps,
  "id" | "active" | "description" | "onPick" | "onHover" | "title"
> & {
  title: string;
};
const MENU_ROWS: SampleRow[] = [
  { title: "Interface Size", gutter: "setting", opens: true, value: "110%" },
  { title: "Loop Playback", gutter: "check", checked: true, shortcut: "Shift+L" },
  { title: "Go to Frame…", gutter: null, shortcut: "G" },
  { title: "Redo", gutter: null, shortcut: "Ctrl+Shift+Z" },
  {
    title: "Refresh Checks",
    gutter: null,
    shortcut: "Ctrl+Alt+Shift+R",
    source: "Check Count",
    tip: u("Added by Check Count"),
  },
  { title: "Go to Line…", gutter: null, shortcut: "Ctrl+L", dimmed: true },
  { title: "Open Recent: Intro", gutter: "folder", opens: true },
  { title: "Open Project…", gutter: null, opens: true, shortcut: "Ctrl+O" },
  {
    title: "Safe Zones: Agency brand kit for vertical stories, reels and shorts",
    gutter: "check",
    checked: true,
  },
  { title: "Show Preview", gutter: "panel", opens: true },
  { title: "Edit Layout", gutter: "layout" },
  { title: "Full Screen", gutter: "check", checked: false, shortcut: "F11" },
  { title: "Back 1 Second", gutter: null, shortcut: "Shift+ArrowLeft" },
  // a key name wider than its slot: the slot widens, the cap is never cut
  { title: "Next Page", gutter: null, shortcut: "Ctrl+PageDown" },
  {
    title: "Language of menus, dialogs and every other word",
    gutter: "setting",
    opens: true,
    value: "Deutsch",
  },
  {
    title: "Time Format",
    gutter: "setting",
    opens: true,
    value: "Timecode with frames and fields",
  },
  { title: "Include System Info", gutter: "setting", opens: true, value: "On" },
];
/** The rows at 390 px: the widest keys, a value, a check. */
const NARROW_ROWS = MENU_ROWS.filter((r) =>
  ["Refresh Checks", "Interface Size", "Loop Playback", "Include System Info"].includes(r.title),
);

function MenuRows({ rows, label, narrow }: { rows: SampleRow[]; label: string; narrow?: boolean }) {
  const [active, setActive] = useState(0);
  return (
    <div
      role="listbox"
      aria-label={label}
      className={narrow ? "k-kit-menurows k-kit-menurows--narrow" : "k-kit-menurows"}
    >
      {rows.map(({ title, ...r }, i) => (
        <MenuRow
          key={title}
          {...r}
          id={`kit-menurow-${narrow ? "n" : "w"}-${i}`}
          title={u(title)}
          active={i === active}
          description={u(r.dimmed ? "Needs the Code panel on screen" : "Runs the command")}
          onPick={() => {}}
          onHover={() => setActive(i)}
        />
      ))}
    </div>
  );
}

/** One icon on the page, named. */
function Tile({ name, children }: { name: string; children: ReactNode }) {
  return (
    <figure className="k-kit-tile">
      <span className="k-kit-tile-icons">{children}</span>
      <figcaption>{name}</figcaption>
    </figure>
  );
}

/** What the status bar holds on the showcase page (instead of the app's own items). */
export function KitStatus() {
  return (
    <>
      <StatusItem>Frame 124</StatusItem>
      <StatusItem>00:04.03</StatusItem>
      <StatusItem>2×</StatusItem>
      <StatusItem tone="warn">Dropping frames</StatusItem>
      <BadgeGroup
        label={u("2 errors")}
        onClick={() => undefined}
        badges={[<Badge key="error" name="error" tone="bad" icon={<ErrorIcon />} count={2} />]}
      />
    </>
  );
}

/**
 * A Viewport over a sheet of 16 by 9 units (`--k-kit-viewport-unit` each at scale 1). It starts
 * at 32 pixels a unit, bigger than its box, so there is something to drag, wheel or pinch to;
 * double-click fits it. The view is the demo's own state: the Viewport is always controlled.
 */
function ViewportDemo() {
  const [scale, setScale] = useState<number | "fit">(32);
  const [center, setCenter] = useState<{ x: number; y: number } | null>(null);
  const view = useViewport({
    axis: "xy",
    min: 2,
    max: 64,
    content: { w: 16, h: 9 },
    scale,
    onScale: setScale,
    center,
    onCenter: setCenter,
    leftDrag: true,
  });
  return (
    <Viewport view={view} className="k-kit-viewport" onDoubleClick={view.fit}>
      <div
        className="k-kit-viewport-sheet"
        style={{ "--k-kit-vp-unit": view.scale } as CSSProperties}
      />
    </Viewport>
  );
}

/** Folding section headers (the Inspector's): one open with a finding, one folded, and a
    modifier's with its on/off switch (SectionSwitch). */
function FoldDemo() {
  const [open, setOpen] = useState([true, false]);
  const [shadowOn, setShadowOn] = useState(true);
  const toggle = (i: number) => (all: boolean) =>
    setOpen((o) => (all ? o.map(() => !o[i]) : o.map((v, j) => (j === i ? !v : v))));
  const keys = <KeyframeIcon shape="linear" mark="between" />;
  return (
    <div className="k-kit-fold" data-kit-fold>
      <FoldHeader
        title={u("Lower Third")}
        open={open[0] ?? true}
        onToggle={toggle(0)}
        controls="kit-fold-a"
        badges={[
          <Badge key="w" name="findings" tone="warn" icon={<AlertIcon />} count={1} />,
          null,
        ]}
        badgeWords={u("1 Live Checks finding")}
      />
      <FoldHeader
        title={u("Transform")}
        open={open[1] ?? false}
        onToggle={toggle(1)}
        controls="kit-fold-b"
        badges={[null, <Badge key="k" name="animated" tone="dim" icon={keys} count={2} />]}
        badgeWords={u("2 animated values")}
      />
      <FoldHeader
        level={2}
        title={u("Shadow")}
        open={open[0] ?? true}
        onToggle={toggle(0)}
        controls="kit-fold-c"
        extra={
          <SectionSwitch
            title={u("Shadow")}
            tip={u("Shadow on: drawn on the clip")}
            checked={shadowOn}
            onChange={setShadowOn}
          />
        }
      />
    </div>
  );
}

/** Colour rows and keyframe buttons: the Inspector's rows, on their own state. */
function ColorKeyDemo() {
  const [fill, setFill] = useState(formatColor([255, 106, 77, 255]));
  const [stroke, setStroke] = useState<string | null>(null);
  const [shadow, setShadow] = useState(formatColor([0, 0, 0, 153]));
  const [key, setKey] = useState<"off" | "between" | "on-key">("between");
  const easings = ["linear", "eased", "hold", "custom"] as const;
  const noop = () => {};
  return (
    <div className="k-kit-colors" data-kit-colorkey>
      <ColorField name={u("Fill")} value={fill} onChange={setFill} />
      <ColorField
        name={u("Stroke")}
        value={stroke ?? formatColor([58, 141, 222, 255])}
        mixed={stroke === null}
        onChange={setStroke}
      />
      <ColorField name={u("Shadow")} value={shadow} onChange={setShadow} />
      <ColorField name={u("Disabled")} value={fill} onChange={noop} disabled />
      {/* held in its error, so the floating tip is in the snapshots; room kept under it */}
      <div className="k-kit-tiproom">
        <ColorField
          name={u("Invalid")}
          value={fill}
          onChange={noop}
          error={{ what: t("kit.colorField.hexWhat"), fix: t("kit.colorField.hexFix") }}
        />
      </div>
      <div className="k-kit-row">
        {easings.map((easing) => (
          <KeyButton
            key={easing}
            state={easing === "linear" ? key : "on-key"}
            easing={easing}
            onToggle={() => setKey(key === "on-key" ? "off" : "on-key")}
            onPrev={() => setKey("between")}
            onNext={() => setKey("between")}
            hasPrev={easing !== "linear"}
            hasNext={easing !== "custom"}
          />
        ))}
        <KeyButton
          state="off"
          easing="linear"
          onToggle={noop}
          onPrev={noop}
          onNext={noop}
          hasPrev={false}
          hasNext={false}
        />
        <KeyButton
          state="between"
          easing="eased"
          onToggle={noop}
          onPrev={noop}
          onNext={noop}
          hasPrev
          hasNext
          disabled
        />
        <ChevronLeftIcon />
        <ChevronRightIcon />
        <KeyframeIcon shape="linear" mark="off" />
      </div>
    </div>
  );
}

/**
 * Notes a gesture's start and end on `el` (`data-kit-gestures`, e.g. "start end:false"), so the
 * real-window tests can see how many times, and how, a drag ended.
 */
function logGesture(el: HTMLElement | null, what: string): void {
  if (el) el.dataset.kitGestures = `${el.dataset.kitGestures ?? ""} ${what}`.trim();
}

export function KitShowcase({
  toast,
}: {
  toast: (text: Text<"toast">, tone?: "ok" | "bad" | "info", actions?: ToastAction[]) => void;
}) {
  // The picture has one toast with choices, raised here through the kit's own Toast, so the
  // look baselines do not depend on when the app raises its own (the Compact suggestion waits
  // for a project, which the showcase never has).
  const sampleRaised = useRef(false);
  useEffect(() => {
    if (sampleRaised.current) return;
    sampleRaised.current = true;
    // sample words, pinned: the look baselines (linux-ci ones come from CI) show this toast, so
    // a reword of the app's own Compact suggestion doesn't move them
    toast("The Compact layout fits this window better" as unknown as Text<"toast">, "info", [
      { label: t("layout.compact.use"), run: () => {} },
      { label: t("layout.compact.dismiss"), run: () => {} },
    ]);
  }, [toast]);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [name, setName] = useState("hello-short");
  const [words, setWords] = useState("Two lines,\none text");
  const [fps, setFps] = useState(30);
  const [frame, setFrame] = useState(124);
  const [playhead, setPlayhead] = useState(124);
  const [range, setRange] = useState<[number, number]>([60, 330]);
  const [x, setX] = useState(640);
  const [rotation, setRotation] = useState(12.5);
  const [spacing, setSpacing] = useState<number | null>(null);
  const spacingWasMixed = useRef(false);
  const fieldsBox = useRef<HTMLDivElement>(null);
  const scrubbersBox = useRef<HTMLDivElement>(null);
  const [safe, setSafe] = useState<Safe>("tiktok");
  const [source, setSource] = useState<"photo" | "sound" | "font">("photo");
  const [snap, setSnap] = useState(true);
  const [size, setSize] = useState(100);
  const [withLog, setWithLog] = useState(true);
  const [preset, setPreset] = useState("Kate");
  const [dialog, setDialog] = useState(false);
  const [dontAsk, setDontAsk] = useState(false);
  const [fullScreen, setFullScreen] = useState(true);
  const [quality, setQuality] = useState<"draft" | "half" | "full">("half");
  const [section, setSection] = useState<"appearance" | "editing" | "video">("appearance");
  const [fileTab, setFileTab] = useState<"title" | "chart">("title");
  const [scope, setScope] = useState<"app" | "project">("app");
  const [template, setTemplate] = useState("blank");
  const [manyTemplate, setManyTemplate] = useState<string>("Product reveal, vertical");
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const menuButton = useRef<HTMLSpanElement>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);
  const [aboveAt, setAboveAt] = useState<{ x: number; y: number } | null>(null);
  const aboveButton = useRef<HTMLSpanElement>(null);
  const closeAbove = useCallback(() => setAboveAt(null), []);
  const viewItems = [
    { label: u("Zoom to Fit"), shortcut: "Shift+Z", onSelect: () => {} },
    { label: u("Actual Size"), shortcut: "Ctrl+1", onSelect: () => {} },
    { separator: true as const },
    // a checked item (exemplar E02): checked while on, its check in the item's leading padding
    {
      label: u("Full Screen"),
      shortcut: "F11",
      checked: fullScreen,
      toggle: true,
      onSelect: () => setFullScreen(!fullScreen),
    },
    { label: u("Reset Layout"), disabled: true, onSelect: () => {} },
  ];

  // the footer's feedback slot at the left is held empty: the buttons stay where they are
  const dialogFooter = (close: () => void) => (
    <DialogFoot said={null}>
      <Button onClick={close}>Cancel</Button>
      <Button variant="primary" onClick={close}>
        Save
      </Button>
    </DialogFoot>
  );
  const [cardQuery, setCardQuery] = useState("");
  const dialogBody = (
    <>
      <NumberField
        label={u("Interface size")}
        value={100}
        onChange={() => {}}
        min={80}
        max={200}
        unit={u("%")}
      />
      <Toggle label={u("Reopen the last project")} checked onChange={() => {}} />
    </>
  );

  return (
    <div className="k-kit">
      <section className="k-kit-panel" aria-label="Transport and buttons">
        <h3 className="k-kit-head">Buttons</h3>
        <div className="k-kit-row">
          <IconButton
            icon={playing ? <PauseIcon /> : <PlayIcon />}
            label={playing ? u("Pause") : u("Play")}
            shortcut="Space"
            onClick={() => setPlaying(!playing)}
          />
          <IconButton
            icon={<LoopIcon />}
            label={u("Loop")}
            shortcut="Ctrl+L"
            pressed={loop}
            onClick={() => setLoop(!loop)}
          />
          <IconButton icon={<SettingsIcon />} label={u("Settings")} shortcut="Ctrl+," />
          <IconButton size="sm" icon={<SettingsIcon size="sm" />} label={u("Settings (small)")} />
          <IconButton size="row" icon={<SettingsIcon size="sm" />} label={u("Settings (row)")} />
          <IconButton text={u("100%")} label={u("Zoom")} />
          <span className="k-kit-gap" />
          <Button variant="primary" onClick={() => toast(u("Project opened"), "ok")}>
            Open project…
          </Button>
          <Button onClick={() => setDialog(true)}>Settings…</Button>
          <Button variant="ghost">Reset</Button>
          <Button variant="danger" onClick={() => toast(u("Layout preset deleted"), "bad")}>
            Delete preset
          </Button>
          <Button disabled>Export</Button>
          <Button size="sm" icon={<FolderIcon />}>
            Small
          </Button>
        </div>
        <h3 className="k-kit-head">Fields</h3>
        <div className="k-kit-grid">
          <TextField
            label={u("Project name")}
            value={name}
            onChange={setName}
            hint={u("Folder name")}
          />
          <NumberField
            label={u("Frame rate")}
            value={fps}
            onChange={setFps}
            min={1}
            max={120}
            unit={u("fps")}
          />
          <Select
            label={u("Safe area")}
            value={safe}
            onChange={setSafe}
            options={[
              { value: "none", label: u("None") },
              { value: "tiktok", label: u("TikTok") },
              { value: "shorts", label: u("YouTube Shorts") },
              { value: "reels", label: u("Instagram Reels") },
            ]}
          />
          <TextField
            label={u("Editor command")}
            value="kate --line {line}"
            onChange={() => {}}
            error={u("Add {file} so the editor knows which file to open")}
          />
          <TextField label={u("Text")} multiline value={words} onChange={setWords} />
          <Select
            label={u("Source")}
            value={source}
            onChange={setSource}
            pictures
            options={[
              { value: "photo", label: u("Beach photo"), picture: <ImageIcon /> },
              { value: "sound", label: u("Sound of waves"), picture: <SoundIcon /> },
              { value: "font", label: u("Inter Bold"), picture: <FontIcon />, separated: true },
            ]}
          />
        </div>
        <div className="k-kit-row">
          {/* The palette's ask stage: a bare Dialog (no header) holding a TextField with the
              command's name as a chip (a pointer-only Back), figures, an error pair on its
              reserved line and the Enter key as a pointer-only button */}
          <Dialog inline open bare title={u("Command Palette")} onClose={() => {}}>
            <TextField
              label={u("Go to Frame, editing")}
              prefix={u("Go to Frame")}
              onPrefix={() => {}}
              enterButton
              onEnter={() => {}}
              figures
              reserveError
              value="4x0"
              onChange={() => {}}
              hint={u("Type a frame, a time like 0:02.10, or seconds like 2s")}
              error={{
                what: u("Not a frame."),
                fix: u("Type 0–1439, a time like 0:02.10, or seconds like 2s."),
              }}
            />
          </Dialog>
          {/* a name longer than the chip's widest ends in "…" (its whole words in the tooltip) */}
          <Dialog inline open bare title={u("Command Palette")} onClose={() => {}}>
            <TextField
              label={u("Set Preview Zoom Percentage, editing")}
              prefix={u("Set Preview Zoom Percentage")}
              onPrefix={() => {}}
              enterButton
              onEnter={() => {}}
              figures
              reserveError
              value="100"
              onChange={() => {}}
              hint={u("Type a percentage")}
            />
          </Dialog>
        </div>
        <div className="k-kit-row">
          <Toggle label={u("Snap to frames")} checked={snap} onChange={setSnap} />
          <Toggle label={u("Show safe area")} checked={false} onChange={() => {}} />
          <span className="k-kit-frame">
            <InlineNumber
              value={frame}
              min={0}
              max={1439}
              onCommit={setFrame}
              valueLabel={u(`Frame ${frame}`)}
              label={u("Go to Frame")}
              hint={u("Double-click to edit")}
              shortcut="G"
              error={{ what: u("Not a frame."), fix: u("Type 0–1439.") }}
            />
            <span className="k-kit-frame-total"> / 1439</span>
          </span>
        </div>
        <div className="k-kit-grid" data-kit-fields ref={fieldsBox}>
          <InlineNumber
            name={u("X")}
            value={x}
            onCommit={setX}
            onGestureStart={() => logGesture(fieldsBox.current, "start")}
            onGestureEnd={(kept) => logGesture(fieldsBox.current, `end:${kept}`)}
            unit={u("px")}
            scrub
            error={{ what: u("Not a number."), fix: u("Type a number.") }}
          />
          <InlineNumber
            name={u("Rotation")}
            value={rotation}
            onCommit={setRotation}
            step={0.5}
            min={-3600}
            max={3600}
            unit={u("°")}
            scrub
            error={{ what: u("Not a number."), fix: u("Type -3600 to 3600.") }}
          />
          <InlineNumber
            name={u("Letter spacing")}
            value={spacing ?? 0}
            mixed={spacing === null}
            onCommit={setSpacing}
            onGestureEnd={(kept) => {
              // a cancelled scrub puts every clip's own value back: here, the mixed state
              if (!kept && spacingWasMixed.current) setSpacing(null);
            }}
            onGestureStart={() => {
              spacingWasMixed.current = spacing === null;
            }}
            step={0.05}
            unit={u("em")}
            scrub
            error={{ what: u("Not a number."), fix: u("Type a number.") }}
          />
          <InlineNumber
            name={u("Blur")}
            value={0}
            onCommit={() => {}}
            min={0}
            max={100}
            unit={u("px")}
            scrub
            disabled
            error={{ what: u("Not a number."), fix: u("Type 0 to 100.") }}
          />
          <Quiet on>
            <InlineNumber
              name={u("Radius")}
              value={4}
              onCommit={() => {}}
              min={0}
              max={100}
              unit={u("px")}
              error={{ what: u("Not a number."), fix: u("Type 0 to 100.") }}
            />
          </Quiet>
        </div>
        <ColorKeyDemo />
        <h3 className="k-kit-head">Choices</h3>
        <div className="k-kit-grid">
          <Slider
            label={u("Interface size")}
            hint={u("Applies as you drag")}
            min={80}
            max={200}
            step={5}
            value={size}
            valueText={(v) => u(`${v} percent`)}
            onChange={setSize}
            onCommit={() => {}}
          />
          <div className="k-kit-col">
            <Checkbox label={u("Include output log")} checked={withLog} onChange={setWithLog} />
            <Checkbox
              label={u("Include system info")}
              checked={false}
              disabled
              title={u("This report has no system info")}
              onChange={() => {}}
            />
          </div>
          <Fieldset legend={u("Presets")}>
            {["Kate", "VS Code"].map((p) => (
              <Button key={p} onClick={() => setPreset(p)} disabled={preset === p}>
                {p}
              </Button>
            ))}
          </Fieldset>
          <div className="k-kit-col">
            <RowButton className="k-kit-rowbtn" onClick={() => toast(u("Project opened"), "ok")}>
              <span>hello-short</span>
              <Kbd>Ctrl+O</Kbd>
            </RowButton>
          </div>
        </div>
        {/* Two to four choices that apply at once: every segment as wide as the widest; a
            disabled one says why in its tooltip */}
        <div className="k-kit-row">
          <span data-kit-seg="scope">
            <SegmentedControl
              label={u("Settings for")}
              options={[
                { value: "app", title: u("App") },
                {
                  value: "project",
                  title: u("Project"),
                  disabled: true,
                  disabledReason: u("Open a project to change its settings."),
                },
              ]}
              value={scope}
              onChange={setScope}
            />
          </span>
          <span data-kit-seg="quality">
            <SegmentedControl
              label={u("Preview quality")}
              options={[
                { value: "draft", title: u("Draft") },
                { value: "half", title: u("Half") },
                { value: "full", title: u("Full Quality") },
              ]}
              value={quality}
              onChange={setQuality}
              onRepeat={setQuality}
            />
          </span>
          {/* the same choice as a settings row shows it when its titles would be cut
              (whenCut="select"): a disabled choice stays listed, disabled */}
          <span data-kit-seg="select">
            <SegmentSelect
              label={u("Preview quality")}
              options={[
                { value: "draft", title: u("Draft") },
                { value: "half", title: u("Half") },
                {
                  value: "full",
                  title: u("Full Quality"),
                  disabled: true,
                  disabledReason: u("Needs a project open."),
                },
              ]}
              value={quality}
              onChange={setQuality}
            />
          </span>
        </div>
        {/* What a row had no room for (a narrow tab strip's hidden tabs): the button (compact:
            the chevron alone), and the list it opens, a name and an X on each row */}
        <h3 className="k-kit-head">Lists and scrubbers</h3>
        <div className="k-kit-row">
          <MoreButton count={2} label={u("2 more tabs")} expanded={false} onOpen={() => {}} />
          <span {...{ [MORE_COMPACT]: "" }}>
            <MoreButton count={3} label={u("3 more tabs")} expanded={false} onOpen={() => {}} />
          </span>
          {/* Open files, one shown (the Code Editor): a fixed-width name, one slot for the dirty
              dot or the close X */}
          <span data-kit-filetabs>
            <FileTabs
              label={u("Open files")}
              value={fileTab}
              onChange={setFileTab}
              onClose={() => {}}
              closeKeys="Control+W"
              more={{
                label: (n) => u(`${n} more files`),
                list: u("More open files"),
                close: (tab) => u(`Close ${tab.value}`),
              }}
              tabs={[
                {
                  value: "title",
                  name: u("TitleSlam.ts"),
                  listName: u("TitleSlam.ts"),
                  icon: <CodeIcon size="sm" />,
                  tip: u("components/TitleSlam.ts"),
                },
                {
                  value: "chart",
                  name: u("BarChart.ts"),
                  listName: u("BarChart.ts"),
                  icon: <CodeIcon size="sm" />,
                  tip: u("components/BarChart.ts: not saved yet"),
                  dirty: true,
                },
              ]}
            />
          </span>
          {/* Sections shown in a pane beside them (the Settings dialog): a badge slot each, for
              what a section holds (a search's matches), never a count of changed values */}
          <span data-kit-seclist className="k-kit-seclist">
            <SectionList
              label={u("Sections")}
              items={[
                {
                  value: "appearance",
                  title: u("Appearance"),
                  badge: { icon: <SearchIcon />, count: 2, words: u("2 matches") },
                },
                { value: "editing", title: u("Editing") },
                { value: "video", title: u("Video") },
              ]}
              value={section}
              onChange={setSection}
            />
          </span>
          <div className="k-kit-menu">
            <Menu
              inline
              at={{ x: 0, y: 0 }}
              label={u("More Tabs")}
              onClose={closeMenu}
              items={["Inspector", "Output"].map((name) => ({
                label: u(name),
                remove: { label: u(`Close ${name}`), onSelect: () => {} },
                onSelect: () => {},
              }))}
            />
          </div>
          <div className="k-kit-scrubbers" data-kit-scrubbers ref={scrubbersBox}>
            <Scrubber
              frames={450}
              value={playhead}
              onChange={setPlayhead}
              onGestureStart={() => logGesture(scrubbersBox.current, "start")}
              onGestureEnd={(kept) => logGesture(scrubbersBox.current, `end:${kept}`)}
              fps={30}
              format="seconds"
              ticks="auto"
              label={u("Playhead")}
            />
            <Scrubber
              frames={450}
              value={playhead}
              onChange={setPlayhead}
              inPoint={range[0]}
              outPoint={range[1]}
              onRangeChange={(i, o) => setRange([i, o])}
              fps={30}
              format="timecode"
              ticks="auto"
              label={u("Playhead")}
            />
            <Scrubber
              frames={1440}
              value={playhead}
              onChange={setPlayhead}
              fps={24}
              format="frames"
              ticks="auto"
              label={u("Playhead")}
            />
            <div className="k-kit-tlclips" data-kit-tlclips>
              <TimelineLane y={0} />
              <TimelineLane y={34} refused />
              <TimelineClip
                id="title"
                name={u("Title card")}
                label={u("Title card")}
                x={0}
                w={150}
                y={0}
                selected
                enabled
                keys={[
                  { id: "start", shape: "linear", selected: false, frame: 0, x: 8 },
                  { id: "end", shape: "eased", selected: false, frame: 12, x: 56 },
                ]}
                now={12}
                onSelect={() => {}}
              />
              <TimelineClip
                id="logo"
                name={u("Logo reveal with a long name")}
                label={u("Logo reveal with a long name")}
                x={160}
                w={110}
                y={0}
                selected={false}
                enabled={false}
                grouped
                keys={[]}
                onSelect={() => {}}
              />
              {/* colour labels (Task 37): a tint of the body; off keeps it whole under the hatch.
                  Grouped (pick B): the link badge; Outro rings as the pointed-at Logo's mate */}
              <TimelineClip
                id="lower-third"
                name={u("Lower third")}
                label={u("Lower third")}
                x={0}
                w={150}
                y={34}
                selected={false}
                enabled
                tint="teal"
                keys={[{ id: "lower", shape: "linear", selected: false, frame: 4, x: 40 }]}
                onSelect={() => {}}
              />
              <TimelineClip
                id="outro"
                name={u("Outro")}
                label={u("Outro")}
                x={160}
                w={110}
                y={34}
                selected={false}
                enabled={false}
                tint="teal"
                grouped
                mate
                keys={[]}
                onSelect={() => {}}
              />
            </div>
          </div>
          <ViewportDemo />
        </div>
        {/* Sections that fold (the Inspector): a band, the chevron first, badges always shown.
            A row of its own, so the scrubbers' widths (and the ruler labels under the brackets)
            never depend on it */}
        <div className="k-kit-row">
          <FoldDemo />
        </div>
        {/* a sound's waveform in a row's small place (the Assets panel) */}
        <div className="k-kit-wave">
          <Wave fill heights={[0.1, 0.5, 0.9, 0.6, 0.3, 0.7, 0.4, 0.8, 0.2, 0.05]} span={10} />
        </div>
      </section>

      <section className="k-kit-panel" aria-label="Menu and toasts">
        <h3 className="k-kit-head">Menu</h3>
        <div className="k-kit-row">
          <span ref={menuButton} className="k-kit-menu">
            <Button
              size="sm"
              data-kit="view-menu"
              aria-haspopup="menu"
              aria-expanded={menuAt !== null}
              onClick={() => {
                const r = menuButton.current?.getBoundingClientRect();
                const gap = Number.parseFloat(
                  getComputedStyle(document.documentElement).getPropertyValue("--k-space-1"),
                );
                if (r) setMenuAt({ x: r.left, y: r.bottom + gap });
              }}
            >
              View menu
            </Button>
          </span>
          {/* A chooser's button: an icon and a short name at one width (the Preview's Safe Zones) */}
          <IconButton icon={<SafeZonesIcon />} caption={u("None")} label={u("Safe Zones")} />
        </div>
        {menuAt && <Menu at={menuAt} label={u("View")} onClose={closeMenu} items={viewItems} />}
        <div className="k-kit-row">
          <span ref={aboveButton} className="k-kit-menu">
            <Button
              size="sm"
              aria-haspopup="menu"
              aria-expanded={aboveAt !== null}
              onClick={() => {
                const r = aboveButton.current?.getBoundingClientRect();
                if (r) setAboveAt({ x: r.left, y: r.top });
              }}
            >
              Menu above
            </Button>
          </span>
          <IconButton
            icon={<SafeZonesIcon />}
            caption={u("Agency brand kit for vertical stories")}
            label={u("Safe Zones")}
            on
          />
        </div>
        {aboveAt && (
          <Menu
            at={aboveAt}
            placement="above"
            label={u("View")}
            onClose={closeAbove}
            items={viewItems}
          />
        )}
        <div className="k-kit-menu">
          <Menu
            inline
            at={{ x: 0, y: 0 }}
            label={u("View")}
            onClose={closeMenu}
            items={viewItems}
          />
        </div>
        <div className="k-kit-menu">
          <Menu
            inline
            width="chooser"
            at={{ x: 0, y: 0 }}
            label={u("Safe Zones")}
            onClose={closeMenu}
            items={[
              { label: u("Reels"), checked: true, onSelect: () => {} },
              {
                label: u("TV 16:9"),
                checked: false,
                disabled: true,
                hint: u("Use with landscape video."),
                badge: {
                  icon: <FolderIcon size="sm" />,
                  label: u("From tv.json in the safe zones folder"),
                },
                onSelect: () => {},
              },
              {
                group: u("Viewer"),
                items: [{ label: u("Feed"), checked: true, onSelect: () => {} }],
              },
              { separator: true },
              { label: u("Crop Marks"), checked: true, toggle: true, onSelect: () => {} },
            ]}
          />
        </div>
        <h3 className="k-kit-head">Toasts</h3>
        <ToastStack inline label={u("Sample notifications")}>
          <Toast text={u("project.json reloaded")} tone="ok" onDismiss={() => {}} />
          <Toast text={u("2 components rebuilt")} onDismiss={() => {}} />
          <Toast text={u("Title.tsx failed to build")} tone="bad" onDismiss={() => {}} />
        </ToastStack>
        {/* A radio group of cards in a fixed-height scrolling grid: 30 cards (two and a half rows
            shown, cut names ending in an ellipsis), 2 cards (one row) and none (the search found
            nothing). In this column, with its heading as the column's first child, so the block
            fits beside the left column. The empty sample made the column, and so the page, taller:
            the shots that scroll to the page's end (kit-confirm, kit-menu-rows) moved up with it. */}
        <div className="k-kit-col k-kit-cardpickers">
          <h3 className="k-kit-head">CardPicker</h3>
          {/* the HeaderRow over it: its label, a SearchField, the held spot of a ⋯ menu */}
          <HeaderRow
            label={u("Start From")}
            labelId="kit-cards-head"
            searchWidth="fixed"
            search={
              <SearchField
                label={u("Search Templates")}
                placeholder={u("Search templates")}
                query={cardQuery}
                onQuery={setCardQuery}
              />
            }
          />
          <CardPicker
            labelledBy="kit-cards-head"
            items={MANY_CARDS}
            value={manyTemplate}
            onChange={setManyTemplate}
            rowsFor={MANY_CARDS.length}
          />
          <CardPicker
            label={u("Two templates")}
            items={TWO_CARDS}
            value={template}
            onChange={setTemplate}
            rowsFor={TWO_CARDS.length}
          />
          <CardPicker
            label={u("No match")}
            items={[]}
            value="blank"
            onChange={setTemplate}
            rowsFor={TWO_CARDS.length}
            empty={u("No templates match")}
          />
        </div>
      </section>

      <section className="k-kit-panel k-kit-wide" aria-label="Empty state">
        <EmptyState
          tone="ok"
          title={u("All checks pass")}
          hint={u("Validation, build and render errors show up here as you work.")}
        />
      </section>

      <section className="k-kit-panel k-kit-wide" aria-label="Menu rows" data-kit-menurows>
        <h3 className="k-kit-head">Menu rows</h3>
        <div className="k-kit-row k-kit-row--top">
          <MenuRows rows={MENU_ROWS} label="Commands" />
          <MenuRows rows={NARROW_ROWS} label="Commands at 390 px" narrow />
        </div>
      </section>

      <section className="k-kit-panel k-kit-wide" aria-label="Status">
        <h3 className="k-kit-head">Status</h3>
        <div className="k-kit-row">
          <Notice tone="info" icon={<InfoIcon />} live={false} text={u("Project reloaded")} />
          <Notice tone="warn" icon={<AlertIcon />} live={false} text={u("Dropping frames")} />
          <Notice
            tone="bad"
            icon={<ErrorIcon />}
            live={false}
            text={{ what: u("Could not draw this frame."), fix: u("Try again.") }}
          />
          <span className="k-kit-gap" />
          <Badge name="error" tone="bad" icon={<ErrorIcon />} count={2} />
          <Badge name="warning" tone="warn" icon={<AlertIcon />} count={120} />
          <Badge name="ok" tone="ok" icon={<CheckIcon />} />
          <BadgeSlot>
            <Badge name="info" tone="dim" icon={<InfoIcon />} count={0} />
          </BadgeSlot>
          <BadgeGroup
            place="inline"
            label={u("2 errors, 1 warning")}
            announce={false}
            badges={[
              <Badge key="e" name="error" tone="bad" icon={<ErrorIcon />} count={2} />,
              <Badge key="w" name="warning" tone="warn" icon={<AlertIcon />} count={1} />,
            ]}
          />
          {/* a state badge with its short name, one width whatever it says (the Code panel's) */}
          <BadgeGroup
            place="inline"
            label={u("Read only")}
            announce={false}
            slots="caption"
            badges={[
              <Badge
                key="r"
                name="read-only"
                tone="dim"
                icon={<LockIcon />}
                caption={u("Read only")}
              />,
            ]}
          />
          <BadgeWordsProvider onWords={null}>
            <BadgeGroup
              place="tab"
              label={u("2 errors, 3 warnings")}
              badges={[<Badge key="e" name="error" tone="bad" icon={<ErrorIcon />} count={2} />]}
            />
          </BadgeWordsProvider>
          <span className="k-kit-gap" />
          <Tooltip title={u("Go to frame")} shortcut="Ctrl+G">
            <Button size="sm">Hover for a tip</Button>
          </Tooltip>
          <Kbd>Ctrl+K</Kbd>
          <KeyCaps shortcut="Ctrl+K" />
        </div>
        <VisuallyHidden>Status samples</VisuallyHidden>
        <Announce>Kit showcase</Announce>
        <h3 className="k-kit-head">Popover, ProgressBar</h3>
        <div className="k-kit-row">
          <Popover inline open label={u("Exporting teaser.mp4")} onClose={() => {}}>
            <ProgressBar percent={42} label={u("Exporting teaser.mp4")} />
          </Popover>
        </div>
      </section>

      <section className="k-kit-panel k-kit-wide" aria-label="Icons">
        <h3 className="k-kit-head">Icons</h3>
        <div className="k-kit-icons">
          <Tile name="PlayIcon">
            <PlayIcon />
          </Tile>
          <Tile name="PauseIcon">
            <PauseIcon />
          </Tile>
          <Tile name="StopIcon">
            <StopIcon />
          </Tile>
          <Tile name="FolderIcon">
            <FolderIcon />
          </Tile>
          <Tile name="CloseIcon">
            <CloseIcon />
          </Tile>
          <Tile name="ErrorIcon">
            <ErrorIcon />
          </Tile>
          <Tile name="CheckIcon">
            <CheckIcon />
          </Tile>
          <Tile name="AlertIcon">
            <AlertIcon />
          </Tile>
          <Tile name="ShieldAlertIcon">
            <ShieldAlertIcon />
          </Tile>
          <Tile name="LoopIcon">
            <LoopIcon />
          </Tile>
          <Tile name="SettingsIcon">
            <SettingsIcon />
          </Tile>
          <Tile name="ToStartIcon">
            <ToStartIcon />
          </Tile>
          <Tile name="ToEndIcon">
            <ToEndIcon />
          </Tile>
          <Tile name="StepBackIcon">
            <StepBackIcon />
          </Tile>
          <Tile name="StepForwardIcon">
            <StepForwardIcon />
          </Tile>
          <Tile name="ExpandIcon">
            <ExpandIcon />
          </Tile>
          <Tile name="CollapseIcon">
            <CollapseIcon />
          </Tile>
          <Tile name="SafeZonesIcon">
            <SafeZonesIcon />
          </Tile>
          <Tile name="InfoIcon">
            <InfoIcon />
          </Tile>
          <Tile name="PlusIcon">
            <PlusIcon />
          </Tile>
          <Tile name="SelectClipIcon">
            <SelectClipIcon />
          </Tile>
          <Tile name="ChevronDownIcon">
            <ChevronDownIcon />
          </Tile>
          <Tile name="MoreIcon">
            <MoreIcon />
          </Tile>
          <Tile name="ResetIcon">
            <ResetIcon />
          </Tile>
          <Tile name="RestartIcon">
            <RestartIcon />
          </Tile>
          <Tile name="ComputerIcon">
            <ComputerIcon />
          </Tile>
          <Tile name="ExtensionIcon">
            <ExtensionIcon />
          </Tile>
          <Tile name="HistoryIcon">
            <HistoryIcon />
          </Tile>
          <Tile name="PersonIcon">
            <PersonIcon />
          </Tile>
          <Tile name="AgentIcon">
            <AgentIcon />
          </Tile>
          <Tile name="OutsideIcon">
            <OutsideIcon />
          </Tile>
          <Tile name="LockIcon">
            <LockIcon />
          </Tile>
          <Tile name="PinIcon">
            <PinIcon />
          </Tile>
          <Tile name="ImageIcon">
            <ImageIcon />
          </Tile>
          <Tile name="SoundIcon">
            <SoundIcon />
          </Tile>
          <Tile name="FontIcon">
            <FontIcon />
          </Tile>
          <Tile name="FileMissingIcon">
            <FileMissingIcon />
          </Tile>
          <Tile name="CodeIcon">
            <CodeIcon />
          </Tile>
          <Tile name="EditIcon">
            <EditIcon />
          </Tile>
          <Tile name="ExportIcon">
            <ExportIcon />
          </Tile>
          <Tile name="KeepOnTopIcon">
            <KeepOnTopIcon />
          </Tile>
          <Tile name="MagnetIcon">
            <MagnetIcon />
          </Tile>
          <Tile name="EyeIcon">
            <EyeIcon />
          </Tile>
          <Tile name="EyeOffIcon">
            <EyeOffIcon />
          </Tile>
          <Tile name="SpeakerIcon">
            <SpeakerIcon />
          </Tile>
          <Tile name="SpeakerOffIcon">
            <SpeakerOffIcon />
          </Tile>
          <Tile name="LinkIcon">
            <LinkIcon />
          </Tile>
          <Tile name="SoloIcon">
            <SoloIcon />
          </Tile>
          <Tile name="SelectionIcon">
            <SelectionIcon />
          </Tile>
          <Tile name="UnsavedIcon">
            <UnsavedIcon />
          </Tile>
          <Tile name="FilterIcon">
            <FilterIcon />
          </Tile>
          <Tile name="BellIcon">
            <BellIcon />
          </Tile>
          <Tile name="BellOffIcon">
            <BellOffIcon />
          </Tile>
          <Tile name="SearchIcon">
            <SearchIcon />
          </Tile>
          <Tile name="PanelIcon">
            <PanelIcon />
          </Tile>
          <Tile name="LayoutIcon">
            <LayoutIcon />
          </Tile>
          <Tile name="OpensIcon">
            <OpensIcon />
          </Tile>
        </div>
      </section>

      <section className="k-kit-panel k-kit-wide" aria-label="Dialog">
        <h3 className="k-kit-head">Dialog</h3>
        <Dialog
          inline
          open
          title={u("Settings")}
          onClose={() => {}}
          footer={dialogFooter(() => {})}
        >
          {dialogBody}
        </Dialog>
      </section>

      <section className="k-kit-panel k-kit-wide" aria-label="ConfirmDialog">
        <h3 className="k-kit-head">ConfirmDialog</h3>
        <ConfirmDialog
          inline
          open
          title={u("Delete layout preset?")}
          body={u("The preset is removed from this computer.")}
          action={u("Delete")}
          variant="danger"
          onConfirm={() => {}}
          onCancel={() => {}}
        />
        <ConfirmDialog
          inline
          open
          title={u("Delete 3 clips?")}
          action={u("Delete")}
          option={{ label: t("kit.confirm.dontAsk"), checked: dontAsk, onChange: setDontAsk }}
          onConfirm={() => {}}
          onCancel={() => {}}
        />
      </section>

      <Dialog
        open={dialog}
        title={u("Settings")}
        onClose={() => setDialog(false)}
        footer={dialogFooter(() => setDialog(false))}
      >
        {dialogBody}
      </Dialog>
    </div>
  );
}

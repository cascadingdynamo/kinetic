/**
 * Inline SVG icons (the CSP blocks icon fonts and remote images). 16x16 grid, 1.5px strokes in
 * currentColor, so an icon takes its colour from the text around it. Decorative: pair each with a
 * text label or an IconButton `label`. Every icon takes `size` ("xs" 12px, "sm" 14px, "md" 16px by default,
 * "lg" 20px, "xl" 40px for a picture that stands alone; the `--k-icon*` tokens): size is a prop, never a CSS restyle. It is the only file that
 * draws SVG (test/unit/look-icons.test.ts). To add one, see docs/guide/look.md ("Icons").
 */
import { createContext, type ReactNode, useContext } from "react";

export type IconSize = "xs" | "sm" | "md" | "lg" | "xl";

export interface IconProps {
  size?: IconSize | undefined;
}

/**
 * The size an icon takes when it is not given one: a kit component that fixes the size of the
 * icon inside it (a Badge, a StatusItem, an EmptyState, a "lg" IconButton) provides it, so an
 * explicit `size` prop always wins and no CSS has to restyle the icon.
 */
const IconSizeContext = createContext<IconSize | undefined>(undefined);

export function IconSizeProvider({
  size,
  children,
}: {
  size: IconSize | undefined;
  children: ReactNode;
}) {
  return <IconSizeContext.Provider value={size}>{children}</IconSizeContext.Provider>;
}

function Svg({ size: ownSize, children }: { size?: IconSize | undefined; children: ReactNode }) {
  const inherited = useContext(IconSizeContext);
  const size = ownSize ?? inherited ?? "md";
  const cls = ["k-icon", size !== "md" && `k-icon--${size}`].filter(Boolean).join(" ");
  return (
    <svg
      className={cls}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function PlayIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M5 3.5v9l7-4.5z" fill="currentColor" />
    </Svg>
  );
}
export function PauseIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M5.5 3.5v9" />
      <path d="M10.5 3.5v9" />
    </Svg>
  );
}
export function StopIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4 4h8v8H4z" fill="currentColor" />
    </Svg>
  );
}
export function FolderIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2 4.5c0-.6.4-1 1-1h3l1.5 1.5H13c.6 0 1 .4 1 1v6c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z" />
    </Svg>
  );
}
/** Export Video: out of the tray. */
export function ExportIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M8 10V2M5 5l3-3 3 3M3 9v4h10V9" />
    </Svg>
  );
}
/** A panel (a kind icon: Show Preview in the palette): a window with its title strip. */
export function PanelIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="2" y="2.75" width="12" height="10.5" rx="1.5" />
      <path d="M2 6h12" />
    </Svg>
  );
}
/** A layout of panels (a kind icon: a layout preset in the palette): a window split in three. */
export function LayoutIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="2" y="2.75" width="12" height="10.5" rx="1.5" />
      <path d="M7 2.75v10.5M7 8h7" />
    </Svg>
  );
}
/** Opens elsewhere (a dialog, a panel, a system window): an arrow out of a box. */
export function OpensIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M9.5 2.75h3.75V6.5" />
      <path d="M13.25 2.75 7.75 8.25" />
      <path d="M11.75 9.5v3a.75.75 0 0 1-.75.75H3.5a.75.75 0 0 1-.75-.75V5a.75.75 0 0 1 .75-.75h3" />
    </Svg>
  );
}
export function CloseIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="m4 4 8 8M12 4l-8 8" />
    </Svg>
  );
}
/** An error: an octagon (a stop sign) with an exclamation mark. Only for errors. */
export function ErrorIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M5.2 2h5.6L14 5.2v5.6L10.8 14H5.2L2 10.8V5.2z" />
      <path d="M8 5v3.5" />
      <path d="M8 10.75v.01" />
    </Svg>
  );
}
export function CheckIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="m3.5 8.5 3 3 6-7" />
    </Svg>
  );
}
export function AlertIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M8 2.5 14 13H2z" />
      <path d="M8 6.5v3" />
      <path d="M8 11.25v.01" />
    </Svg>
  );
}
/** A clip being clicked (the Inspector with nothing selected): a clip and a pointer on it. */
export function SelectClipIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="1.5" y="5" width="9" height="6" rx="1" />
      <path d="M9.5 9.5 14 11.75l-2 .6-.9 2.15z" />
    </Svg>
  );
}
/**
 * A protection that needs attention (the sandbox badge): a shield outline with an
 * exclamation mark (the same stem and dot as ErrorIcon). Not a warning triangle, so it
 * never reads as a check warning.
 */
export function ShieldAlertIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M8 1.75 13 3.5v3.75c0 3-2.1 5.4-5 6.75-2.9-1.35-5-3.75-5-6.75V3.5z" />
      <path d="M8 5v3.5" />
      <path d="M8 10.75v.01" />
    </Svg>
  );
}
export function LoopIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3 7V6.5A2.5 2.5 0 0 1 5.5 4H12" />
      <path d="m10 2 2 2-2 2" />
      <path d="M13 9v.5a2.5 2.5 0 0 1-2.5 2.5H4" />
      <path d="m6 14-2-2 2-2" />
    </Svg>
  );
}
export function SettingsIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 4.5h5M10.5 4.5h3M2.5 11.5h2M7.5 11.5h6" />
      <circle cx="9" cy="4.5" r="1.5" />
      <circle cx="6" cy="11.5" r="1.5" />
    </Svg>
  );
}
/** Go to start: a bar and a wedge pointing at it. */
export function ToStartIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4 3.5v9" />
      <path d="M12.5 3.75v8.5L6 8z" fill="currentColor" />
    </Svg>
  );
}
export function ToEndIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M12 3.5v9" />
      <path d="M3.5 3.75v8.5L10 8z" fill="currentColor" />
    </Svg>
  );
}
/** One frame back: a small wedge and a bar. */
export function StepBackIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M11.5 4.5v7L6.5 8z" fill="currentColor" />
      <path d="M4.5 4.5v7" />
    </Svg>
  );
}
export function StepForwardIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4.5 4.5v7L9.5 8z" fill="currentColor" />
      <path d="M11.5 4.5v7" />
    </Svg>
  );
}
/** Full screen: four corners pointing out. */
export function ExpandIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />
    </Svg>
  );
}
export function CollapseIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5" />
    </Svg>
  );
}
/** Safe zones: a phone-shaped frame with an inner box. */
export function SafeZonesIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="3.75" y="1.75" width="8.5" height="12.5" rx="1.5" />
      <rect x="5.5" y="4" width="5" height="6" rx="0.5" strokeDasharray="1.5 1.25" />
    </Svg>
  );
}

export function InfoIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 7.25v3.5" />
      <path d="M8 5v.01" />
    </Svg>
  );
}

export function ChevronDownIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4.5 6.5 8 10l3.5-3.5" />
    </Svg>
  );
}

/** Search: a magnifying glass (the Settings search field, a section's match count). */
export function SearchIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="7" cy="7" r="4.25" />
      <path d="m10.25 10.25 3.25 3.25" />
    </Svg>
  );
}

/** Add one more (the Inspector's Add Modifier): a plus. */
export function PlusIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M8 3v10M3 8h10" />
    </Svg>
  );
}

/** More actions: three dots in a row (a dialog's ⋯ menu). */
export function MoreIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" strokeWidth="2.4" />
    </Svg>
  );
}

/** Back to the default: a half-circle arrow turning back down (the Undo shape, ↶). */
export function ResetIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M12.5 11a4.5 4.5 0 0 0-9 0" />
      <path d="M1.5 9l2 2.5 2-2.5" />
    </Svg>
  );
}

/** Applies after a restart: a clockwise circular arrow (⟳). */
export function RestartIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M13.5 3.25V7H9.75" />
      <path d="M13.1 9.75A5.25 5.25 0 1 1 12 4.35L13.5 7" />
    </Svg>
  );
}

/** Kept on this computer only: a screen on a stand. */
export function ComputerIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="2" y="3" width="12" height="8" rx="1" />
      <path d="M5.75 13.5h4.5M8 11v2.5" />
    </Svg>
  );
}

/** Added by an extension: a puzzle piece. */
export function ExtensionIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3 5.25h2.4a1.6 1.6 0 1 1 3.2 0H11v2.4a1.6 1.6 0 1 1 0 3.2v2.65H3z" />
    </Svg>
  );
}

/** In the project's history (Ctrl+Z undoes it): an arrow curling back. */
export function HistoryIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M5.5 3.5 2.5 6.5l3 3" />
      <path d="M2.75 6.5h6.75a3.5 3.5 0 0 1 0 7H7.5" />
    </Svg>
  );
}

/** Made by you (a History row): a person. */
export function PersonIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="8" cy="5.5" r="2.5" />
      <path d="M3 13.5c.8-2.6 2.7-4 5-4s4.2 1.4 5 4" />
    </Svg>
  );
}

/** Made by an AI agent (a History row, Undo Agent Change): a four-point spark. */
export function AgentIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M8 2.25 9.5 6.5l4.25 1.5L9.5 9.5 8 13.75 6.5 9.5 2.25 8 6.5 6.5z" />
    </Svg>
  );
}

/** Saved by another program (a History row): a file with an arrow coming in. */
export function OutsideIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4 1.5h5l3 3v10H4z" />
      <path d="M9 1.5v3h3" />
      <path d="M6 10.5h3.5M8 9l1.5 1.5L8 12" />
    </Svg>
  );
}

/** Not editable here: a padlock. */
export function LockIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="3.5" y="7" width="9" height="6.5" rx="1" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </Svg>
  );
}

/** Grouped (a clip in a group of two or more, #11): two links of a chain. */
export function LinkIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M7 9.5a2.5 2.5 0 0 0 3.5 0l2-2a2.5 2.5 0 0 0-3.5-3.5l-.75.75" />
      <path d="M9 6.5a2.5 2.5 0 0 0-3.5 0l-2 2a2.5 2.5 0 0 0 3.5 3.5l.75-.75" />
    </Svg>
  );
}

/** Shown (a track drawn; Hide Track while off): an eye. */
export function EyeIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </Svg>
  );
}

/** Heard (an audio track that plays; Mute Track while off): a speaker with its sound. */
export function SpeakerIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 6h2.5l3.5-3v10L5 10H2.5z" />
      <path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.75 3.75a6 6 0 0 1 0 8.5" />
    </Svg>
  );
}

/** Hidden (a track not drawn): an eye, struck through. */
export function EyeOffIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
      <path d="M2.5 13.5l11-11" />
    </Svg>
  );
}

/** Muted (an audio track not heard): a speaker, crossed out. */
export function SpeakerOffIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 6h2.5l3.5-3v10L5 10H2.5z" />
      <path d="M11 6l3.5 4M14.5 6L11 10" />
    </Svg>
  );
}

/** Solo (only this track plays): headphones. */
export function SoloIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 11V8.5a5.5 5.5 0 0 1 11 0V11" />
      <path d="M2.5 10h2.5v3.5H2.5zM11 10h2.5v3.5H11z" />
    </Svg>
  );
}

/** Selected (the Timeline's count of selected clips): a box drawn in corners, as a marquee. */
export function SelectionIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 2.5h4M9.5 2.5h4v4M13.5 9.5v4h-4M6.5 13.5h-4v-4M2.5 6.5v-4" />
    </Svg>
  );
}

/** Snapping (the Timeline's magnet): a horseshoe magnet, its poles down. */
export function MagnetIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3.5 9V7a4.5 4.5 0 0 1 9 0v2" />
      <path d="M6.5 9V7a1.5 1.5 0 0 1 3 0v2" />
      <path d="M3.5 9h3v4h-3zM9.5 9h3v4h-3z" />
    </Svg>
  );
}

/** Not saved: a floppy disk (the status bar's unsaved changes, in the "bad" tone). */
export function UnsavedIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3 2.5h7.5l2.5 2.5v8.5H3z" />
      <path d="M5.5 2.5v3h4v-3" />
      <path d="M5 13.5v-4h6v4" />
    </Svg>
  );
}

/** Back one step: a chevron pointing left (the keyframe arrows). */
export function ChevronLeftIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M9.5 4.5 6 8l3.5 3.5" />
    </Svg>
  );
}

/** Forward one step: a chevron pointing right (the keyframe arrows). */
export function ChevronRightIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M6.5 4.5 10 8l-3.5 3.5" />
    </Svg>
  );
}

export type KeyframeShape = "linear" | "eased" | "hold" | "custom";
export type KeyframeMark = "off" | "between" | "on-key";

/**
 * A keyframe (look page option A): the shape says how the value moves on from it (linear: a
 * diamond; eased: an hourglass; hold: a square; custom: a circle), the mark says where the
 * playhead is (off and between: an outline, on a key: filled). Colour is the caller's (the
 * outline is the text colour). Same box for all of them, so a state change moves nothing.
 */
export function KeyframeIcon({
  size,
  shape,
  mark,
}: IconProps & { shape: KeyframeShape; mark: KeyframeMark }) {
  const fill = mark === "on-key" ? "currentColor" : "none";
  return (
    <Svg size={size}>
      {shape === "linear" && <path d="M8 1.6 14.4 8 8 14.4 1.6 8z" fill={fill} />}
      {shape === "eased" && <path d="M2.4 2h11.2L8 8l5.6 6H2.4L8 8z" fill={fill} />}
      {shape === "hold" && <path d="M2.7 2.7h10.6v10.6H2.7z" fill={fill} />}
      {shape === "custom" && <circle cx="8" cy="8" r="6.1" fill={fill} />}
    </Svg>
  );
}

/** Kept on one file whatever is selected: a push pin. */
export function PinIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M6 2.5h4M6.75 2.5v3.75L4.5 9.5h7L9.25 6.25V2.5" />
      <path d="M8 9.5v4" />
    </Svg>
  );
}

/** A file that isn't there (deleted or moved): a page crossed out. */
export function FileMissingIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4 1.5h5l3 3v10H4z" />
      <path d="M9 1.5v3h3" />
      <path d="m6.25 8.25 3.5 3.5M9.75 8.25l-3.5 3.5" />
    </Svg>
  );
}

/** Code: angle brackets. */
export function CodeIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M5.5 4.5 2 8l3.5 3.5" />
      <path d="M10.5 4.5 14 8l-3.5 3.5" />
    </Svg>
  );
}

/** Choose what a list shows: a funnel (Live Checks' filters). */
export function FilterIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 3h11L9.25 8.25v4.5l-2.5 1v-5.5z" />
    </Svg>
  );
}

/** Heard again (unmute a check): a bell. */
export function BellIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4 11V7.25a4 4 0 0 1 8 0V11l1 1.25H3z" />
      <path d="M6.75 14h2.5" />
    </Svg>
  );
}

/** Muted (a check no longer counted for a clip): the bell, crossed out. */
export function BellOffIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4 11V7.25a4 4 0 0 1 6.9-2.75M12 7.5V11l1 1.25H5.5" />
      <path d="M6.75 14h2.5" />
      <path d="m2.5 13.5 11-11" />
    </Svg>
  );
}

/** Keep on top: a window raised above another. */
export function KeepOnTopIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 6.5v7h7" />
      <path d="M5.5 2.5h8v8h-8z" />
    </Svg>
  );
}

/** A picture: a frame with a sun over a hill. */
export function ImageIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="2" y="3" width="12" height="10" rx="1" />
      <circle cx="5.5" cy="6.25" r="1" />
      <path d="m2.5 12 3.5-3 2 1.75L11 7.5l3 3" />
    </Svg>
  );
}

/** A sound file: a short waveform. */
export function SoundIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 7v2M5.25 4.5v7M8 2.5v11M10.75 5v6M13.5 7v2" />
    </Svg>
  );
}

/** A font: a capital A with its serifs. */
export function FontIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="m3.5 13 4.5-10.5L12.5 13M5.25 9.25h5.5" />
      <path d="M2.25 13h2.5M11.25 13h2.5" />
    </Svg>
  );
}

/** Edit: a pencil. */
export function EditIcon({ size }: IconProps) {
  return (
    <Svg size={size}>
      <path d="m10.5 2.5 3 3-8 8h-3v-3z" />
      <path d="m9 4 3 3" />
    </Svg>
  );
}

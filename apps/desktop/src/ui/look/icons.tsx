/**
 * Inline SVG icons (the CSP blocks icon fonts and remote images). 16x16 grid, 1.5px strokes in
 * currentColor, so an icon takes its colour from the text around it. Decorative: pair each with a
 * text label or an IconButton `label`.
 */
import type { ReactNode } from "react";

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg
      className="k-icon"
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

/** The Kinetic mark: a frame with a forward wedge. */
export function KineticMark() {
  return (
    <Svg>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2.5" />
      <path d="M6.5 5.5v5l4-2.5z" fill="currentColor" />
    </Svg>
  );
}
export function PlayIcon() {
  return (
    <Svg>
      <path d="M5 3.5v9l7-4.5z" fill="currentColor" />
    </Svg>
  );
}
export function PauseIcon() {
  return (
    <Svg>
      <path d="M5.5 3.5v9" />
      <path d="M10.5 3.5v9" />
    </Svg>
  );
}
export function FolderIcon() {
  return (
    <Svg>
      <path d="M2 4.5c0-.6.4-1 1-1h3l1.5 1.5H13c.6 0 1 .4 1 1v6c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z" />
    </Svg>
  );
}
export function CloseIcon() {
  return (
    <Svg>
      <path d="m4 4 8 8M12 4l-8 8" />
    </Svg>
  );
}
export function CheckIcon() {
  return (
    <Svg>
      <path d="m3.5 8.5 3 3 6-7" />
    </Svg>
  );
}
export function AlertIcon() {
  return (
    <Svg>
      <path d="M8 2.5 14 13H2z" />
      <path d="M8 6.5v3" />
      <path d="M8 11.25v.01" />
    </Svg>
  );
}
export function LoopIcon() {
  return (
    <Svg>
      <path d="M3 7V6.5A2.5 2.5 0 0 1 5.5 4H12" />
      <path d="m10 2 2 2-2 2" />
      <path d="M13 9v.5a2.5 2.5 0 0 1-2.5 2.5H4" />
      <path d="m6 14-2-2 2-2" />
    </Svg>
  );
}
export function SettingsIcon() {
  return (
    <Svg>
      <path d="M2.5 4.5h5M10.5 4.5h3M2.5 11.5h2M7.5 11.5h6" />
      <circle cx="9" cy="4.5" r="1.5" />
      <circle cx="6" cy="11.5" r="1.5" />
    </Svg>
  );
}
/** Go to start: a bar and a wedge pointing at it. */
export function ToStartIcon() {
  return (
    <Svg>
      <path d="M4 3.5v9" />
      <path d="M12.5 3.75v8.5L6 8z" fill="currentColor" />
    </Svg>
  );
}
export function ToEndIcon() {
  return (
    <Svg>
      <path d="M12 3.5v9" />
      <path d="M3.5 3.75v8.5L10 8z" fill="currentColor" />
    </Svg>
  );
}
/** One frame back: a small wedge and a bar. */
export function StepBackIcon() {
  return (
    <Svg>
      <path d="M11.5 4.5v7L6.5 8z" fill="currentColor" />
      <path d="M4.5 4.5v7" />
    </Svg>
  );
}
export function StepForwardIcon() {
  return (
    <Svg>
      <path d="M4.5 4.5v7L9.5 8z" fill="currentColor" />
      <path d="M11.5 4.5v7" />
    </Svg>
  );
}
/** Full screen: four corners pointing out. */
export function ExpandIcon() {
  return (
    <Svg>
      <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />
    </Svg>
  );
}
export function CollapseIcon() {
  return (
    <Svg>
      <path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5" />
    </Svg>
  );
}
/** Safe area: a phone-shaped frame with an inner box. */
export function SafeAreaIcon() {
  return (
    <Svg>
      <rect x="3.75" y="1.75" width="8.5" height="12.5" rx="1.5" />
      <rect x="5.5" y="4" width="5" height="6" rx="0.5" strokeDasharray="1.5 1.25" />
    </Svg>
  );
}

export function InfoIcon() {
  return (
    <Svg>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 7.25v3.5" />
      <path d="M8 5v.01" />
    </Svg>
  );
}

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

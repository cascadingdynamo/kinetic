/** The status bar along the bottom of the window: StatusItems, grouped left and right. */
import type { ReactNode } from "react";

export interface StatusBarProps {
  left?: ReactNode;
  right?: ReactNode;
}

export function StatusBar({ left, right }: StatusBarProps) {
  return (
    <footer className="k-statusbar">
      <div className="k-statusbar-left">{left}</div>
      <div className="k-statusbar-right">{right}</div>
    </footer>
  );
}

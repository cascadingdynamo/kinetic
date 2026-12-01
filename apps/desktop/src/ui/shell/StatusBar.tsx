/** The status bar along the bottom of the window: StatusItems, grouped left and right. */
import { type ReactNode, useSyncExternalStore } from "react";
import {
  getStatusItemsVersion,
  type StatusItemEntry,
  statusItems,
  subscribeStatusItems,
} from "./status-items.js";

export interface StatusBarProps {
  left?: ReactNode;
  right?: ReactNode;
  /** Show the items extensions registered (off in the #kit showcase). Default true. */
  items?: boolean;
}

function Registered({ items }: { items: readonly StatusItemEntry[] }) {
  return items.map((i) => <i.component key={i.id} api={i.api} />);
}

/** Registered items follow each side's slot, so the app version stays last on the right. */
export function StatusBar({ left, right, items = true }: StatusBarProps) {
  useSyncExternalStore(subscribeStatusItems, getStatusItemsVersion);
  return (
    <footer className="k-statusbar">
      <div className="k-statusbar-left">
        {left}
        {items && <Registered items={statusItems("left")} />}
      </div>
      <div className="k-statusbar-right">
        {items && <Registered items={statusItems("right")} />}
        {right}
      </div>
    </footer>
  );
}

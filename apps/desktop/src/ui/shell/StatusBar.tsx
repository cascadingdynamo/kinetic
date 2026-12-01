/** The status bar along the bottom of the window: StatusItems, grouped left and right. */
import { Component, type ReactNode, useSyncExternalStore } from "react";
import { oneLine } from "../../shared/one-line.js";
import { ipcMessage } from "../../shared/project-error.js";
import { sendDiag } from "../diagnostics.js";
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

/**
 * One status item that throws keeps to itself: its slot stays (empty) and the crash goes to the
 * diagnostics log; the rest of the window keeps working.
 */
class ItemBoundary extends Component<{ id: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override componentDidCatch(error: unknown): void {
    sendDiag({
      type: "log",
      payload: {
        t: new Date().toISOString(),
        level: "error",
        proc: "ui",
        msg: "status item crashed",
        data: { item: this.props.id, message: oneLine(ipcMessage(error), 200) },
      },
    });
  }
  override render(): ReactNode {
    if (this.state.failed)
      return <span className="k-status-item" data-status-error={this.props.id} />;
    return this.props.children;
  }
}

function Registered({ items }: { items: readonly StatusItemEntry[] }) {
  return items.map((i) => (
    <ItemBoundary key={i.id} id={i.id}>
      <i.component api={i.api} />
    </ItemBoundary>
  ));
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

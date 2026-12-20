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
  inert?: boolean;
  left?: ReactNode;
  right?: ReactNode;
  /** Show the items extensions registered (off in the #kit showcase). Default true. */
  items?: boolean;
}

/**
 * Each registered item sits in its own slot. One that throws keeps to itself: its slot stays,
 * empty and as wide as the item last was (so the items beside it do not move), and the crash
 * goes to the diagnostics log; the rest of the window keeps working.
 */
class ItemBoundary extends Component<{ id: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  /** The slot's last width while it worked (a computed value, kept for after a crash). */
  private lastWidth: number | undefined;
  private watch: ResizeObserver | undefined;
  private readonly setSlot = (el: HTMLSpanElement | null): void => {
    this.watch?.disconnect();
    this.watch = undefined;
    if (!el || typeof ResizeObserver === "undefined") return;
    this.lastWidth ??= el.getBoundingClientRect().width;
    this.watch = new ResizeObserver(() => {
      if (!this.state.failed) this.lastWidth = el.getBoundingClientRect().width;
    });
    this.watch.observe(el);
  };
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
  override componentWillUnmount(): void {
    this.watch?.disconnect();
  }
  override render(): ReactNode {
    const { id, children } = this.props;
    if (this.state.failed)
      return (
        <span
          ref={this.setSlot}
          className="k-status-slot"
          data-status-slot={id}
          data-status-error={id}
          style={this.lastWidth === undefined ? undefined : { inlineSize: this.lastWidth }}
        />
      );
    return (
      <span ref={this.setSlot} className="k-status-slot" data-status-slot={id}>
        {children}
      </span>
    );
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
export function StatusBar({ left, right, items = true, inert }: StatusBarProps) {
  useSyncExternalStore(subscribeStatusItems, getStatusItemsVersion);
  return (
    <footer className="k-statusbar" inert={inert}>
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

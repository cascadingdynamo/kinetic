/**
 * What a dock tab shows, from kit parts: the title, a badge slot (empty for now; a panel's
 * `tabBadge` fills it) and the close button, a kit IconButton. Dockview owns the tab itself
 * (`.dv-tab`: role, focus, the underline); KTab in dockview-adapter.ts mounts one React root per
 * tab through `mountTabContent`, and disposes it when Dockview disposes the tab.
 *
 * The close button is out of the Tab order (keyboard users press Delete or use the tab menu), and
 * is shown only on hover, focus and the shown tab; it always holds its place, so nothing shifts.
 * It closes only on a click whose press began on it (or a keyboard or programmatic click).
 */
import { useRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { CloseIcon } from "../look/icons.js";
import { IconButton } from "../look/kit/IconButton.js";

export interface DockTabContentProps {
  title: string;
  onClose(): void;
}

export function DockTabContent({ title, onClose }: DockTabContentProps) {
  // The pointer whose press began on the visible button. A touch tap on a hidden tab's close spot
  // shows the tab on its press (Dockview), which reveals the button under the finger before the
  // tap's click is aimed: that click must not close a panel the user never saw a control for.
  const armed = useRef<number | null>(null);
  return (
    <>
      <span className="k-tab-title">{title}</span>
      <span className="k-tab-slot" />
      <span className="k-tab-close">
        <IconButton
          size="sm"
          icon={<CloseIcon size="sm" />}
          label={`Close ${title}`}
          tooltip={false}
          tabIndex={-1}
          // the press must not reach Dockview's tab (it would show the panel) or start a drag
          onPointerDown={(e) => {
            e.stopPropagation();
            armed.current = e.pointerId;
          }}
          onClick={(e) => {
            e.stopPropagation();
            const id = (e.nativeEvent as Partial<PointerEvent>).pointerId;
            const ok =
              e.detail === 0 || // keyboard or programmatic
              (armed.current !== null && (id === undefined || id === armed.current));
            armed.current = null;
            if (ok) onClose();
          }}
        />
      </span>
    </>
  );
}

/** A mounted tab content: re-render with new props, or dispose (the root unmounts on a
    microtask, as panel roots do, so a dispose during a React render is safe). */
export interface TabContent {
  update(props: DockTabContentProps): void;
  dispose(): void;
}

let live = 0;

/** How many tab roots are mounted (a test seam: it must fall back after tabs close). */
export function liveTabRoots(): number {
  return live;
}

/** Mounts DockTabContent into `el`. The first paint is synchronous, so the tab has its title
    and size as soon as Dockview adds it. */
export function mountTabContent(el: HTMLElement, props: DockTabContentProps): TabContent {
  const root = createRoot(el);
  live++;
  let gone = false;
  const paint = (p: DockTabContentProps) => flushSync(() => root.render(<DockTabContent {...p} />));
  paint(props);
  return {
    update: (p) => {
      if (!gone) paint(p);
    },
    dispose: () => {
      if (gone) return;
      gone = true;
      queueMicrotask(() => {
        root.unmount();
        live--;
      });
    },
  };
}

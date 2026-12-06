/**
 * What a dock tab shows, from kit parts: the title, a badge slot (a panel's `tabBadge`, or empty)
 * and the close button, a kit IconButton. The badge's words come up through the kit's
 * `BadgeWordsProvider` to `onWords`; KTab puts them in the tab's name. Dockview owns the tab itself
 * (`.dv-tab`: role, focus, the underline); KTab in dockview-adapter.ts mounts one React root per
 * tab through `mountTabContent`, and disposes it when Dockview disposes the tab.
 *
 * The close button is out of the Tab order (keyboard users press Delete or use the tab menu), and
 * is shown only on hover, focus and the shown tab; it always holds its place, so nothing shifts.
 * It closes only on a click whose press began on it (or a keyboard or programmatic click).
 *
 * The slot of a panel that has a `tabBadge` is always one badge wide and clips what it holds,
 * whatever the badge draws (nothing, or too much), so the tab never changes width and nothing
 * covers the close button.
 */

import {
  Component,
  type ErrorInfo,
  isValidElement,
  type ReactNode,
  useEffect,
  useRef,
} from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { oneLine } from "../../shared/one-line.js";
import { ipcMessage } from "../../shared/project-error.js";
import { t } from "../../shared/strings/index.js";
import { sendDiag } from "../diagnostics.js";
import { CloseIcon } from "../look/icons.js";
import { BadgeGroup, BadgeWordsProvider } from "../look/kit/BadgeGroup.js";
import { hostDocument, isNode } from "../look/kit/host-window.js";
import { IconButton } from "../look/kit/IconButton.js";

export interface DockTabContentProps {
  /** The panel's id (for the diagnostics log when its badge throws). */
  panelId: string;
  title: string;
  onClose(): void;
  /** The panel's tab badge (its `tabBadge`), or null/undefined for none: the slot stays empty. */
  slot?: ReactNode;
  /** Gets the badge's words ("2 errors, 3 warnings"; "" when there are none). Keep it stable. */
  onWords?: ((words: string) => void) | undefined;
}

interface BoundaryProps {
  panelId: string;
  /** The badge's component: a new one (a new registration) gets a fresh try. */
  kind: unknown;
  children: ReactNode;
}
interface BoundaryState {
  failed: boolean;
  kind: unknown;
}

/** A badge that throws keeps an empty slot of the same width, so the tab never changes width;
    the title and close button stay. The error goes to the diagnostics log, as a crashed panel's
    does. It stays blank until the panel's badge component changes (or the tab is made again). */
export class BadgeBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false, kind: this.props.kind };
  static getDerivedStateFromError(): Partial<BoundaryState> {
    return { failed: true };
  }
  static getDerivedStateFromProps(
    props: BoundaryProps,
    state: BoundaryState,
  ): Partial<BoundaryState> | null {
    return props.kind === state.kind ? null : { failed: false, kind: props.kind };
  }
  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    sendDiag({
      type: "log",
      payload: {
        t: new Date().toISOString(),
        level: "error",
        proc: "ui",
        msg: "panel tab crashed", // its tabBadge threw
        data: { panel: this.props.panelId, message: oneLine(ipcMessage(error), 200) },
      },
    });
  }
  override render() {
    return this.state.failed ? (
      <BadgeGroup place="tab" label="" badges={[null]} />
    ) : (
      this.props.children
    );
  }
}

export function DockTabContent({ panelId, title, onClose, slot, onWords }: DockTabContentProps) {
  // Whether a press began on the visible button: "down" while it is held, "up" once it lifted on
  // the button (its click comes next). A touch tap on a hidden tab's close spot shows the tab on
  // its press (Dockview), which reveals the button under the finger before the tap's click is
  // aimed: that click must not close a panel the user never saw a control for. The arm clears
  // when a held press leaves the button, lifts outside it or is cancelled, and after the click,
  // so it never outlives its press; any press that starts somewhere else clears it too (a lift on
  // the button whose click never came). A touch pointer "leaves" right after it lifts, before its
  // click: that leave keeps the arm. The pointer id is not compared: a real tap's click may carry
  // another one.
  const armed = useRef<"off" | "down" | "up">("off");
  const disarm = () => {
    armed.current = "off";
  };
  const close = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const elsewhere = (e: PointerEvent) => {
      if (!(isNode(e.target) && close.current?.contains(e.target))) armed.current = "off";
    };
    const doc = hostDocument(close.current);
    doc.addEventListener("pointerdown", elsewhere, true);
    return () => doc.removeEventListener("pointerdown", elsewhere, true);
  }, []);
  const hasSlot = slot !== null && slot !== undefined;
  return (
    <>
      <span className="k-tab-title">{title}</span>
      <span className={hasSlot ? "k-tab-slot k-tab-slot--held" : "k-tab-slot"}>
        {hasSlot && (
          <BadgeWordsProvider onWords={onWords ?? null}>
            <BadgeBoundary panelId={panelId} kind={isValidElement(slot) ? slot.type : slot}>
              {slot}
            </BadgeBoundary>
          </BadgeWordsProvider>
        )}
      </span>
      <span className="k-tab-close" ref={close}>
        <IconButton
          size="sm"
          icon={<CloseIcon size="sm" />}
          label={t("layout.tab.close", { panel: title })}
          tooltip={false}
          tabIndex={-1}
          // the press must not reach Dockview's tab (it would show the panel) or start a drag
          onPointerDown={(e) => {
            e.stopPropagation();
            armed.current = "down";
          }}
          onPointerLeave={() => {
            if (armed.current === "down") disarm();
          }}
          onPointerUp={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const inside =
              e.clientX >= r.left &&
              e.clientX <= r.right &&
              e.clientY >= r.top &&
              e.clientY <= r.bottom;
            if (armed.current === "down") armed.current = inside ? "up" : "off";
          }}
          onPointerCancel={disarm}
          onClick={(e) => {
            e.stopPropagation();
            const ok = e.detail === 0 || armed.current !== "off"; // detail 0: keyboard or programmatic
            disarm();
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

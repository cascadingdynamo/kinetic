/**
 * FoldHeader: the header of a section that folds (an Inspector section; look pick I1 A). A filled
 * band: the chevron first, the title (one line, an ellipsis when cut, its words then the
 * tooltip), an optional switch of the section's own (`extra`, outside the button), a fixed row of
 * badge slots that always shows, open or folded, so a count appearing never moves anything, and an
 * optional menu button (`more`).
 * The badges' words (`badgeWords`) are their tooltip and are read after the title. `level={2}` is a
 * header inside a section (a modifier's): no band, a plain title.
 *
 * The switch starts where the Inspector's values start, at any width: the title keeps to the name
 * column before it. Without a switch the title may run up to the badges. In a container too narrow
 * for all of it, the badges and `more` go on a line of their own under the title and the switch. The badges and `more` end
 * where the rows end (`--k-insp-row-max-w`). The fold button takes the whole band under them, so
 * the free space folds too. Clicking the header (or Enter, Space on it) folds or
 * opens the section; with Alt held it asks for every section to do the same (`onToggle(true)`);
 * Alt+Enter or Alt+Space is the keyboard's twin. The header that was clicked stays where it
 * was on screen, as far as the scroll allows: the nearest scrolling box is scrolled by however
 * far the folds above moved it (a list that no longer overflows can't scroll, and then it moves).
 */
import { type ReactNode, useId, useLayoutEffect, useRef } from "react";
import { ChevronDownIcon } from "../icons.js";
import { BadgeGroup } from "./BadgeGroup.js";
import { hostWindow } from "./host-window.js";
import { Tooltip } from "./Tooltip.js";
import type { NoText, Text } from "./text.js";
import { useIsCut } from "./use-is-cut.js";

export interface FoldHeaderProps {
  title: Text<"title">;
  open: boolean;
  /** Fold or open it; `all`: Alt was held, so every section like it should do the same. */
  onToggle: (all: boolean) => void;
  /** The id of the body it folds. */
  controls: string;
  /** The badge slots (`null`: an empty slot), the same count whatever they hold. */
  badges?: readonly (ReactNode | null)[];
  /** The badges' words ("1 Live Checks finding"), or "" when they show nothing. */
  badgeWords?: Text<"status"> | NoText;
  /** The section's own switch, at the start of the value column (outside the fold button). */
  extra?: ReactNode;
  /** The section's menu button, at the end of the rows (outside the fold button). */
  more?: ReactNode;
  /** 2: a header inside a section (a modifier in Modifiers): no band, the title not bold. */
  level?: 1 | 2;
  /** Placement only. */
  className?: string;
}

/** The nearest box around `el` that scrolls vertically, or null. */
export function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = hostWindow(at).getComputedStyle(at);
    if (overflowY === "auto" || overflowY === "scroll") return at;
  }
  return null;
}

export function FoldHeader({
  title,
  open,
  onToggle,
  controls,
  badges = [],
  badgeWords = "",
  extra,
  more,
  level = 1,
  className,
}: FoldHeaderProps) {
  const root = useRef<HTMLDivElement>(null);
  const name = useRef<HTMLSpanElement>(null);
  const cut = useIsCut(name, [title]);
  const badgeId = useId();
  // where the header was when it was clicked: it is put back there once the folds are drawn
  const wasAt = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when this header's fold changed
  useLayoutEffect(() => {
    const el = root.current;
    const top = wasAt.current;
    wasAt.current = null;
    if (!el || top === null) return;
    const scroller = scrollParent(el);
    if (scroller) scroller.scrollTop += el.getBoundingClientRect().top - top;
  }, [open]);
  return (
    <div
      ref={root}
      className={["k-fold", level === 2 && "k-fold--sub", extra && "k-fold--switch", className]
        .filter(Boolean)
        .join(" ")}
      data-open={open ? "true" : "false"}
    >
      <Tooltip title={title} disabled={!cut} describe={false}>
        <button
          type="button"
          className="k-fold-btn"
          aria-expanded={open}
          aria-controls={controls}
          aria-describedby={badgeWords === "" ? undefined : badgeId}
          onClick={(e) => {
            wasAt.current = root.current?.getBoundingClientRect().top ?? null;
            onToggle(e.altKey);
          }}
          onKeyDown={(e) => {
            // the keyboard's Alt+click: the click a key makes doesn't carry Alt
            if (!e.altKey || (e.key !== "Enter" && e.key !== " ") || e.repeat) return;
            e.preventDefault();
            wasAt.current = root.current?.getBoundingClientRect().top ?? null;
            onToggle(true);
          }}
        >
          <span className="k-fold-chevron" aria-hidden="true">
            <ChevronDownIcon size="sm" />
          </span>
          <span ref={name} className="k-fold-title">
            {title}
          </span>
        </button>
      </Tooltip>
      {extra && <span className="k-fold-extra">{extra}</span>}
      <span id={badgeId} className="k-fold-badges">
        <BadgeGroup place="inline" label={badgeWords} badges={badges} announce={false} />
      </span>
      {more && <span className="k-fold-more">{more}</span>}
    </div>
  );
}

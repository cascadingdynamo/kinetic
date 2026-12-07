/**
 * FileTabs: a strip of open things, one shown (the Code Editor's files). A `tablist` of tabs:
 * the shown one is the one Tab stop; Left and Right (Up and Down when `orientation` is
 * "vertical") move to the previous or next tab, wrapping, and show it; Home and End go to the
 * first and last. Arrows with a modifier are left alone.
 * Each tab is an icon, its name at one fixed width (`--k-filetab-name-w`, an ellipsis when cut)
 * and one slot after it, always there, so nothing moves: the slot holds the dirty dot (`dirty`)
 * or the close X. The X shows on the shown tab and on a tab under the pointer or the keyboard;
 * a dirty tab shows its dot instead until the pointer is on it. The X is pointer-only (a middle
 * click on the tab closes it too): the keyboard closes with the owner's command (Ctrl+W), so a
 * tab reads once. The tooltip is the tab's `tip` (its whole name, and that it is not saved).
 * `gone` greys the name and strikes it through (its file no longer exists). `panel` is the id of
 * the pane the tabs control. `className` is for placement only.
 */
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { useRef } from "react";
import { CloseIcon } from "../icons.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";

export interface FileTab<V extends string> {
  value: V;
  /** The name shown (cut to one width). */
  name: Text<"label">;
  icon: ReactNode;
  /** The tooltip and the accessible description: the whole name, and its state. */
  tip: Text<"tooltip">;
  dirty?: boolean;
  gone?: boolean;
}

export interface FileTabsProps<V extends string> {
  label: Text<"aria">;
  tabs: readonly FileTab<V>[];
  value: V | null;
  onChange: (value: V) => void;
  onClose: (value: V) => void;
  /** The id of the pane that shows the chosen tab. */
  panel?: string;
  orientation?: "horizontal" | "vertical";
  className?: string;
}

/** The id of the tab for `value` in a strip whose pane is `panel` (the pane's aria-labelledby). */
export function fileTabId(panel: string, value: string): string {
  return `${panel}-tab-${value}`;
}

/** Where a key goes from tab `i` of `n`: an index, or undefined for a key the strip ignores. */
export function fileTabKey(
  e: { key: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean },
  i: number,
  n: number,
  orientation: "horizontal" | "vertical" = "horizontal",
): number | undefined {
  if (n === 0 || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return undefined;
  const [back, on] =
    orientation === "vertical" ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
  if (e.key === on) return (i + 1) % n;
  if (e.key === back) return (i - 1 + n) % n;
  if (e.key === "Home") return 0;
  if (e.key === "End") return n - 1;
  return undefined;
}

export function FileTabs<V extends string>({
  label,
  tabs,
  value,
  onChange,
  onClose,
  panel,
  orientation = "horizontal",
  className,
}: FileTabsProps<V>) {
  const strip = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    const from = tabs.findIndex((x) => x.value === (e.target as HTMLElement).dataset.value);
    if (from < 0) return;
    const to = fileTabKey(e, from, tabs.length, orientation);
    if (to === undefined) return;
    e.preventDefault();
    const next = tabs[to];
    if (!next) return;
    if (next.value !== value) onChange(next.value);
    strip.current
      ?.querySelector<HTMLButtonElement>(`[data-value="${CSS.escape(next.value)}"]`)
      ?.focus();
  };
  const base = orientation === "vertical" ? "k-filetabs k-filetabs--vertical" : "k-filetabs";
  const cls = className ? `${base} ${className}` : base;
  return (
    <div
      ref={strip}
      role="tablist"
      aria-orientation={orientation}
      aria-label={label}
      className={cls}
      onKeyDown={onKeyDown}
    >
      {tabs.map((tab) => {
        const chosen = tab.value === value;
        const press = (e: MouseEvent) => {
          // the X (pointer only) closes; anywhere else shows the tab
          if ((e.target as Element).closest(".k-filetab-x")) onClose(tab.value);
          else if (!chosen) onChange(tab.value);
        };
        return (
          <Tooltip key={tab.value} title={tab.tip}>
            <button
              type="button"
              role="tab"
              id={panel === undefined ? undefined : fileTabId(panel, tab.value)}
              aria-selected={chosen}
              aria-controls={panel}
              tabIndex={chosen ? 0 : -1}
              className="k-filetab"
              data-value={tab.value}
              data-dirty={tab.dirty || undefined}
              data-gone={tab.gone || undefined}
              onClick={press}
              onAuxClick={(e) => {
                if (e.button === 1) onClose(tab.value);
              }}
            >
              <span className="k-filetab-icon">{tab.icon}</span>
              <span className="k-filetab-name">{tab.name}</span>
              <span className="k-filetab-slot">
                <span className="k-filetab-dot" aria-hidden="true" />
                <span className="k-filetab-x" aria-hidden="true">
                  <CloseIcon size="xs" />
                </span>
              </span>
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

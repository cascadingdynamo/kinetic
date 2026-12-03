/**
 * Tooltip: a short label for a control, shown on hover (after a short delay) and at once on
 * keyboard focus. With a shortcut it reads "Title (Shortcut)", e.g. "Play (Space)". Escape hides
 * it. Placed below the control, or above when there is no room, and kept inside the window.
 * For screen readers the control inside says the same, once: the shortcut is its
 * `aria-keyshortcuts`, and when the title adds to the control's name ("Double-click to edit" on
 * "Frame 124") the control is described by it (`aria-describedby` to a hidden copy, kept on the
 * control even when the control rewrites its own). A title that only repeats the name ("Play" on
 * "Play", or "Safe Zones" on "Safe Zones: Reels", `titleRepeatsName`) is not read twice. `showOnClick` shows the tip at once on a click instead of hiding it
 * (a control whose single click does nothing else, such as InlineNumber's readout); `disabled`
 * hides it and keeps it shut; `shown` shows it from outside while true.
 * `placement="side"` (a menu item's hint) puts it beside the control instead, to the right, or to
 * the left when there is no room, so it covers none of the items around it; its anchor is a block
 * then, and the text may hold line breaks ("\n").
 * The bubble is rendered into `document.body` (a portal), so a transformed or clipping ancestor of
 * the control (Dockview's tab strip, a sliding group) can neither clip it nor move it. Inside an
 * open modal dialog it goes into the dialog instead: the dialog is in the browser's top layer,
 * above everything in `body` (`tipLayer`, which InlineNumber's error bubble uses too).
 */
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../../../shared/strings/index.js";
import { ariaKey } from "./key-names.js";
import type { Text } from "./text.js";

const HOVER_DELAY_MS = 450;
const GAP = 6;
/** What in the wrapped content gets the description: the control, not a decoration around it. */
const FOCUSABLE = "button, [href], input, select, textarea, [tabindex]";

/** How a shortcut as shown ("Ctrl+K", "Shift+←", "Esc", in any language) is written for
    aria-keyshortcuts ("Control+K", "Shift+ArrowLeft", "Escape"). */
export function ariaKeyShortcuts(shortcut: string): string {
  return shortcut.replace(/[^+]+/g, ariaKey);
}

/** The name a screen reader gives `el`: its aria-label, else its text. */
function accessibleName(el: Element): string {
  return (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
}

/**
 * True when a tooltip's `title` says nothing the control's accessible `name` doesn't: the same
 * words, or the start of a "label: value" name (a caption or text IconButton, "Safe Zones: Reels"
 * with the tip "Safe Zones"). Such a title is not read again as a description.
 */
export function titleRepeatsName(name: string, title: string): boolean {
  const n = name.trim();
  const t = title.trim();
  return n === t || (t !== "" && n.startsWith(`${t}:`));
}

/** `ids` (a space-separated list) with `id` added or taken out. */
function withId(ids: string, id: string, on: boolean): string {
  const rest = ids.split(/\s+/).filter((x) => x !== "" && x !== id);
  return (on ? [...rest, id] : rest).reduce((all, x) => (all ? `${all} ${x}` : x), "");
}

/** The tooltip's text: "Title (Shortcut)" (one message, so a language may punctuate it its own
    way), or just the title. */
export function tooltipText(title: string, shortcut?: string): string {
  return shortcut ? t("kit.tooltip.shortcut", { name: title, shortcut }) : title;
}

/** The slots a tooltip's words may come from. */
type TipSlot =
  | "tooltip"
  | "menu"
  | "button"
  | "aria"
  | "status"
  | "title"
  | "label"
  | "description";

export interface TooltipProps {
  /** A tooltip, a control's name (a command's, a button verb, an accessible name), a badge's
      words, a cut title or label in full, or a setting's description, shown as one. */
  title: Text<TipSlot>;
  shortcut?: string | undefined;
  placement?: "below" | "side";
  children: ReactNode;
  showOnClick?: boolean;
  disabled?: boolean;
  /** true: shown now, as on keyboard focus, while it stays true (a settings row shows its
      label's tip while the keyboard is in the row's control). */
  shown?: boolean;
  /** false: the control is not described by the title (its words are already said elsewhere, as
      a dock tab's badges are in the tab's own name). Default true. */
  describe?: boolean;
}

/** Where a floating tip goes: below `a`, or above when there is no room, inside the window.
    `side`: beside `a`, to the right, or to the left when there is no room. */
export function placeTip(
  a: DOMRect,
  t: DOMRect,
  placement: "below" | "side" = "below",
): { left: number; top: number } {
  if (placement === "side") {
    const right = a.right + GAP + t.width <= window.innerWidth - GAP;
    return {
      left: right ? a.right + GAP : Math.max(GAP, a.left - GAP - t.width),
      top: Math.max(GAP, Math.min(a.top, window.innerHeight - t.height - GAP)),
    };
  }
  const below = a.bottom + GAP + t.height <= window.innerHeight;
  const top = below ? a.bottom + GAP : a.top - GAP - t.height;
  const left = Math.min(
    Math.max(GAP, a.left + a.width / 2 - t.width / 2),
    window.innerWidth - t.width - GAP,
  );
  return { left, top };
}

/** Where a floating bubble near `anchor` is rendered (a portal): the open modal dialog it is in,
    which is in the top layer, else `document.body`. */
export function tipLayer(anchor: Element | null): Element {
  return anchor?.closest("dialog[open]") ?? document.body;
}

export function Tooltip({
  title,
  shortcut,
  placement = "below",
  children,
  showOnClick,
  disabled,
  describe = true,
  shown,
}: TooltipProps) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const off = useRef(disabled === true);
  off.current = disabled === true;

  const show = (delay: number) => {
    clearTimeout(timer.current);
    if (off.current) return;
    timer.current = setTimeout(() => {
      if (!off.current) setOpen(true);
    }, delay);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setOpen(false);
    setPos(null);
  };

  useEffect(() => {
    if (!disabled) return;
    clearTimeout(timer.current);
    setOpen(false);
    setPos(null);
  }, [disabled]);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Shown from outside while `shown` holds, hidden again when it stops.
  const wasShown = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: show and hide only touch refs and setters
  useEffect(() => {
    if (shown) show(0);
    else if (wasShown.current) hide();
    wasShown.current = shown === true;
  }, [shown]);

  // What a screen reader hears on the control itself (not its wrapper), always, not only while
  // the tip shows: the shortcut as aria-keyshortcuts, and the title as a description unless it
  // only repeats the control's name. Re-checked on every render here and whenever the wrapped
  // content changes on its own (a control that re-renders and rewrites aria-describedby).
  const descId = `${id}-desc`;
  const [repeatsName, setRepeatsName] = useState(false);
  const said = useRef({ title, shortcut, keys: null as string | null });
  said.current.title = title;
  said.current.shortcut = shortcut;
  const describes = useRef(describe);
  describes.current = describe;
  const sync = useRef(() => {});
  sync.current = () => {
    const el = anchor.current?.querySelector(FOCUSABLE) ?? anchor.current?.firstElementChild;
    if (!el) return;
    const { title: words, shortcut: keys } = said.current;
    const repeats = !describes.current || titleRepeatsName(accessibleName(el), words);
    const ids = el.getAttribute("aria-describedby") ?? "";
    const next = withId(ids, descId, !repeats);
    if (next !== ids) {
      if (next === "") el.removeAttribute("aria-describedby");
      else el.setAttribute("aria-describedby", next);
    }
    // aria-keyshortcuts: ours to set, unless the control sets its own.
    const own = el.getAttribute("aria-keyshortcuts");
    const want = keys ? ariaKeyShortcuts(keys) : null;
    if (own === null || own === said.current.keys) {
      if (want === null) el.removeAttribute("aria-keyshortcuts");
      else if (own !== want) el.setAttribute("aria-keyshortcuts", want);
      said.current.keys = want;
    }
    setRepeatsName(repeats);
  };
  useLayoutEffect(() => sync.current());
  useLayoutEffect(() => {
    const root = anchor.current;
    if (!root) return;
    const watch = new MutationObserver(() => sync.current());
    watch.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-describedby", "aria-label", "aria-keyshortcuts"],
    });
    return () => watch.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!open || !anchor.current || !tip.current) return;
    setPos(
      placeTip(
        anchor.current.getBoundingClientRect(),
        tip.current.getBoundingClientRect(),
        placement,
      ),
    );
  }, [open, placement]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it listens to events bubbling up from the control it wraps
    <span
      ref={anchor}
      className={placement === "side" ? "k-tip-anchor k-tip-anchor--side" : "k-tip-anchor"}
      onPointerEnter={() => show(HOVER_DELAY_MS)}
      onPointerLeave={hide}
      onPointerDown={showOnClick ? undefined : hide}
      onClick={showOnClick ? () => show(0) : undefined}
      onFocus={(e) => {
        if ((e.target as Element).matches(":focus-visible")) show(0);
      }}
      onBlur={hide}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) hide();
      }}
    >
      {children}
      {describe && !repeatsName && (
        // Read only through the control's aria-describedby, never as page text of its own.
        <span id={descId} className="k-visually-hidden" aria-hidden="true">
          {tooltipText(title, shortcut)}
        </span>
      )}
      {open &&
        createPortal(
          <div
            ref={tip}
            id={id}
            role="tooltip"
            aria-hidden="true"
            className={placement === "side" ? "k-tip k-tip--side" : "k-tip"}
            style={
              pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }
            }
          >
            {tooltipText(title, shortcut)}
          </div>,
          tipLayer(anchor.current),
        )}
    </span>
  );
}

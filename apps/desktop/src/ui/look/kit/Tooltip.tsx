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
 * then, and the text may hold line breaks ("\n"). `shrink` lets the anchor fill a flex row's free
 * room and shrink below its words (a path that ends in an ellipsis).
 * The bubble is rendered into its control's own document's body (a portal; a control in another
 * window gets its tip there, ADR 0016), so a transformed or clipping ancestor of
 * the control (Dockview's tab strip, a sliding group) can neither clip it nor move it. Inside an
 * open modal dialog it goes into the dialog instead: the dialog is in the browser's top layer,
 * above everything in `body` (`tipLayer`, which InlineNumber's error bubble uses too).
 */
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../../../shared/strings/index.js";
import { hostDocument, isElement } from "./host-window.js";
import { ariaKey } from "./key-names.js";
import type { Text } from "./text.js";
import { anchoredStyle, useAnchored } from "./use-anchored.js";

const HOVER_DELAY_MS = 450;

export { placeTip } from "./use-anchored.js";

/** What in the wrapped content gets the description: the control, not a decoration around it. */
const FOCUSABLE = "button, [href], input, select, textarea, [tabindex]";

/** How a shortcut as shown ("Ctrl+K", "Shift+←", "Esc", in any language) is written for
    aria-keyshortcuts ("Control+K", "Shift+ArrowLeft", "Escape"). */
export function ariaKeyShortcuts(shortcut: string): string {
  return shortcut.replace(/[^+]+/g, ariaKey);
}

/** A badge or key cap can show text the control deliberately leaves out of its name. */
function labelText(el: Element): string {
  const walker = el.ownerDocument.createTreeWalker(
    el,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    (node) => {
      if (!isElement(node)) return NodeFilter.FILTER_ACCEPT;
      return node.matches("[aria-hidden=true], [hidden]")
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_SKIP;
    },
  );
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) text += node.textContent;
  return text;
}

/** The kit's sources of a name, in priority order; a checkbox has its label's words. */
export function accessibleName(el: Element): string {
  const labels = el.ariaLabelledByElements
    ?.reduce((all, label) => `${all} ${labelText(label)}`, "")
    .trim();
  return labels || el.getAttribute("aria-label")?.trim() || labelText(el.closest("label") ?? el);
}

const words = (s: string) => s.trim().replace(/\s+/g, " ");

/**
 * True when a tooltip's `title` says nothing the control's accessible `name` doesn't: the same
 * words, or the start of a "label: value" name (a caption or text IconButton, "Safe Zones: Reels"
 * with the tip "Safe Zones"). Such a title is not read again as a description.
 */
export function titleRepeatsName(name: string, title: string): boolean {
  const n = words(name);
  const t = words(title);
  return n === t || (t !== "" && n.startsWith(`${t}:`));
}

/** Keep the extra information in a tip like "Clip on: drawn and heard" on the Clip switch. */
export function tooltipDescription(name: string, title: string): string {
  if (titleRepeatsName(name, title)) return "";
  const n = words(name);
  const tip = words(title);
  return n && (tip.startsWith(`${n} `) || tip.startsWith(`${n}:`))
    ? tip.slice(n.length + 1).trim()
    : title;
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
  /** The anchor takes the free room of the flex row it is in and may shrink below its words (a
      path that ends in an ellipsis keeps its tooltip). */
  shrink?: boolean;
}

/** Where a floating bubble near `anchor` is rendered (a portal): the open modal dialog it is in,
    which is in the top layer, else the body of the anchor's own document. */
export function tipLayer(anchor: Element | null): Element {
  return anchor?.closest("dialog[open]") ?? hostDocument(anchor).body;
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
  shrink,
}: TooltipProps) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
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
  };

  // The pointer is over the control: a tip enabled while it rests there (a label just cut by a
  // narrowing panel, whose measure lands after the pointer came in) shows as if it had just come.
  const inside = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: show only touches refs and setters
  useEffect(() => {
    if (!disabled) {
      if (inside.current) show(HOVER_DELAY_MS);
      return;
    }
    clearTimeout(timer.current);
    setOpen(false);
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
  const [description, setDescription] = useState<string>(title);
  const said = useRef({ title, shortcut, keys: null as string | null });
  said.current.title = title;
  said.current.shortcut = shortcut;
  const describes = useRef(describe);
  describes.current = describe;
  const sync = useRef(() => {});
  sync.current = () => {
    const el = anchor.current?.querySelector(FOCUSABLE);
    if (!el) {
      setDescription("");
      return;
    }
    const { title: words, shortcut: keys } = said.current;
    const hint =
      describes.current && !el.matches(":disabled, [aria-hidden=true], [hidden]")
        ? tooltipDescription(accessibleName(el), words)
        : "";
    const ids = el.getAttribute("aria-describedby") ?? "";
    const next = withId(ids, descId, hint !== "");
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
    setDescription(hint);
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
      attributeFilter: [
        "aria-describedby",
        "aria-label",
        "aria-labelledby",
        "aria-keyshortcuts",
        "aria-hidden",
        "hidden",
        "disabled",
      ],
    });
    return () => watch.disconnect();
  }, []);

  // placed beside the control, and kept there while the page scrolls or resizes
  const pos = useAnchored(anchor, tip, open, placement);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it listens to events bubbling up from the control it wraps
    <span
      ref={anchor}
      className={`k-tip-anchor${placement === "side" ? " k-tip-anchor--side" : ""}${shrink ? " k-tip-anchor--shrink" : ""}`}
      onPointerEnter={() => {
        inside.current = true;
        show(HOVER_DELAY_MS);
      }}
      onPointerLeave={() => {
        inside.current = false;
        hide();
      }}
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
      {describe && description && (
        // Read only through the control's aria-describedby, never as page text of its own.
        <span id={descId} className="k-visually-hidden" aria-hidden="true">
          {description}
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
            style={anchoredStyle(pos)}
          >
            {tooltipText(title, shortcut)}
          </div>,
          tipLayer(anchor.current),
        )}
    </span>
  );
}

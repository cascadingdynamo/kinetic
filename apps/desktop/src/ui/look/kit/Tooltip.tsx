/**
 * Tooltip: a short label for a control, shown on hover (after a short delay) and at once on
 * keyboard focus. With a shortcut it reads "Title (Shortcut)", e.g. "Play (Space)". Escape hides
 * it. Placed below the control, or above when there is no room, and kept inside the window.
 * For screen readers the control inside says the same, once: the shortcut is its
 * `aria-keyshortcuts`, and when the title adds to the control's name ("Double-click to edit" on
 * "Frame 124") the control is described by it (`aria-describedby` to a hidden copy, kept on the
 * control even when the control rewrites its own). A title that only repeats the name ("Play" on
 * "Play") is not read twice. `showOnClick` shows the tip at once on a click instead of hiding it
 * (a control whose single click does nothing else, such as InlineNumber's readout); `disabled`
 * hides it and keeps it shut.
 */
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

const HOVER_DELAY_MS = 450;
const GAP = 6;
/** What in the wrapped content gets the description: the control, not a decoration around it. */
const FOCUSABLE = "button, [href], input, select, textarea, [tabindex]";

/** How a shortcut as shown ("Ctrl+K", "Shift+←", "Esc") is written for aria-keyshortcuts. */
const ARIA_KEYS: Record<string, string> = {
  Ctrl: "Control",
  "←": "ArrowLeft",
  "→": "ArrowRight",
  "↑": "ArrowUp",
  "↓": "ArrowDown",
  Esc: "Escape",
};
export function ariaKeyShortcuts(shortcut: string): string {
  return shortcut.replace(/[^+]+/g, (key) => ARIA_KEYS[key] ?? key);
}

/** The name a screen reader gives `el`: its aria-label, else its text. */
function accessibleName(el: Element): string {
  return (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
}

/** `ids` (a space-separated list) with `id` added or taken out. */
function withId(ids: string, id: string, on: boolean): string {
  const rest = ids.split(/\s+/).filter((x) => x !== "" && x !== id);
  return (on ? [...rest, id] : rest).reduce((all, x) => (all ? `${all} ${x}` : x), "");
}

/** The tooltip's text: "Title (Shortcut)", or just the title. */
export function tooltipText(title: string, shortcut?: string): string {
  return shortcut ? `${title} (${shortcut})` : title;
}

export interface TooltipProps {
  title: string;
  shortcut?: string | undefined;
  children: ReactNode;
  showOnClick?: boolean;
  disabled?: boolean;
}

/** Where a floating tip goes: below `a`, or above when there is no room, inside the window. */
export function placeTip(a: DOMRect, t: DOMRect): { left: number; top: number } {
  const below = a.bottom + GAP + t.height <= window.innerHeight;
  const top = below ? a.bottom + GAP : a.top - GAP - t.height;
  const left = Math.min(
    Math.max(GAP, a.left + a.width / 2 - t.width / 2),
    window.innerWidth - t.width - GAP,
  );
  return { left, top };
}

export function Tooltip({ title, shortcut, children, showOnClick, disabled }: TooltipProps) {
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

  // What a screen reader hears on the control itself (not its wrapper), always, not only while
  // the tip shows: the shortcut as aria-keyshortcuts, and the title as a description unless it
  // only repeats the control's name. Re-checked on every render here and whenever the wrapped
  // content changes on its own (a control that re-renders and rewrites aria-describedby).
  const descId = `${id}-desc`;
  const [repeatsName, setRepeatsName] = useState(false);
  const said = useRef({ title, shortcut, keys: null as string | null });
  said.current.title = title;
  said.current.shortcut = shortcut;
  const sync = useRef(() => {});
  sync.current = () => {
    const el = anchor.current?.querySelector(FOCUSABLE) ?? anchor.current?.firstElementChild;
    if (!el) return;
    const { title: words, shortcut: keys } = said.current;
    const repeats = accessibleName(el) === words.trim();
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
    setPos(placeTip(anchor.current.getBoundingClientRect(), tip.current.getBoundingClientRect()));
  }, [open]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it listens to events bubbling up from the control it wraps
    <span
      ref={anchor}
      className="k-tip-anchor"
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
      {!repeatsName && (
        // Read only through the control's aria-describedby, never as page text of its own.
        <span id={descId} className="k-visually-hidden" aria-hidden="true">
          {tooltipText(title, shortcut)}
        </span>
      )}
      {open && (
        <div
          ref={tip}
          id={id}
          role="tooltip"
          aria-hidden="true"
          className="k-tip"
          style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }}
        >
          {tooltipText(title, shortcut)}
        </div>
      )}
    </span>
  );
}

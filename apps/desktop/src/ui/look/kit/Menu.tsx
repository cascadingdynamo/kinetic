/**
 * Menu: a floating list of actions (menu bar menus and right-click menus). Opens at a point and
 * stays inside the window. Keyboard: Up/Down (wrapping), Home/End, Enter/Space runs, Escape or
 * Tab closes; the first item takes focus on open and focus returns to the opener on close.
 * A click outside closes it.
 * A disabled item stays in the arrow order and takes focus (`aria-disabled`), so a screen reader
 * user learns it exists; choosing it does nothing. A label too long for the menu's width ends in
 * an ellipsis: the full words stay its accessible name, and show as its hover text when cut.
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Kbd } from "./Kbd.js";

export type MenuEntry =
  | {
      label: string;
      /** a stable key when labels can repeat (default: the label) */
      id?: string;
      shortcut?: string;
      disabled?: boolean;
      onSelect: () => void;
      /** The item got the pointer or keyboard focus (e.g. to preview what it would do). */
      onHover?: () => void;
    }
  | { separator: true };

export interface MenuProps {
  /**
   * Where the menu's top-left corner goes (client px); it shifts to stay inside the window. With
   * `placement="above"`, `y` is where the menu's bottom edge goes instead.
   */
  at: { x: number; y: number };
  /** Which side of `at.y` the menu opens on: "below" (default) or "above". */
  placement?: "below" | "above";
  items: MenuEntry[];
  onClose: () => void;
  /** Accessible name, e.g. the menu bar title ("File"). */
  label?: string;
  /** Draws the menu in place, without floating or taking focus (kit showcase, previews). */
  inline?: boolean;
}

const EDGE = 4;

/**
 * How the user last gave input: a menu opened by the keyboard shows which item has focus; one
 * opened with the mouse shows nothing until the pointer hovers (as native menus do). Focus moves
 * in either way, for assistive tech.
 */
let lastKeyboard = false;
let tracking = false;
function trackInput() {
  if (tracking || typeof window === "undefined") return;
  tracking = true;
  window.addEventListener("keydown", () => (lastKeyboard = true), true);
  window.addEventListener("pointerdown", () => (lastKeyboard = false), true);
}
trackInput();

/** Was the last input a key (not a pointer press)? Says how a menu item was chosen: Enter on it,
    or a click. */
export const lastInputWasKeyboard = (): boolean => lastKeyboard;

export function Menu({
  at,
  items,
  onClose,
  label,
  inline = false,
  placement = "below",
}: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  // Fixed when the menu opens, then on for good once a key is used inside it.
  const [keys, setKeys] = useState(lastKeyboard);
  const openedByKeys = useRef(keys);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || inline) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(EDGE, Math.min(at.x, window.innerWidth - r.width - EDGE)),
      top: Math.max(
        EDGE,
        Math.min(
          placement === "above" ? at.y - r.height : at.y,
          window.innerHeight - r.height - EDGE,
        ),
      ),
    });
  }, [at.x, at.y, inline, placement]);

  // Focus moves in once the menu is placed: the measuring render is hidden, and Chrome does not
  // focus hidden elements. On close, focus goes back to whatever opened the menu.
  const placed = pos !== null;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!placed || inline || !el) return;
    const opener = document.activeElement as HTMLElement | null;
    // Opened from the keyboard: the first item is selected. Opened with the mouse: nothing is
    // selected (as in native menus), so focus sits on the menu itself, still inside it for screen
    // readers; the first Down or Up selects an item, Enter and Space do nothing yet.
    if (openedByKeys.current) menuItems(el)[0]?.focus();
    else el.focus();
    return () => {
      if (opener?.isConnected && (!document.activeElement || el.contains(document.activeElement))) {
        opener.focus();
      }
    };
  }, [placed, inline]);

  useEffect(() => {
    if (inline) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose, inline]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    setKeys(true);
    const el = ref.current;
    if (!el) return;
    const list = menuItems(el);
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => list[(n + list.length) % list.length]?.focus();
    switch (e.key) {
      case "ArrowDown":
        go(i + 1);
        break;
      case "ArrowUp":
        go(i < 0 ? -1 : i - 1);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(-1);
        break;
      case "Escape":
        onClose();
        break;
      case "Enter":
      case " ":
        // Nothing selected yet: do nothing, and keep the key from reaching global shortcuts.
        if (document.activeElement !== el) return;
        break;
      case "Tab":
        if (inline) return;
        onClose();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      className={inline ? "k-menu k-menu--inline" : "k-menu"}
      data-keys={keys ? "" : undefined}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={inline ? undefined : (pos ?? { left: at.x, top: at.y, visibility: "hidden" })}
    >
      {items.map((item, i) =>
        "separator" in item ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity of their own
          <hr key={`sep-${i}`} className="k-menu-sep" />
        ) : (
          <MenuItem key={item.id ?? item.label} item={item} onClose={onClose} />
        ),
      )}
    </div>
  );
}

function MenuItem({
  item,
  onClose,
}: {
  item: Exclude<MenuEntry, { separator: true }>;
  onClose: () => void;
}): ReactNode {
  const text = useRef<HTMLSpanElement>(null);
  // the full words as hover text, only when the label is cut (then it repeats no visible text)
  const [cut, setCut] = useState(false);
  const measure = () => {
    const t = text.current;
    setCut(!!t && t.scrollWidth > t.clientWidth);
  };
  return (
    <button
      type="button"
      role="menuitem"
      className="k-menu-item"
      aria-disabled={item.disabled ? true : undefined}
      title={cut ? item.label : undefined}
      tabIndex={-1}
      // Hover moves the selection (and focus) to the item, so the arrow keys go on from there.
      onPointerEnter={(e) => {
        measure();
        e.currentTarget.focus();
      }}
      onFocus={() => {
        measure();
        item.onHover?.();
      }}
      onClick={() => {
        if (item.disabled) return;
        onClose();
        item.onSelect();
      }}
    >
      <span ref={text} className="k-menu-label">
        {item.label}
      </span>
      {item.shortcut && <Kbd>{item.shortcut}</Kbd>}
    </button>
  );
}

function menuItems(el: HTMLElement): HTMLButtonElement[] {
  return [...el.querySelectorAll<HTMLButtonElement>("[role=menuitem]")];
}

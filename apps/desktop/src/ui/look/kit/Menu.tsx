/**
 * Menu: a floating list of actions (menu bar menus and right-click menus). Opens at a point and
 * stays inside the window. Keyboard: Up/Down (wrapping), Home/End, Enter/Space runs, Escape or
 * Tab closes; the first item takes focus on open and focus returns to the opener on close.
 * A click outside closes it. Choosing any item closes it, a check item too.
 * A disabled item stays in the arrow order and takes focus (`aria-disabled`), so a screen reader
 * user learns it exists; choosing it does nothing. A label too long for the menu's width ends in
 * an ellipsis: the full words stay its accessible name, and show as its hover text when cut.
 *
 * Choosers (a menu that picks a state, like the Preview's Safe Zones):
 * - `checked` makes an item a choice (`menuitemradio`, or `menuitemcheckbox` with `toggle`); the
 *   check is drawn in a column of its own, kept for every item of the menu, so a label never moves
 *   when it gets chosen. Menus with no `checked` item have no such column.
 * - `{ group, items }` is a labelled group (`role="group"`, named by its label).
 * - `hint` is one sentence: the item's tooltip (beside it, on hover or keyboard focus) and its
 *   accessible description. A disabled item's hint says why.
 * - `badge` is a small icon in a column at the end; its words join the tooltip and the
 *   description.
 * - `width="chooser"` gives the menu one fixed width (`--k-menu-chooser-w`), whatever its labels.
 */
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { CheckIcon, IconSizeProvider } from "../icons.js";
import { Kbd } from "./Kbd.js";
import { Tooltip } from "./Tooltip.js";

export interface MenuItemEntry {
  label: string;
  /** a stable key when labels can repeat (default: the label) */
  id?: string;
  shortcut?: string;
  disabled?: boolean;
  /** A choice: true draws the check (in the menu's check column), false leaves it empty. */
  checked?: boolean;
  /** With `checked`: an on/off item (`menuitemcheckbox`), not one of several (`menuitemradio`). */
  toggle?: boolean;
  /** One sentence: the tooltip and the accessible description (a disabled item: why). */
  hint?: string;
  /** An icon after the label, with its words (they join the tooltip and the description). */
  badge?: { icon: ReactNode; label: string };
  onSelect: () => void;
  /** The item got the pointer or keyboard focus (e.g. to preview what it would do). */
  onHover?: () => void;
}

export type MenuEntry = MenuItemEntry | { separator: true } | { group: string; items: MenuEntry[] };

const isItem = (e: MenuEntry): e is MenuItemEntry => "label" in e;
const flat = (es: readonly MenuEntry[]): MenuItemEntry[] =>
  es.flatMap((e) => ("group" in e ? flat(e.items) : isItem(e) ? [e] : []));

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
  /** "chooser": one fixed width (`--k-menu-chooser-w`), so the menu never changes width. */
  width?: "chooser";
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
  width,
}: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  // Fixed when the menu opens, then on for good once a key is used inside it.
  const [keys, setKeys] = useState(lastKeyboard);
  const openedByKeys = useRef(keys);

  // Every item and group, counted: the menu is placed again when its list changes size.
  const size = countEntries(items);
  // biome-ignore lint/correctness/useExhaustiveDependencies: placed again when the list's size changes (see below)
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || inline) return;
    // A long menu scrolls inside the room it has: above the opener when it opens above (so it
    // never covers it), else the window's height.
    const room = Math.max(0, placement === "above" ? at.y - EDGE : window.innerHeight - 2 * EDGE);
    const height = Math.min(el.scrollHeight, room);
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(EDGE, Math.min(at.x, window.innerWidth - r.width - EDGE)),
      top: Math.max(
        EDGE,
        Math.min(placement === "above" ? at.y - height : at.y, window.innerHeight - height - EDGE),
      ),
      maxHeight: room,
    });
    // The list's size is a dependency: a menu whose list grows while it is open is placed again,
    // its bottom edge still at `at.y` when it opens above. (The Preview's chooser keeps its list
    // fixed while open, so its rows never move.)
  }, [at.x, at.y, inline, placement, size]);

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

  const all = flat(items);
  const checks = all.some((i) => i.checked !== undefined);
  const cls = [
    "k-menu",
    inline && "k-menu--inline",
    width === "chooser" && "k-menu--chooser",
    checks && "k-menu--checks",
    all.some((i) => i.badge) && "k-menu--badges",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      className={cls}
      data-keys={keys ? "" : undefined}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={inline ? undefined : (pos ?? { left: at.x, top: at.y, visibility: "hidden" })}
    >
      <ChecksColumn.Provider value={checks}>
        <Entries items={items} onClose={onClose} />
      </ChecksColumn.Provider>
    </div>
  );
}

function countEntries(items: readonly MenuEntry[]): number {
  let n = 0;
  for (const e of items) n += "group" in e ? 1 + countEntries(e.items) : 1;
  return n;
}

/** True when the menu has a check column: every item keeps it, so all labels line up. */
const ChecksColumn = createContext(false);

function Entries({ items, onClose }: { items: readonly MenuEntry[]; onClose: () => void }) {
  return items.map((item, i) =>
    "separator" in item ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity of their own
      <hr key={`sep-${i}`} className="k-menu-sep" />
    ) : "group" in item ? (
      <Group key={`group-${item.group}`} label={item.group} items={item.items} onClose={onClose} />
    ) : (
      <MenuItem key={item.id ?? item.label} item={item} onClose={onClose} />
    ),
  );
}

function Group({
  label,
  items,
  onClose,
}: {
  label: string;
  items: readonly MenuEntry[];
  onClose: () => void;
}) {
  const id = useId();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of menu items inside role="menu" (ARIA menu pattern), not a form fieldset
    <div role="group" aria-labelledby={id} className="k-menu-group">
      <div id={id} className="k-menu-group-label" aria-hidden="true">
        {label}
      </div>
      <Entries items={items} onClose={onClose} />
    </div>
  );
}

function MenuItem({ item, onClose }: { item: MenuItemEntry; onClose: () => void }): ReactNode {
  const checks = useContext(ChecksColumn);
  const text = useRef<HTMLSpanElement>(null);
  // the full words as hover text, only when the label is cut (then it repeats no visible text)
  const [cut, setCut] = useState(false);
  const measure = () => {
    const t = text.current;
    setCut(!!t && t.scrollWidth > t.clientWidth);
  };
  const words = [item.hint, item.badge?.label].filter((w): w is string => !!w);
  const role =
    item.checked === undefined ? "menuitem" : item.toggle ? "menuitemcheckbox" : "menuitemradio";
  const button = (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: the role is menuitemradio or menuitemcheckbox whenever `checked` is set
    <button
      type="button"
      role={role}
      className="k-menu-item"
      aria-disabled={item.disabled ? true : undefined}
      aria-checked={item.checked}
      aria-description={words.length > 0 ? words.join(" ") : undefined}
      title={cut && words.length === 0 ? item.label : undefined}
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
      {checks && (
        <span className="k-menu-check" aria-hidden="true">
          {item.checked && (
            <IconSizeProvider size="sm">
              <CheckIcon />
            </IconSizeProvider>
          )}
        </span>
      )}
      <span ref={text} className="k-menu-label">
        {item.label}
      </span>
      {item.badge && (
        <span className="k-menu-badge" aria-hidden="true">
          <IconSizeProvider size="sm">{item.badge.icon}</IconSizeProvider>
        </span>
      )}
      {item.shortcut && <Kbd>{item.shortcut}</Kbd>}
    </button>
  );
  if (words.length === 0) return button;
  // The tooltip: the cut label's full words first, then the hint and the badge's words.
  return (
    <Tooltip placement="side" title={(cut ? [item.label, ...words] : words).join("\n")}>
      {button}
    </Tooltip>
  );
}

function menuItems(el: HTMLElement): HTMLButtonElement[] {
  return [...el.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')];
}

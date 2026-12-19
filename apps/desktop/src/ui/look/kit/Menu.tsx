/**
 * Menu: a floating list of actions (menu bar menus and right-click menus). Opens at a point and
 * stays inside the window. Keyboard: Up/Down (wrapping), Home/End, a typed letter moves to the
 * next item starting with it (letters typed quickly build one prefix: `menu-typeahead.ts`),
 * Enter/Space runs (once: held, they do not repeat), Escape or
 * Tab closes; the first item takes focus on open and focus returns to the opener on close.
 * A click outside closes it. Choosing any item closes it, a check item too.
 * A disabled item stays in the arrow order and takes focus (`aria-disabled`), so a screen reader
 * user learns it exists; choosing it does nothing. A label too long for the menu's width ends in
 * an ellipsis: the full words stay its accessible name, and show as its hover text when cut.
 *
 * Choosers (a menu that picks a state, like the Preview's Safe Zones):
 * - `checked` makes an item a choice (`menuitemradio`, or `menuitemcheckbox` with `toggle`); a
 *   chosen item's check lies in its leading padding, over no label, so labels start at the same x
 *   in every menu, with checks or without, and never move when chosen.
 * - `{ group, items }` is a labelled group (`role="group"`, named by its label).
 * - `hint` is one sentence: the item's tooltip (beside it, on hover or keyboard focus) and its
 *   accessible description. A disabled item's hint says why.
 * - `badge` is a small icon in a column at the end; its words join the tooltip and the
 *   description.
 * - `width="chooser"` gives the menu one fixed width (`--k-menu-chooser-w`), whatever its labels.
 *
 * Lists of things (the dock strip's hidden tabs):
 * - `remove` puts an X at the end of the item that removes its thing (closes that tab). The X is
 *   for the pointer and touch only: it is no Tab or arrow stop and is hidden from screen readers,
 *   so the row reads once, as its label. Delete on the focused item does the same (the item says
 *   so with `aria-keyshortcuts`; Backspace works too, as on a dock tab). The X has an accessible
 *   label and no tooltip (an X is read without one). After a removal the keyboard stays on the
 *   row now in that place.
 * - `align="end"` puts the menu's right edge at `at.x` (a menu under a button at a row's end).
 * - `fixedSide` keeps the menu on its side of `at.y`: when there is not room enough, it scrolls
 *   there instead of moving over what it opened from (a strip, a button).
 * - `start` is the item the keyboard starts on when the menu opens from the keyboard (default
 *   the first): a list whose first row is the thing already chosen starts on the next.
 *
 * A long list to choose from (the Inspector's Add Modifier): `filter` puts a search field above
 * the items (a kit SearchField, named by `filter.label`), which takes the focus when the menu
 * opens, however it was opened. Typing keeps the items whose label holds the text (case-blind);
 * Down goes to the first item shown, Up to the last, Enter runs the first, Escape empties the
 * field (then closes), Tab closes. Nothing matching shows `filter.noMatch` under the field, and a
 * polite status says how many items show (`filter.found`), as Settings' and New Project's
 * searches do. The menu holds one fixed width (`--k-menu-chooser-w`), so
 * filtering never changes it.
 */

import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { CheckIcon, ChevronRightIcon, CloseIcon, IconSizeProvider } from "../icons.js";
import { focusModality, giveFocusBack, lastModality } from "./focus-modality.js";
import { hostWindow } from "./host-window.js";
import { Kbd } from "./Kbd.js";
import { endHeldKeystrokes } from "./keystroke.js";
import { TYPEAHEAD_MS, typeAheadIndex } from "./menu-typeahead.js";
import { SearchField } from "./SearchField.js";
import { TextField, type TextFieldProps } from "./TextField.js";
import { ariaKeyShortcuts, Tooltip } from "./Tooltip.js";
import { shownTip, type Text } from "./text.js";
import { Announce } from "./VisuallyHidden.js";

export interface MenuItemEntry {
  /** A command's name, the name of a thing it lists (a panel's title, a hidden tab's), or the
      user's own name for a thing (a safe zone set). */
  label: Text<"menu" | "title">;
  /** a stable key when labels can repeat (default: the label) */
  id?: string;
  shortcut?: string;
  disabled?: boolean;
  /** A choice: true draws the check (in the item's leading padding), false draws none. */
  checked?: boolean;
  /** With `checked`: an on/off item (`menuitemcheckbox`), not one of several (`menuitemradio`). */
  toggle?: boolean;
  /** One sentence: the tooltip and the accessible description (a disabled item: why). */
  hint?: Text<"tooltip" | "description">;
  /** An icon after the label, with its words (they join the tooltip and the description). */
  badge?: { icon: ReactNode; label: Text<"tooltip" | "status"> };
  /** An X at the end that removes the item's thing (pointer and touch); Delete does the same.
      `label` is the X's accessible label ("Close Output"). */
  remove?: { label: Text<"button" | "aria">; onSelect: () => void };
  onSelect: () => void;
  /** The item got the pointer or keyboard focus (e.g. to preview what it would do). */
  onHover?: () => void;
  /** Opens another page in this menu. Right Arrow acts like Enter. */
  submenu?: true;
  back?: true;
}

export type MenuEntry =
  | MenuItemEntry
  | { separator: true }
  | { group: Text<"title">; items: MenuEntry[] };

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
  label?: Text<"menu" | "aria">;
  /** Draws the menu in place, without floating or taking focus (kit showcase, previews). */
  inline?: boolean;
  /** "chooser": one fixed width (`--k-menu-chooser-w`), so the menu never changes width. */
  width?: "chooser";
  /** "end": `at.x` is where the menu's right edge goes (default "start": its left edge). */
  align?: "start" | "end";
  /** The menu never crosses `at.y`: short of room, it scrolls on its side instead. */
  fixedSide?: boolean;
  /** The item the keyboard starts on (default 0). In a menu with a field, an
      explicit start returns to a submenu opener instead of the field. */
  start?: number;
  /** The control that opened it (a menu bar title): a press on it doesn't close the menu, so
      its own click can (a second click on the title closes the menu, as native menus do). */
  opener?: HTMLElement | null;
  /** A search field above the items that keeps those whose label holds what is typed. */
  filter?: FilterWords;
  /** A typed action above the list. Enter submits, Up and Down enter the list. */
  field?: TextFieldProps;
  /** In a submenu, Left Arrow and Escape go back to the parent. */
  onBack?: () => void;
}

/** A filtered menu's words: its field's name and placeholder, the line shown when nothing
    matches, and what its status says of the items shown (`found(count)`). */
export interface FilterWords {
  label: Text<"aria">;
  placeholder: Text<"placeholder">;
  noMatch: Text<"emptyTitle">;
  found: (count: number) => Text<"status">;
}

/** What the find field's status says (review R6): nothing while it is empty, else how many
    items show, or the no-match line. */
export function filterSaid(
  query: string,
  count: number,
  words: Pick<FilterWords, "noMatch" | "found">,
): string {
  if (query.trim() === "") return "";
  return count === 0 ? words.noMatch : words.found(count);
}

/** The entries whose items' labels hold `query` (case-blind); a group keeps its matches,
    separators go while a query is typed. */
export function filterEntries(items: readonly MenuEntry[], query: string): MenuEntry[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [...items];
  return items.flatMap((e): MenuEntry[] => {
    if ("separator" in e) return [];
    if ("group" in e) {
      const kept = filterEntries(e.items, q);
      return kept.length > 0 ? [{ group: e.group, items: kept }] : [];
    }
    return String(e.label).toLowerCase().includes(q) ? [e] : [];
  });
}

const EDGE = 4;

// How the user last gave input (the shared tracker): a menu opened by the keyboard shows which
// item has focus; one opened with the mouse shows nothing until the pointer hovers (as native
// menus do). Focus moves in either way, for assistive tech.

export function Menu({
  at,
  items: itemsGiven,
  onClose,
  label,
  inline = false,
  placement = "below",
  width,
  align = "start",
  fixedSide = false,
  start,
  filter,
  field,
  onBack,
  opener,
}: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement | null>(null);
  const listId = useId();
  const items = filter ? filterEntries(itemsGiven, query) : itemsGiven;
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  // Fixed when the menu opens, then on for good once a key is used inside it.
  const [keys, setKeys] = useState(lastModality() === "keyboard");
  // the type-ahead's prefix and when its last letter came
  const typed = useRef({ prefix: "", at: 0 });
  const openedByKeys = useRef(keys);
  // where the keyboard starts: fixed when the menu opens (a later change moves nothing)
  const startAt = useRef(start);

  // Every item and group, counted: the menu is placed again when its list changes size.
  const size = countEntries(items);
  // A filtered menu is placed once: its field stays where it opened while the list narrows.
  const placeKey = filter ? -1 : size;
  // biome-ignore lint/correctness/useExhaustiveDependencies: placed again when the list's size changes (see below)
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || inline) return;
    // the window it is drawn in (ADR 0016)
    const win = hostWindow(el);
    // A long menu scrolls inside the room it has: above the opener when it opens above (so it
    // never covers it), else the window's height.
    // With `fixedSide`, below the opener too.
    const room = Math.max(
      0,
      placement === "above"
        ? at.y - EDGE
        : fixedSide
          ? win.innerHeight - at.y - EDGE
          : win.innerHeight - 2 * EDGE,
    );
    const height = Math.min(el.scrollHeight, room);
    const r = el.getBoundingClientRect();
    const x = align === "end" ? at.x - r.width : at.x;
    setPos({
      left: Math.max(EDGE, Math.min(x, win.innerWidth - r.width - EDGE)),
      top: Math.max(
        EDGE,
        Math.min(placement === "above" ? at.y - height : at.y, win.innerHeight - height - EDGE),
      ),
      maxHeight: room,
    });
    // The list's size is a dependency: a menu whose list grows while it is open is placed again,
    // its bottom edge still at `at.y` when it opens above. (The Preview's chooser keeps its list
    // fixed while open, so its rows never move.)
  }, [at.x, at.y, inline, placement, placeKey, align, fixedSide]);

  // After a removal, the keyboard stays on the row now in the removed one's place (the last row
  // when it was the last): the focused button left the page with its row.
  const refocus = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the list's size changes
  useLayoutEffect(() => {
    const el = ref.current;
    const i = refocus.current;
    if (!el || i === null) return;
    refocus.current = null;
    const list = menuItems(el);
    list[Math.min(i, list.length - 1)]?.focus();
  }, [size]);
  const removeAt = (i: number) => {
    const item = flat(items)[i];
    if (!item?.remove) return;
    refocus.current = i;
    item.remove.onSelect();
    // a removal that left the list as it was must not move the keyboard later
    hostWindow(ref.current).requestAnimationFrame(() => {
      if (refocus.current === i) refocus.current = null;
    });
  };

  // Focus moves in once the menu is placed: the measuring render is hidden, and Chrome does not
  // focus hidden elements. On close, focus goes back to whatever opened the menu.
  const placed = pos !== null;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!placed || inline || !el) return;
    const doc = el.ownerDocument;
    const opener = doc.activeElement;
    const how = focusModality(opener);
    // Opened from the keyboard: the first item is selected. Opened with the mouse: nothing is
    // selected (as in native menus), so focus sits on the menu itself, still inside it for screen
    // readers; the first Down or Up selects an item, Enter and Space do nothing yet.
    if (search.current && (startAt.current === undefined || !openedByKeys.current)) {
      search.current.focus();
      search.current.select();
    } else if (openedByKeys.current) {
      const list = menuItems(el);
      (list[startAt.current ?? 0] ?? list[0])?.focus();
    } else el.focus();
    return () => {
      // Reached as it was before: a button clicked to open the menu still lets Space play.
      if (!doc.activeElement || el.contains(doc.activeElement)) giveFocusBack(opener, how);
    };
  }, [placed, inline]);

  useEffect(() => {
    if (inline) return;
    const away = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!ref.current?.contains(at) && !opener?.contains(at)) onClose();
    };
    // its own window's clicks and blur: a menu in another window closes with that one
    const win = hostWindow(ref.current);
    win.addEventListener("pointerdown", away, true);
    win.addEventListener("blur", onClose);
    return () => {
      win.removeEventListener("pointerdown", away, true);
      win.removeEventListener("blur", onClose);
    };
  }, [onClose, inline, opener]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    setKeys(true);
    // A held Enter or Space chooses once: its repeats (and their keypresses) do nothing, so they
    // can't run the item again or reach what the focus lands on after the menu closes.
    if ((e.key === "Enter" || e.key === " ") && e.repeat) {
      e.preventDefault();
      return;
    }
    const el = ref.current;
    if (!el) return;
    const list = menuItems(el);
    const i = list.indexOf(el.ownerDocument.activeElement as HTMLButtonElement);
    const go = (n: number) => list[(n + list.length) % list.length]?.focus();
    // the filter field's own keys: typing stays in it; Down and Up go into the list, Enter runs
    // the first item shown (Escape with text in it is the field's: it empties it)
    if (search.current && el.ownerDocument.activeElement === search.current) {
      if (e.key === "ArrowDown") go(0);
      else if (e.key === "ArrowUp") go(-1);
      else if (e.key === "Enter" && filter) list[0]?.click();
      else if (e.key === "Escape" || e.key === "Tab") onClose();
      else return;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    switch (e.key) {
      case "ArrowRight":
        if (!flat(items)[i]?.submenu) return;
        list[i]?.click();
        break;
      case "ArrowLeft":
        if (!onBack) return;
        onBack();
        break;
      case "ArrowDown":
        if (field && i === list.length - 1) search.current?.focus();
        else go(i + 1);
        break;
      case "ArrowUp":
        if (field && i === 0) search.current?.focus();
        else go(i < 0 ? -1 : i - 1);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(-1);
        break;
      case "Escape":
        (onBack ?? onClose)();
        break;
      case "Enter":
      case " ":
        // Nothing selected yet: do nothing, and keep the key from reaching global shortcuts.
        if (el.ownerDocument.activeElement !== el) return;
        break;
      case "Tab":
        if (inline) return;
        onClose();
        break;
      case "Delete":
      case "Backspace":
        // once per press: a held key would go on to the row that takes this one's place
        if (i < 0 || !flat(items)[i]?.remove) return;
        if (!e.repeat) removeAt(i);
        break;
      default: {
        // a printable character, no Ctrl, Alt or Meta: the type-ahead
        if (e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) return;
        const now = e.timeStamp;
        const t = typed.current;
        t.prefix = now - t.at < TYPEAHEAD_MS ? t.prefix + e.key : e.key;
        t.at = now;
        const names = flat(items).map((x) => ({
          name: String(x.label),
          ...(x.disabled ? { disabled: true } : {}),
        }));
        const to = typeAheadIndex(names, i, t.prefix);
        if (to >= 0) list[to]?.focus();
        break;
      }
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const all = flat(items);
  const cls = [
    "k-menu",
    inline && "k-menu--inline",
    (width === "chooser" || filter) && "k-menu--chooser",
    all.some((i) => i.badge) && "k-menu--badges",
    all.some((i) => i.remove) && "k-menu--removes",
  ]
    .filter(Boolean)
    .join(" ");

  const style: CSSProperties | undefined = inline
    ? undefined
    : (pos ?? { left: at.x, top: at.y, visibility: "hidden" });
  const entries = (
    <RemoveContext.Provider value={(item) => removeAt(all.indexOf(item))}>
      <Entries items={items} onClose={onClose} />
    </RemoveContext.Provider>
  );
  if (filter || field)
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: it hears the keys of the field and the list it holds
      <div
        ref={ref}
        className={`${cls} k-menu--filter`}
        data-keys={keys ? "" : undefined}
        onKeyDown={onKeyDown}
        style={style}
      >
        {field && <TextField {...field} inputRef={search} />}
        {filter && (
          <SearchField
            label={filter.label}
            placeholder={filter.placeholder}
            query={query}
            onQuery={setQuery}
            inputRef={search}
            aria-controls={listId}
          />
        )}
        <div id={listId} role="menu" aria-label={label} tabIndex={-1} className="k-menu-list">
          {entries}
        </div>
        {filter && all.length === 0 && query.trim() !== "" && (
          <p className="k-menu-empty">{filter.noMatch}</p>
        )}
        {filter && <Announce>{filterSaid(query, all.length, filter)}</Announce>}
      </div>
    );
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      className={cls}
      data-keys={keys ? "" : undefined}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={style}
    >
      {entries}
    </div>
  );
}

function countEntries(items: readonly MenuEntry[]): number {
  let n = 0;
  for (const e of items) n += "group" in e ? 1 + countEntries(e.items) : 1;
  return n;
}

/** Runs an item's `remove` the way the menu does (keeping the keyboard on the list). */
const RemoveContext = createContext<(item: MenuItemEntry) => void>(() => {});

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
  label: Text<"title">;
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
  const remove = useContext(RemoveContext);
  const text = useRef<HTMLSpanElement>(null);
  // the full words as hover text, only when the label is cut (then it repeats no visible text)
  const [cut, setCut] = useState(false);
  const measure = () => {
    const t = text.current;
    setCut(!!t && t.scrollWidth > t.clientWidth);
  };
  const words = [item.hint, item.badge?.label].filter((w): w is Text<"tooltip"> => !!w);
  const keys = new Set<string>();
  if (item.shortcut) keys.add(ariaKeyShortcuts(item.shortcut));
  if (item.remove) keys.add("Delete").add("Backspace");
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
      aria-haspopup={item.submenu ? "menu" : undefined}
      aria-expanded={item.submenu ? false : undefined}
      aria-description={words.length > 0 ? words.join(" ") : undefined}
      aria-keyshortcuts={keys.size ? [...keys].join(" ") : undefined}
      title={cut && words.length === 0 ? item.label : undefined}
      tabIndex={-1}
      // Hover moves the selection (and focus) to the item, so the arrow keys go on from there.
      // Any move over it, not only an enter: a menu can open under a resting pointer, and the
      // arrow keys can move the selection off the item the pointer is on (as native menus do).
      onPointerMove={(e) => {
        if (e.currentTarget.ownerDocument.activeElement === e.currentTarget) return;
        measure();
        e.currentTarget.focus();
      }}
      onFocus={() => {
        measure();
        item.onHover?.();
      }}
      onClick={() => {
        if (item.disabled) return;
        // A held Enter that chose it ends here: its repeats must not reach the opener the focus
        // goes back to (they would open the menu again)
        endHeldKeystrokes();
        if (!item.submenu && !item.back) onClose();
        item.onSelect();
      }}
    >
      {item.checked && (
        // over the item's leading padding: it takes no room, so the label stays where it is
        <span className="k-menu-check" aria-hidden="true">
          <CheckIcon size="sm" />
        </span>
      )}
      <span ref={text} className="k-menu-label">
        {item.label}
      </span>
      {item.submenu && <ChevronRightIcon />}
      {item.badge && (
        <span className="k-menu-badge" aria-hidden="true">
          <IconSizeProvider size="sm">{item.badge.icon}</IconSizeProvider>
        </span>
      )}
      {item.shortcut && <Kbd inControl>{item.shortcut}</Kbd>}
    </button>
  );
  // The tooltip: the cut label's full words first, then the hint and the badge's words.
  const face =
    words.length === 0 ? (
      button
    ) : (
      <Tooltip
        placement="side"
        describe={false}
        title={shownTip((cut ? [item.label, ...words] : words).join("\n"))}
      >
        {button}
      </Tooltip>
    );
  if (!item.remove) return face;
  const { label } = item.remove;
  return (
    // The X lies over the item's end (the item keeps room for it), beside it, never inside it.
    <div className="k-menu-row" role="none">
      {face}
      <button
        type="button"
        className="k-menu-remove"
        tabIndex={-1}
        aria-hidden="true"
        aria-label={label}
        // a press keeps the keyboard where it is (on the row)
        onPointerDown={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => remove(item)}
      >
        <CloseIcon size="sm" />
      </button>
    </div>
  );
}

function menuItems(el: HTMLElement): HTMLButtonElement[] {
  return [...el.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')];
}

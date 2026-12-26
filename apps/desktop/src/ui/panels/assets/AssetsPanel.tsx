/**
 * The Assets panel (design 2026-12-21, "Assets panel", first version): the pictures, sounds and
 * fonts the project has, each a row of one height with its picture (`AssetPic`), or a badge there
 * when its file is missing or unreadable, its name, and at the end the number of clips using it, or Remove
 * Asset while none does. Enter, a double-click or a drag puts one on the Timeline (`placeAsset`).
 * A row's menu (right-click, Shift+F10 or the Menu key) does what Enter, P, Shift+Enter, R and Delete
 * do. R is Replace File…, or Find File… on a row whose file is missing; that one has a button too,
 * over its badge.
 * A sound plays by itself from the button over its waveform, one at a time and only while its row is
 * in the list and the panel on screen (`playingAsset` in the store).
 * The bar's Sort and Filter menu orders the list and can show only what no clip uses.
 *
 * The list is one tab stop (arrows, Home and End move in it), and only the rows in view are drawn.
 * A drag is the pointer's, never native drag and drop: the page keeps which asset it is of, and
 * the Timeline shows where it would go, as for files dragged from outside.
 */
import "../panel.css";
import "./assets.css";
import {
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import {
  ASSETS_SORT_ID,
  ASSETS_UNUSED_ONLY_ID,
  type AssetsSort,
} from "../../../shared/settings/core.js";
import { t, type UiText, userText } from "../../../shared/strings/index.js";
import { handOnFocus } from "../../busy-elsewhere.js";
import { reportFailure } from "../../command-errors.js";
import { eventToShortcut, formatShortcut } from "../../commands/keys.js";
import { commandName, getCommands, runCommand } from "../../commands/registry.js";
import { applyOp, awaitedAssets, subscribeHistory } from "../../history.js";
import { chooseAndImport } from "../../import-files.js";
import {
  CloseIcon,
  FilterIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  SelectClipIcon,
  StopIcon,
} from "../../look/icons.js";
import { Badge, BadgeSlot } from "../../look/kit/Badge.js";
import { Button } from "../../look/kit/Button.js";
import { EmptyState } from "../../look/kit/EmptyState.js";
import { useEnteredRow } from "../../look/kit/entered-row.js";
import { hostWindow } from "../../look/kit/host-window.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { Menu, type MenuEntry } from "../../look/kit/Menu.js";
import { BOX_SCRUB_PX, wireScrub } from "../../look/kit/number-scrub.js";
import { RowButton } from "../../look/kit/RowButton.js";
import { SearchField } from "../../look/kit/SearchField.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import { Announce, VisuallyHidden } from "../../look/kit/VisuallyHidden.js";
import { pageComponents, subscribePageComponents } from "../../page-components.js";
import { useSetting } from "../../settings/use-setting.js";
import { allProblems, useStore } from "../../store.js";
import { isOnScreen, subscribeOnScreen } from "../on-screen.js";
import type { Dragged } from "../timeline/model/import-clips.js";
import type { PointerPlace } from "../timeline/model/landing.js";
import { placeAsset } from "../timeline/place-asset.js";
import { timelineViewport } from "../timeline/viewport-handle.js";
import { AssetPic } from "./AssetPic.js";
import {
  type AssetRow,
  assetLabel,
  assetRows,
  matching,
  placeable,
  rowForKey,
  rowsInView,
  sorted,
  whyNotPlaceable,
  whyNotPlayable,
  whyNotReplaceable,
} from "./assets-view.js";
import { chosenAsset, setChosenAsset } from "./chosen.js";
import {
  askForFile,
  FILE_KEY,
  PLAY_KEY,
  SELECT_CLIPS_KEY,
  selectClipsOf,
  setUnusedOnly,
  togglePlaying,
} from "./commands.js";

/** Rows drawn above and below those in view. */
const SPARE = 4;

const place = (row: AssetRow, at?: PointerPlace) => void placeAsset(row.id, row.name, at);
/** One a clip uses stays, and a toast says why. */
function remove(row: AssetRow): void {
  if (row.uses === 0) {
    void applyOp({ type: "removeAsset", payload: { asset: row.id } }, "you");
    return;
  }
  const what = t("assets.remove.what", { file: userText(row.name) });
  const fix = t("assets.remove.fix", { count: row.uses });
  useStore.getState().toast(t("app.error.toast", { what, fix }), "bad");
}

function menuItems(row: AssetRow, playing: boolean): MenuEntry[] {
  const why = whyNotPlaceable(row);
  const silent = whyNotPlayable(row);
  const lost = row.file === "missing";
  const kept = lost ? undefined : whyNotReplaceable(row);
  return [
    {
      label: t("assets.place"),
      shortcut: formatShortcut("Enter"),
      ...(why ? { disabled: true, hint: why } : {}),
      onSelect: () => place(row),
    },
    ...(row.kind === "audio"
      ? [
          {
            label: playing ? t("assets.stop") : t("assets.play"),
            shortcut: formatShortcut(PLAY_KEY),
            ...(silent ? { disabled: true, hint: silent } : {}),
            onSelect: () => togglePlaying(row),
          },
        ]
      : []),
    {
      label: t("command.assets.selectClips"),
      shortcut: formatShortcut(SELECT_CLIPS_KEY),
      ...(row.uses === 0 ? { disabled: true, hint: t("command.assets.selectClips.unused") } : {}),
      onSelect: () => selectClipsOf(row.id),
    },
    {
      label: lost ? t("command.file.find") : t("command.assets.replace"),
      shortcut: formatShortcut(FILE_KEY),
      ...(kept ? { disabled: true, hint: kept } : {}),
      onSelect: () => askForFile(row),
    },
    {
      label: t("assets.remove"),
      shortcut: formatShortcut("Delete"),
      ...(row.uses > 0
        ? { disabled: true, hint: t("assets.remove.used", { count: row.uses }) }
        : {}),
      onSelect: () => remove(row),
    },
  ];
}

/** Whether a click's button came up on the row: it held the pointer, so it also gets the click of a
    press that was dragged away. */
function letGoOn(e: MouseEvent<HTMLElement>): boolean {
  const r = e.currentTarget.getBoundingClientRect();
  return e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
}

/** Wires a press on `row` until it ends: past a few pixels it is a drag to the Timeline's lanes.
    `show` hears whether letting go here adds it, null once the drag is over. */
function wireDrag(
  row: AssetRow,
  e: PointerEvent<HTMLElement>,
  show: (lands: boolean | null) => void,
): () => void {
  const [x0, y0] = [e.clientX, e.clientY];
  const what: Dragged = {
    pictures: row.kind === "image" ? 1 : 0,
    sounds: row.kind === "audio" ? 1 : 0,
    unknown: 0,
  };
  let at: { x: number; y: number } | null = null;
  const target = (): PointerPlace | null => {
    const to = at && timelineViewport()?.dragFiles?.(at, what);
    return to && to !== "refused" ? to : null;
  };
  const over = () => {
    if (at) timelineViewport()?.dragFiles?.(null, what);
    at = null;
    show(null);
  };
  return wireScrub({
    target: e.currentTarget,
    pointerId: e.pointerId,
    scrub: {
      get started() {
        return at !== null;
      },
      move(x, _keys, y = y0) {
        if (!at && Math.hypot(x - x0, y - y0) < BOX_SCRUB_PX) return;
        at = { x, y };
        show(target() !== null);
      },
      end() {
        const to = target();
        over();
        if (to) place(row, to);
      },
      cancel: over,
    },
  });
}

/** The drag of a row: `start` hears its press, `drag` is the asset being dragged and whether
    letting go here adds it, as last drawn. A handler asks `dragging`: a key can come after the
    pointer's move and before React has drawn it. */
export function useRowDrag() {
  const [drag, setDrag] = useState<{ key: string; lands: boolean } | null>(null);
  const dragging = useRef(false);
  const pressed = useRef<{ button: HTMLElement; stop: () => void } | null>(null);
  // a button that left the page (an agent's edit, an Undo, a search) hears no release
  useLayoutEffect(() => {
    if (pressed.current?.button.isConnected !== false) return;
    pressed.current.stop();
    pressed.current = null;
  });
  useEffect(() => () => pressed.current?.stop(), []);
  const start = (row: AssetRow, e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    pressed.current?.stop();
    const stop = wireDrag(row, e, (lands) => {
      dragging.current = lands !== null;
      setDrag(lands === null ? null : { key: row.key, lands });
    });
    pressed.current = { button: e.currentTarget, stop };
  };
  return { drag, dragging, start };
}

function RowBody({ row, seen }: { row: AssetRow; seen: boolean }) {
  return (
    <>
      <AssetPic row={row} seen={seen} />
      <span className="k-assets-name">{row.name}</span>
      <BadgeSlot>
        {row.uses > 0 && (
          <Badge
            tone="dim"
            icon={
              <span className="k-assets-clips">
                <SelectClipIcon />
              </span>
            }
            count={row.uses}
            name="asset-uses"
          />
        )}
      </BadgeSlot>
    </>
  );
}

/** `all`: the project's assets, of which `rows` are those shown, in the order `sort`.
    `focused`: what in the list has the keyboard, kept by the panel, which outlives the list.
    `reveal`: the asset to scroll to, as soon as the list is on screen; `onRevealed` says it is. */
export function AssetList({
  rows,
  all = rows,
  sort,
  focused,
  reveal,
  onRevealed,
}: {
  rows: AssetRow[];
  all?: readonly AssetRow[];
  sort?: AssetsSort;
  focused: RefObject<HTMLElement | null>;
  reveal?: string | undefined;
  onRevealed?: () => void;
}) {
  const hintId = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const count = rows.length;

  // Only the rows in view and a few beside them are drawn; until the list is measured, the first
  // ones. `on`: the list is on screen, so the rows in view get their pictures.
  const [view, setView] = useState({ from: 0, to: 20, on: false });
  const revealAt = reveal === undefined ? -1 : rows.findIndex((r) => r.id === reveal);
  const revealed = useRef(onRevealed);
  revealed.current = onRevealed;
  useLayoutEffect(() => {
    const [box, ul] = [scroller.current, list.current];
    if (!box || !ul) return;
    const measure = () => {
      // a hidden tab has no size: its rows stay as they were
      if (box.clientHeight === 0 || ul.clientHeight === 0) {
        setView((was) => (was.on ? { ...was, on: false } : was));
        return;
      }
      const rowHeight = ul.clientHeight / count;
      if (revealAt >= 0) {
        const top = revealAt * rowHeight;
        if (top < box.scrollTop || top + rowHeight > box.scrollTop + box.clientHeight)
          box.scrollTop = top;
        revealed.current?.();
      }
      const now = rowsInView({ top: box.scrollTop, height: box.clientHeight, rowHeight, count });
      setView((was) =>
        was.on && was.from === now.from && was.to === now.to ? was : { ...now, on: true },
      );
    };
    measure();
    const ro = new (hostWindow(box).ResizeObserver)(measure);
    ro.observe(box);
    box.addEventListener("scroll", measure, { passive: true });
    return () => {
      ro.disconnect();
      box.removeEventListener("scroll", measure);
    };
  }, [count, revealAt]);

  // The row with the list's one tab stop: the one the keyboard or a click was on last, or, once
  // that is gone, the one now in its place.
  const [current, setCurrent] = useState<{ key: string; at: number } | null>(null);
  const found = rows.findIndex((r) => r.key === current?.key);
  const stop = found >= 0 ? found : Math.min(current?.at ?? 0, count - 1);
  const chosen = rows[found] ?? null;
  useLayoutEffect(() => setChosenAsset(chosen), [chosen]);
  useLayoutEffect(() => () => setChosenAsset(null), []);
  // while the list has the focus that row is marked: Delete and Enter act on it
  const [active, setActive] = useState(false);
  // a press on the Timeline's lanes moves no focus: without this, Delete on a clip just clicked
  // would still be the list's
  useEffect(() => {
    const box = scroller.current;
    if (!active || !box) return;
    const elsewhere = (e: Event) => {
      if (!box.contains(e.target as Node)) focused.current?.blur();
    };
    const doc = box.ownerDocument;
    doc.addEventListener("pointerdown", elsewhere, true);
    return () => doc.removeEventListener("pointerdown", elsewhere, true);
  }, [active, focused]);
  // that row stays drawn when it is scrolled out of view, so the keyboard is never lost
  const drawn = rows
    .map((row, i) => ({ row, i }))
    .filter(({ i }) => i === stop || (i >= view.from - SPARE && i < view.to + SPARE));

  // A new order is seen from its start, or where the keyboard is.
  const seenSort = useRef(sort);
  useLayoutEffect(() => {
    if (seenSort.current === sort) return;
    seenSort.current = sort;
    if (focused.current) focused.current.scrollIntoView({ block: "nearest" });
    else if (scroller.current) scroller.current.scrollTop = 0;
  }, [sort, focused]);

  // The keyboard's row under another name (Replace File…) may have another place in the order.
  const named = useRef(chosen);
  useLayoutEffect(() => {
    const was = named.current;
    named.current = chosen;
    if (was && was.key === chosen?.key && was.name !== chosen.name)
      focused.current?.scrollIntoView({ block: "nearest" });
  }, [chosen, focused]);

  // The keyboard moves to the tab stop's row after a key moved it, and when the row it was on goes
  // (Remove Asset, an Undo) or a button in it does. One that is only hidden (Unused Only, as it got a clip) leaves it to
  // the box around the list: on another row, a second Enter would add an asset nobody chose.
  const moved = useRef(false);
  useLayoutEffect(() => {
    if (!list.current?.isConnected) return;
    const el = focused.current;
    const gone = el !== null && !el.isConnected;
    const has = (list: readonly AssetRow[]) => list.some((r) => r.key === current?.key);
    if (gone && has(all) && !has(rows)) {
      setActive(false);
      return;
    }
    if (gone) focused.current = null;
    const doc = list.current.ownerDocument;
    const free = !doc.activeElement || doc.activeElement === doc.body;
    if (!moved.current && !(gone && free)) return;
    moved.current = false;
    const button = list.current.querySelector<HTMLElement>("[data-asset-stop] button");
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest" });
  });

  const { drag, dragging, start } = useRowDrag();
  const playing = useStore((s) => s.playingAsset);
  // a row's menu, which goes with the row
  const [menu, setMenu] = useState<{ key: string; at: { x: number; y: number } } | null>(null);
  const menuRow = menu && rows.find((r) => r.key === menu.key);
  if (menu && !menuRow) setMenu(null);
  // at once, so the row has the focus back before the item chosen acts
  const closeMenu = useCallback(() => flushSync(() => setMenu(null)), []);
  const entered = useEnteredRow();
  // the row the last click was on: a double-click is two on one row
  const clicked = useRef<string | null>(null);

  return (
    <div
      ref={scroller}
      className="k-assets-scroll"
      data-asset-drag={drag ? (drag.lands ? "lands" : "nowhere") : undefined}
    >
      <VisuallyHidden id={hintId} describes>
        {t("assets.list.hint")}
      </VisuallyHidden>
      <ul
        ref={list}
        className="k-assets-list"
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a flat tree, as History's: one tab stop, its rows still a list's items
        role="tree"
        aria-label={t("assets.list")}
        style={{ "--k-assets-count": count } as CSSProperties}
      >
        {drawn.map(({ row, i }) => (
          <li
            key={row.key}
            role="none"
            className="k-assets-row"
            style={{ "--k-assets-at": i } as CSSProperties}
            data-asset={row.id}
            data-asset-stop={i === stop ? "" : undefined}
            data-dragged={drag?.key === row.key ? "" : undefined}
            onFocus={(e) => {
              focused.current = e.target;
              setCurrent({ key: row.key, at: i });
              setActive(true);
            }}
            onBlur={(e) => {
              // the window going to the background keeps the focus on the row
              if (e.target.ownerDocument.activeElement === e.target) return;
              // gone to its menu, still the list: React hears no focus come back as a menu closes
              if (scroller.current?.contains(e.relatedTarget)) return;
              focused.current = null;
              setActive(false);
            }}
            {...entered.row(row.key)}
            onContextMenu={(e) => {
              e.preventDefault();
              // Chromium's own answer to Shift+F10 or the Menu key, which opened it already
              if (dragging.current || (e.nativeEvent as globalThis.PointerEvent).pointerType === "")
                return;
              setMenu({ key: row.key, at: { x: e.clientX, y: e.clientY } });
            }}
            // on the whole row: a press on Remove Asset leaves the keyboard there
            onKeyDown={(e) => {
              const forMenu = e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);
              // a dragged row is the pointer's: these do nothing, here or in the app; Esc ends the drag
              if (
                dragging.current &&
                (forMenu ||
                  ["Enter", "Delete", "Backspace"].includes(e.key) ||
                  [PLAY_KEY, FILE_KEY].includes(eventToShortcut(e.nativeEvent) ?? ""))
              ) {
                e.preventDefault();
                return;
              }
              // a held Enter adds one clip, not one for each repeat
              if (e.key === "Enter" && e.repeat) e.preventDefault();
              if (e.ctrlKey || e.metaKey || e.altKey) return;
              if (forMenu) {
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                if (!e.repeat) setMenu({ key: row.key, at: { x: r.left, y: r.bottom } });
                return;
              }
              if (eventToShortcut(e.nativeEvent) === SELECT_CLIPS_KEY) {
                // here as Enter is, and never the button's own press, which would add a clip
                e.preventDefault();
                if (!e.repeat) selectClipsOf(row.id);
                return;
              }
              if (eventToShortcut(e.nativeEvent) === PLAY_KEY) {
                e.preventDefault();
                if (!e.repeat) togglePlaying(row);
                return;
              }
              if (eventToShortcut(e.nativeEvent) === FILE_KEY) {
                e.preventDefault();
                if (!e.repeat) askForFile(row);
                return;
              }
              if (e.shiftKey) return;
              if (e.key === "Enter") {
                // here, not by the button's click: after a mouse click the app's own Enter would
                // come first
                e.preventDefault();
                if (e.repeat) return;
                const on = e.target as Element;
                if (on.closest(".k-assets-remove")) remove(row);
                else if (on.closest(".k-assets-play")) togglePlaying(row);
                else if (on.closest(".k-assets-find")) askForFile(row);
                else if (placeable(row)) place(row);
                return;
              }
              if (e.key === "Delete" || e.key === "Backspace") {
                // the list's key, never the Timeline's as well
                e.preventDefault();
                if (!e.repeat) remove(row);
                return;
              }
              const to = rowForKey(e.key, i, count);
              const next = to === undefined ? undefined : rows[to];
              if (to === undefined || !next) return;
              e.preventDefault();
              moved.current = true;
              setCurrent({ key: next.key, at: to });
            }}
          >
            <Tooltip
              title={assetLabel(row, row.id === playing)}
              placement="side"
              describe={false}
              disabled={drag !== null}
            >
              <RowButton
                className="k-assets-cells"
                label={assetLabel(row, row.id === playing)}
                describedBy={hintId}
                tabIndex={i === stop ? 0 : -1}
                disabled={!placeable(row)}
                treeItem={{
                  level: 1,
                  setSize: count,
                  posInSet: i + 1,
                  selected: active && i === stop,
                }}
                onPointerDown={(e) => start(row, e)}
                onClick={(e) => {
                  const again = clicked.current === row.key;
                  clicked.current = row.key;
                  if (entered.missed(e, row.key)) return;
                  // Space's or a screen reader's click counts 0, a double-click's second one 2; one chooses
                  if (e.detail === 0 || (e.detail === 2 && again && letGoOn(e))) place(row);
                }}
              >
                <RowBody row={row} seen={view.on && i >= view.from && i < view.to} />
              </RowButton>
            </Tooltip>
            {whyNotPlayable(row) === undefined && (
              // over the waveform; out of the tree (P does the same from the row)
              <span
                className="k-assets-play"
                data-playing={row.id === playing ? "" : undefined}
                aria-hidden="true"
              >
                <span className="k-assets-picbtn">
                  <IconButton
                    size="row"
                    icon={row.id === playing ? <StopIcon /> : <PlayIcon />}
                    label={row.id === playing ? t("assets.stop") : t("assets.play")}
                    shortcut={formatShortcut(PLAY_KEY)}
                    on={row.id === playing}
                    tabIndex={-1}
                    onClick={(e) => {
                      clicked.current = null;
                      // a double-click plays: its second one would stop it
                      if (e.detail <= 1 && !entered.missed(e, row.key)) togglePlaying(row);
                    }}
                  />
                </span>
              </span>
            )}
            {row.file === "missing" && (
              // over the badge; out of the tree (R does the same from the row)
              <span className="k-assets-find" aria-hidden="true">
                <span className="k-assets-picbtn">
                  <IconButton
                    size="row"
                    icon={<SearchIcon />}
                    label={t("checks.row.find", { file: userText(row.fullName) })}
                    shortcut={formatShortcut(FILE_KEY)}
                    tabIndex={-1}
                    onClick={(e) => {
                      clicked.current = null;
                      if (e.detail <= 1 && !entered.missed(e, row.key)) askForFile(row);
                    }}
                  />
                </span>
              </span>
            )}
            {row.uses === 0 && (
              // over the count's place; out of the tree (Delete does the same from the row)
              <span className="k-assets-remove" aria-hidden="true">
                <IconButton
                  size="row"
                  icon={<CloseIcon size="sm" />}
                  label={t("assets.remove")}
                  shortcut={formatShortcut("Delete")}
                  tabIndex={-1}
                  onClick={(e) => {
                    clicked.current = null;
                    // a double-click's second one may be on the next row, moved up to here
                    if (e.detail <= 1 && !entered.missed(e, row.key)) remove(row);
                  }}
                />
              </span>
            )}
          </li>
        ))}
      </ul>
      {menu && menuRow && (
        <Menu
          at={menu.at}
          label={assetLabel(menuRow)}
          items={menuItems(menuRow, menuRow.id === playing)}
          onClose={closeMenu}
        />
      )}
    </div>
  );
}

/** The menu of the list's order and Unused Only, under its button; tinted while assets are hidden. */
function ViewButton({ sort, unusedOnly }: { sort: AssetsSort; unusedOnly: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number; opener: HTMLElement } | null>(null);
  const describedBy = useId();
  const by = (id: string, value: AssetsSort, label: UiText<"menu">) => ({
    label,
    checked: sort === value,
    onSelect: () => void runCommand(id),
  });
  return (
    <>
      {unusedOnly && (
        <VisuallyHidden id={describedBy} describes>
          {t("assets.view.narrowed")}
        </VisuallyHidden>
      )}
      <IconButton
        size="sm"
        icon={<FilterIcon />}
        label={t("assets.view")}
        on={unusedOnly}
        aria-describedby={unusedOnly ? describedBy : undefined}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        data-assets-view
        onClick={(e) => {
          const opener = e.currentTarget;
          const r = opener.getBoundingClientRect();
          setAt((was) => (was ? null : { x: r.right, y: r.bottom + 4, opener }));
        }}
      />
      {at && (
        <Menu
          at={{ x: at.x, y: at.y }}
          align="end"
          fixedSide
          label={t("assets.view")}
          opener={at.opener}
          items={[
            {
              group: t("assets.view.sortBy"),
              items: [
                by("assets.sortName", "name", t("assets.view.name")),
                by("assets.sortKind", "kind", t("assets.view.kind")),
                by("assets.sortNewest", "newest", t("assets.view.newest")),
              ],
            },
            { separator: true },
            {
              label: t("assets.view.unusedOnly"),
              toggle: true,
              checked: unusedOnly,
              onSelect: () => void runCommand("assets.unusedOnly"),
            },
          ]}
          onClose={() => setAt(null)}
        />
      )}
    </>
  );
}

/** What a screen reader hears of a list that a search or Unused Only made shorter. */
function said(count: number, searching: boolean, unusedOnly: boolean): string {
  if (searching) return count ? t("assets.search.found", { count }) : t("assets.noMatch");
  if (!unusedOnly) return "";
  return count ? t("assets.unused.found", { count }) : t("assets.unused.none");
}

/** Stops the sound that plays once nobody sees its row's Stop: the row left the list `rows` or can't
    be played any more, or the panel went off screen. */
function useSoundStops(rows: readonly AssetRow[]): void {
  const playing = useStore((s) => s.playingAsset);
  const lost =
    playing !== null && !rows.some((r) => r.id === playing && whyNotPlayable(r) === undefined);
  useLayoutEffect(() => {
    if (lost) useStore.getState().playAsset(null);
  }, [lost]);
  useEffect(() => {
    const stop = () => useStore.getState().playAsset(null);
    const off = subscribeOnScreen(() => {
      if (!isOnScreen("assets")) stop();
    });
    return () => {
      off();
      stop();
    };
  }, []);
}

/** A project's assets; made afresh for each project opened, so a search doesn't outlive it. */
function Assets() {
  const project = useStore((s) => s.project);
  const problems = useStore(allProblems);
  const workerProblems = useStore((s) => s.workerProblems);
  const components = useSyncExternalStore(subscribePageComponents, pageComponents);
  // A failed save or Retry Save can change what is on its way without changing the document.
  const awaited = useSyncExternalStore(subscribeHistory, awaitedAssets);
  const rows = useMemo(
    () =>
      assetRows({
        doc: project?.load.project,
        components,
        problems,
        workerProblems,
        awaited,
      }),
    [project, components, problems, workerProblems, awaited],
  );
  const sort = useSetting<AssetsSort>(ASSETS_SORT_ID);
  const unusedOnly = useSetting<boolean>(ASSETS_UNUSED_ONLY_ID);
  const ordered = useMemo(() => sorted(rows, sort), [rows, sort]);
  const [query, setQuery] = useState("");
  const found = matching(ordered, query);
  // the chosen row under another name (Replace File…) that the search doesn't find: the search goes,
  // before the row is drawn away with the keyboard on it
  const was = chosenAsset();
  const now = rows.filter((r) => r.id === was?.id);
  const renamed = now.length > 0 && now.every((r) => r.fullName !== was?.fullName);
  if (renamed && !found.some((r) => r.id === was?.id)) setQuery("");
  const shown = unusedOnly ? found.filter((r) => r.uses === 0) : found;
  useSoundStops(shown);
  // what the import started here added: a search that hides any of it goes, then the list scrolls
  // to the first (Unused Only hides none of it: no clip uses a new asset yet)
  const [added, setAdded] = useState<string[]>([]);
  const fresh = ordered.filter((r) => added.includes(r.id));
  const hidden = fresh.length > matching(fresh, query).length;
  useLayoutEffect(() => {
    if (hidden) setQuery("");
  }, [hidden]);
  const box = useRef<HTMLDivElement>(null);
  const toList = () => box.current?.querySelector<HTMLElement>("[data-asset-stop] button")?.focus();
  // the last row went, or one was hidden, with the keyboard on it: the box around the list takes
  // it, which is there without a list too and, unlike the search, leaves the app its keys (Undo)
  const focused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = focused.current;
    if (!el || el.isConnected || !box.current?.isConnected) return;
    focused.current = null;
    const doc = box.current.ownerDocument;
    if (!doc.activeElement || doc.activeElement === doc.body) handOnFocus(el, box.current);
  });
  const searching = query.trim() !== "";
  const importing = getCommands().find((c) => c.id === "file.import");
  const runImport = () =>
    void chooseAndImport().then(setAdded, (e: unknown) =>
      reportFailure({ id: "file.import", title: t("command.file.import") }, e),
    );
  return (
    <div className="k-panel k-assets" data-panel-body="assets">
      <div className="k-assets-bar">
        <div className="k-assets-search">
          <SearchField
            label={t("assets.search.label")}
            placeholder={t("assets.search")}
            query={query}
            onQuery={setQuery}
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown") return;
              e.preventDefault();
              toList();
            }}
          />
        </div>
        <ViewButton sort={sort} unusedOnly={unusedOnly} />
        {importing && (
          <IconButton
            size="sm"
            icon={<PlusIcon />}
            label={commandName(importing)}
            {...(importing.shortcut ? { shortcut: formatShortcut(importing.shortcut) } : {})}
            onClick={runImport}
          />
        )}
      </div>
      <Announce>{said(shown.length, searching, unusedOnly)}</Announce>
      {/* biome-ignore lint/a11y/useSemanticElements: the list's place, named for it, no form */}
      <div
        ref={box}
        className="k-assets-box"
        role="group"
        aria-label={t("panel.assets.title")}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          // meant for a row that went: never the app's own, which would delete the selected clip
          if (["Enter", "Delete", "Backspace"].includes(e.key)) e.preventDefault();
          else if (["ArrowDown", "ArrowUp"].includes(eventToShortcut(e.nativeEvent) ?? "")) {
            e.preventDefault();
            toList();
          }
        }}
      >
        {rows.length === 0 ? (
          <EmptyState
            title={t("assets.empty")}
            actions={<Button onClick={runImport}>{t("command.file.import")}</Button>}
          />
        ) : shown.length === 0 ? (
          <EmptyState
            title={searching ? t("assets.noMatch") : t("assets.unused.none")}
            actions={
              found.length > 0 && (
                <Button
                  onClick={() => {
                    // this button goes with the filter, so the keyboard moves on first
                    box.current?.focus();
                    setQuery("");
                    void setUnusedOnly(false);
                  }}
                >
                  {t("assets.unused.showAll")}
                </Button>
              )
            }
          />
        ) : (
          <AssetList
            rows={shown}
            all={rows}
            sort={sort}
            focused={focused}
            reveal={hidden ? undefined : fresh[0]?.id}
            onRevealed={() => setAdded([])}
          />
        )}
      </div>
    </div>
  );
}

export function AssetsPanel() {
  return <Assets key={useStore((s) => s.opens)} />;
}

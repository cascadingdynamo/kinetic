/**
 * The History panel (Task 23 Part 2; owner's look picks H1 B, H2 A): every change to the open
 * project in one timeline, newest first. A two-lane rail says the side at a glance (your changes
 * and the extension actions you start on the left, agents' and other programs' on the right);
 * the source icon's tooltip and the row's accessible name say who (the agent by name). Pointing at
 * a row, or the keyboard on it, strikes through the rows choosing it would undo (its side, back to
 * it, and fainter the other side's later changes to the same values, which Undo asks about first:
 * `undoToReach`, the rule `undoTo` follows; the other side's are marked once its plan, made in
 * slices off the drawing, is ready: `aimUndoPreview`); choosing it undoes them as one step. Undone rows stay,
 * dimmed, for Redo; a redone row keeps its place (the list is in the order changes were first
 * made). The toolbar runs Undo and Undo Agent Change, each disabled while its side has nothing to
 * undo; the rows are disabled with them while a change is kept unsaved (`canUndoEntries`).
 *
 * Nothing moves under the pointer or the keyboard: rows are one height and the marks are drawn in
 * place, and while the pointer or the keyboard is in the list a change that arrives, or a row a new
 * change drops, waits until it leaves (`heldRows`). A pointer's click on a row other than the one
 * the pointer entered (it moved under a resting pointer) is ignored; the keyboard's never is.
 * The list is one tab stop: the arrow keys, Home and End move between its rows.
 */
import "../panel.css";
import "./history.css";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { t } from "../../../shared/strings/index.js";
import { formatShortcut } from "../../commands/keys.js";
import { commandName, getCommands, runCommand } from "../../commands/registry.js";
import {
  aimUndoPreview,
  canUndo,
  canUndoEntries,
  historyEntries,
  historyEra,
  subscribeHistory,
  subscribeUndoPreview,
  type Track,
  undoPreviewVersion,
  undoTo,
  undoToPreview,
} from "../../history.js";
import {
  AgentIcon,
  ExtensionIcon,
  HistoryIcon,
  OutsideIcon,
  PersonIcon,
} from "../../look/icons.js";
import { EmptyState } from "../../look/kit/EmptyState.js";
import { focusedByKeyboard, giveFocusBack } from "../../look/kit/focus-modality.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { RowButton } from "../../look/kit/RowButton.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import { useIsCut } from "../../look/kit/use-is-cut.js";
import { VisuallyHidden } from "../../look/kit/VisuallyHidden.js";
import { pageNames } from "../../page-names.js";
import {
  type HistoryRow,
  heldRows,
  historyRows,
  rowTime,
  type Source,
  timeChars,
} from "./history-view.js";

/** A number that changes whenever the history does (its entries change in place). */
let version = 0;
const bump = (l: () => void) =>
  subscribeHistory(() => {
    version++;
    l();
  });
const readVersion = () => version;

const SOURCE_ICON: Record<Source, () => ReactNode> = {
  you: () => <PersonIcon size="sm" />,
  agent: () => <AgentIcon size="sm" />,
  outside: () => <OutsideIcon size="sm" />,
  extension: () => <ExtensionIcon size="sm" />,
};

/** A toolbar button that runs a command: its name and shortcut come from the registry. */
function UndoButton({ id, track, icon }: { id: string; track: Track; icon: ReactNode }) {
  const c = getCommands().find((x) => x.id === id);
  if (!c) return null;
  return (
    <IconButton
      icon={icon}
      size="sm"
      label={commandName(c)}
      {...(c.shortcut ? { shortcut: formatShortcut(c.shortcut) } : {})}
      disabled={!canUndo(track)}
      data-history-undo={track}
      onClick={() => void runCommand(id)}
    />
  );
}

/** A row's cells. The name shows its whole words, with the time, in a tooltip when it is cut or
    the panel is too narrow for the time column (then the time's box has no width: cut too). */
function RowBody({ row }: { row: HistoryRow }) {
  const name = useRef<HTMLSpanElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const at = rowTime(row.at);
  const nameCut = useIsCut(name, [row.name]);
  const timeGone = useIsCut(time, [at]);
  return (
    <>
      <span className="k-history-rail" data-lane={row.track} aria-hidden="true">
        <span className="k-history-dot" />
      </span>
      <Tooltip title={row.sourceName}>
        <span className="k-history-src" aria-hidden="true">
          {SOURCE_ICON[row.source]()}
        </span>
      </Tooltip>
      <span ref={name} className="k-history-name" aria-hidden="true">
        <Tooltip
          title={t("history.row.tip", { name: row.name, time: at })}
          disabled={!nameCut && !timeGone}
          describe={false}
        >
          <span>{row.name}</span>
        </Tooltip>
      </span>
      <span ref={time} className="k-history-time" aria-hidden="true">
        {at}
      </span>
    </>
  );
}

/** `data-struck`: a row choosing the aimed-at one undoes, or the other side's it would ask about. */
const STRUCK = { chosen: "true", also: "also" } as const;

export function HistoryPanel() {
  const at = useSyncExternalStore(bump, readVersion);
  useSyncExternalStore(subscribeUndoPreview, undoPreviewVersion);
  const entries = historyEntries();
  const [aim, setAim] = useState<number | null>(null);
  const hintId = useId();
  // read only: the plan is made in slices after the drawing (re-review 3, N3)
  const reach = aim === null ? undefined : undoToPreview(aim);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `at` changes with the history, whose changes can make the preview stale
  useEffect(() => aimUndoPreview(aim), [aim, at]);
  useEffect(() => () => aimUndoPreview(null), []);
  const leave = useCallback((id: number) => setAim((a) => (a === id ? null : a)), []);
  const usable = canUndoEntries();

  // Held in place while the pointer, or the keyboard, is in the list.
  const [pointerIn, setPointerIn] = useState(false);
  const [keysIn, setKeysIn] = useState(false);
  // the rows shown, and the history they are of: a project opened or closed forgets them
  const shown = useRef<{ era: number; rows: HistoryRow[] } | null>(null);
  const era = historyEra();
  const live = historyRows(entries, pageNames());
  const held = pointerIn || keysIn ? shown.current : null;
  const rows = held !== null && held.era === era ? heldRows(held.rows, live) : live;
  useLayoutEffect(() => {
    shown.current = { era, rows };
  });
  // The row the pointer entered last (review r3 R-I3): a pointer's click on any other row landed
  // where a row moved under the resting pointer, so it is ignored. No time window: a click right
  // after an arrival, on the row the pointer came to, is the user's.
  const entered = useRef<number | null>(null);

  const root = useRef<HTMLDivElement>(null);
  // The row with the list's one tab stop: the one the keyboard was on, else the newest done.
  const [current, setCurrent] = useState<number | null>(null);
  const doneIds = rows.filter((r) => r.done).map((r) => r.id);
  const stop = current !== null && doneIds.includes(current) ? current : doneIds[0];
  const buttonOf = (id: number | undefined) =>
    id === undefined
      ? null
      : (root.current?.querySelector<HTMLElement>(`[data-history-id="${id}"] button`) ?? null);
  const onRowKey = (e: KeyboardEvent<HTMLButtonElement>, id: number) => {
    const at = doneIds.indexOf(id);
    const to =
      e.key === "ArrowDown"
        ? doneIds[at + 1]
        : e.key === "ArrowUp"
          ? doneIds[at - 1]
          : e.key === "Home"
            ? doneIds[0]
            : e.key === "End"
              ? doneIds.at(-1)
              : undefined;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    // the list's keys, never a shortcut's as well
    e.preventDefault();
    if (to === undefined) return;
    setCurrent(to);
    buttonOf(to)?.focus();
  };

  // The row chosen last: once it is undone its button goes (an undone row is not a control), and
  // the keyboard stays in the panel, on the newest row still done, else a toolbar button.
  const chosen = useRef<number | null>(null);
  useLayoutEffect(() => {
    const id = chosen.current;
    if (id === null || entries.some((e) => e.id === id && e.undoneSeq === undefined)) return;
    chosen.current = null;
    const el = root.current;
    if (!el) return;
    // the panel's own window's document (ADR 0016: a panel may be in another window)
    const doc = el.ownerDocument;
    const at = doc.activeElement;
    if (at && at !== doc.body && at.isConnected) return;
    const next =
      el.querySelector<HTMLElement>('.k-history-row[data-done="true"] button') ??
      el.querySelector<HTMLElement>(".k-history-bar button:not(:disabled)");
    if (next) next.focus();
    else giveFocusBack(null);
  });

  const toolbar = (
    <div className="k-history-bar" role="toolbar" aria-label={t("history.toolbar")}>
      <UndoButton id="app.undo" track="you" icon={<HistoryIcon />} />
      <UndoButton id="history.undoOthers" track="others" icon={<AgentIcon />} />
    </div>
  );
  if (rows.length === 0) {
    return (
      <div className="k-panel k-history" data-panel-body="history">
        {toolbar}
        <EmptyState title={t("history.empty.title")} />
      </div>
    );
  }
  return (
    <div
      ref={root}
      className="k-panel k-history"
      data-panel-body="history"
      style={{ "--k-history-time-ch": timeChars() } as CSSProperties}
    >
      {toolbar}
      <VisuallyHidden id={hintId} describes>
        {t("history.list.hint")}
      </VisuallyHidden>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only notes whether the pointer or the keyboard is in the list, to hold its rows in place */}
      <div
        className="k-history-scroll"
        data-history-held={pointerIn || keysIn ? "true" : undefined}
        onPointerEnter={() => setPointerIn(true)}
        onPointerLeave={() => {
          setPointerIn(false);
          entered.current = null;
        }}
        onFocus={(e) => setKeysIn(focusedByKeyboard(e.target))}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setKeysIn(false);
        }}
      >
        <ul className="k-history-list" aria-label={t("history.list")}>
          {rows.map((row) => {
            const words = {
              name: row.name,
              source: row.sourceName,
              time: rowTime(row.at),
            };
            const struck = reach?.chosen.has(row.id)
              ? STRUCK.chosen
              : reach?.others?.has(row.id)
                ? STRUCK.also
                : undefined;
            return (
              <li
                key={row.id}
                className="k-history-row"
                data-history-id={row.id}
                data-track={row.track}
                data-done={row.done ? "true" : "false"}
                data-struck={struck}
                onPointerEnter={() => {
                  entered.current = row.id;
                  if (row.done && usable) setAim(row.id);
                }}
                onPointerLeave={row.done ? () => leave(row.id) : undefined}
                onFocus={
                  row.done
                    ? (e) => {
                        setCurrent(row.id);
                        // a preview only where the keyboard is: after a click nothing points here
                        if (usable && focusedByKeyboard(e.target)) setAim(row.id);
                      }
                    : undefined
                }
                onBlur={row.done ? () => leave(row.id) : undefined}
              >
                {row.done ? (
                  <RowButton
                    className="k-history-cells"
                    label={t("history.row.name", words)}
                    describedBy={hintId}
                    tabIndex={row.id === stop ? 0 : -1}
                    disabled={!usable}
                    onKeyDown={(e) => onRowKey(e, row.id)}
                    onClick={(e) => {
                      // a pointer's click (detail > 0) on a row it didn't enter; Enter has none
                      if (e.detail > 0 && entered.current !== row.id) return;
                      setAim(null);
                      chosen.current = row.id;
                      // refused or declined (a conflict's Keep Both): nothing to follow
                      void undoTo(row.id).finally(() => {
                        if (chosen.current === row.id) chosen.current = null;
                      });
                    }}
                  >
                    <RowBody row={row} />
                  </RowButton>
                ) : (
                  <div className="k-history-cells">
                    <RowBody row={row} />
                    <VisuallyHidden>{t("history.row.undone", words)}</VisuallyHidden>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

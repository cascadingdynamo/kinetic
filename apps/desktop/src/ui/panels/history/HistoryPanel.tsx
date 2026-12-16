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
 * The list is one tab stop: the arrow keys, Home and End move between its rows. It is a tree
 * (`role="tree"`): each row a treeitem with its level and place, a request's steps a group under
 * it; Enter or a click on any row chooses it (undoes back to it), never opens it.
 *
 * An agent's request of several steps is one row (#289) with a count badge, choosing it undoes
 * the whole request; its arrow button, or Right and Left as in a tree, shows and hides its steps
 * under it, each a row to choose. Only the user's click or key opens one, so no row moves by
 * itself; a step that arrives while the list is held waits too.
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
  ChevronDownIcon,
  ChevronRightIcon,
  ExtensionIcon,
  HistoryIcon,
  OutsideIcon,
  PersonIcon,
} from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { EmptyState } from "../../look/kit/EmptyState.js";
import { focusedByKeyboard, giveFocusBack } from "../../look/kit/focus-modality.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { RowButton, type TreeItem } from "../../look/kit/RowButton.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import { useIsCut } from "../../look/kit/use-is-cut.js";
import { VisuallyHidden } from "../../look/kit/VisuallyHidden.js";
import { pageNames } from "../../page-names.js";
import {
  type HistoryRow,
  heldRows,
  historyKey,
  historyRows,
  rowKey,
  rowLabel,
  rowStruck,
  rowTime,
  rowUndoneLabel,
  type Source,
  timeChars,
  visibleRows,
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
      {row.group && (
        <Tooltip title={t("history.group.count", { count: row.group.count })} describe={false}>
          <span className="k-history-count">
            <Badge tone="dim" icon={<HistoryIcon />} count={row.group.count} name="history-count" />
          </span>
        </Tooltip>
      )}
      <span ref={time} className="k-history-time" aria-hidden="true">
        {at}
      </span>
      {/* the arrow button's room, kept in every row: the columns line up down the list */}
      <span aria-hidden="true" />
    </>
  );
}

export function HistoryPanel() {
  const at = useSyncExternalStore(bump, readVersion);
  useSyncExternalStore(subscribeUndoPreview, undoPreviewVersion);
  const entries = historyEntries();
  const [aim, setAim] = useState<number | null>(null);
  const hintId = useId();
  const groupsId = useId();
  // read only: the plan is made in slices after the drawing (re-review 3, N3)
  const reach = aim === null ? undefined : undoToPreview(aim);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `at` changes with the history, whose changes can make the preview stale
  useEffect(() => aimUndoPreview(aim), [aim, at]);
  useEffect(() => () => aimUndoPreview(null), []);
  const leave = useCallback((id: number) => setAim((a) => (a === id ? null : a)), []);
  const usable = canUndoEntries();
  // the requests shown open, by their row's id: only the user's click or key opens one
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set());
  const fold = (id: number, to: boolean) =>
    setOpen((o) => {
      const n = new Set(o);
      if (to) n.add(id);
      else n.delete(id);
      return n;
    });

  // Held in place while the pointer, or the keyboard, is in the list.
  const [pointerIn, setPointerIn] = useState(false);
  const [keysIn, setKeysIn] = useState(false);
  // the rows shown, and the history they are of: a project opened or closed forgets them
  const shown = useRef<{ era: number; rows: HistoryRow[] } | null>(null);
  const era = historyEra();
  const live = historyRows(entries, pageNames(), open);
  const held = pointerIn || keysIn ? shown.current : null;
  const rows = held !== null && held.era === era ? heldRows(held.rows, live) : live;
  const list = visibleRows(rows);
  useLayoutEffect(() => {
    shown.current = { era, rows };
  });
  // The row the pointer entered last (review r3 R-I3): a pointer's click on any other row landed
  // where a row moved under the resting pointer, so it is ignored. No time window: a click right
  // after an arrival, on the row the pointer came to, is the user's.
  const entered = useRef<string | null>(null);

  const root = useRef<HTMLDivElement>(null);
  // The row with the list's one tab stop (by `rowKey`): the one the keyboard was on, else the
  // newest done.
  const [current, setCurrent] = useState<string | null>(null);
  const nav = list.filter((r) => r.done);
  const stop = nav.find((r) => rowKey(r) === current) ?? nav[0];
  const onRowKey = (e: KeyboardEvent<HTMLButtonElement>, row: HistoryRow) => {
    const act = historyKey(e.key, row, nav);
    if (!act) return;
    // the list's keys, never a shortcut's as well
    e.preventDefault();
    if (act.open !== undefined) fold(act.open, true);
    if (act.close !== undefined) fold(act.close, false);
    if (!act.to) return;
    const key = rowKey(act.to);
    setCurrent(key);
    root.current?.querySelector<HTMLElement>(`[data-history-key="${key}"] > button`)?.focus();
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

  // A row of the tree: Enter and a click choose it (undo back to it), as on every row; Right and
  // Left open and close a group (`historyKey`).
  const item = (row: HistoryRow, tree: TreeItem) => {
    const key = rowKey(row);
    const opened = row.group?.open === true;
    return (
      <li
        key={key}
        role="none"
        className="k-history-row"
        data-history-key={key}
        {...(row.parent === undefined
          ? { "data-history-id": row.id }
          : { "data-history-step": row.id })}
        data-group={row.group ? (opened ? "open" : "closed") : undefined}
        data-track={row.track}
        data-done={row.done ? "true" : "false"}
        data-struck={reach ? rowStruck(row, reach) : undefined}
        onPointerEnter={() => {
          entered.current = key;
          if (row.done && usable) setAim(row.id);
        }}
        onPointerLeave={row.done ? () => leave(row.id) : undefined}
        onFocus={
          row.done
            ? (e) => {
                setCurrent(key);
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
            label={rowLabel(row)}
            describedBy={hintId}
            tabIndex={row === stop ? 0 : -1}
            disabled={!usable}
            treeItem={tree}
            onKeyDown={(e) => onRowKey(e, row)}
            onClick={(e) => {
              // a pointer's click (detail > 0) on a row it didn't enter; Enter has none
              if (e.detail > 0 && entered.current !== key) return;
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
          // an undone row is not a control (Redo makes it again); the keys skip it as a tree
          // skips a disabled row. Not a button, so choosing a row moves the keyboard off it.
          <RowButton className="k-history-cells" treeItem={tree} notControl onClick={() => {}}>
            <RowBody row={row} />
            <VisuallyHidden>{rowUndoneLabel(row)}</VisuallyHidden>
          </RowButton>
        )}
        {row.group && (
          // over the room at the row's end (its tooltip's anchor with it: out of the flow)
          // the pointer's arrow; out of the tree (Right and Left do the same from the treeitem)
          <span className="k-history-fold" aria-hidden="true">
            <IconButton
              size="row"
              icon={opened ? <ChevronDownIcon /> : <ChevronRightIcon />}
              label={opened ? t("history.group.hide") : t("history.group.show")}
              aria-expanded={opened}
              // the list is one tab stop: Right and Left open and close from the row
              tabIndex={-1}
              // over the arrow, nothing is aimed at: a click here undoes nothing
              onPointerEnter={() => setAim(null)}
              onPointerLeave={() => {
                if (row.done && usable) setAim(row.id);
              }}
              onClick={(e) => {
                if (e.detail > 0 && entered.current !== key) return;
                fold(row.id, !opened);
              }}
            />
          </span>
        )}
      </li>
    );
  };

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
        {/* biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a tree of rows (Right and Left open a request's steps), its rows still a list's items */}
        <ul className="k-history-list" role="tree" aria-label={t("history.list")}>
          {rows.flatMap((row, i) => {
            const steps = row.group?.open ? row.group.steps : [];
            const groupId = `${groupsId}-${rowKey(row)}`;
            const top = item(row, {
              level: 1,
              setSize: rows.length,
              posInSet: i + 1,
              ...(row.group ? { expanded: row.group.open } : {}),
              ...(steps.length > 0 ? { owns: groupId } : {}),
            });
            // one flat array, so opening a group never remounts its row (the keyboard is on it)
            if (steps.length === 0) return [top];
            return [
              top,
              <li key={`${rowKey(row)}/steps`} role="none">
                {/* biome-ignore lint/a11y/useSemanticElements: a tree's group of rows, not a form's */}
                <ul className="k-history-list" role="group" id={groupId}>
                  {steps.map((s, j) =>
                    item(s, { level: 2, setSize: steps.length, posInSet: j + 1 }),
                  )}
                </ul>
              </li>,
            ];
          })}
        </ul>
      </div>
    </div>
  );
}

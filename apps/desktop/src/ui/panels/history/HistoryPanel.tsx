/**
 * The History panel (Task 23 Part 2; owner's look picks H1 B, H2 A): every change to the open
 * project in one timeline, newest first. A two-lane rail says the side at a glance (your changes
 * and the extension actions you start on the left, agents' and other programs' on the right);
 * the source icon's tooltip and the row's accessible name say who (the agent by name). Pointing at
 * or focusing a row strikes through the rows choosing it would undo (its side, back to it);
 * choosing it undoes them as one step (`undoTo`). Undone rows stay, dimmed, for Redo. The toolbar
 * runs Undo and Undo Others' Change, each disabled while its side has nothing to undo. Nothing
 * moves when a row is pointed at, undone or redone: rows are one height and the marks are drawn in
 * place.
 */
import "./history.css";
import {
  type ReactNode,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { t } from "../../../shared/strings/index.js";
import { formatShortcut } from "../../commands/keys.js";
import { commandName, getCommands, runCommand } from "../../commands/registry.js";
import { canUndo, historyEntries, subscribeHistory, type Track, undoTo } from "../../history.js";
import {
  AgentIcon,
  ExtensionIcon,
  HistoryIcon,
  OutsideIcon,
  PersonIcon,
} from "../../look/icons.js";
import { EmptyState } from "../../look/kit/EmptyState.js";
import { giveFocusBack } from "../../look/kit/focus-modality.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { RowButton } from "../../look/kit/RowButton.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import { VisuallyHidden } from "../../look/kit/VisuallyHidden.js";
import { type HistoryRow, historyRows, rowTime, type Source, wouldUndo } from "./history-view.js";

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

function RowBody({ row }: { row: HistoryRow }) {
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
      <span className="k-history-name" aria-hidden="true">
        {row.name}
      </span>
      <span className="k-history-time" aria-hidden="true">
        {rowTime(row.at)}
      </span>
    </>
  );
}

export function HistoryPanel() {
  useSyncExternalStore(bump, readVersion);
  const entries = historyEntries();
  const [aim, setAim] = useState<number | null>(null);
  const hintId = useId();
  const struck = aim === null ? new Set<number>() : wouldUndo(entries, aim);
  const leave = useCallback((id: number) => setAim((a) => (a === id ? null : a)), []);
  const rows = historyRows(entries);
  const root = useRef<HTMLDivElement>(null);
  // The row chosen last: once it is undone its button goes (an undone row is not a control), and
  // the keyboard stays in the panel, on the newest row still done, else a toolbar button.
  const chosen = useRef<number | null>(null);
  useLayoutEffect(() => {
    const id = chosen.current;
    if (id === null || entries.some((e) => e.id === id && e.undoneSeq === undefined)) return;
    chosen.current = null;
    const el = root.current;
    const at = document.activeElement;
    if (!el || (at && at !== document.body && at.isConnected)) return;
    const next =
      el.querySelector<HTMLElement>('.k-history-row[data-done="true"] button') ??
      el.querySelector<HTMLElement>(".k-history-bar button:not(:disabled)");
    if (next) next.focus();
    else giveFocusBack(null);
  });

  const toolbar = (
    <div className="k-history-bar">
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
    <div ref={root} className="k-panel k-history" data-panel-body="history">
      {toolbar}
      <VisuallyHidden id={hintId} describes>
        {t("history.list.hint")}
      </VisuallyHidden>
      <div className="k-history-scroll">
        <ul className="k-history-list" aria-label={t("history.list")}>
          {rows.map((row) => {
            const words = {
              name: row.name,
              source: row.sourceName,
              time: rowTime(row.at),
            };
            return (
              <li
                key={row.id}
                className="k-history-row"
                data-history-id={row.id}
                data-track={row.track}
                data-done={row.done ? "true" : "false"}
                data-struck={struck.has(row.id) ? "true" : undefined}
                onPointerEnter={row.done ? () => setAim(row.id) : undefined}
                onPointerLeave={row.done ? () => leave(row.id) : undefined}
                onFocus={row.done ? () => setAim(row.id) : undefined}
                onBlur={row.done ? () => leave(row.id) : undefined}
              >
                {row.done ? (
                  <RowButton
                    className="k-history-cells"
                    label={t("history.row.name", words)}
                    describedBy={hintId}
                    onClick={() => {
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

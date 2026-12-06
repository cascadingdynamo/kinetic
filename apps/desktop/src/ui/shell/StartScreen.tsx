/**
 * What the window shows while no project is open: make a new project, open a folder or pick a recent project.
 * Dropping a project folder anywhere also works (see FileDropOverlay). A project
 * that won't open says why right where the user acted: in its recent row (in place of the path),
 * or just under the actions (also for opens that began elsewhere: the command line, a second
 * launch, the last project). Both spots already have room, so nothing moves.
 */
import { useRef } from "react";
import { t, userText } from "../../shared/strings/index.js";
import { runCommand } from "../commands/registry.js";
import { ErrorIcon, FolderIcon } from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { Notice } from "../look/kit/Notice.js";
import { RowButton } from "../look/kit/RowButton.js";
import { shownTip } from "../look/kit/text.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import {
  folderName,
  openProjectFolder,
  parentPath,
  type StartFailure,
  useRecent,
  useStartFailure,
} from "../project.js";

/** The recent list, with a row that just failed kept in its place even once it leaves the list. */
function useRows(recent: string[], failure: StartFailure | null): string[] {
  const places = useRef(new Map<string, number>());
  recent.forEach((dir, i) => {
    places.current.set(dir, i);
  });
  const dir = failure?.slot === "recent" ? failure.dir : undefined;
  if (dir === undefined || recent.includes(dir)) return recent;
  const rows = [...recent];
  rows.splice(Math.min(places.current.get(dir) ?? 0, rows.length), 0, dir);
  return rows;
}

/** A failure's words in one line (its tooltip, and what a screen reader says). */
const said = (f: StartFailure): string =>
  f.text.fix === undefined
    ? f.text.what
    : t("app.error.toast", { what: f.text.what, fix: f.text.fix });

export function StartScreen() {
  const recent = useRecent();
  const failure = useStartFailure();
  const rows = useRows(recent, failure);
  const rowFailure = failure?.slot === "recent" ? failure : null;
  // A second identical failure is a new fact: its text differs by an invisible mark, so it is read again.
  const turn = useRef<{ f: StartFailure | null; n: number }>({ f: null, n: 0 });
  if (rowFailure && turn.current.f !== rowFailure)
    turn.current = { f: rowFailure, n: turn.current.n + 1 };
  const spoken = rowFailure ? said(rowFailure) + (turn.current.n % 2 ? "" : "\u200b") : "";
  return (
    <div className="k-start" data-start-screen>
      <div className="k-start-inner">
        <div className="k-start-icon" aria-hidden="true">
          <FolderIcon size="lg" />
        </div>
        <h1 className="k-start-title">{t("start.title")}</h1>
        <p className="k-start-body">{t("start.body")}</p>
        <div className="k-start-actions">
          <Button
            variant="primary"
            tooltip={t("command.file.new")}
            shortcut="Ctrl+N"
            onClick={() => void runCommand("file.new")}
          >
            {t("start.new")}
          </Button>
          <Button
            tooltip={t("command.file.open")}
            shortcut="Ctrl+O"
            onClick={() => void runCommand("file.open")}
          >
            {t("start.open")}
          </Button>
          {failure?.slot === "actions" && (
            <Notice
              tone="bad"
              urgent
              truncate
              icon={<ErrorIcon />}
              title={shownTip(said(failure))}
              className="k-start-notice"
              data-start-error
              text={failure.text}
            />
          )}
        </div>
        <section className="k-start-recent" aria-labelledby="k-start-recent-title">
          <h2 className="k-start-recent-title" id="k-start-recent-title">
            {t("start.recent")}
          </h2>
          {rows.length === 0 ? (
            <p className="k-start-recent-empty">{t("start.recent.none")}</p>
          ) : (
            <ul className="k-start-recent-list">
              {rows.map((dir) => {
                const failed = rowFailure?.dir === dir ? rowFailure : null;
                return (
                  <li key={dir}>
                    <RowButton
                      className="k-start-recent-item"
                      title={failed ? shownTip(`${said(failed)}\n${dir}`) : userText(dir)}
                      onClick={() => void openProjectFolder(dir, "recent")}
                    >
                      <span className="k-start-recent-name">{folderName(dir)}</span>
                      {failed ? (
                        <Notice
                          tone="bad"
                          as="span"
                          live={false}
                          truncate
                          icon={<ErrorIcon />}
                          className="k-start-notice"
                          data-start-error
                          text={failed.text}
                        />
                      ) : (
                        <span className="k-start-recent-path">{parentPath(dir)}</span>
                      )}
                    </RowButton>
                  </li>
                );
              })}
            </ul>
          )}
          {/* The one voice for a failed recent row: the row itself is inside a button. */}
          <Announce urgent>{spoken}</Announce>
        </section>
      </div>
    </div>
  );
}

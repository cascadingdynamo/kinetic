/**
 * What the window shows while no project is open: make a new project, open a folder or pick a recent project.
 * Dropping a project folder anywhere also works (see FileDropOverlay). A project
 * that won't open says why right where the user acted: in its recent row (in place of the path),
 * or just under the actions (also for opens that began elsewhere: the command line, a second
 * launch, the last project). Both spots already have room, so nothing moves.
 */
import { useEffect, useState } from "react";
import { t, userText } from "../../shared/strings/index.js";
import { runCommand } from "../commands/registry.js";
import { CloseIcon, ErrorIcon, FolderIcon } from "../look/icons.js";
import { Badge } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { Button } from "../look/kit/Button.js";
import { mainWindow } from "../look/kit/host-window.js";
import { IconButton } from "../look/kit/IconButton.js";
import { Notice } from "../look/kit/Notice.js";
import { RowButton } from "../look/kit/RowButton.js";
import { shownTip } from "../look/kit/text.js";
import {
  failureWords,
  folderName,
  openProjectFolder,
  parentPath,
  subscribeStartFailure,
  useRecent,
  useStartFailure,
} from "../project.js";
import { useRemoveRecent } from "./use-remove-recent.js";

/** A drive may have been disconnected or returned since Start first appeared.
 * Check outside the render path, ignoring late replies to superseded checks. */
function useMissing(rows: string[]) {
  const [missing, setMissing] = useState<string[]>([]);
  useEffect(() => {
    if (!rows.length) return;
    let generation = 0;
    const refresh = () => {
      const request = ++generation;
      void window.kinetic.project.missingRecents().then(
        (dirs) => {
          if (generation === request) setMissing(dirs);
        },
        () => {},
      );
    };
    refresh();
    const stop = subscribeStartFailure(refresh);
    mainWindow().addEventListener("focus", refresh);
    return () => {
      stop();
      generation++;
      mainWindow().removeEventListener("focus", refresh);
    };
  }, [rows]);
  return missing;
}

export function StartScreen() {
  const rows = useRecent();
  const failure = useStartFailure();
  const missing = useMissing(rows);
  const rowFailure = failure?.slot === "recent" ? failure : null;
  const remove = useRemoveRecent();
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
              title={shownTip(failureWords(failure))}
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
                const failed = rowFailure?.dir === dir && !rowFailure.attempted ? rowFailure : null;
                const unavailable = missing.includes(dir);
                const status = unavailable ? t("start.recent.missing") : "";
                return (
                  <li key={dir} className="k-start-recent-row" data-start-recent>
                    <RowButton
                      className="k-start-recent-item"
                      title={failed ? shownTip(`${failureWords(failed)}\n${dir}`) : userText(dir)}
                      onClick={() => void openProjectFolder(dir, "recent")}
                    >
                      <span className="k-start-recent-name">{folderName(dir)}</span>
                      {failed && !unavailable ? (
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
                      <span
                        className="k-start-recent-state"
                        data-recent-missing={unavailable || undefined}
                        data-start-error={(!!failed && unavailable) || undefined}
                      >
                        <BadgeGroup
                          place="inline"
                          slots="caption"
                          announce={false}
                          label={status}
                          badges={[
                            <Badge
                              key="missing"
                              name="missing"
                              tone="warn"
                              icon={<ErrorIcon />}
                              caption={status}
                            />,
                          ]}
                        />
                      </span>
                    </RowButton>
                    <IconButton
                      data-remove-recent
                      size="row"
                      icon={<CloseIcon />}
                      label={t("start.recent.removeFolder", { folder: userText(dir) })}
                      onClick={() => void remove(dir)}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

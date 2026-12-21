/**
 * Settings, App, Updates: the newer verified release and its download (#27), under Automatic Update
 * Checks; nothing while there is none. One button does the next step and stays the same button, so
 * it keeps the focus while the download goes on. Last in its section: its coming moves nothing.
 */
import { t } from "../../shared/strings/index.js";
import { type UpdateNotice, updateBadgeText } from "../../shared/update-notice.js";
import { ErrorIcon, OpensIcon } from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { IconButton } from "../look/kit/IconButton.js";
import { endHeldKeystrokes } from "../look/kit/keystroke.js";
import { Notice, type NoticeError } from "../look/kit/Notice.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { FactRow } from "../settings/SettingRow.js";
import { inSettings } from "../settings/window-key.js";
import { downloadUpdate, openUpdatePage } from "./update-status.js";
import { useSeeFailure, useUpdateNotice } from "./use-update-notice.js";
import "./updates.css";

const megabytes = (bytes: number) => Math.max(1, Math.round(bytes / 1e6));

function problem(notice: UpdateNotice): NoticeError | undefined {
  if (notice.download?.kind !== "failed") return;
  const { download } = notice;
  switch (download.problem) {
    case "connection":
      return {
        what: t("updates.problem.connection.what"),
        fix: t("updates.problem.connection.fix"),
      };
    case "altered":
      return { what: t("updates.problem.altered.what") };
    case "space":
      return {
        what: t("updates.problem.space.what"),
        fix: t("updates.problem.space.fix", { mb: Math.ceil(download.free / 1e6) }),
      };
    case "folder":
      return { what: t("updates.problem.folder.what"), fix: t("updates.problem.folder.fix") };
    case "unmarked":
      return { what: t("updates.problem.unmarked.what"), fix: t("updates.problem.unmarked.fix") };
  }
}

function progress(notice: UpdateNotice) {
  const mb = megabytes(notice.bytes);
  switch (notice.download?.kind) {
    case "running":
      return t("updates.row.progress", { percent: notice.download.percent, mb });
    case "done":
      return t("updates.row.done");
    default:
      return t("updates.row.size", { mb });
  }
}

/** The button's words and what it does, by state. */
function nextStep(notice: UpdateNotice) {
  const { updates } = window.kinetic;
  switch (notice.download?.kind) {
    case undefined:
      return { words: t("updates.row.download"), run: downloadUpdate };
    case "running":
      return { words: t("updates.row.cancel"), run: updates.cancelDownload };
    case "failed":
      return { words: t("updates.row.retry"), run: downloadUpdate };
    case "done":
      return { words: t("updates.row.show"), run: updates.showDownload };
  }
}

export function UpdateRow() {
  const notice = useUpdateNotice();
  useSeeFailure(notice);
  if (!notice) return null;
  const step = nextStep(notice);
  const failed = problem(notice);
  return (
    <FactRow
      label={t("updates.row.label", { version: notice.version })}
      end={
        <IconButton
          icon={<OpensIcon />}
          label={t("updates.row.notes")}
          onClick={() => void inSettings(openUpdatePage)}
        />
      }
    >
      <div className="k-update" data-update={notice.download?.kind ?? "offer"}>
        <Button
          onClick={(e) => {
            // a double click or a held Enter does one step: Download's second is not Cancel
            if (e.detail > 1) return;
            endHeldKeystrokes();
            void inSettings(step.run);
          }}
        >
          {step.words}
        </Button>
        {/* last, so words that take a second line move nothing */}
        {failed ? (
          <Notice as="span" tone="bad" icon={<ErrorIcon />} text={failed} live={false} />
        ) : (
          <Notice as="span" tone="info" text={progress(notice)} live={false} />
        )}
        <Announce>
          {!failed
            ? updateBadgeText(notice, false)
            : failed.fix
              ? t("app.error.toast", { what: failed.what, fix: failed.fix })
              : failed.what}
        </Announce>
      </div>
    </FactRow>
  );
}

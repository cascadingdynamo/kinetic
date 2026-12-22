/** The status bar's imports under way: how far they are, and Cancel. Its room is always held, so
    nothing beside it moves when a job comes or goes. */
import { useSyncExternalStore } from "react";
import { t } from "../../shared/strings/index.js";
import { shownJobs, subscribeJobs } from "../import-files.js";
import { CloseIcon } from "../look/icons.js";
import { IconButton } from "../look/kit/IconButton.js";
import { StatusItem } from "../look/kit/StatusItem.js";
import { Announce } from "../look/kit/VisuallyHidden.js";

export function JobStatus() {
  const jobs = useSyncExternalStore(subscribeJobs, shownJobs);
  const total = jobs.reduce((sum, j) => sum + j.total, 0);
  const done = jobs.reduce((sum, j) => sum + j.done, 0);
  const percent = total > 0 ? Math.floor((done / total) * 100) : 0;
  return (
    <span className="k-job" data-job={jobs.length > 0 ? "" : undefined}>
      <Announce>{jobs.length > 0 ? t("import.progress") : ""}</Announce>
      {jobs.length > 0 && (
        <>
          <StatusItem tooltip={t("import.progress")}>{t("import.percent", { percent })}</StatusItem>
          <IconButton
            size="sm"
            icon={<CloseIcon />}
            label={t("import.cancel")}
            onClick={() => {
              for (const j of jobs) void window.kinetic.imports.cancel(j.id);
            }}
          />
        </>
      )}
    </span>
  );
}

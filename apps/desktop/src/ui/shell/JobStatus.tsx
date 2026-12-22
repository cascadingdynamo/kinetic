/** The status bar's imports under way: how far they are, and Cancel. They cover `children` (the
    app's version), so they need little room of their own, and that is always held: nothing beside
    it moves when a job comes or goes. */
import { type ReactNode, useSyncExternalStore } from "react";
import { t } from "../../shared/strings/index.js";
import { shownJobs, subscribeJobs } from "../import-files.js";
import { CloseIcon } from "../look/icons.js";
import { IconButton } from "../look/kit/IconButton.js";
import { StatusItem } from "../look/kit/StatusItem.js";
import { Announce } from "../look/kit/VisuallyHidden.js";

export function JobStatus({ children }: { children: ReactNode }) {
  const jobs = useSyncExternalStore(subscribeJobs, shownJobs);
  // photos and bytes don't add up: while some job converts, only those count
  const converting = jobs.filter((j) => j.step === "converting");
  const counted = converting.length > 0 ? converting : jobs;
  const total = counted.reduce((sum, j) => sum + j.total, 0);
  const done = counted.reduce((sum, j) => sum + j.done, 0);
  const percent = total > 0 ? Math.floor((done / total) * 100) : 0;
  const [what, how] =
    converting.length > 0
      ? [t("import.converting"), t("import.convertingPercent", { percent })]
      : [t("import.progress"), t("import.percent", { percent })];
  return (
    <span className="k-job" data-job={jobs.length > 0 ? "" : undefined}>
      <span className="k-job-idle">{children}</span>
      <Announce>{jobs.length > 0 ? what : ""}</Announce>
      {jobs.length > 0 && (
        <span className="k-job-now">
          <StatusItem tooltip={what}>{how}</StatusItem>
          <IconButton
            size="sm"
            icon={<CloseIcon />}
            label={t("import.cancel")}
            onClick={() => {
              for (const j of jobs) void window.kinetic.imports.cancel(j.id);
            }}
          />
        </span>
      )}
    </span>
  );
}

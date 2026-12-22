/** The status bar's place for work under way: the imports (how far they are, and Cancel) and the
    export (exporting/ExportStatus.tsx). They cover `children` (the app's version), so they need
    little room of their own, and that is always held: nothing beside it moves when a job comes or
    goes. */
import { type ReactNode, useSyncExternalStore } from "react";
import type { ShownJob } from "../../shared/imports.js";
import { t } from "../../shared/strings/index.js";
import { exportSaid, shownExport, subscribeExport } from "../export-job.js";
import { ExportStatus } from "../exporting/ExportStatus.js";
import { cancelImports, importPercent, shownJobs, subscribeJobs } from "../import-files.js";
import { CloseIcon } from "../look/icons.js";
import { IconButton } from "../look/kit/IconButton.js";
import { StatusItem } from "../look/kit/StatusItem.js";
import { Announce } from "../look/kit/VisuallyHidden.js";

export function JobStatus({ children }: { children: ReactNode }) {
  const jobs = useSyncExternalStore(subscribeJobs, shownJobs);
  const run = useSyncExternalStore(subscribeExport, shownExport);
  const said = useSyncExternalStore(subscribeExport, exportSaid);
  return (
    <span className="k-job" data-job={jobs.length > 0 || run ? "" : undefined}>
      <span className="k-job-idle">{children}</span>
      <Announce>{jobs.length > 0 ? t("import.progress") : ""}</Announce>
      <Announce>{said}</Announce>
      {run ? (
        <span className="k-job-now k-job-now--export" data-export-state={run.state}>
          <ExportStatus run={run} jobs={jobs} />
        </span>
      ) : (
        jobs.length > 0 && <Imports jobs={jobs} />
      )}
    </span>
  );
}

function Imports({ jobs }: { jobs: readonly ShownJob[] }) {
  return (
    <span className="k-job-now">
      <StatusItem tooltip={t("import.progress")}>
        {t("import.percent", { percent: importPercent(jobs) })}
      </StatusItem>
      <IconButton
        size="sm"
        icon={<CloseIcon />}
        label={t("import.cancel")}
        onClick={() => cancelImports(jobs)}
      />
    </span>
  );
}

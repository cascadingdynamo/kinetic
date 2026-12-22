/**
 * The status bar's export (design 2026-12-21, "While it runs"): a bar and percent while it runs,
 * then the export icon with a mark: a check when it is done, a warning when the video has problems
 * or another name, an error when it failed. All in one place of one width, and the popover it
 * opens: Cancel Export; Show in Folder and Play Video; or why it failed and Export Again…. While
 * files are imported too, the place shows them and the popover has both.
 */
import { type MouseEvent, type ReactNode, useState, useSyncExternalStore } from "react";
import type { ExportOpened, ExportState } from "../../shared/exports.js";
import type { ShownJob } from "../../shared/imports.js";
import { t, type UiText, userText } from "../../shared/strings/index.js";
import { getCommands, runCommand, unavailableReason } from "../commands/registry.js";
import {
  exportMinutesLeft,
  exportOpen,
  exportRead,
  openExport,
  subscribeExport,
} from "../export-job.js";
import { cancelImports, importPercent } from "../import-files.js";
import { AlertIcon, CheckIcon, ErrorIcon, ExportIcon } from "../look/icons.js";
import { Badge } from "../look/kit/Badge.js";
import { Button } from "../look/kit/Button.js";
import { Notice, type NoticeError } from "../look/kit/Notice.js";
import { Popover } from "../look/kit/Popover.js";
import { ProgressBar } from "../look/kit/ProgressBar.js";
import { StatusItem } from "../look/kit/StatusItem.js";
import { Tooltip } from "../look/kit/Tooltip.js";
import {
  doneWords,
  factLines,
  failureWords,
  percentText,
  problemLines,
  videoBytes,
  videoTime,
} from "./export-words.js";
import "./export.css";

type Of<S extends ExportState["state"]> = Extract<ExportState, { state: S }>;
export type ShownRun = Exclude<ExportState, { state: "cancelled" }>;

const MARKS = { ok: <CheckIcon />, warn: <AlertIcon />, bad: <ErrorIcon /> };
/** How an export ended, as a mark; the words are its button's or its popover's. */
const EndMark = ({ run }: { run: Of<"done" | "failed"> }) => {
  const tone = run.state === "done" ? doneWords(run).tone : "bad";
  return <Badge name="export" tone={tone} icon={MARKS[tone]} />;
};

function titleOf(run: ShownRun): UiText<"status"> {
  if (run.state === "done") return doneWords(run).status;
  const name = userText(run.name);
  return run.state === "running" ? t("export.now", { name }) : t("export.failed.status", { name });
}

export function ExportStatus({ run, jobs }: { run: ShownRun; jobs: readonly ShownJob[] }) {
  const open = useSyncExternalStore(subscribeExport, exportOpen);
  const title = titleOf(run);
  return (
    <Popover
      open={open}
      onClose={() => openExport(false)}
      label={title}
      opener={<Place run={run} jobs={jobs} open={open} title={title} />}
    >
      {jobs.length > 0 && (
        <Line
          name={t("import.percent", { percent: importPercent(jobs) })}
          end={
            <Button size="row" onClick={() => cancelImports(jobs)}>
              {t("import.stop")}
            </Button>
          }
        />
      )}
      {run.state === "running" ? (
        <Running run={run} />
      ) : run.state === "done" ? (
        <Done key={run.id} run={run} />
      ) : (
        <Failed run={run} />
      )}
    </Popover>
  );
}

/** What the status bar itself shows: one button of one width, whatever it says. */
function Place({
  run,
  jobs,
  open,
  title,
}: {
  run: ShownRun;
  jobs: readonly ShownJob[];
  open: boolean;
  title: UiText<"status">;
}) {
  const onClick = (e: MouseEvent) => {
    // the second press of a double click would shut what the first one opened
    if (e.detail < 2) openExport(!open);
  };
  const same = { fill: true, expanded: open, onClick };
  if (jobs.length > 0)
    return (
      <StatusItem {...same} tooltip={t("import.progress")}>
        {t("import.percent", { percent: importPercent(jobs) })}
      </StatusItem>
    );
  if (run.state !== "running")
    return (
      // the export's icon first: the mark alone would read as Live Checks'
      <StatusItem {...same} icon={<ExportIcon />} tooltip={title} label={title}>
        <EndMark run={run} />
      </StatusItem>
    );
  const percent = percentOf(run);
  return (
    <StatusItem
      {...same}
      icon={<ExportIcon />}
      tooltip={title}
      label={t("export.now.aria", { name: userText(run.name), percent })}
    >
      <ProgressBar percent={percent} />
      <span className="k-export-percent">{percentText(percent)}</span>
    </StatusItem>
  );
}

const percentOf = (run: Of<"running">) =>
  run.total > 0 ? Math.floor((run.done / run.total) * 100) : 0;

/** A row of the popover: what it is about, whole however long it is. */
function Line({ icon, name, end }: { icon?: ReactNode; name: string; end?: ReactNode }) {
  return (
    <div className="k-export-line">
      {icon}
      <span className="k-export-file">{name}</span>
      {end}
    </div>
  );
}

function Running({ run }: { run: Of<"running"> }) {
  const left = useSyncExternalStore(subscribeExport, exportMinutesLeft);
  const percent = percentOf(run);
  return (
    <>
      <Line
        icon={<ExportIcon />}
        name={run.name}
        end={<span className="k-export-facts">{percentText(percent)}</span>}
      />
      <div className="k-export-bar">
        <ProgressBar percent={percent} label={titleOf(run)} />
      </div>
      <div className="k-export-actions">
        <span className="k-export-left k-export-facts">
          {run.step === "checking"
            ? t("export.checking")
            : left === null
              ? null
              : left > 1
                ? t("export.left", { min: left })
                : t("export.left.soon")}
        </span>
        <Button size="row" onClick={() => void window.kinetic.exports.cancel(run.id)}>
          {t("export.stop")}
        </Button>
      </div>
    </>
  );
}

const OPENED: Record<Exclude<ExportOpened, "ok">, () => NoticeError> = {
  gone: () => ({ what: t("export.gone"), fix: t("export.gone.fix") }),
  noApp: () => ({ what: t("export.noPlayer"), fix: t("export.noPlayer.fix") }),
};

function Done({ run }: { run: Of<"done"> }) {
  const [problem, setProblem] = useState<NoticeError | null>(null);
  const ask = async (how: "show" | "play") => {
    exportRead();
    setProblem(null);
    const answer = await window.kinetic.exports[how](run.id).catch(() => "gone" as const);
    setProblem(answer === "ok" ? null : OPENED[answer]());
  };
  const facts = { time: videoTime(run.frames, run.fps), size: videoBytes(run.bytes) };
  const problems = problemLines(run);
  const notes = [
    run.asked !== undefined && t("export.done.taken", { asked: userText(run.asked) }),
    ...problems,
    run.warnings.length > 0 && t("export.done.more"),
  ].filter((n) => n !== false);
  return (
    <>
      <Line icon={<EndMark run={run} />} name={run.name} />
      <div className="k-export-facts">
        {problems.length > 0 ? t("export.done.facts.flawed", facts) : t("export.done.facts", facts)}
      </div>
      {factLines(run).map((fact) => (
        <div key={fact} className="k-export-facts">
          {fact}
        </div>
      ))}
      {notes.map((n) => (
        <Notice key={n} tone="warn" icon={<AlertIcon />} text={n} live={false} as="div" />
      ))}
      {problem && <Notice tone="bad" icon={<ErrorIcon />} text={problem} urgent as="div" />}
      <div className="k-export-actions">
        <Button size="row" onClick={() => void ask("show")}>
          {t("export.show")}
        </Button>
        <Button size="row" onClick={() => void ask("play")}>
          {t("export.play")}
        </Button>
      </div>
    </>
  );
}

function Failed({ run }: { run: Of<"failed"> }) {
  const { what, fix } = failureWords(run.problem.code);
  const command = getCommands().find((c) => c.id === "file.export");
  // no project is open any more
  const reason = command && unavailableReason(command);
  const button = (
    <Button
      size="row"
      aria-disabled={reason !== undefined || undefined}
      onClick={() => {
        if (reason !== undefined) return;
        exportRead();
        openExport(false);
        void runCommand("file.export");
      }}
    >
      {t("export.again")}
    </Button>
  );
  return (
    <>
      <Line icon={<EndMark run={run} />} name={titleOf(run)} />
      <div className="k-export-facts">{t("app.error.toast", { what, fix })}</div>
      <div className="k-export-actions">
        {reason === undefined ? button : <Tooltip title={reason}>{button}</Tooltip>}
      </div>
    </>
  );
}

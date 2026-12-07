/**
 * The crash report viewer: read-only, in plain sections. The report arrives from main with the
 * home folder already hidden; "Copy as Text" asks main to put the same text on the clipboard.
 */
import { useEffect, useState } from "react";
import type { CrashReport } from "../../diagnostics/index.js";
import { graphicsSummary } from "../../shared/graphics-summary.js";
import { coreSetting } from "../../shared/settings/core.js";
import { t, type UiText } from "../../shared/strings/index.js";
import { Button } from "../look/kit/Button.js";
import { Checkbox } from "../look/kit/Checkbox.js";
import { Dialog } from "../look/kit/Dialog.js";
import { Notice } from "../look/kit/Notice.js";
import { reportSaveFailed } from "../settings/feedback.js";
import { setValue } from "../settings/registry.js";
import { useSetting } from "../settings/use-setting.js";
import { useStore } from "../store.js";

/** The report's kind and part in words, read when shown (the copied report keeps its English). */
const KIND: Record<CrashReport["kind"], (r: CrashReport) => UiText<"status">> = {
  exception: () => t("report.kind.exception"),
  rejection: () => t("report.kind.rejection"),
  "renderer-gone": () => t("report.kind.rendererGone"),
  "worker-error": () => t("report.kind.workerError"),
  "child-process-gone": (r) =>
    typeof r.details?.type === "string" && r.details.type !== ""
      ? t("report.kind.childProcessNamed", { process: r.details.type })
      : t("report.kind.childProcessGone"),
  native: () => t("report.kind.native"),
};
const PART: Record<CrashReport["proc"], () => UiText<"status">> = {
  main: () => t("report.part.main"),
  app: () => t("report.part.main"),
  ui: () => t("report.part.ui"),
  cli: () => t("report.part.cli"),
  host: () => t("report.part.host"),
  worker: () => t("report.part.worker"),
};

const INCLUDE_OUTPUT = "kinetic.output.reportIncludeOutput" as const;
const INCLUDE_SYSTEM = "kinetic.output.reportIncludeSystem" as const;
type Choice = typeof INCLUDE_OUTPUT | typeof INCLUDE_SYSTEM;

export function ReportViewer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const toast = useStore((s) => s.toast);
  // Both choices are settings (Settings, Output), so the next report starts from them. If one
  // can't be saved, this viewer says so (main's notice is only for writes nobody asked for), and
  // the choice still holds here: excluding system info must work on a full disk too.
  const [unsaved, setUnsaved] = useState<Partial<Record<Choice, boolean>>>({});
  const choose = (which: Choice) => (v: boolean) => {
    setUnsaved((u) => ({ ...u, [which]: v }));
    void setValue(which, v).then(
      // saved: the setting shows it now, unless a later click is still on its way
      () =>
        setUnsaved((u) => {
          if (u[which] !== v) return u;
          const { [which]: _, ...rest } = u;
          return rest;
        }),
      (e: unknown) => reportSaveFailed(coreSetting(which, "boolean"), e),
    );
  };
  const savedOutput = useSetting<boolean>(INCLUDE_OUTPUT);
  const savedSystem = useSetting<boolean>(INCLUDE_SYSTEM);
  const includeOutput = unsaved[INCLUDE_OUTPUT] ?? savedOutput;
  const includeSystem = unsaved[INCLUDE_SYSTEM] ?? savedSystem;
  const setIncludeOutput = choose(INCLUDE_OUTPUT);
  const setIncludeSystem = choose(INCLUDE_SYSTEM);
  const [state, setState] = useState<
    { id: string; report: CrashReport } | { id: string; error: true } | null
  >(null);

  useEffect(() => {
    if (id === null) return;
    let live = true;
    window.kinetic.diagnostics.readReport(id).then(
      (report) => live && setState({ id, report }),
      () => live && setState({ id, error: true }),
    );
    return () => {
      live = false;
    };
  }, [id]);

  const current = state && state.id === id ? state : null;
  const report = current && "report" in current ? current.report : null;

  // Only a report that has an Output section can include it; the box stays in place either way.
  const hasOutput = report?.outputTail !== undefined;
  const copy = () => {
    if (id === null) return;
    window.kinetic.diagnostics
      .copyReport(id, { includeOutput: includeOutput && hasOutput, includeSystem })
      .then(
        () => toast(t("report.copied")),
        () => toast(t("report.copyFailed"), "bad"),
      );
  };

  return (
    <Dialog
      open={id !== null}
      title={t("report.title")}
      wide
      onClose={onClose}
      footer={
        <>
          <div className="k-report-options">
            <Checkbox
              label={t("report.includeOutput")}
              checked={includeOutput && hasOutput}
              disabled={!hasOutput}
              {...(hasOutput ? {} : { title: t("report.includeOutput.none") })}
              onChange={setIncludeOutput}
            />
            <Checkbox
              label={t("report.includeSystem")}
              title={t("report.includeSystem.hint")}
              checked={includeSystem}
              onChange={setIncludeSystem}
            />
          </div>
          <Button onClick={copy} disabled={!report}>
            {t("report.copy")}
          </Button>
          <Button variant="primary" data-autofocus onClick={onClose}>
            {t("report.close")}
          </Button>
        </>
      }
    >
      <div data-report-viewer className="k-stack">
        {current && "error" in current ? (
          <Notice
            tone="bad"
            urgent
            text={{ what: t("report.unreadable.what"), fix: t("report.unreadable.fix") }}
          />
        ) : report ? (
          <ReportBody r={report} />
        ) : (
          <p className="k-crash-note">{t("report.loading")}</p>
        )}
      </div>
    </Dialog>
  );
}

function Section({ title, children }: { title: UiText<"title">; children: React.ReactNode }) {
  return (
    <section className="k-report-section">
      <h3 className="k-report-head">{title}</h3>
      {children}
    </section>
  );
}

function Facts({ rows }: { rows: [UiText<"label">, string | undefined][] }) {
  return (
    <dl className="k-report-facts">
      {rows
        .filter((r): r is [UiText<"label">, string] => r[1] !== undefined && r[1] !== "")
        .map(([k, v]) => (
          <div key={k} className="k-report-fact">
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
    </dl>
  );
}

/** Long text in a box that scrolls; focusable so the keyboard can scroll it. */
function ScrollText({ label, text }: { label: UiText<"aria">; text: string }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard
    <section className="k-report-pre" aria-label={label} tabIndex={0}>
      {text}
    </section>
  );
}

const line = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

function ReportBody({ r }: { r: CrashReport }) {
  return (
    <>
      <Section title={t("report.section.what")}>
        <p className="k-crash-text">{r.message}</p>
        <Facts
          rows={[
            [t("report.fact.when"), new Date(r.time).toLocaleString()],
            [t("report.fact.kind"), KIND[r.kind]?.(r) ?? r.kind],
            [t("report.fact.where"), PART[r.proc]?.() ?? r.proc],
          ]}
        />
      </Section>
      {r.stack && (
        <Section title={t("report.section.stack")}>
          <ScrollText label={t("report.stack")} text={r.stack} />
        </Section>
      )}
      <Section title={t("report.section.setup")}>
        <Facts
          rows={[
            [t("report.fact.kinetic"), r.appVersion],
            [t("report.fact.system"), `${r.env.osName ?? r.env.os} (${r.env.arch})`],
            [t("report.fact.electron"), r.env.electron],
            [t("report.fact.chromium"), r.env.chrome],
            [t("report.fact.node"), r.env.node],
            [t("report.fact.graphics"), graphicsSummary(r.env.gpu)],
          ]}
        />
      </Section>
      <Section title={t("report.section.edits")}>
        {r.recentOperations.length === 0 ? (
          <p className="k-report-empty">{t("report.none.edits")}</p>
        ) : (
          <ScrollText label={t("report.edits")} text={r.recentOperations.map(line).join("\n")} />
        )}
      </Section>
      {r.outputTail && (
        <Section title={t("report.section.output")}>
          {r.outputTail.length === 0 ? (
            <p className="k-report-empty">{t("report.none.output")}</p>
          ) : (
            <ScrollText
              label={t("report.outputLines")}
              text={r.outputTail
                .map(
                  (e) =>
                    `${e.level} ${e.source} ${e.text}${e.detail ? `\n  ${e.detail.split("\n").join("\n  ")}` : ""}`,
                )
                .join("\n")}
            />
          )}
        </Section>
      )}
      <Section title={t("report.section.log")}>
        {r.logTail.length === 0 ? (
          <p className="k-report-empty">{t("report.none.log")}</p>
        ) : (
          <ScrollText
            label={t("report.logLines")}
            text={r.logTail
              .map((e) => `${e.t} ${e.level} ${e.msg}${e.data ? ` ${JSON.stringify(e.data)}` : ""}`)
              .join("\n")}
          />
        )}
      </Section>
    </>
  );
}

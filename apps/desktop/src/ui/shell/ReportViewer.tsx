/**
 * The crash report viewer: read-only, in plain sections. The report arrives from main with the
 * home folder already hidden; "Copy as text" asks main to put the same text on the clipboard.
 */
import { useEffect, useState } from "react";
import type { CrashReport } from "../../diagnostics/index.js";
import { graphicsSummary } from "../../shared/graphics-summary.js";
import { coreSetting } from "../../shared/settings/core.js";
import { Button } from "../look/kit/Button.js";
import { Checkbox } from "../look/kit/Checkbox.js";
import { Dialog } from "../look/kit/Dialog.js";
import { Notice } from "../look/kit/Notice.js";
import { reportSaveFailed } from "../settings/feedback.js";
import { setValue } from "../settings/registry.js";
import { useSetting } from "../settings/use-setting.js";
import { useStore } from "../store.js";

const KIND: Record<CrashReport["kind"], string> = {
  exception: "Unexpected error",
  rejection: "Unhandled error in a background task",
  "renderer-gone": "A window process stopped",
  "worker-error": "Error in the render worker",
  "child-process-gone": "A helper process stopped",
  native: "Native crash",
};
const PART: Record<CrashReport["proc"], string> = {
  main: "Kinetic",
  app: "Kinetic",
  ui: "Kinetic window",
  cli: "Command line",
  host: "Render window",
  worker: "Render worker",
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
    { id: string; report: CrashReport } | { id: string; error: string } | null
  >(null);

  useEffect(() => {
    if (id === null) return;
    let live = true;
    window.kinetic.diagnostics.readReport(id).then(
      (report) => live && setState({ id, report }),
      () => live && setState({ id, error: "Couldn't read this report. It may have been deleted." }),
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
        () => toast("Report copied"),
        () => toast("Couldn't copy the report", "bad"),
      );
  };

  return (
    <Dialog
      open={id !== null}
      title="Crash report"
      wide
      onClose={onClose}
      footer={
        <>
          <div className="k-report-options">
            <Checkbox
              label="Include output log"
              checked={includeOutput && hasOutput}
              disabled={!hasOutput}
              {...(hasOutput ? {} : { title: "This report has no output log" })}
              onChange={setIncludeOutput}
            />
            <Checkbox
              label="Include system info (OS, graphics, runtime versions)"
              checked={includeSystem}
              onChange={setIncludeSystem}
            />
          </div>
          <Button onClick={copy} disabled={!report}>
            Copy as text
          </Button>
          <Button variant="primary" data-autofocus onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <div data-report-viewer className="k-stack">
        {current && "error" in current ? (
          <Notice tone="bad" urgent text={{ what: current.error }} />
        ) : report ? (
          <ReportBody r={report} />
        ) : (
          <p className="k-crash-note">Loading…</p>
        )}
      </div>
    </Dialog>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="k-report-section">
      <h3 className="k-report-head">{title}</h3>
      {children}
    </section>
  );
}

function Facts({ rows }: { rows: [string, string | undefined][] }) {
  return (
    <dl className="k-report-facts">
      {rows
        .filter((r): r is [string, string] => r[1] !== undefined && r[1] !== "")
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
function ScrollText({ label, text }: { label: string; text: string }) {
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
      <Section title="What happened">
        <p className="k-crash-text">{r.message}</p>
        <Facts
          rows={[
            ["When", new Date(r.time).toLocaleString()],
            ["Kind", KIND[r.kind] ?? r.kind],
            ["Where", PART[r.proc] ?? r.proc],
          ]}
        />
      </Section>
      {r.stack && (
        <Section title="Stack">
          <ScrollText label="Stack trace" text={r.stack} />
        </Section>
      )}
      <Section title="Your setup">
        <Facts
          rows={[
            ["Kinetic", r.appVersion],
            ["System", `${r.env.osName ?? r.env.os} (${r.env.arch})`],
            ["Electron", r.env.electron],
            ["Chromium", r.env.chrome],
            ["Node", r.env.node],
            ["Graphics", graphicsSummary(r.env.gpu)],
          ]}
        />
      </Section>
      <Section title="Recent edits">
        {r.recentOperations.length === 0 ? (
          <p className="k-report-empty">No edits before this.</p>
        ) : (
          <ScrollText label="Recent edits" text={r.recentOperations.map(line).join("\n")} />
        )}
      </Section>
      {r.outputTail && (
        <Section title="Output (this run)">
          {r.outputTail.length === 0 ? (
            <p className="k-report-empty">Nothing was in Output.</p>
          ) : (
            <ScrollText
              label="Output lines"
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
      <Section title="Recent log">
        {r.logTail.length === 0 ? (
          <p className="k-report-empty">Nothing was logged.</p>
        ) : (
          <ScrollText
            label="Recent log lines"
            text={r.logTail
              .map((e) => `${e.t} ${e.level} ${e.msg}${e.data ? ` ${JSON.stringify(e.data)}` : ""}`)
              .join("\n")}
          />
        )}
      </Section>
    </>
  );
}

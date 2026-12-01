/**
 * The Problems panel: everything that is wrong with the open project, as a list. Project problems
 * (project.json, component builds, missing files) come first, then clips that failed to draw,
 * grouped under their clip id. A row with a place in a file is a button: it opens that file at
 * that line in the editor. Severity is a word and an icon shape as well as a colour.
 */
import "./problems.css";
import type { ClipError } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { NO_EDITOR } from "../../shared/messages.js";
import { openSettings } from "../commands/overlays.js";
import { AlertIcon, CloseIcon } from "../look/icons.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { allProblems, useStore } from "../store.js";

/** What the page shows for a failed call: main's own words, without Electron's wrapper. */
export function ipcMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw.replace(/^Error invoking remote method '[^']*': (Error: )?/, "");
}

/** Opens a project file at a line; a failure becomes a toast saying why. */
export async function openSource(file: string, line?: number): Promise<void> {
  try {
    await window.kinetic.project.openInEditor(file, line);
  } catch (e) {
    const message = ipcMessage(e);
    // No editor yet: the way forward is one click away, in Settings.
    if (message === NO_EDITOR) {
      useStore
        .getState()
        .toast(message, "warn", [{ label: "Open settings", run: () => openSettings("editor") }]);
    } else useStore.getState().toast(message, "bad");
  }
}

async function openClip(c: ClipError): Promise<void> {
  const where = await window.kinetic.project
    .locateClip({ clipId: c.clipId, component: c.component, kind: c.kind })
    .catch(() => null);
  if (!where) {
    useStore.getState().toast(`Couldn't find the code for clip ${c.clipId}`, "bad");
    return;
  }
  await openSource(where.file, where.line);
}

const SEVERITY = { error: "Error", warning: "Warning" } as const;

function place(p: Problem): string {
  if (p.file === undefined) return p.path.length > 0 ? p.path.join(".") : "";
  const at =
    p.line === undefined ? "" : `:${p.line}${p.column === undefined ? "" : `:${p.column}`}`;
  return `${p.file}${at}`;
}

interface RowProps {
  severity: "error" | "warning";
  message: string;
  where: string;
  /** Present when the row can open a file. */
  onOpen?: (() => void) | undefined;
  attrs: Record<string, string>;
}

function Row({ severity, message, where, onOpen, attrs }: RowProps) {
  const label = SEVERITY[severity];
  const body = (
    <>
      <span className={`k-problem-sev k-problem-sev--${severity}`}>
        {severity === "error" ? <CloseIcon /> : <AlertIcon />}
        {label}
      </span>
      <span className="k-problem-text">
        <span className="k-problem-message">{message}</span>
        {where && <span className="k-problem-where">{where}</span>}
      </span>
    </>
  );
  return (
    <li className="k-problem" data-severity={severity} {...attrs}>
      {onOpen ? (
        <button
          type="button"
          className="k-problem-row"
          onClick={onOpen}
          aria-label={`${label}: ${message}${where ? `. ${where}` : ""}. Open in editor`}
        >
          {body}
        </button>
      ) : (
        <div className="k-problem-row">{body}</div>
      )}
    </li>
  );
}

function summary(errors: number, warnings: number): string {
  const e = errors === 1 ? "1 error" : `${errors} errors`;
  const w = warnings === 1 ? "1 warning" : `${warnings} warnings`;
  if (errors > 0 && warnings > 0) return `${e}, ${w}`;
  return errors > 0 ? e : w;
}

export function ProblemsPanel() {
  const problems = useStore(allProblems);
  const clipErrors = useStore((s) => s.clipErrors);
  if (problems.length === 0 && clipErrors.length === 0) {
    return (
      <div className="k-panel" data-panel-body="problems">
        <EmptyState
          icon={<AlertIcon />}
          title="No problems"
          body="Errors in project.json and in your components show up here."
        />
      </div>
    );
  }
  const ordered = [...problems].sort(
    (a, b) => Number(b.severity === "error") - Number(a.severity === "error"),
  );
  const byClip = new Map<string, ClipError[]>();
  for (const c of clipErrors) byClip.set(c.clipId, [...(byClip.get(c.clipId) ?? []), c]);
  const errors = problems.filter((p) => p.severity === "error").length + clipErrors.length;
  const warnings = problems.length - problems.filter((p) => p.severity === "error").length;
  return (
    <div className="k-panel k-problems" data-panel-body="problems">
      <p className="k-problems-summary" role="status">
        {summary(errors, warnings)}
      </p>
      <div className="k-problems-scroll">
        {ordered.length > 0 && (
          <ul className="k-problems-list" aria-label="Project problems">
            {ordered.map((p, i) => {
              const target = p.file ?? (p.path.length > 0 ? "project.json" : undefined);
              return (
                <Row
                  // biome-ignore lint/suspicious/noArrayIndexKey: problems have no id; the list is replaced whole
                  key={i}
                  severity={p.severity}
                  message={p.message}
                  where={place(p)}
                  onOpen={target !== undefined ? () => void openSource(target, p.line) : undefined}
                  attrs={{ "data-problem": p.code }}
                />
              );
            })}
          </ul>
        )}
        {[...byClip].map(([clipId, list]) => (
          <section key={clipId} className="k-problems-clip" data-clip-id={clipId}>
            <h3 className="k-problems-clip-title">Clip {clipId}</h3>
            <ul className="k-problems-list" aria-label={`Errors in clip ${clipId}`}>
              {list.map((c) => (
                <Row
                  key={`${c.component}:${c.kind}:${c.frame}:${c.message}`}
                  severity="error"
                  message={c.message}
                  where={`${c.component}, frame ${c.frame}`}
                  onOpen={() => void openClip(c)}
                  attrs={{ "data-clip-error": c.kind }}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

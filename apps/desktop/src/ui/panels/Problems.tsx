/**
 * The Problems panel: everything that is wrong with the open project, as a list. Project problems
 * (project.json, component builds, missing files) come first, then clips that failed to draw,
 * grouped under their clip id. A row with a place in a file is a button: it opens that file at
 * that line in the editor. Severity is a word and an icon shape as well as a colour.
 */
import "./problems.css";
import { useSyncExternalStore } from "react";
import { AlertIcon, CloseIcon } from "../look/icons.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import {
  listProblems,
  type ProblemEntry,
  problemCounts,
  subscribeProblems,
} from "../problems/registry.js";

const SEVERITY = { error: "Error", warning: "Warning" } as const;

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

/** Ungrouped rows first (errors before warnings, otherwise in source order), then groups in order of first appearance. */
function arrange(list: readonly ProblemEntry[]) {
  const ungrouped = list
    .filter((p) => p.group === undefined)
    .sort((a, b) => Number(b.severity === "error") - Number(a.severity === "error"));
  const groups = new Map<string, { title: string; rows: ProblemEntry[] }>();
  for (const p of list) {
    if (p.group === undefined) continue;
    const g = groups.get(p.group.id) ?? { title: p.group.title, rows: [] };
    g.rows.push(p);
    groups.set(p.group.id, g);
  }
  return { ungrouped, groups: [...groups] };
}

function rowFor(p: ProblemEntry, key: string) {
  return (
    <Row
      key={key}
      severity={p.severity}
      message={p.message}
      where={p.where ?? ""}
      onOpen={p.open}
      attrs={p.code !== undefined ? { "data-problem": p.code } : {}}
    />
  );
}

export function ProblemsPanel() {
  const list = useSyncExternalStore(subscribeProblems, listProblems);
  const { errors, warnings } = problemCounts();
  if (list.length === 0) {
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
  const { ungrouped, groups } = arrange(list);
  return (
    <div className="k-panel k-problems" data-panel-body="problems">
      <p className="k-problems-summary" role="status">
        {summary(errors, warnings)}
      </p>
      <div className="k-problems-scroll">
        {ungrouped.length > 0 && (
          <ul className="k-problems-list" aria-label="Project problems">
            {ungrouped.map((p, i) => rowFor(p, `${p.sourceId}:${i}`))}
          </ul>
        )}
        {groups.map(([id, g]) => (
          <section key={id} className="k-problems-clip" data-problem-group={id}>
            <h3 className="k-problems-clip-title">{g.title}</h3>
            <ul className="k-problems-list" aria-label={`Problems in ${g.title}`}>
              {g.rows.map((p, i) => rowFor(p, `${p.sourceId}:${i}`))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

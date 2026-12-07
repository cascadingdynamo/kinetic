/**
 * The Live Checks panel: everything that is wrong with the open project right now, as a list. Project checks
 * (project.json, component builds, missing files) come first, then clips that failed to draw,
 * grouped under their clip id. A row with a place in a file is a button: it opens that file at
 * that line in the editor. Severity is a badge (icon shape and colour); the word is for screen readers.
 */
import "./checks.css";
import { type ReactElement, useSyncExternalStore } from "react";
import { t, type UiText, userText } from "../../shared/strings/index.js";
import { type CheckEntry, checkCounts, listChecks, subscribeChecks } from "../checks/registry.js";
import { AlertIcon, ErrorIcon, InfoIcon } from "../look/icons.js";
import { Badge, type BadgeTone } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { RowButton } from "../look/kit/RowButton.js";
import { Tooltip } from "../look/kit/Tooltip.js";
import { VisuallyHidden } from "../look/kit/VisuallyHidden.js";

type Severity = CheckEntry["severity"];

const SEVERITY: Record<
  Severity,
  { word: () => UiText<"status">; tone: BadgeTone; icon: () => ReactElement }
> = {
  error: { word: () => t("checks.severity.error"), tone: "bad", icon: () => <ErrorIcon /> },
  warning: { word: () => t("checks.severity.warning"), tone: "warn", icon: () => <AlertIcon /> },
  suggestion: {
    word: () => t("checks.severity.suggestion"),
    tone: "dim",
    icon: () => <InfoIcon />,
  },
};

interface RowProps {
  severity: Severity;
  message: string;
  where: string;
  /** Present when the row can open a file. */
  onOpen?: (() => void) | undefined;
  attrs: Record<string, string>;
}

function Row({ severity, message, where, onOpen, attrs }: RowProps) {
  const sev = SEVERITY[severity];
  const label = sev.word();
  const body = (
    <>
      <span className="k-check-sev">
        <Tooltip title={label}>
          <Badge name={severity} tone={sev.tone} icon={sev.icon()} />
        </Tooltip>
      </span>
      <VisuallyHidden>{label}</VisuallyHidden>
      <span className="k-check-text">
        <span className="k-check-message">{message}</span>
        {where && <span className="k-check-where">{where}</span>}
      </span>
    </>
  );
  return (
    <li className="k-check" data-severity={severity} {...attrs}>
      {onOpen ? (
        <Tooltip title={t("checks.row.open")}>
          <RowButton
            className="k-check-row k-check-row--press"
            onClick={onOpen}
            label={
              where
                ? t("checks.row.nameWhere", {
                    severity: label,
                    message: userText(message),
                    where: userText(where),
                  })
                : t("checks.row.name", { severity: label, message: userText(message) })
            }
          >
            {body}
          </RowButton>
        </Tooltip>
      ) : (
        <div className="k-check-row">{body}</div>
      )}
    </li>
  );
}

/** The summary's words: one message per combination of the counts that aren't 0. */
function summary(errors: number, warnings: number, suggestions: number): UiText<"status"> {
  if (suggestions === 0) {
    if (errors > 0 && warnings > 0) return t("checks.summary.both", { errors, warnings });
    return errors > 0
      ? t("checks.summary.errors", { errors })
      : t("checks.summary.warnings", { warnings });
  }
  if (errors > 0 && warnings > 0) return t("checks.summary.all", { errors, warnings, suggestions });
  if (errors > 0) return t("checks.summary.errorsSuggestions", { errors, suggestions });
  if (warnings > 0) return t("checks.summary.warningsSuggestions", { warnings, suggestions });
  return t("checks.summary.suggestions", { suggestions });
}

const RANK: Record<Severity, number> = { error: 0, warning: 1, suggestion: 2 };

/** Ungrouped rows first (errors, then warnings, then suggestions, otherwise in source order),
    then groups in order of first appearance. */
function arrange(list: readonly CheckEntry[]) {
  const ungrouped = list
    .filter((p) => p.group === undefined)
    .sort((a, b) => RANK[a.severity] - RANK[b.severity]);
  const groups = new Map<string, { title: string; rows: CheckEntry[] }>();
  for (const p of list) {
    if (p.group === undefined) continue;
    const g = groups.get(p.group.id) ?? { title: p.group.title, rows: [] };
    g.rows.push(p);
    groups.set(p.group.id, g);
  }
  return { ungrouped, groups: [...groups] };
}

function rowFor(p: CheckEntry, key: string) {
  return (
    <Row
      key={key}
      severity={p.severity}
      message={p.message}
      where={p.where ?? ""}
      onOpen={p.open}
      attrs={p.code !== undefined ? { "data-check": p.code } : {}}
    />
  );
}

export function ChecksPanel() {
  const list = useSyncExternalStore(subscribeChecks, listChecks);
  const { errors, warnings, suggestions } = checkCounts();
  if (list.length === 0) {
    return (
      <div className="k-panel" data-panel-body="checks">
        <EmptyState tone="ok" title={t("checks.empty.title")} hint={t("checks.empty.hint")} />
      </div>
    );
  }
  const { ungrouped, groups } = arrange(list);
  return (
    <div className="k-panel k-checks" data-panel-body="checks">
      <div className="k-checks-summary">
        <BadgeGroup
          place="inline"
          announce={false}
          label={summary(errors, warnings, suggestions)}
          badges={[
            errors > 0 ? (
              <Badge key="error" name="error" tone="bad" icon={<ErrorIcon />} count={errors} />
            ) : null,
            warnings > 0 ? (
              <Badge
                key="warning"
                name="warning"
                tone="warn"
                icon={<AlertIcon />}
                count={warnings}
              />
            ) : null,
            suggestions > 0 ? (
              <Badge
                key="suggestion"
                name="suggestion"
                tone="dim"
                icon={<InfoIcon />}
                count={suggestions}
              />
            ) : null,
          ]}
        />
      </div>
      <div className="k-checks-scroll">
        {ungrouped.length > 0 && (
          <ul className="k-checks-list" aria-label={t("checks.list")}>
            {ungrouped.map((p, i) => rowFor(p, `${p.sourceId}:${i}`))}
          </ul>
        )}
        {groups.map(([id, g]) => (
          <section key={id} className="k-checks-clip" data-check-group={id}>
            <h3 className="k-checks-clip-title">{g.title}</h3>
            <ul
              className="k-checks-list"
              aria-label={t("checks.group", { group: userText(g.title) })}
            >
              {g.rows.map((p, i) => rowFor(p, `${p.sourceId}:${i}`))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/**
 * The Live Checks panel: everything that is wrong with the open project right now, as a list. Project checks
 * (project.json, component builds, missing files) come first, then clips that failed to draw,
 * grouped under their clip id. A row with a place in a file is a button: it opens that file at
 * that line in the editor. Severity is a badge (icon shape and colour); the word is for screen readers.
 *
 * The bar on top is always there: the counts (the registry's: muted checks left out, the filters
 * never followed) and the filter menu (`checks/filter.ts`, view state). A warning or suggestion
 * about one clip has a mute button at its end (`checks-mute.tsx`); a muted one is listed only
 * when the filter asks, dimmed, with its reason and an Unmute button. A new finding on a clip
 * being edited is counted but waits to be listed (`checks/grace.ts`). Rows reserve the button's
 * room whether they have one or not, so nothing moves when one comes or goes.
 */
import "./checks.css";
import { canMute } from "@kinetic/project";
import { type ReactElement, useState, useSyncExternalStore } from "react";
import { t, type UiText, userText } from "../../shared/strings/index.js";
import { ALL_CHECKS, type ChecksFilter, narrows, shownChecks, toggled } from "../checks/filter.js";
import { graceVersion, heldBack, subscribeGrace } from "../checks/grace.js";
import { type CheckEntry, checkCounts, listChecks, subscribeChecks } from "../checks/registry.js";
import { applyOp } from "../history.js";
import {
  AlertIcon,
  BellIcon,
  BellOffIcon,
  ErrorIcon,
  FilterIcon,
  InfoIcon,
} from "../look/icons.js";
import { Badge, type BadgeTone } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { IconButton } from "../look/kit/IconButton.js";
import { Menu, type MenuEntry } from "../look/kit/Menu.js";
import { RowButton } from "../look/kit/RowButton.js";
import { Tooltip } from "../look/kit/Tooltip.js";
import { VisuallyHidden } from "../look/kit/VisuallyHidden.js";
import { useStore } from "../store.js";
import { MuteCheckDialog } from "./checks-mute.js";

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

/** The row's accessible name: severity, message, place, and the reason when it is muted. */
function rowName(p: CheckEntry, severity: UiText<"status">): UiText<"aria"> {
  const message = userText(p.message);
  const name = p.where
    ? t("checks.row.nameWhere", { severity, message, where: userText(p.where) })
    : t("checks.row.name", { severity, message });
  return p.muted === undefined
    ? name
    : t("checks.row.mutedName", { name, reason: userText(p.muted) });
}

function Row({ p, onMute }: { p: CheckEntry; onMute: (p: CheckEntry) => void }) {
  const sev = SEVERITY[p.severity];
  const label = sev.word();
  const where = p.where ?? "";
  const body = (
    <>
      <span className="k-check-sev">
        <Tooltip title={label}>
          <Badge name={p.severity} tone={sev.tone} icon={sev.icon()} />
        </Tooltip>
      </span>
      <VisuallyHidden>{label}</VisuallyHidden>
      <span className="k-check-text">
        <span className="k-check-message">{p.message}</span>
        {where && <span className="k-check-where">{where}</span>}
        {p.muted !== undefined && (
          <span className="k-check-where">
            {t("checks.row.muted", { reason: userText(p.muted) })}
          </span>
        )}
      </span>
    </>
  );
  const attrs = {
    ...(p.code !== undefined ? { "data-check": p.code } : {}),
    ...(p.clip !== undefined ? { "data-check-clip": p.clip } : {}),
    ...(p.muted !== undefined ? { "data-muted": "" } : {}),
  };
  const muted = p.muted !== undefined;
  return (
    <li
      className={muted ? "k-check k-check--muted" : "k-check"}
      data-severity={p.severity}
      {...attrs}
    >
      {p.open ? (
        <Tooltip title={t("checks.row.open")}>
          <RowButton
            className="k-check-row k-check-row--press"
            onClick={p.open}
            label={rowName(p, label)}
          >
            {body}
          </RowButton>
        </Tooltip>
      ) : (
        <div className="k-check-row">{body}</div>
      )}
      {canMute(p) && (
        <span className="k-check-act">
          {muted ? (
            <IconButton
              size="row"
              icon={<BellIcon />}
              label={t("checks.row.unmute")}
              data-unmute
              onClick={() =>
                void applyOp(
                  { type: "unmuteCheck", payload: { check: p.code, clip: p.clip } },
                  "you",
                )
              }
            />
          ) : (
            <IconButton
              size="row"
              icon={<BellOffIcon />}
              label={t("checks.row.mute")}
              data-mute
              onClick={() => onMute(p)}
            />
          )}
        </span>
      )}
    </li>
  );
}

/** The summary's words: one message per combination of the counts that aren't 0. */
function summary(errors: number, warnings: number, suggestions: number): UiText<"status"> | "" {
  if (errors + warnings + suggestions === 0) return "";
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

/** The filter menu's items: each choice flips one filter (the menu closes, as every menu does). */
function filterItems(f: ChecksFilter, set: (patch: Partial<ChecksFilter>) => void): MenuEntry[] {
  const severity = (v: Severity, label: UiText<"menu">) => ({
    label,
    toggle: true,
    checked: f.severities.includes(v),
    onSelect: () => set({ severities: toggled(f.severities, v, ALL_CHECKS.severities) }),
  });
  const kind = (v: ChecksFilter["kinds"][number], label: UiText<"menu">) => ({
    label,
    toggle: true,
    checked: f.kinds.includes(v),
    onSelect: () => set({ kinds: toggled(f.kinds, v, ALL_CHECKS.kinds) }),
  });
  return [
    {
      group: t("checks.filter.severity"),
      items: [
        severity("error", t("checks.filter.errors")),
        severity("warning", t("checks.filter.warnings")),
        severity("suggestion", t("checks.filter.suggestions")),
      ],
    },
    {
      group: t("checks.filter.kind"),
      items: [
        kind("project", t("checks.filter.project")),
        kind("code", t("checks.filter.code")),
        kind("design", t("checks.filter.design")),
      ],
    },
    { separator: true },
    {
      label: t("checks.filter.selectedOnly"),
      toggle: true,
      checked: f.selectedOnly,
      onSelect: () => set({ selectedOnly: !f.selectedOnly }),
    },
    {
      label: t("checks.filter.muted"),
      toggle: true,
      checked: f.muted,
      onSelect: () => set({ muted: !f.muted }),
    },
  ];
}

function FilterButton() {
  const filter = useStore((s) => s.checksFilter);
  const [at, setAt] = useState<{ x: number; y: number; opener: HTMLElement } | null>(null);
  const label = t("checks.filter.button");
  return (
    <>
      <IconButton
        size="sm"
        icon={<FilterIcon />}
        label={label}
        on={narrows(filter)}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        data-checks-filter
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.right, y: r.bottom + 4, opener: e.currentTarget });
        }}
      />
      {at && (
        <Menu
          at={{ x: at.x, y: at.y }}
          align="end"
          fixedSide
          label={label}
          opener={at.opener}
          items={filterItems(filter, useStore.getState().setChecksFilter)}
          onClose={() => setAt(null)}
        />
      )}
    </>
  );
}

export function ChecksPanel() {
  const list = useSyncExternalStore(subscribeChecks, listChecks);
  useSyncExternalStore(subscribeGrace, graceVersion);
  const filter = useStore((s) => s.checksFilter);
  const selected = useStore((s) => s.selection.clips);
  const [muting, setMuting] = useState<CheckEntry | null>(null);
  const { errors, warnings, suggestions } = checkCounts();
  const shown = shownChecks(list, filter, selected, heldBack);
  // what the filters list, held back or not: an edit in progress never brings up an empty state
  const listed = shown.length > 0 || shownChecks(list, filter, selected, () => false).length > 0;
  const pass = errors + warnings + suggestions === 0;
  const { ungrouped, groups } = arrange(shown);
  // a row's place in the whole list: a filter that hides rows above it doesn't hand its React
  // state (the keyboard focus on its button) to another row
  const keyOf = (p: CheckEntry) => `${p.sourceId}:${list.indexOf(p)}`;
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
        <span className="k-checks-tools">
          <FilterButton />
        </span>
      </div>
      {!listed ? (
        pass ? (
          <EmptyState tone="ok" title={t("checks.empty.title")} hint={t("checks.empty.hint")} />
        ) : (
          <EmptyState title={t("checks.filter.empty.title")} hint={t("checks.filter.empty.hint")} />
        )
      ) : (
        <div className="k-checks-scroll">
          {ungrouped.length > 0 && (
            <ul className="k-checks-list" aria-label={t("checks.list")}>
              {ungrouped.map((p) => (
                <Row key={keyOf(p)} p={p} onMute={setMuting} />
              ))}
            </ul>
          )}
          {groups.map(([id, g]) => (
            <section key={id} className="k-checks-clip" data-check-group={id}>
              <h3 className="k-checks-clip-title">{g.title}</h3>
              <ul
                className="k-checks-list"
                aria-label={t("checks.group", { group: userText(g.title) })}
              >
                {g.rows.map((p) => (
                  <Row key={keyOf(p)} p={p} onMute={setMuting} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <MuteCheckDialog entry={muting} onClose={() => setMuting(null)} />
    </div>
  );
}

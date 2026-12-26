/**
 * The Live Checks panel: everything that is wrong with the open project right now, as a list. Project checks
 * (project.json, component builds, missing files) come first, then clips that failed to draw,
 * grouped under their clip id. A row with a place in a file is a button: it opens that file at
 * that line in the editor. Severity is a badge (icon shape and colour); the word is for screen readers.
 *
 * The bar on top is always there: the counts (the registry's: muted checks left out, the filters
 * never followed, but suggestions counted only while they are listed) and the filter menu
 * (`checks/filter.ts`, view state). While a filter hides errors, warnings or a kind of check
 * the funnel is tinted and its description says so; each filter change says how many rows are
 * listed now (a polite live region). A warning or suggestion about one clip, or a suggestion about
 * a component file, has a mute button at its end (`checks-mute.tsx`); a muted one, and a muted
 * entry no check reports now (idle: a crossed-out bell, no severity), is listed only when the
 * filter asks, dimmed, with its reason and an Unmute button. Buttons name the check by its
 * source's title, never its code. A new finding on a clip being edited is counted but waits to be
 * listed (`checks/grace.ts`). A missing file's row has Find File… there. Rows reserve the button's
 * room whether they have one or not, so nothing moves when one comes or goes. When a row leaves
 * after its Mute, Unmute or Find, the keyboard goes to the row now in its place (else the filter
 * button), never to the page; but only while the focus is still the panel's (`checks/refocus.ts`),
 * never from where the user went meanwhile.
 */
import "./panel.css";
import "./checks.css";
import { MUTED_CLIP_GONE, type MuteTarget } from "@kinetic/project";
import {
  type ReactElement,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { componentName } from "../../shared/clip-name.js";
import { t, type UiText, userText } from "../../shared/strings/index.js";
import { ALL_CHECKS, type ChecksFilter, narrows, shownChecks, toggled } from "../checks/filter.js";
import { graceVersion, heldBack, subscribeGrace } from "../checks/grace.js";
import { type MissingFile, missingFileOf } from "../checks/missing-file.js";
import { focusStillHere } from "../checks/refocus.js";
import { type CheckEntry, checkCounts, listChecks, subscribeChecks } from "../checks/registry.js";
import { applyBatch } from "../history.js";
import { findFile } from "../import-files.js";
import {
  AlertIcon,
  BellIcon,
  BellOffIcon,
  ErrorIcon,
  FilterIcon,
  InfoIcon,
  RestartIcon,
  SearchIcon,
} from "../look/icons.js";
import { Badge, type BadgeTone } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { hostDocument } from "../look/kit/host-window.js";
import { IconButton } from "../look/kit/IconButton.js";
import { Menu, type MenuEntry } from "../look/kit/Menu.js";
import { RowButton } from "../look/kit/RowButton.js";
import { Tooltip } from "../look/kit/Tooltip.js";
import { Announce, VisuallyHidden } from "../look/kit/VisuallyHidden.js";
import { pageComponents } from "../page-components.js";
import { type ProjectState, type StoreState, useStore } from "../store.js";
import { MuteCheckDialog } from "./checks-mute.js";
import { retryDisabled } from "./preview/commands.js";
import { canRetryPreview, usePreviewUi } from "./preview/playback.js";
import { samePicture } from "./preview/same-picture.js";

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

/** The mute button's words, which the dialog's title repeats without the ellipsis: the check's
    name (only a named check has Mute) and its clip or file. */
export function muteWords(m: MuteTarget, title: string) {
  const check = userText(title);
  return "clip" in m
    ? t("checks.row.muteClip", { check, clip: userText(m.clip) })
    : t("checks.row.muteFile", { check, file: userText(m.file) });
}

/** The Unmute button's words: the check's name and its clip or file ("Check" for a check no
    source names), or every entry of a clip that is missing. */
export function unmuteWords(p: CheckEntry): UiText<"aria"> {
  const m = p.unmute?.[0];
  if (p.code === MUTED_CLIP_GONE || !m)
    return t("checks.row.unmuteMissing", { clip: userText(p.clip ?? "") });
  if (p.title === undefined)
    return "clip" in m
      ? t("checks.row.unmuteUntitledClip", { clip: userText(m.clip) })
      : t("checks.row.unmuteUntitledFile", { file: userText(m.file) });
  const check = userText(p.title);
  return "clip" in m
    ? t("checks.row.unmuteClip", { check, clip: userText(m.clip) })
    : t("checks.row.unmuteFile", { check, file: userText(m.file) });
}

/** An idle muted entry's badge: muted, not a severity (none reported one). */
const IDLE = {
  word: () => t("checks.row.idle"),
  tone: "dim" as BadgeTone,
  icon: () => <BellOffIcon />,
};

/** Takes out the entries Unmute names: one entry, or every entry of a clip that is missing. */
export const unmuteCalls = (targets: readonly MuteTarget[]) =>
  targets.map((payload) => ({ type: "unmuteCheck", payload }));

/** An extension can place its own check in the same group. */
const disabledClip = (p: CheckEntry) =>
  p.sourceId === "checks.clips" && (p.code === "timed-out" || p.code === "crashed")
    ? p.clip
    : undefined;

function Row({
  p,
  rowKey,
  onMute,
  onUnmute,
  retrying,
  onRetry,
  onFind,
}: {
  p: CheckEntry;
  rowKey: string;
  onMute: (p: CheckEntry) => void;
  onUnmute: (p: CheckEntry) => void;
  retrying: boolean;
  onRetry: (clip: string) => void;
  onFind: (file: MissingFile) => void;
}) {
  const clip = disabledClip(p);
  const missing = missingFileOf(p);
  const crashed = useStore((s) =>
    p.code === "crashed" && clip !== undefined
      ? s.clipErrors.find((e) => e.kind === "crashed" && e.clipId === clip)?.component
      : undefined,
  );
  const sev = p.idle ? IDLE : SEVERITY[p.severity];
  const label = sev.word();
  const where = p.where ?? "";
  const body = (
    <>
      <span className="k-check-sev">
        <Tooltip title={label}>
          <Badge name={p.idle ? "muted" : p.severity} tone={sev.tone} icon={sev.icon()} />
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
      data-severity={p.idle ? undefined : p.severity}
      data-row-key={rowKey}
      data-focus-scope={rowKey}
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
      {clip !== undefined && (retrying || canRetryPreview(clip)) && (
        <span className="k-check-act">
          <IconButton
            size="row"
            icon={<RestartIcon />}
            label={
              crashed === undefined
                ? t("checks.row.retry", { clip: userText(clip) })
                : t("checks.row.retryComponent", {
                    component: componentName(crashed, pageComponents()),
                  })
            }
            {...(retrying ? { disabledReason: t("checks.row.retrying") } : {})}
            data-retry
            onClick={() => onRetry(clip)}
          />
        </span>
      )}
      {missing && (
        <span className="k-check-act">
          <IconButton
            size="row"
            icon={<SearchIcon />}
            label={t("checks.row.find", { file: userText(missing.name) })}
            data-find
            onClick={() => onFind(missing)}
          />
        </span>
      )}
      {(p.unmute !== undefined || p.mute !== undefined) && (
        <span className="k-check-act">
          {p.unmute !== undefined ? (
            <IconButton
              size="row"
              icon={<BellIcon />}
              label={unmuteWords(p)}
              data-unmute
              onClick={() => onUnmute(p)}
            />
          ) : p.mute !== undefined && p.title !== undefined ? (
            <IconButton
              size="row"
              icon={<BellOffIcon />}
              label={muteWords(p.mute, p.title)}
              data-mute
              onClick={() => onMute(p)}
            />
          ) : null}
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
const rank = (p: CheckEntry) => (p.idle ? 3 : RANK[p.severity]);

/** Ungrouped rows first (errors, then warnings, then suggestions, then idle muted entries,
    otherwise in source order), then groups in order of first appearance. */
function arrange(list: readonly CheckEntry[]) {
  const ungrouped = list.filter((p) => p.group === undefined).sort((a, b) => rank(a) - rank(b));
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
  const narrowed = narrows(filter);
  const describedBy = useId();
  return (
    <>
      {narrowed && (
        <VisuallyHidden id={describedBy} describes>
          {t("checks.filter.narrowed")}
        </VisuallyHidden>
      )}
      <IconButton
        size="sm"
        icon={<FilterIcon />}
        label={label}
        on={narrowed}
        aria-describedby={narrowed ? describedBy : undefined}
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

/**
 * Each row's key: what it is (its source, check, clip or file, and message), not its place, so a
 * row added or removed above it, or a filter, never hands its React state (the keyboard focus on
 * its button) to another row. Rows that are the same in all of that are told apart by their turn.
 */
function rowKeys(list: readonly CheckEntry[]): Map<CheckEntry, string> {
  const seen = new Map<string, number>();
  const out = new Map<CheckEntry, string>();
  for (const p of list) {
    // A timeout's words change on the next frame. Its retry button must keep focus.
    const id = JSON.stringify([
      p.sourceId,
      p.code,
      p.clip,
      p.file,
      disabledClip(p) === undefined ? p.message : null,
    ]);
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    out.set(p, n === 0 ? id : JSON.stringify([id, n]));
  }
  return out;
}

function rowAt(panel: HTMLElement, at: number, leaving?: string) {
  const rows = Array.from(panel.querySelectorAll<HTMLElement>("li[data-row-key]")).filter(
    (row) => row.dataset.rowKey !== leaving,
  );
  return rows[Math.min(at, rows.length - 1)];
}

/**
 * After Mute, Unmute, Find or Retry takes a row out of the list, the keyboard goes to the row now
 * at its place (its button, else the row), the one above when it was last, else the filter button;
 * only while the focus is still the panel's or the page's (`focusStillHere`).
 */
export function useRefocus(
  root: RefObject<HTMLDivElement | null>,
  keys: readonly string[],
  retrying: ReadonlySet<string> | null,
) {
  // A save can clear the worker rows between the edit's reply and React's next layout.
  // Make the request visible to the store subscription as soon as the edit succeeds.
  const request = useRef<
    | { key: string; at: number; load: ProjectState["load"]; retry?: string }
    | { key: string; button: HTMLElement }
    | { key: string | undefined; cleared: StoreState["workerProblems"]; leaving?: string }
    | null
  >(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const workers = useStore((s) => s.workerProblems);
  useLayoutEffect(
    () =>
      useStore.subscribe(({ project, opens, workerProblems }, before) => {
        const pending = request.current;
        if (!pending || project?.load === before.project?.load || "retry" in pending) return;
        request.current = null; // one reload only, never carry the request into another edit
        if ("cleared" in pending || before.opens !== opens || !samePicture(before.project, project))
          return;
        if ("button" in pending) {
          if (hostDocument(pending.button).activeElement === pending.button)
            request.current = { key: pending.key, cleared: workerProblems };
        } else {
          const el = root.current;
          if (!el || !focusStillHere(el, hostDocument(el).activeElement)) return;
          // Remember the actual neighbour before React removes the worker's findings.
          const key = rowAt(el, pending.at, pending.key)?.dataset.rowKey;
          request.current = { key, cleared: workerProblems, leaving: pending.key };
        }
      }),
    [root],
  );
  useLayoutEffect(() => {
    const el = root.current;
    const pending = request.current;
    if (!el || !pending || "button" in pending) return;
    const active = hostDocument(el).activeElement;
    let at: number;
    if ("at" in pending) {
      const left = pending;
      // A source may remove the row after the operation resolves. Wait only for this edit.
      const load = useStore.getState().project?.load;
      const current =
        left.load === load ||
        (left.retry !== undefined &&
          load?.previewId !== undefined &&
          left.load.previewId === load.previewId &&
          left.load.project === load.project);
      if (
        current &&
        keys.includes(left.key) &&
        (left.retry === undefined || retrying?.has(left.retry))
      )
        return;
      request.current = null;
      // A second timeout leaves the button in place. Also respect focus moved during the draw.
      if (left.retry !== undefined && el.contains(active)) return;
      if (!current || !focusStillHere(el, active)) return;
      at = left.at;
    } else {
      if (pending.leaving !== undefined && keys.includes(pending.leaving)) return;
      // Even a move to the panel's own filter during the gap was deliberate.
      if (!focusStillHere(el, active) || el.contains(active)) {
        request.current = null;
        return;
      }
      if (pending.key !== undefined && workers === pending.cleared && !keys.includes(pending.key))
        return;
      request.current = null;
      at = pending.key === undefined ? 0 : keys.indexOf(pending.key);
      if (at < 0) return;
    }
    const row = rowAt(el, at);
    const to =
      row?.querySelector<HTMLElement>("[data-mute], [data-unmute], [data-retry], [data-find]") ??
      row?.querySelector<HTMLElement>("button") ??
      el.querySelector<HTMLElement>("[data-checks-filter]");
    to?.focus();
    if ("at" in pending && row?.dataset.rowKey && to && row.contains(to)) {
      request.current = { key: row.dataset.rowKey, button: to };
    }
  });
  /** Use the row's current place, or its place when Mute opened if it already left. */
  const refocus = (key: string, change: Promise<boolean>, openedAt = 0) => {
    const at = keys.indexOf(key);
    void change.then((ok) => {
      const load = useStore.getState().project?.load;
      if (!ok || !load) return;
      request.current = { key, at: at < 0 ? openedAt : at, load };
      refresh();
    });
  };
  const afterRetry = (key: string, clip: string) => {
    const load = useStore.getState().project?.load;
    if (!load) return;
    request.current = { key, at: keys.indexOf(key), load, retry: clip };
    refresh();
  };
  return { refocus, afterRetry };
}

export function ChecksPanel() {
  // each opened project gets fresh rows: an extension's check can have the same key in both
  return <ChecksBody key={useStore((s) => s.opens)} />;
}

function ChecksBody() {
  const list = useSyncExternalStore(subscribeChecks, listChecks);
  useSyncExternalStore(subscribeGrace, graceVersion);
  const filter = useStore((s) => s.checksFilter);
  const selected = useStore((s) => s.selection.clips);
  const [muting, setMuting] = useState<{ entry: CheckEntry; key: string; at: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const counts = checkCounts();
  const { errors, warnings } = counts;
  // advice is counted only where it is listed: on its own it says nothing is wrong
  const suggestions = filter.severities.includes("suggestion") ? counts.suggestions : 0;
  const shown = shownChecks(list, filter, selected, heldBack);
  // what the filters list, held back or not: an edit in progress never brings up an empty state
  const listed = shown.length > 0 || shownChecks(list, filter, selected, () => false).length > 0;
  const pass = errors + warnings + suggestions === 0;
  const { ungrouped, groups } = arrange(shown);
  const keys = rowKeys(list);
  const keyOf = (p: CheckEntry) => keys.get(p) ?? "";
  // the keys in the order the rows are on screen
  const onScreen = [...ungrouped, ...groups.flatMap(([, g]) => g.rows)].map(keyOf);
  const { retrying } = usePreviewUi();
  const { refocus, afterRetry } = useRefocus(root, onScreen, retrying);
  // A source refresh replaces every entry object, even for a row that stays on screen.
  // Capture its stable key now, while the entry still belongs to this list.
  const mute = (entry: CheckEntry) => {
    const key = keyOf(entry);
    setMuting({ entry, key, at: onScreen.indexOf(key) });
  };
  const unmute = (p: CheckEntry) =>
    refocus(keyOf(p), applyBatch(unmuteCalls(p.unmute ?? []), { by: "you" }));
  // each filter change says how many rows are listed now (never a count that churns on its own)
  const [said, setSaid] = useState({ n: 0, text: "" });
  const lastFilter = useRef(filter);
  useEffect(() => {
    if (lastFilter.current === filter) return;
    lastFilter.current = filter;
    setSaid((s) => ({ n: s.n + 1, text: t("checks.filter.listed", { count: shown.length }) }));
  }, [filter, shown.length]);
  const row = (p: CheckEntry) => (
    <Row
      key={keyOf(p)}
      p={p}
      rowKey={keyOf(p)}
      onMute={mute}
      onUnmute={unmute}
      retrying={p.clip !== undefined && retrying?.has(p.clip) === true}
      onRetry={(clip) => {
        if (retryDisabled(clip)) afterRetry(keyOf(p), clip);
      }}
      onFind={(file) => refocus(keyOf(p), findFile(file))}
    />
  );
  return (
    <div className="k-panel k-checks" data-panel-body="checks" ref={root}>
      <Announce nth={said.n}>{said.text}</Announce>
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
              {ungrouped.map(row)}
            </ul>
          )}
          {groups.map(([id, g]) => (
            <section key={id} className="k-checks-clip" data-check-group={id}>
              <h3 className="k-checks-clip-title">{g.title}</h3>
              <ul
                className="k-checks-list"
                aria-label={t("checks.group", { group: userText(g.title) })}
              >
                {g.rows.map(row)}
              </ul>
            </section>
          ))}
        </div>
      )}
      <MuteCheckDialog
        entry={muting?.entry ?? null}
        onClose={() => setMuting(null)}
        onMuted={(change) => muting && refocus(muting.key, change, muting.at)}
      />
    </div>
  );
}

import { useEffect, useId, useState } from "react";
import type { DraftChoice, DraftReview, DraftSummary } from "../../shared/bridge.js";
import { t, userText } from "../../shared/strings/index.js";
import { registerOverlay } from "../commands/overlay-registry.js";
import { setOverlay } from "../commands/overlays.js";
import { applyBatchResult } from "../history.js";
import { entryName, namesBefore } from "../history-names.js";
import { AgentIcon, AlertIcon, ErrorIcon, HistoryIcon } from "../look/icons.js";
import { Badge, BadgeSlot } from "../look/kit/Badge.js";
import { Button } from "../look/kit/Button.js";
import { Checkbox } from "../look/kit/Checkbox.js";
import { confirm } from "../look/kit/confirm.js";
import { Dialog } from "../look/kit/Dialog.js";
import { DialogFoot } from "../look/kit/DialogFoot.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { Notice } from "../look/kit/Notice.js";
import { SectionList, sectionTabId } from "../look/kit/SectionList.js";
import { SegmentedControl } from "../look/kit/SegmentedControl.js";
import { Tooltip } from "../look/kit/Tooltip.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { appendOutput } from "../output/log.js";
import { useStore } from "../store.js";
import { MAIN_WINDOW } from "../window-scope.js";
import { acceptable, choose, countsOf, failedReview, rowsOf } from "./review-model.js";
import "./drafts.css";

declare module "../commands/overlay-registry.js" {
  interface OverlayIds {
    draftReview: true;
  }
}

export function registerDraftReviewOverlay(): () => void {
  return registerOverlay({
    id: "draftReview",
    component: ({ open }) => (open ? <DraftReviewDialog /> : null),
  });
}

type Pending = Extract<DraftSummary, { revision: string }>;
const keyOf = (d: Pending) => `${d.agent}/${d.id}`;
const shown = (v: unknown) => userText(typeof v === "string" ? v : (JSON.stringify(v) ?? ""));

function explain(code: string) {
  if (code === "draft.reviewChanged" || code === "draft.changed" || code === "draft.missing")
    return t("drafts.error.changed");
  if (code === "agentAccess.blocked") return t("drafts.error.blocked");
  if (code === "project.unsaved") return t("drafts.error.unsaved");
  return t("drafts.error.other");
}

const close = () => setOverlay(null, { in: MAIN_WINDOW });

function DraftReviewDialog() {
  const doc = useStore((s) => s.project?.load.project);
  const [drafts, setDrafts] = useState<DraftSummary[] | null>(null);
  const [listed, relist] = useState(0);
  const [picked, pick] = useState("");
  const [choices, setChoices] = useState<DraftChoice[]>([]);
  const [review, setReview] = useState<DraftReview | null>(null);
  // the choices `review` was made for: a later choice waits for its own review before Accept
  const [reviewedFor, setReviewedFor] = useState<DraftChoice[] | null>(null);
  // each change's status with no choices made: tells a change a choice blocked (rowsOf)
  const [baseline, setBaseline] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const panel = useId();

  // biome-ignore lint/correctness/useExhaustiveDependencies: `listed` asks for a fresh list.
  useEffect(() => {
    let current = true;
    void window.kinetic.project.drafts().then(
      (list) => current && setDrafts(list),
      () => current && setDrafts([]),
    );
    return () => {
      current = false;
    };
  }, [listed]);
  const rowOf = (d: DraftSummary) => ("revision" in d ? keyOf(d) : `problem/${d.file}`);
  const chosen = (drafts ?? []).find((d) => rowOf(d) === picked) ?? drafts?.[0];
  const draft = chosen && "revision" in chosen ? chosen : undefined;
  // a draft Kinetic can't read: it can't be reviewed, only discarded by its file
  const broken = chosen && "problem" in chosen ? chosen : undefined;
  // reviewed again on the project as it is now, whenever it or a choice changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version, choice or project document needs a fresh review.
  useEffect(() => {
    if (!draft) return setReview(null);
    let current = true;
    // a refused or failed review says why and never leaves Accept waiting (failedReview)
    const failed = (code: string) => {
      setError(code);
      const next = failedReview(code, reviewedFor);
      if (next === "relist") restart();
      else if (next !== reviewedFor) setChoices(next);
    };
    void window.kinetic.project.reviewDraft(draft.agent, draft.id, draft.revision, choices).then(
      (r) => {
        if (!current) return;
        if ("refusal" in r) failed(r.refusal.code);
        else {
          setError("");
          setReview(r);
          setReviewedFor(choices);
          if (choices.every((c) => c == null)) setBaseline(r.steps.map((s) => s.change.status));
        }
      },
      () => current && failed("tool.failed"),
    );
    return () => {
      current = false;
    };
  }, [draft?.agent, draft?.id, draft?.revision, choices, doc]);

  const rows = review ? rowsOf(review, baseline ?? undefined) : [];
  const counts = countsOf(rows);
  const by = draft ? (`agent:${draft.agent}` as const) : "you";
  const nameOf = (index: number) => {
    const call = review?.steps[index]?.call;
    return call
      ? entryName({ by, calls: [call], before: namesBefore(doc, [call], []) })
      : t("history.op.other");
  };
  const needing = rows.find((r) => r.needs !== undefined);
  const nothingWhy =
    needing?.needs !== undefined
      ? t("drafts.nothing.needs", { name: nameOf(needing.index), needed: nameOf(needing.needs) })
      : t("drafts.nothing");
  const restart = (next?: string) => {
    setChoices([]);
    setReview(null);
    setBaseline(null);
    if (next !== undefined) pick(next);
    relist((n) => n + 1);
  };

  async function accept() {
    if (!draft || !acceptable(review, reviewedFor, choices) || busy) return;
    if (
      counts.dropped > 0 &&
      !(await confirm({
        title: t("drafts.dropped.title", {
          kept: counts.kept,
          total: counts.kept + counts.dropped,
        }),
        body: t("drafts.dropped.body"),
        action: t("drafts.accept"),
      }))
    )
      return;
    setBusy(true);
    setError("");
    try {
      const r = await applyBatchResult(review.calls, {
        by: `agent:${draft.agent}`,
        label: "drafts.history",
        ids: review.ids,
        draft: {
          agent: draft.agent,
          id: draft.id,
          revision: review.revision,
          project: review.project,
          choices: review.steps.map((_, i) => choices[i] ?? null),
          ...(review.interrupted ? { interrupted: true as const } : {}),
        },
      });
      if (!r.ok) {
        setError(r.refusal.code);
        appendOutput({ level: "error", source: "Project", text: r.refusal.message });
      }
      restart();
    } finally {
      setBusy(false);
    }
  }
  async function discard() {
    if ((!draft && !broken) || busy) return;
    if (
      !(await confirm({
        title: draft
          ? t("drafts.discard.title", { agent: userText(draft.agent) })
          : t("drafts.discardUnreadable.title"),
        body: t("drafts.discard.body"),
        action: t("drafts.discard"),
        variant: "danger",
      }))
    )
      return;
    setBusy(true);
    setError("");
    try {
      const r = draft
        ? await window.kinetic.project.discardDraft(draft.agent, draft.id, draft.revision)
        : await window.kinetic.project.discardUnreadableDraft(broken?.file ?? "");
      if ("refusal" in r) {
        setError(r.refusal.code);
        appendOutput({ level: "error", source: "Project", text: r.refusal.message });
      }
      restart();
    } finally {
      setBusy(false);
    }
  }
  const dismiss = () => {
    if (!busy) close();
  };
  const items = (drafts ?? []).map((d) =>
    "revision" in d
      ? {
          value: rowOf(d),
          title: userText(d.agent),
          badge:
            d === draft && review
              ? {
                  icon: <AgentIcon size="sm" />,
                  count: review.steps.length,
                  words: t("drafts.count", { count: review.steps.length }),
                }
              : null,
        }
      : { value: rowOf(d), title: t("drafts.unreadable"), badge: null },
  );
  return (
    <Dialog
      open
      wide
      title={t("drafts.title")}
      onClose={dismiss}
      busy={busy}
      closeDisabled={busy}
      footer={
        <DialogFoot
          said={
            error ? (
              <Notice
                tone="bad"
                live={false}
                icon={<ErrorIcon />}
                text={{ what: explain(error) }}
                truncate
                cutTip
                as="span"
                data-draft-error={error}
              />
            ) : (
              review &&
              review.calls.length === 0 &&
              rows.some((r) => r.kind !== "unchanged") && (
                // why Accept is off: what can't go in, and what it needs
                <Notice
                  tone="warn"
                  live={false}
                  icon={<AlertIcon />}
                  text={nothingWhy}
                  truncate
                  cutTip
                  as="span"
                  data-draft-nothing=""
                />
              )
            )
          }
        >
          <Button onClick={dismiss} disabled={busy}>
            {t("drafts.close")}
          </Button>
          <Button
            variant="danger"
            disabled={(!draft && !broken) || busy}
            data-draft-discard
            onClick={() => void discard()}
          >
            {t("drafts.discard")}
          </Button>
          <Button
            variant="primary"
            disabled={!acceptable(review, reviewedFor, choices) || busy}
            data-draft-accept
            onClick={() => void accept()}
          >
            {t("drafts.accept")}
          </Button>
        </DialogFoot>
      }
    >
      <div data-drafts="" className="k-drafts" inert={busy}>
        <div className="k-drafts-pick">
          {chosen && (
            <SectionList
              label={t("drafts.list")}
              items={items}
              value={rowOf(chosen)}
              panel={panel}
              onChange={(v) => {
                setError("");
                restart(v);
              }}
            />
          )}
        </div>
        <div
          className="k-drafts-changes"
          id={panel}
          role="tabpanel"
          aria-labelledby={chosen ? sectionTabId(panel, rowOf(chosen)) : undefined}
          aria-busy={!drafts || (!!draft && !review)}
        >
          <div className="k-drafts-head">
            <BadgeSlot size="icon">
              {review?.interrupted && (
                <Tooltip
                  title={
                    review.applied
                      ? t("drafts.applied")
                      : review.maybeApplied
                        ? t("drafts.maybeApplied")
                        : t("drafts.interrupted")
                  }
                >
                  <span
                    data-draft-interrupted={
                      review.applied ? "applied" : review.maybeApplied ? "maybeApplied" : ""
                    }
                  >
                    <Badge tone="warn" icon={<HistoryIcon />} name="draft-interrupted" />
                  </span>
                </Tooltip>
              )}
            </BadgeSlot>
            <BadgeSlot>
              {counts.both > 0 && (
                <Tooltip title={t("drafts.conflicts", { count: counts.both })}>
                  <span>
                    <Badge
                      tone="warn"
                      icon={<AlertIcon />}
                      count={counts.both}
                      name="draft-conflicts"
                    />
                  </span>
                </Tooltip>
              )}
            </BadgeSlot>
          </div>
          {review ? (
            <ul className="k-drafts-list" aria-label={t("drafts.changes")}>
              {rows.map((row) => {
                const name = nameOf(row.index);
                return (
                  <li key={row.index} className="k-drafts-row" data-draft-row={row.kind}>
                    {row.kind === "both" ? (
                      <>
                        <Tooltip title={userText(name)}>
                          <span className="k-drafts-name">{name}</span>
                        </Tooltip>
                        <Tooltip
                          title={t("drafts.values", {
                            current: shown(row.current),
                            proposed: shown(row.proposed),
                          })}
                        >
                          <span>
                            <SegmentedControl
                              label={t("drafts.which", { name })}
                              options={[
                                { value: "yours", title: t("drafts.yours") },
                                { value: "agents", title: t("drafts.agents") },
                              ]}
                              value={row.on ? "agents" : "yours"}
                              onChange={(v) =>
                                setChoices(choose(review, choices, row.index, v === "agents"))
                              }
                            />
                          </span>
                        </Tooltip>
                      </>
                    ) : (
                      <Checkbox
                        label={userText(name)}
                        checked={row.on}
                        disabled={row.kind !== "take"}
                        {...(row.kind === "blocked"
                          ? {
                              title:
                                row.needs !== undefined
                                  ? t("drafts.needs", { name: nameOf(row.needs) })
                                  : t("drafts.blocked", { reason: userText(row.reason ?? "") }),
                            }
                          : row.kind === "unchanged"
                            ? { title: t("drafts.unchanged") }
                            : {})}
                        onChange={(on) => setChoices(choose(review, choices, row.index, on))}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div data-draft-empty="">
              <EmptyState
                title={
                  broken
                    ? t("drafts.unreadable.empty")
                    : !drafts || draft
                      ? t("drafts.loading")
                      : t("drafts.empty")
                }
                icon={broken ? <ErrorIcon /> : <HistoryIcon />}
              />
            </div>
          )}
        </div>
      </div>
      <Announce urgent>{error ? explain(error) : ""}</Announce>
    </Dialog>
  );
}

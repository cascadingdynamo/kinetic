import { zoneText } from "@kinetic/project";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { listText, t, userText } from "../../shared/strings/index.js";
import { registerOverlay } from "../commands/overlay-registry.js";
import { setOverlay } from "../commands/overlays.js";
import { applyBatchResult, historyEra } from "../history.js";
import { AgentIcon, AlertIcon, ErrorIcon, HistoryIcon, PlusIcon } from "../look/icons.js";
import { Badge, BadgeSlot } from "../look/kit/Badge.js";
import { Button } from "../look/kit/Button.js";
import { Checkbox } from "../look/kit/Checkbox.js";
import { type ConfirmOptions, confirm } from "../look/kit/confirm.js";
import { Dialog } from "../look/kit/Dialog.js";
import { DialogFoot } from "../look/kit/DialogFoot.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { focusModality, type Modality, noteFocus } from "../look/kit/focus-modality.js";
import { IconButton } from "../look/kit/IconButton.js";
import { Notice, type NoticeError } from "../look/kit/Notice.js";
import { SectionList, sectionTabId } from "../look/kit/SectionList.js";
import { SegmentedControl } from "../look/kit/SegmentedControl.js";
import { Tooltip } from "../look/kit/Tooltip.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { appendOutput } from "../output/log.js";
import { pageComponents, subscribePageComponents } from "../page-components.js";
import { pageNames } from "../page-names.js";
import { useTimeFormat } from "../settings/time-format.js";
import { useStore } from "../store.js";
import { MAIN_WINDOW } from "../window-scope.js";
import { changeName } from "./change-names.js";
import { missingFor, reasonFor } from "./change-reasons.js";
import { DraftPicture } from "./DraftPicture.js";
import { countsOf, draftTimes, namedCalls, rowsOf, withoutAdded } from "./review-model.js";
import { acceptable, chosenOf, draftSession, rowOf } from "./review-session.js";
import "./drafts.css";

declare module "../commands/overlay-registry.js" {
  interface OverlayIds {
    draftReview: true;
  }
}

export function registerDraftReviewOverlay(): () => void {
  return registerOverlay({
    id: "draftReview",
    component: DraftReview,
    noShortcuts: true,
  });
}

/** One session per opening and project: closing it, or another project, drops the choices. */
function DraftReview({ open }: { open: boolean }) {
  const dir = useStore((s) => s.project?.dir);
  // one closed render before it goes: the kit's dialog gives the focus back as it closes
  const [kept, keep] = useState(false);
  useEffect(() => keep(open), [open]);
  // reopened before that render goes, it is still a new opening: the old session never asks again
  const [was, saw] = useState(open);
  const [nth, renew] = useState(0);
  if (open !== was) {
    saw(open);
    if (open) renew(nth + 1);
  }
  return open || kept ? <DraftReviewDialog key={`${nth} ${dir}`} open={open} /> : null;
}

const shown = (v: unknown) =>
  userText(zoneText((typeof v === "string" ? v : (JSON.stringify(v) ?? "")).replace(/\s+/g, " ")));

function explain(code: string, item: string): NoticeError {
  if (code === "project.asar")
    return {
      what: t("project.asar.what"),
      fix: item ? t("project.asar.fix", { item: userText(item) }) : undefined,
    };
  if (code === "draft.linked")
    return { what: t("drafts.error.linked"), fix: t("drafts.error.linked.fix") };
  return { what: whatFailed(code) };
}
function whatFailed(code: string) {
  if (code === "draft.reviewChanged" || code === "draft.changed") return t("drafts.error.changed");
  if (code === "project.switched") return t("drafts.switched");
  if (code === "draft.missing") return t("drafts.error.gone");
  if (code === "drafts.unloaded") return t("drafts.error.unloaded");
  if (code === "agentAccess.blocked") return t("drafts.error.blocked");
  if (code === "project.unsaved") return t("drafts.error.unsaved");
  return t("drafts.error.other");
}

const spoken = ({ what, fix }: NoticeError) =>
  fix === undefined ? what : t("app.error.toast", { what, fix });

/** The session of the review open now. */
let onScreen: ReturnType<typeof draftSession> | undefined;

/** Asks; a yes counts only while the project it was asked in is open. */
async function sure(question: ConfirmOptions) {
  const asked = historyEra();
  if (!(await confirm(question))) return false;
  if (asked === historyEra()) return true;
  // in the review now open: a toast would sit behind it
  onScreen?.refuse("project.switched");
  return false;
}

const close = () => setOverlay(null, { in: MAIN_WINDOW });

function DraftReviewDialog({ open }: { open: boolean }) {
  const doc = useStore((s) => s.project?.load.project);
  // it follows the document: only the Preview's worker knows what edited code declares
  const table = useSyncExternalStore(subscribePageComponents, pageComponents);
  const format = useTimeFormat();
  const [session] = useState(() => draftSession(window.kinetic.project));
  const state = useSyncExternalStore(session.subscribe, session.get);
  const { drafts, look, failed, busy, moved } = state;
  const review = look?.review;
  const error = state.refused || failed;
  const why = error ? explain(error, state.item) : undefined;
  const [said] = useState(() => new Map<string, string>());
  const panel = useId();
  const pane = useRef<HTMLDivElement>(null);
  /** The control that kept the focus as the window went away, and how it had got it. */
  const away = useRef<{ el: Element; how: Modality | undefined } | null>(null);
  /** `look.changed` as a press on Mark as Reviewed began; 0: none has. */
  const began = useRef(0);

  useEffect(() => {
    onScreen = session;
    void session.open();
    return session.close;
  }, [session]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new project document or component table needs a fresh review.
  useEffect(() => {
    void session.projectChanged();
  }, [session, doc, table]);

  const chosen = chosenOf(state);
  const draft = chosen && "revision" in chosen ? chosen : undefined;
  // a draft Kinetic can't read: it can't be reviewed, only discarded by its file
  const broken = chosen && "problem" in chosen ? chosen : undefined;

  const rows = review ? rowsOf(review) : [];
  const counts = countsOf(rows);
  const named = review ? namedCalls(review, doc) : [];
  const theirs = review ? withoutAdded(doc, review.steps) : doc;
  const nameOf = (index: number) => {
    const row = named[index];
    if (!row) return t("history.op.other");
    // a clip the draft added has a name only in the draft's own names
    const { names: before, call: asked } = review?.steps[index] ?? {};
    const names = pageNames(theirs, [before]);
    return changeName(row.call, { names, before, asked, fps: row.fps, format });
  };
  const whyNot = (index: number) =>
    review &&
    t("drafts.blocked", {
      name: nameOf(index),
      // the value that changed may be one that only another change names
      reason: zoneText(
        reasonFor(
          review,
          index,
          pageNames(
            doc,
            review.steps.map((s) => s.names),
          ),
          nameOf,
        ),
      ),
    });
  /** Turns on what a blocked change needs. The focus goes there, as the button goes. */
  const include = (missing: readonly number[]) => {
    const row = pane.current?.querySelector(`[data-draft-index="${missing[0]}"]`);
    // of a Current/Proposed choice, the one it is about to be on
    row?.querySelector<HTMLElement>("input, [data-value='agents']")?.focus();
    void session.toggle(missing, true);
  };
  const needing = rows.find((r) => r.needs !== undefined);
  const nothingWhy =
    needing?.needs !== undefined
      ? t("drafts.nothing.needs", { name: nameOf(needing.index), needed: nameOf(needing.needs) })
      : t("drafts.nothing");

  /** Runs Accept or Discard; Output says why one was refused or broke off. */
  const run = (act: () => Promise<object>) =>
    session.run(async () => {
      const r = (await act().catch((e) => ({
        refusal: { code: "tool.failed", message: String(e) },
      }))) as { refusal?: { code: string; message: string } };
      if (r.refusal) appendOutput({ level: "error", source: "Project", text: r.refusal.message });
      return r.refusal?.code ?? "";
    });
  async function accept() {
    if (!draft || !look || !acceptable(state)) return;
    const { review, choices } = look;
    if (
      counts.dropped > 0 &&
      !(await sure({
        title: t("drafts.dropped.title", {
          kept: counts.kept,
          total: counts.kept + counts.dropped,
        }),
        body: t("drafts.dropped.body"),
        action: t("drafts.accept"),
      }))
    )
      return;
    await run(() =>
      applyBatchResult(review.calls, {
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
      }),
    );
  }
  async function discard() {
    if ((!draft && !broken) || busy) return;
    // the version on screen, never one that was only listed
    const revision = review?.revision ?? draft?.revision ?? "";
    if (
      !(await sure({
        title: draft
          ? t("drafts.discard.title", { agent: userText(draft.agent) })
          : t("drafts.discardUnreadable.title"),
        body: t("drafts.discard.body"),
        action: t("drafts.discard"),
        variant: "danger",
      }))
    )
      return;
    await run(() =>
      draft
        ? window.kinetic.project.discardDraft(draft.agent, draft.id, revision)
        : window.kinetic.project.discardUnreadableDraft(broken?.file ?? ""),
    );
  }
  /** For a button that goes when it is pressed: the focus stays in the dialog, and never on Accept,
      which a held Enter would press. */
  const fromPane = (act: () => void) => () => {
    pane.current?.focus();
    act();
  };
  const dismiss = () => {
    if (!busy) close();
  };
  const listed = (drafts ?? []).flatMap((d) => ("revision" in d ? [d] : []));
  const times = draftTimes(listed, Date.now(), said);
  const items = (drafts ?? []).map((d) =>
    "revision" in d
      ? {
          value: rowOf(d),
          title: t("drafts.row", { agent: d.agent, time: times.shift() ?? "" }),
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
    <div className="k-drafts-host">
      <Dialog
        open={open}
        size="settings"
        title={t("drafts.title")}
        onClose={dismiss}
        busy={busy}
        closeDisabled={busy}
        footer={
          <DialogFoot
            said={
              look?.changed ? (
                <Notice
                  tone="warn"
                  live={false}
                  icon={<AlertIcon />}
                  text={t("drafts.changed", { count: look.changed })}
                  truncate
                  cutTip
                  as="span"
                  data-draft-changed=""
                />
              ) : why ? (
                <Notice
                  tone="bad"
                  live={false}
                  icon={<ErrorIcon />}
                  text={why}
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
              disabled={!acceptable(state)}
              data-draft-accept
              onClick={() => void accept()}
            >
              {t("drafts.accept")}
            </Button>
          </DialogFoot>
        }
      >
        {/* biome-ignore lint/a11y/noStaticElementInteractions: it only watches the focus of the controls inside */}
        <div
          data-drafts=""
          className="k-drafts"
          inert={busy}
          // the window coming back gives the focus again: a clicked choice must not count as reached
          // by the last key, which was for the picture
          onBlur={({ target }) => {
            const stays = target.ownerDocument.activeElement === target;
            away.current = stays ? { el: target, how: focusModality(target) } : null;
          }}
          onFocus={({ target }) => {
            const was = away.current;
            away.current = null;
            if (was?.how && was.el === target) noteFocus(target, was.how);
          }}
        >
          <div className="k-drafts-side">
            <div className="k-drafts-pick">
              {items.length > 0 && (
                <SectionList
                  label={t("drafts.list")}
                  items={items}
                  value={chosen ? rowOf(chosen) : ""}
                  panel={panel}
                  keyboardFocusOnly
                  onChange={(v) => void session.pick(v)}
                />
              )}
            </div>
            <div
              ref={pane}
              tabIndex={-1}
              // there from the first render, and Space plays here: on the close X it would close
              data-autofocus
              className="k-drafts-changes"
              id={panel}
              role="tabpanel"
              aria-label={chosen ? undefined : t("drafts.changes")}
              aria-labelledby={chosen ? sectionTabId(panel, rowOf(chosen)) : undefined}
              aria-busy={state.asking}
            >
              <div className="k-drafts-head">
                {!!look?.changed && (
                  <span className="k-drafts-looked">
                    <Button
                      size="sm"
                      data-draft-looked
                      onPointerDown={() => {
                        began.current = look.changed;
                      }}
                      onKeyDown={(e) => {
                        if (!e.repeat) began.current = look.changed;
                      }}
                      onClick={fromPane(() => {
                        session.looked(began.current || look.changed);
                        began.current = 0;
                      })}
                    >
                      {t("drafts.looked")}
                    </Button>
                  </span>
                )}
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
                    const why = row.kind === "blocked" && whyNot(row.index);
                    const missing = review && why ? missingFor(review, row.index) : [];
                    const [first] = missing;
                    return (
                      <li
                        key={row.index}
                        className="k-drafts-row"
                        data-draft-row={row.kind}
                        data-draft-index={row.index}
                      >
                        {row.kind === "both" ? (
                          <>
                            <Tooltip title={userText(name)} shrink>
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
                                  keyboardFocusOnly
                                  onChange={(v) => void session.toggle(row.index, v === "agents")}
                                />
                              </span>
                            </Tooltip>
                          </>
                        ) : (
                          <Checkbox
                            label={userText(name)}
                            shrink
                            checked={row.on}
                            disabled={row.kind !== "take"}
                            {...(why
                              ? { title: why }
                              : row.kind === "unchanged"
                                ? { title: t("drafts.unchanged") }
                                : {})}
                            onChange={(on) => void session.toggle(row.index, on)}
                          />
                        )}
                        <span className="k-drafts-slot">
                          {why && first === undefined && (
                            <Tooltip title={why} describe={false}>
                              <span className="k-drafts-slot">
                                <Badge tone="warn" icon={<AlertIcon />} name="draft-blocked" />
                              </span>
                            </Tooltip>
                          )}
                          {first !== undefined && (
                            <IconButton
                              size="row"
                              icon={<PlusIcon />}
                              label={
                                missing.length === 1
                                  ? t("drafts.include", { name: nameOf(first) })
                                  : t("drafts.includeMany", { count: missing.length })
                              }
                              data-draft-include=""
                              onClick={() => include(missing)}
                            />
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div data-draft-empty="">
                  <EmptyState
                    title={
                      !drafts && failed
                        ? t("drafts.unloaded")
                        : broken || failed
                          ? t("drafts.unreadable.empty")
                          : !drafts || draft
                            ? t("drafts.loading")
                            : drafts.length > 0
                              ? t("drafts.pick")
                              : t("drafts.empty")
                    }
                    icon={broken || failed ? <ErrorIcon /> : <HistoryIcon />}
                    actions={
                      failed && (
                        <Button data-draft-retry onClick={fromPane(() => void session.open())}>
                          {t("drafts.retry")}
                        </Button>
                      )
                    }
                  />
                </div>
              )}
            </div>
          </div>
          {draft ? (
            <DraftPicture
              key={rowOf(draft)}
              draft={draft}
              session={session}
              state={state}
              explain={explain}
            />
          ) : (
            <div className="k-draftpic-area" />
          )}
        </div>
        <Announce urgent>
          {look?.changed ? t("drafts.changed", { count: look.changed }) : why ? spoken(why) : ""}
        </Announce>
        <Announce>
          {drafts?.length && !chosen
            ? t("drafts.pick")
            : listText([
                ...(moved?.off ? [t("drafts.others.off", { count: moved.off })] : []),
                ...(moved?.on ? [t("drafts.others.on", { count: moved.on })] : []),
              ])}
        </Announce>
      </Dialog>
    </div>
  );
}

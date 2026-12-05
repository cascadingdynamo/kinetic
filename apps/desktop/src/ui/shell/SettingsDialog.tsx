/**
 * Settings (Ctrl+,), built from the settings registry (plan Task 16, the owner's option A, the
 * section list). One fixed size: the header holds App | Project (Project greyed out with its
 * reason while no project is open); the line under it holds the ⋯ menu (Reset {section}, Reset
 * All, Export Settings…, Import Settings…); the tab's sections are on
 * the left, each with a badge slot (Video's lock; while searching, the match count; never a count
 * of changed settings); the chosen section's rows
 * are on the right, in a pane that scrolls with a kept gutter. A section with no row is hidden
 * (the Layout section's presets are a `json` setting with no control: the Layout menu manages
 * them). The Project tab's Video section shows the project's size, frame rate, duration and
 * background, read-only until M3 brings `updateSettings`.
 * Every change applies at once (no Save); Done closes. `openSettings({ settingId })` opens on that
 * setting's section with the focus in its control.
 * Search (Ctrl+F, the field on the ⋯ line; settings/search.ts): while the field holds a query, the
 * pane shows what it found on the shown tab, grouped under the section titles, and each section's
 * badge slot holds its match count; nothing found is one line in the pane. Escape in the field
 * empties it first; the next Escape closes the dialog. Nothing moves as the query changes.
 * The footer's left holds the dialog's own feedback, one at a time, in a slot always reserved: a
 * reset ("Interface Size reset") with Undo, an export or an import (with its Undo), or a failure. It takes the place of a toast,
 * which would sit behind the modal dialog (`routeFeedback`, settings/feedback.ts). An Undo stays
 * offered until the dialog closes or another setting change is the newest; closing never raises a
 * toast. Reset All and Import Settings… ask first (kit `confirm`).
 * Closing it with a changed setting that applies after a restart opens the restart prompt, once
 * (`promptAfterSettings`, settings/restart.ts).
 */
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { AnySettingDef, SectionDef, Tab } from "../../shared/settings/types.js";
import { t, type UiText, userText } from "../../shared/strings/index.js";
import { formatTime, type TimeFormat } from "../../shared/time-format.js";
import { registerOverlay } from "../commands/overlay-registry.js";
import { getSettingsTarget, setOverlay } from "../commands/overlays.js";
import { runCommand } from "../commands/registry.js";
import { sendDiag } from "../diagnostics.js";
import {
  AlertIcon,
  CheckIcon,
  CloseIcon,
  ErrorIcon,
  LockIcon,
  MoreIcon,
  SearchIcon,
} from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { modalOpen } from "../look/kit/close-guard.js";
import { confirm } from "../look/kit/confirm.js";
import { cueFocus } from "../look/kit/cue.js";
import { Dialog } from "../look/kit/Dialog.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { IconButton } from "../look/kit/IconButton.js";
import { Menu } from "../look/kit/Menu.js";
import { Notice } from "../look/kit/Notice.js";
import { SectionList, type SectionListItem, sectionTabId } from "../look/kit/SectionList.js";
import { SegmentedControl } from "../look/kit/SegmentedControl.js";
import { TextField } from "../look/kit/TextField.js";
import { Announce, VisuallyHidden } from "../look/kit/VisuallyHidden.js";
import {
  type Feedback,
  resetSayLater,
  resetWithUndo,
  routeFeedback,
} from "../settings/feedback.js";
import {
  getValue,
  isChanged,
  listSections,
  listSettings,
  restartPending,
  subscribeSettings,
} from "../settings/registry.js";
import { promptAfterSettings, restartAfterwards } from "../settings/restart.js";
import { FOCUSABLE, ReadOnlyRow, SettingRow } from "../settings/SettingRow.js";
import {
  isEmptyQuery,
  matchesWords,
  parseQuery,
  searchSettings,
  textsOf,
} from "../settings/search.js";
import { fromExtension, keyText, rowsOf, visibleSections } from "../settings/text.js";
import { useTimeFormat } from "../settings/time-format.js";
import { useStore } from "../store.js";

/** The Project tab's section of read-only video facts (not settings until M3). */
const VIDEO = "video";

let version = 0;
subscribeSettings(() => {
  version++;
});
/** Re-renders on any change of a setting, a section or a value (the section counts). */
function useSettingsVersion(): number {
  return useSyncExternalStore(subscribeSettings, () => version);
}

/** Every setting's value in use, as one string, to tell whether anything changed. */
const valuesNow = (): string => JSON.stringify(listSettings().map((d) => [d.id, getValue(d.id)]));

/** The sections shown on `tab`, and the rows of each. */
export function tabView(
  tab: Tab,
  sections: readonly SectionDef[],
  defs: readonly AnySettingDef[],
): { section: SectionDef; rows: AnySettingDef[] }[] {
  const always = tab === "project" ? [VIDEO] : [];
  return visibleSections(sections, defs, always).map((section) => ({
    section,
    rows: rowsOf(section.id, defs),
  }));
}

/** Where the dialog opens: the target setting's tab and section, else the App tab's first. */
export function openView(
  target: { tab?: Tab; settingId?: string },
  projectOpen: boolean,
  defs: readonly AnySettingDef[],
): { tab: Tab; section: string | undefined } {
  const def = target.settingId ? defs.find((d) => d.id === target.settingId) : undefined;
  const sections = listSections();
  const own = def ? sections.find((s) => s.id === def.section) : undefined;
  const wanted = own?.tab ?? target.tab ?? "app";
  const tab = wanted === "project" && !projectOpen ? "app" : wanted;
  return { tab, section: own && own.tab === tab ? own.id : undefined };
}

export function SettingsDialog({ open }: { open: boolean }) {
  const close = () => setOverlay(null);
  // What the footer says; its counts run through the dialog's life, never reset, so a repeat is
  // said again.
  const [said, setSaid] = useState<Said>(NOTHING_SAID);
  // While open, a reset, an import or a failed save is said in the footer; each opening starts
  // empty and closing drops what is left (an Undo is never turned into a toast). Another setting
  // change makes an Undo offer go: it would no longer be the newest change.
  // "Another change" is read off the registry itself (any write, from anywhere): the values as
  // they were when the offer was made are kept, and a notification that finds others ends it. The
  // dialog's own writes (the reset, the undo) are done before the offer is made or end it anyway,
  // and a notification that carries no new value (main's echo of a write) changes nothing.
  const offered = useRef("");
  useEffect(() => {
    if (!open) return;
    setSaid((s) => ({ ...s, f: null }));
    // what waited for a restart when it opened: closing asks once if that changed
    const waiting = restartPending();
    const stopRoute = routeFeedback((f) => {
      if (hasUndo(f)) offered.current = valuesNow();
      setSaid((s) => nextSaid(s, f));
    });
    const stopWatch = subscribeSettings(() => {
      const now = valuesNow();
      setSaid((s) => (s.f && hasUndo(s.f) && now !== offered.current ? { ...s, f: null } : s));
    });
    return () => {
      stopRoute();
      stopWatch();
      promptAfterSettings(waiting);
    };
  }, [open]);
  const projectOpen = useStore((s) => s.project !== null);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement | null>(null);
  const [view, setView] = useState<{ tab: Tab; section: string | undefined }>({
    tab: "app",
    section: undefined,
  });
  // Each opening starts where it was asked to (before the first paint: nothing jumps).
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once per opening
  useLayoutEffect(() => {
    if (!open) return;
    setView(openView(getSettingsTarget(), projectOpen, listSettings()));
    setQuery("");
  }, [open]);
  // Ctrl+F anywhere in the dialog: the search field, its text selected.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (modalOpen()) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.code !== "KeyF") return;
      const input = search.current;
      if (!input) return;
      e.preventDefault();
      input.focus();
      input.select();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);
  // The project closed while its tab was shown: back to App.
  useEffect(() => {
    if (!projectOpen && view.tab === "project") setView({ tab: "app", section: undefined });
  }, [projectOpen, view.tab]);
  // After the dialog has put the focus on Done: a target setting takes it.
  useEffect(() => {
    if (!open) return;
    const id = getSettingsTarget().settingId;
    if (!id) return;
    const timer = setTimeout(() => {
      const control = document.querySelector<HTMLElement>(
        `[data-setting="${CSS.escape(id)}"] ${FOCUSABLE}`,
      );
      // a command brought the eye here: the control's ring fades in once (the cue)
      if (control) {
        control.focus();
        cueFocus(control);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [open]);

  return (
    <Dialog
      open={open}
      size="settings"
      title={t("settings.dialog.title")}
      onClose={close}
      actions={
        <SegmentedControl
          label={t("settings.dialog.tabs")}
          options={[
            { value: "app", title: t("settings.dialog.tab.app") },
            {
              value: "project",
              title: t("settings.dialog.tab.project"),
              disabled: !projectOpen,
              disabledReason: t("settings.dialog.tab.noProject"),
            },
          ]}
          value={view.tab}
          onChange={(tab) => setView({ tab, section: undefined })}
        />
      }
      footer={
        <div className="k-settings-foot">
          <FooterSaid said={said} onUndone={() => setSaid((s) => ({ ...s, f: null }))} />
          <Button variant="primary" onClick={close} data-autofocus data-settings-done>
            {t("settings.dialog.done")}
          </Button>
        </div>
      }
    >
      <SettingsBody
        tab={view.tab}
        section={view.section}
        onSection={(section) => setView({ tab: view.tab, section })}
        query={query}
        onQuery={setQuery}
        searchRef={search}
      />
    </Dialog>
  );
}

function SettingsBody({
  tab,
  section,
  onSection,
  query,
  onQuery,
  searchRef,
}: {
  tab: Tab;
  section: string | undefined;
  onSection: (id: string) => void;
  query: string;
  onQuery: (query: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
}) {
  useSettingsVersion();
  const paneId = useId();
  const pane = useRef<HTMLDivElement>(null);
  const project = useStore((s) => s.project);
  const shown = tabView(tab, listSections(tab), listSettings());
  const current = shown.find((s) => s.section.id === section) ?? shown[0];
  const allRows = shown.flatMap((s) => s.rows);
  const searching = !isEmptyQuery(query);
  const found = searchSettings(query, allRows, { isChanged });
  const foundIds = new Set(found.ids);
  const format = useTimeFormat();
  const facts = tab === "project" ? videoFacts(project, format) : [];
  const foundFacts = searching ? facts.filter((f) => factMatches(query, f)) : facts;
  const countOf = (id: string) => (id === VIDEO ? foundFacts.length : (found.perSection[id] ?? 0));
  const total = shown.reduce((n, s) => n + countOf(s.section.id), 0);
  // A section's badge says what it holds (search matches, the locked Video facts), never how many
  // of its settings differ from their defaults (owner, 2026-12-03).
  const items: SectionListItem<string>[] = shown.map(({ section: s }) => {
    const matches = countOf(s.id);
    return {
      value: s.id,
      title: keyText(s.title),
      badge: searching
        ? matches > 0
          ? {
              icon: <SearchIcon />,
              count: matches,
              words: t("settings.search.matches", { count: matches }),
            }
          : null
        : s.id === VIDEO
          ? { icon: <LockIcon />, words: t("settings.dialog.section.locked") }
          : null,
    };
  });
  // A new query starts at the top of what it found.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each new query
  useLayoutEffect(() => {
    if (pane.current) pane.current.scrollTop = 0;
  }, [query, tab]);
  const choose = (id: string) => {
    onSection(id);
    // while searching, a section is a place in the results: its group comes into view
    if (searching)
      pane.current
        ?.querySelector(`[data-group="${CSS.escape(id)}"]`)
        ?.scrollIntoView({ block: "start" });
  };
  let body: ReactNode;
  if (!searching)
    body =
      current?.section.id === VIDEO ? (
        <VideoRows facts={facts} />
      ) : (
        current?.rows.map((def) => <SettingRow key={def.id} def={def} />)
      );
  else if (total === 0)
    body = <EmptyState icon={<SearchIcon />} title={t("settings.search.none")} />;
  else
    body = shown.map(({ section: s, rows }) => {
      if (countOf(s.id) === 0) return null;
      return (
        <section
          key={s.id}
          className="k-settings-group"
          data-group={s.id}
          aria-labelledby={`${paneId}-group-${s.id}`}
        >
          <h3 id={`${paneId}-group-${s.id}`} className="k-settings-group-title">
            {keyText(s.title)}
          </h3>
          {s.id === VIDEO ? (
            <VideoRows facts={foundFacts} />
          ) : (
            rows
              .filter((d) => foundIds.has(d.id))
              .map((def) => <SettingRow key={def.id} def={def} />)
          )}
        </section>
      );
    });
  return (
    <div
      className="k-settings"
      data-settings
      data-tab={tab}
      data-searching={searching || undefined}
    >
      <div className="k-settings-bar">
        <SearchField query={query} onQuery={onQuery} inputRef={searchRef} />
        <MoreMenu
          section={current && { title: keyText(current.section.title), rows: current.rows }}
          rows={allRows}
        />
      </div>
      <div className="k-settings-main">
        <div className="k-settings-nav">
          {current && (
            <SectionList
              label={t("settings.dialog.sections")}
              items={items}
              value={current.section.id}
              onChange={choose}
              panel={paneId}
            />
          )}
        </div>
        <div
          ref={pane}
          id={paneId}
          role="tabpanel"
          className="k-settings-pane"
          data-section={searching ? undefined : current?.section.id}
          aria-labelledby={
            !searching && current ? sectionTabId(paneId, current.section.id) : undefined
          }
          aria-label={searching ? t("settings.search.results") : undefined}
        >
          {body}
        </div>
      </div>
      <Announce>{searching ? t("settings.search.found", { count: total }) : ""}</Announce>
    </div>
  );
}

/**
 * The search field, on the line under the header, left of ⋯. Escape in it empties a query (the
 * next Escape closes the dialog); its X does the same for the pointer. The X's place is always
 * there, so the text never moves when it comes.
 */
function SearchField({
  query,
  onQuery,
  inputRef,
}: {
  query: string;
  onQuery: (query: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const labelId = useId();
  const box = useRef<HTMLDivElement>(null);
  // the kit field owns its input: reach it once mounted, for Ctrl+F
  useLayoutEffect(() => {
    inputRef.current = box.current?.querySelector("input") ?? null;
    return () => {
      inputRef.current = null;
    };
  }, [inputRef]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears Escape from the field it holds
    <div
      ref={box}
      className="k-settings-search"
      data-settings-search
      onKeyDown={(e) => {
        if (e.key !== "Escape" || query === "" || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        onQuery("");
      }}
    >
      <VisuallyHidden id={labelId}>{t("settings.search.label")}</VisuallyHidden>
      <TextField
        label={t("settings.search.label")}
        labelledBy={labelId}
        value={query}
        onChange={onQuery}
        placeholder={t("settings.search.placeholder")}
        search
        maxLength={200}
        start={<SearchIcon size="sm" />}
        end={
          <span className="k-settings-search-clear">
            {query !== "" && (
              <IconButton
                size="sm"
                icon={<CloseIcon size="sm" />}
                label={t("settings.search.clear")}
                tooltip={false}
                data-settings-search-clear
                onClick={() => {
                  onQuery("");
                  inputRef.current?.focus();
                }}
              />
            )}
          </span>
        }
      />
    </div>
  );
}

/** An action of the ⋯ menu that threw where nothing expects it: to the diagnostics log. */
function reportDropped(msg: string, error: unknown): void {
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "warn",
      proc: "ui",
      msg,
      data: { error: String(error) },
    },
  });
}

/** The dialog's ⋯ menu: Reset {section} (the shown one), Reset All (the shown tab), Export
    Settings…, Import Settings…. */
function MoreMenu({
  section,
  rows,
}: {
  section: { title: string; rows: readonly AnySettingDef[] } | undefined;
  rows: readonly AnySettingDef[];
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  // Reset All is for Kinetic's own settings; each extension has its own Reset {section}
  const own = rows.filter((d) => !fromExtension(d));
  const anyChanged = own.some((d) => isChanged(d.id));
  const sectionChanged = section?.rows.some((d) => isChanged(d.id)) ?? false;
  const name = section?.title ?? "";
  return (
    <>
      <IconButton
        icon={<MoreIcon />}
        label={t("settings.dialog.more")}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        on={at !== null}
        data-settings-more
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: r.right, y: r.bottom });
        }}
      />
      {at && (
        <Menu
          at={at}
          align="end"
          label={t("settings.dialog.more")}
          onClose={() => setAt(null)}
          items={[
            ...(section && section.rows.length > 0
              ? [
                  {
                    id: "reset-section",
                    label: t("settings.dialog.resetSection", { section: name }),
                    disabled: !sectionChanged,
                    ...(sectionChanged
                      ? {}
                      : { hint: t("settings.dialog.resetSection.none", { section: name }) }),
                    onSelect: () => void resetWithUndo(section.rows, name),
                  },
                ]
              : []),
            {
              id: "reset-all",
              label: t("settings.dialog.resetAll"),
              disabled: !anyChanged,
              ...(anyChanged ? {} : { hint: t("settings.dialog.resetAll.none") }),
              // the reset runs inside the question, so "Restart Kinetic Afterwards" (offered
              // when a setting it resets would then wait for a restart) can follow it there; its
              // result is said once the question has closed
              onSelect: () =>
                void confirm({
                  title: t("settings.resetAll.confirm.title"),
                  body: t("settings.resetAll.confirm.body"),
                  action: t("settings.resetAll.confirm.action"),
                  variant: "danger",
                  run: async () => {
                    const { count, say } = await resetSayLater(own);
                    return { changed: count > 0, say };
                  },
                  busy: t("settings.resetAll.busy"),
                  afterwards: restartAfterwards(
                    own.filter((d) => isChanged(d.id)).map((d) => d.id),
                    (d) => d.default,
                  ),
                }).catch((e: unknown) => reportDropped("Reset All failed", e)),
            },
            { separator: true },
            {
              id: "export",
              label: t("command.app.settings.export"),
              // its result is said in the footer; a cancelled chooser changes nothing
              onSelect: () => void runCommand("app.settings.export"),
            },
            {
              id: "import",
              label: t("command.app.settings.import"),
              // asks first (in the command, so the palette's Import asks too)
              onSelect: () => void runCommand("app.settings.import"),
            },
          ]}
        />
      )}
    </>
  );
}

/** What the footer says (null: nothing), and how many messages each of its two screen-reader
    regions has had: each message is a new one, said again even when its words are the same as
    the last (`Announce nth`). A failure counts only in the urgent region and anything else only
    in the polite one, so neither region's pacing holds up the other's next message. */
export type Said = { f: Feedback | null; polite: number; urgent: number };
/** Whether the footer offers an Undo for `f`. */
const hasUndo = (f: Feedback): boolean => f.kind === "reset" || (f.kind === "done" && !!f.undo);
const NOTHING_SAID: Said = { f: null, polite: 0, urgent: 0 };

/** The Undo the footer offers for `f`, as a done message's (none: undefined). */
function undoOf(
  f: Feedback | null,
): { label: UiText<"button">; run: () => Promise<void> } | undefined {
  if (f?.kind === "reset") return { label: t("settings.reset.undo"), run: f.undo };
  if (f?.kind === "done") return f.undo;
  return undefined;
}

/** The footer after `f` is said. A follow-up (`keepUndo`) keeps the Undo still offered. */
export function nextSaid(prev: Said | null, f: Feedback): Said {
  const p = prev ?? NOTHING_SAID;
  if (f.kind === "failed") return { f, polite: p.polite, urgent: p.urgent + 1 };
  if (f.kind === "done" && f.keepUndo && !f.undo) {
    const kept = undoOf(p.f);
    if (kept) return { f: { ...f, undo: kept }, polite: p.polite + 1, urgent: p.urgent };
  }
  return { f, polite: p.polite + 1, urgent: p.urgent };
}

/**
 * The footer's feedback slot, always there (so Done never moves): a reset with Undo, something
 * done (an export, an import with its Undo), or a failure, one at a time (the newest replaces the
 * one before). Said once to a screen reader (politely, a failure at once); Undo gives the focus to
 * Done, since the button goes.
 */
function FooterSaid({ said, onUndone }: { said: Said; onUndone: () => void }) {
  const f = said.f ?? undefined;
  const undoRun = f?.kind === "reset" ? f.undo : f?.kind === "done" ? f.undo?.run : undefined;
  const undoLabel = f?.kind === "done" && f.undo ? f.undo.label : t("settings.reset.undo");
  const undo = async (e: { currentTarget: HTMLElement }) => {
    const dialog = e.currentTarget.closest("dialog");
    if (!undoRun) return;
    onUndone();
    dialog?.querySelector<HTMLElement>("[data-settings-done]")?.focus();
    await undoRun();
  };
  const words = f?.kind === "reset" || f?.kind === "done" ? f.text : "";
  return (
    <div className="k-settings-said" data-settings-said={f?.kind}>
      {(f?.kind === "reset" || f?.kind === "done") && (
        <Notice
          tone={f.kind === "done" ? f.tone : "info"}
          icon={f.kind === "done" && f.tone === "warn" ? <AlertIcon /> : <CheckIcon />}
          text={f.text}
          live={false}
          truncate
          cutTip
          as="span"
        />
      )}
      {undoRun && (
        <Button size="sm" onClick={(e) => void undo(e)} data-settings-undo>
          {undoLabel}
        </Button>
      )}
      {f?.kind === "failed" && (
        <Notice
          tone="bad"
          icon={<ErrorIcon />}
          text={f.error}
          live={false}
          truncate
          cutTip
          as="span"
        />
      )}
      <Announce nth={said.polite}>{words}</Announce>
      <Announce urgent nth={said.urgent}>
        {f?.kind === "failed" ? t("app.error.toast", { what: f.error.what, fix: f.error.fix }) : ""}
      </Announce>
    </div>
  );
}

/** One of the project's video facts: its label key, its label and its value in words. */
interface VideoFact {
  id: string;
  titleKey: string;
  label: UiText<"label">;
  value: string;
  /** A colour swatch before the value (the background). */
  swatch?: string;
}

/** The project's video facts, read-only until M3 (`updateSettings`); none without a project. */
function videoFacts(
  project: ReturnType<typeof useStore.getState>["project"],
  format: TimeFormat,
): VideoFact[] {
  const settings = (project?.load.project as { settings?: Record<string, unknown> } | undefined)
    ?.settings;
  if (!project || !settings) return [];
  const num = (k: string) => (typeof settings[k] === "number" ? (settings[k] as number) : 0);
  const background = typeof settings.background === "string" ? settings.background : "";
  return [
    {
      id: "size",
      titleKey: "settings.video.size.title",
      label: t("settings.video.size.title"),
      value: t("settings.video.size.value", {
        // sizes read as 1920 × 1080, never with a thousands separator
        width: String(num("width")),
        height: String(num("height")),
      }),
    },
    {
      id: "fps",
      titleKey: "settings.video.fps.title",
      label: t("settings.video.fps.title"),
      value: t("settings.video.fps.value", { fps: project.fps }),
    },
    {
      id: "duration",
      titleKey: "settings.video.duration.title",
      label: t("settings.video.duration.title"),
      // in frames as the time format, the time would only repeat the count
      value:
        format === "frames"
          ? t("settings.video.duration.alone", { frames: project.durationFrames })
          : t("settings.video.duration.value", {
              frames: project.durationFrames,
              time: formatTime(project.durationFrames, project.fps, format),
            }),
    },
    {
      id: "background",
      titleKey: "settings.video.background.title",
      label: t("settings.video.background.title"),
      value: userText(background),
      swatch: background,
    },
  ];
}

/** A video fact is found by its label (shown and English) and its value; no filter finds it
    (none is a setting: never changed, never applied after a restart, never an extension's). */
function factMatches(query: string, fact: VideoFact): boolean {
  const q = parseQuery(query);
  if (q.changed || q.restart || q.owners.length > 0) return false;
  return matchesWords(q.words, [fact.label, ...textsOf(fact.titleKey), fact.value]);
}

function VideoRows({ facts }: { facts: readonly VideoFact[] }) {
  return (
    <>
      {facts.map((f) => (
        <ReadOnlyRow key={f.id} label={f.label}>
          {f.swatch !== undefined && (
            <span className="k-settings-swatch" style={{ backgroundColor: f.swatch }} />
          )}
          {f.value}
        </ReadOnlyRow>
      ))}
    </>
  );
}

declare module "../commands/overlay-registry.js" {
  interface OverlayIds {
    settings: true;
  }
}
/** Registers the Settings dialog as the overlay "settings" (at startup: `registerBuiltInOverlays`). */
export function registerSettingsOverlay(): () => void {
  return registerOverlay({ id: "settings", component: SettingsDialog });
}

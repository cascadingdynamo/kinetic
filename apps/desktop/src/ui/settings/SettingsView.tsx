/**
 * Settings (Ctrl+,) in its own window (plan Task 6, #120; owner's picks P1 B, P2 A, P3 A), built
 * from the settings registry (plan Task 16, the section list). Its header is one row: App |
 * Project (Project greyed out with its reason while no project is open), the search filling the
 * middle, and the ⋯ menu (Reset {section}, Reset All, Export Settings…, Import Settings…) at the
 * right; in a narrow window the search narrows first. The tab's sections are on the left, each with a badge slot (while searching, the match count; never a count of changed
 * settings); the chosen section's rows
 * are on the right, in a pane that scrolls with a kept gutter. A section with no row is hidden
 * (the Layout section's presets are a `json` setting with no control: the Layout menu manages
 * them). The Project tab's Video section shows the project's size, frame rate, duration and
 * background; size and frame rate are edited there as `updateSettings` operations
 * (`settings/video.tsx`).
 * Every change applies at once (no Save); the window's X or Escape closes it (no Done: one way to
 * close, as in any window). Ctrl+Z and Ctrl+Shift+Z undo and redo the settings changed here
 * (settings/undo.ts). `openSettings({ settingId })` opens it (or brings it forward) on that
 * setting's section with the focus in its control.
 * Search (Ctrl+F, the field in the header; settings/search.ts): while the field holds a query, the
 * pane shows what it found on the shown tab, grouped under the section titles, and each section's
 * badge slot holds its match count; nothing found is one line in the pane. Escape in the field
 * empties it first; the next Escape closes the window. Nothing moves as the query changes.
 * The footer's left holds the dialog's own feedback, one at a time, in a slot always reserved: a
 * reset ("Interface Size reset") with Undo, an export or an import (with its Undo), or a failure, in
 * place of a toast (`routeFeedback`, settings/feedback.ts). An Undo stays offered until the window
 * closes or another setting change is the newest; closing never raises a toast. Reset All and
 * Import Settings… ask first (kit `confirm`), in this window, with the main window dimmed.
 * Closing it with a changed setting that applies after a restart asks to restart, once, in this
 * window, which closes after (settings/window.ts).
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
import { t, type UiText } from "../../shared/strings/index.js";
import {
  getSettingsTarget,
  settingsAskedCount,
  subscribeSettingsTarget,
} from "../commands/overlays.js";
import { commandName, getCommands, runCommand, unavailableReason } from "../commands/registry.js";
import { sendDiag } from "../diagnostics.js";
import { AlertIcon, CheckIcon, ErrorIcon, MoreIcon, SearchIcon } from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { modalOpen } from "../look/kit/close-guard.js";
import { confirm } from "../look/kit/confirm.js";
import { cueFocus } from "../look/kit/cue.js";
import { DIALOG_SURFACE_CLASS } from "../look/kit/Dialog.js";
import { DialogFoot } from "../look/kit/DialogFoot.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { HeaderRow } from "../look/kit/HeaderRow.js";
import { useHostWindow } from "../look/kit/host-window.js";
import { IconButton } from "../look/kit/IconButton.js";
import { Menu } from "../look/kit/Menu.js";
import { Notice } from "../look/kit/Notice.js";
import { SearchField } from "../look/kit/SearchField.js";
import { SectionList, type SectionListItem, sectionTabId } from "../look/kit/SectionList.js";
import { SegmentedControl } from "../look/kit/SegmentedControl.js";
import { Tooltip } from "../look/kit/Tooltip.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { useStore } from "../store.js";
import { UpdateRow } from "../updates/UpdateRow.js";
import { requestCloseWindow } from "../windows/index.js";
import { type Feedback, resetSayLater, resetWithUndo, routeFeedback } from "./feedback.js";
import {
  canReset,
  getValue,
  isChanged,
  listSections,
  listSettings,
  subscribeSettings,
} from "./registry.js";
import { restartAfterwards } from "./restart.js";
import { FOCUSABLE, SettingRow } from "./SettingRow.js";
import { findsText, isEmptyQuery, searchSettings, textsOf } from "./search.js";
import { fromExtension, keyText, rowsOf, visibleSections } from "./text.js";
import { useTimeFormat } from "./time-format.js";
import { factMatches, VideoRows, videoFacts } from "./video.js";
import { inSettings, SETTINGS_WINDOW } from "./window-key.js";

/** The Project tab's Video section: project.json's settings, not registry settings (`settings/video.tsx`). */
const VIDEO = "video";
/** The Updates section: under its settings, a newer release and its download (UpdateRow). */
const UPDATES = "updates";

let version = 0;
subscribeSettings(() => {
  version++;
});
/** Re-renders on any change of a setting, a section or a value (the section counts). */
function useSettingsVersion(): number {
  const read = () => version;
  // the server snapshot: the dialog's markup is checked by rendering it to a string (unit tests)
  return useSyncExternalStore(subscribeSettings, read, read);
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

const commandOf = (id: string) => getCommands().find((c) => c.id === id);

/** The section's actions `query` finds by name, in English too (all, while nothing is searched). */
export function actionsFound(section: SectionDef, query: string): string[] {
  return (section.actions ?? []).filter((id) => {
    const c = commandOf(id);
    if (c === undefined) return false;
    return isEmptyQuery(query) || findsText(query, [commandName(c), ...textsOf(`command.${id}`)]);
  });
}

/** A section's action (`SectionDef.actions`): a button where its settings' controls are, named by
    its command; greyed with the reason when it can't run, still a Tab stop so that is heard. */
export function ActionRow({ id }: { id: string }) {
  const c = commandOf(id);
  if (!c) return null;
  const reason = unavailableReason(c, SETTINGS_WINDOW);
  return (
    <div className="k-settings-row k-settings-action" data-action={id}>
      <span className="k-settings-label-cell" />
      <div className="k-settings-control">
        <span className="k-settings-fit">
          {/* always in the tooltip: the button stays the same one, with its focus */}
          <Tooltip title={reason ?? commandName(c)} disabled={reason === undefined}>
            <Button
              {...(reason === undefined
                ? { onClick: () => void inSettings(() => runCommand(id)) }
                : { "aria-disabled": true })}
            >
              {commandName(c)}
            </Button>
          </Tooltip>
        </span>
      </div>
    </div>
  );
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

export function SettingsView({ windowKey }: { windowKey: string }) {
  const win = useHostWindow();
  const close = () => void requestCloseWindow(windowKey);
  // What the footer says; its counts run through the window's life, never reset, so a repeat is
  // said again.
  const [said, setSaid] = useState<Said>(NOTHING_SAID);
  // While open, a reset, an import or a failed save is said in the footer; closing drops what is
  // left (an Undo is never turned into a toast). Another setting change makes an Undo offer go: it
  // would no longer be the newest change.
  // "Another change" is read off the registry itself (any write, from anywhere): the values as
  // they were when the offer was made are kept, and a notification that finds others ends it. The
  // window's own writes (the reset, the undo) are done before the offer is made or end it anyway,
  // and a notification that carries no new value (main's echo of a write) changes nothing.
  const offered = useRef("");
  useEffect(() => {
    const stopRoute = routeFeedback((f) => {
      if (hasUndo(f)) offered.current = valuesNow();
      setSaid((s) => nextSaid(s, f));
    }, SETTINGS_WINDOW);
    const stopWatch = subscribeSettings(() => {
      const now = valuesNow();
      setSaid((s) => (s.f && hasUndo(s.f) && now !== offered.current ? { ...s, f: null } : s));
    });
    return () => {
      stopRoute();
      stopWatch();
    };
  }, []);
  const projectOpen = useStore((s) => s.project !== null);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement | null>(null);
  // Each `openSettings` (the first opening, and each one while open) is a new target.
  const asked = useSyncExternalStore(
    subscribeSettingsTarget,
    settingsAskedCount,
    settingsAskedCount,
  );
  const [view, setView] = useState<{ tab: Tab; section: string | undefined }>(() =>
    openView(getSettingsTarget(), projectOpen, listSettings()),
  );
  // A target asked for while open: its tab and section (before the next paint: nothing jumps).
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each new target
  useLayoutEffect(() => {
    setView(openView(getSettingsTarget(), projectOpen, listSettings()));
  }, [asked]);
  // Ctrl+F anywhere in the window: the search field, its text selected.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modalOpen()) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.code !== "KeyF") return;
      const input = search.current;
      if (!input) return;
      e.preventDefault();
      input.focus();
      input.select();
    };
    win.addEventListener("keydown", onKey, true);
    return () => win.removeEventListener("keydown", onKey, true);
  }, [win]);
  // Escape that nothing inside took (the search field empties itself first, a tip or a menu
  // closes first) closes the window, as its X does.
  // biome-ignore lint/correctness/useExhaustiveDependencies: close reads only the key
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || modalOpen()) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      e.preventDefault();
      close();
    };
    win.addEventListener("keydown", onKey);
    return () => win.removeEventListener("keydown", onKey);
  }, [win, windowKey]);
  // The project closed while its tab was shown: back to App.
  useEffect(() => {
    if (!projectOpen && view.tab === "project") setView({ tab: "app", section: undefined });
  }, [projectOpen, view.tab]);
  // A target setting takes the focus, its ring faded in once (the cue); else the search field.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each new target
  useEffect(() => {
    const id = getSettingsTarget().settingId;
    const timer = win.setTimeout(() => {
      const control = id
        ? win.document.querySelector<HTMLElement>(`[data-setting="${CSS.escape(id)}"] ${FOCUSABLE}`)
        : null;
      if (control) {
        control.focus();
        cueFocus(control);
      } else if (!win.document.activeElement || win.document.activeElement === win.document.body)
        search.current?.focus();
    }, 0);
    return () => win.clearTimeout(timer);
  }, [asked, win]);

  return (
    <div className={`k-settings-window ${DIALOG_SURFACE_CLASS}`}>
      <SettingsBody
        tabs={
          <SegmentedControl
            className="k-settings-tabs"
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
        tab={view.tab}
        section={view.section}
        onSection={(section) => setView({ tab: view.tab, section })}
        query={query}
        onQuery={setQuery}
        searchRef={search}
      />
      <div className="k-settings-foot">
        <DialogFoot
          said={<FooterSaid said={said} onUndone={() => setSaid((s) => ({ ...s, f: null }))} />}
          saidProps={{ className: "k-settings-said", "data-settings-said": said.f?.kind }}
        />
      </div>
    </div>
  );
}

function SettingsBody({
  tabs,
  tab,
  section,
  onSection,
  query,
  onQuery,
  searchRef,
}: {
  /** App | Project, at the start of the header row. */
  tabs: ReactNode;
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
  // the section list is as wide on both tabs (its longest name across them): switching tabs
  // moves nothing
  const allTitles = (["app", "project"] as const).flatMap((t) =>
    tabView(t, listSections(t), listSettings()).map(({ section: s }) => keyText(s.title)),
  );
  const current = shown.find((s) => s.section.id === section) ?? shown[0];
  const allRows = shown.flatMap((s) => s.rows);
  const searching = !isEmptyQuery(query);
  const found = searchSettings(query, allRows, { isChanged });
  const foundIds = new Set(found.ids);
  const format = useTimeFormat();
  const facts = tab === "project" ? videoFacts(project, format) : [];
  const foundFacts = searching ? facts.filter((f) => factMatches(query, f)) : facts;
  const countOf = (s: SectionDef) =>
    (s.id === VIDEO ? foundFacts.length : (found.perSection[s.id] ?? 0)) +
    actionsFound(s, query).length;
  const total = shown.reduce((n, s) => n + countOf(s.section), 0);
  // A section's badge says what it holds (search matches), never how many of its settings differ
  // from their defaults (owner, 2026-12-03).
  const items: SectionListItem<string>[] = shown.map(({ section: s }) => {
    const matches = countOf(s);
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
  // each section's rows share one grid (settings.css, .k-settings-rows)
  if (!searching)
    body = current && (
      <div className="k-settings-rows">
        {current.section.id === VIDEO ? (
          <VideoRows facts={facts} />
        ) : (
          current.rows.map((def) => <SettingRow key={def.id} def={def} />)
        )}
        {current.section.id === UPDATES && <UpdateRow />}
        {actionsFound(current.section, query).map((id) => (
          <ActionRow key={id} id={id} />
        ))}
      </div>
    );
  else if (total === 0)
    body = <EmptyState icon={<SearchIcon />} title={t("settings.search.none")} />;
  else
    body = shown.map(({ section: s, rows }) => {
      if (countOf(s) === 0) return null;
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
          <div className="k-settings-rows">
            {s.id === VIDEO ? (
              <VideoRows facts={foundFacts} />
            ) : (
              rows
                .filter((d) => foundIds.has(d.id))
                .map((def) => <SettingRow key={def.id} def={def} />)
            )}
            {s.id === UPDATES && <UpdateRow />}
            {actionsFound(s, query).map((id) => (
              <ActionRow key={id} id={id} />
            ))}
          </div>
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
      <HeaderRow
        bar
        className="k-settings-bar"
        lead={tabs}
        search={
          <SearchField
            label={t("settings.search.label")}
            placeholder={t("settings.search.placeholder")}
            query={query}
            onQuery={onQuery}
            inputRef={searchRef}
            className="k-settings-search"
            data-settings-search
          />
        }
        more={
          <MoreMenu
            section={current && { title: keyText(current.section.title), rows: current.rows }}
            rows={allRows}
          />
        }
      />
      <div className="k-settings-main">
        <div className="k-settings-nav">
          {current && (
            <SectionList
              label={t("settings.dialog.sections")}
              items={items}
              value={current.section.id}
              onChange={choose}
              panel={paneId}
              sizeFor={allTitles}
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
  const anyChanged = own.some((d) => canReset(d.id));
  const sectionChanged = section?.rows.some((d) => canReset(d.id)) ?? false;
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
                    onSelect: () => void inSettings(() => resetWithUndo(section.rows, name)),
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
                void inSettings(() =>
                  confirm({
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
                  }),
                ).catch((e: unknown) => reportDropped("Reset All failed", e)),
            },
            { separator: true },
            {
              id: "export",
              label: t("command.app.settings.export"),
              // its result is said in the footer; a cancelled chooser changes nothing
              onSelect: () => void inSettings(() => runCommand("app.settings.export")),
            },
            {
              id: "import",
              label: t("command.app.settings.import"),
              // asks first (in the command, so the palette's Import asks too)
              onSelect: () => void inSettings(() => runCommand("app.settings.import")),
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
 * What the footer's feedback slot holds (the kit DialogFoot's, always there, so nothing moves): a
 * reset with Undo, something done (an export, an import with its Undo), or a failure, one at a
 * time (the newest replaces the one before). Said once to a screen reader (politely, a failure at
 * once); Undo gives the focus to the search field, since the button goes.
 */
function FooterSaid({ said, onUndone }: { said: Said; onUndone: () => void }) {
  const f = said.f ?? undefined;
  const undoRun = f?.kind === "reset" ? f.undo : f?.kind === "done" ? f.undo?.run : undefined;
  const undoLabel = f?.kind === "done" && f.undo ? f.undo.label : t("settings.reset.undo");
  const undo = async (e: { currentTarget: HTMLElement }) => {
    const box = e.currentTarget.closest(".k-settings-window");
    if (!undoRun) return;
    onUndone();
    // the button goes: the keyboard goes on in the search field
    box?.querySelector<HTMLElement>("[data-settings-search] input")?.focus();
    await inSettings(undoRun);
  };
  const words = f?.kind === "reset" || f?.kind === "done" ? f.text : "";
  return (
    <>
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
    </>
  );
}

/**
 * Settings (Ctrl+,), built from the settings registry (plan Task 16, the owner's option A, the
 * section list). One fixed size: the header holds App | Project (Project greyed out with its
 * reason while no project is open); the line under it holds the ⋯ menu (Reset {section}, Reset
 * All, Export Settings…, Import Settings…); the tab's sections are on
 * the left, each with a badge slot for its count of changed settings; the chosen section's rows
 * are on the right, in a pane that scrolls with a kept gutter. A section with no row is hidden
 * (the Layout section's presets are a `json` setting with no control: the Layout menu manages
 * them). The Project tab's Video section shows the project's size, frame rate, duration and
 * background, read-only until M3 brings `updateSettings`.
 * Every change applies at once (no Save); Done closes. `openSettings({ settingId })` opens on that
 * setting's section with the focus in its control.
 * The footer's left holds the dialog's own feedback, one at a time, in a slot always reserved: a
 * reset ("Interface Size reset") with Undo, an export or an import (with its Undo), or a failure. It takes the place of a toast,
 * which would sit behind the modal dialog (`routeFeedback`, settings/feedback.ts).
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AnySettingDef, SectionDef, Tab } from "../../shared/settings/types.js";
import { t, userText } from "../../shared/strings/index.js";
import { getSettingsTarget, setOverlay } from "../commands/overlays.js";
import { runCommand } from "../commands/registry.js";
import { AlertIcon, ChangedIcon, CheckIcon, ErrorIcon, LockIcon, MoreIcon } from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { Dialog } from "../look/kit/Dialog.js";
import { IconButton } from "../look/kit/IconButton.js";
import { Menu } from "../look/kit/Menu.js";
import { Notice } from "../look/kit/Notice.js";
import { SectionList, type SectionListItem, sectionTabId } from "../look/kit/SectionList.js";
import { SegmentedControl } from "../look/kit/SegmentedControl.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { formatTime } from "../panels/preview/clock.js";
import { type Feedback, resetWithUndo, routeFeedback } from "../settings/feedback.js";
import { isChanged, listSections, listSettings, subscribeSettings } from "../settings/registry.js";
import { FOCUSABLE, ReadOnlyRow, SettingRow } from "../settings/SettingRow.js";
import { keyText, rowsOf, visibleSections } from "../settings/text.js";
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
  const [said, setSaid] = useState<Said>(null);
  // Counts every message of the dialog's life, never reset, so a repeat is said again.
  const count = useRef(0);
  // While open, a reset or a failed save is said in the footer; each opening starts empty.
  useEffect(() => {
    if (!open) return;
    setSaid(null);
    return routeFeedback((f) => {
      count.current += 1;
      setSaid({ f, n: count.current });
    });
  }, [open]);
  const projectOpen = useStore((s) => s.project !== null);
  const [view, setView] = useState<{ tab: Tab; section: string | undefined }>({
    tab: "app",
    section: undefined,
  });
  // Each opening starts where it was asked to (before the first paint: nothing jumps).
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once per opening
  useLayoutEffect(() => {
    if (open) setView(openView(getSettingsTarget(), projectOpen, listSettings()));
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
      document
        .querySelector<HTMLElement>(`[data-setting="${CSS.escape(id)}"] ${FOCUSABLE}`)
        ?.focus();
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
          <FooterSaid said={said} onUndone={() => setSaid(null)} />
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
      />
    </Dialog>
  );
}

function SettingsBody({
  tab,
  section,
  onSection,
}: {
  tab: Tab;
  section: string | undefined;
  onSection: (id: string) => void;
}) {
  useSettingsVersion();
  const paneId = useId();
  const shown = tabView(tab, listSections(tab), listSettings());
  const current = shown.find((s) => s.section.id === section) ?? shown[0];
  const items: SectionListItem<string>[] = shown.map(({ section: s, rows }) => {
    const changed = rows.filter((d) => isChanged(d.id)).length;
    return {
      value: s.id,
      title: keyText(s.title),
      badge:
        s.id === VIDEO
          ? { icon: <LockIcon />, words: t("settings.dialog.section.locked") }
          : changed > 0
            ? {
                icon: <ChangedIcon />,
                count: changed,
                words: t("settings.dialog.section.changed", { count: changed }),
              }
            : null,
    };
  });
  const allRows = shown.flatMap((s) => s.rows);
  return (
    <div className="k-settings" data-settings data-tab={tab}>
      <div className="k-settings-bar">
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
              onChange={onSection}
              panel={paneId}
            />
          )}
        </div>
        <div
          id={paneId}
          role="tabpanel"
          className="k-settings-pane"
          data-section={current?.section.id}
          aria-labelledby={current ? sectionTabId(paneId, current.section.id) : undefined}
        >
          {current?.section.id === VIDEO ? (
            <VideoRows />
          ) : (
            current?.rows.map((def) => <SettingRow key={def.id} def={def} />)
          )}
        </div>
      </div>
    </div>
  );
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
  const anyChanged = rows.some((d) => isChanged(d.id));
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
              onSelect: () => void resetWithUndo(rows),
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
              onSelect: () => void runCommand("app.settings.import"),
            },
          ]}
        />
      )}
    </>
  );
}

/** What the footer says, and its count: each message is a new one, said again to a screen
    reader even when its words are the same as the last (`Announce nth`). */
type Said = { f: Feedback; n: number } | null;

/**
 * The footer's feedback slot, always there (so Done never moves): a reset with Undo, something
 * done (an export, an import with its Undo), or a failure, one at a time (the newest replaces the
 * one before). Said once to a screen reader (politely, a failure at once); Undo gives the focus to
 * Done, since the button goes.
 */
function FooterSaid({ said, onUndone }: { said: Said; onUndone: () => void }) {
  const f = said?.f;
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
          as="span"
        />
      )}
      {undoRun && (
        <Button size="sm" onClick={(e) => void undo(e)} data-settings-undo>
          {undoLabel}
        </Button>
      )}
      {f?.kind === "failed" && (
        <Notice tone="bad" icon={<ErrorIcon />} text={f.error} live={false} truncate as="span" />
      )}
      <Announce nth={said?.n ?? 0}>{words}</Announce>
      <Announce urgent nth={said?.n ?? 0}>
        {f?.kind === "failed" ? t("app.error.toast", { what: f.error.what, fix: f.error.fix }) : ""}
      </Announce>
    </div>
  );
}

/** The project's video facts, read-only until M3 (`updateSettings`). */
function VideoRows() {
  const project = useStore((s) => s.project);
  const settings = (project?.load.project as { settings?: Record<string, unknown> } | undefined)
    ?.settings;
  if (!project || !settings) return null;
  const num = (k: string) => (typeof settings[k] === "number" ? (settings[k] as number) : 0);
  const background = typeof settings.background === "string" ? settings.background : "";
  return (
    <>
      <ReadOnlyRow label={t("settings.video.size.title")}>
        {t("settings.video.size.value", {
          // sizes read as 1920 × 1080, never with a thousands separator
          width: String(num("width")),
          height: String(num("height")),
        })}
      </ReadOnlyRow>
      <ReadOnlyRow label={t("settings.video.fps.title")}>
        {t("settings.video.fps.value", { fps: project.fps })}
      </ReadOnlyRow>
      <ReadOnlyRow label={t("settings.video.duration.title")}>
        {t("settings.video.duration.value", {
          frames: project.durationFrames,
          time: formatTime(project.durationFrames, project.fps),
        })}
      </ReadOnlyRow>
      <ReadOnlyRow label={t("settings.video.background.title")}>
        <span className="k-settings-swatch" style={{ backgroundColor: background }} />
        {userText(background)}
      </ReadOnlyRow>
    </>
  );
}

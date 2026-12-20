/**
 * The Preview's safe zones: the chooser's commands and the rules that keep the choice valid.
 * Safe zones are suggestions only: nothing here checks the video against them, warns or adds a
 * Live Check.
 *
 * Commands (in Ctrl+K only, `menu: false`: the toolbar chooser is their one menu, so the menu
 * bar's View menu doesn't list the same choices again):
 * - `view.safeZones.none` "Safe Zones: None";
 * - `view.safeZones.set.<id>` "Safe Zones: <name>" per entry (off when it doesn't fit the video);
 * - `view.safeZones.viewer.<id>` "Safe Zones Viewer: <viewer>" per viewer of a user entry that
 *   has several (off unless that entry is chosen);
 * - `view.safeZones.crop` "Safe Zones: Crop Marks" and `view.safeZones.showOptional` "Safe Zones:
 *   Show Optional Areas" (off while None is chosen);
 * - `view.safeZones.edit` "Edit Safe Zones…": opens a separate library draft in the main window;
 * - `view.safeZones.showFolder` "Show Safe Zones Folder": opens the library folder (made if
 *   missing) in the file manager.
 * The entry and viewer commands follow the library: they are registered again whenever it is read.
 *
 * Both are settings (Task 18), read and written through the settings registry:
 * - "Show Optional Areas" is the user setting `kinetic.preview.safeZones.showOptional` (also a
 *   row in Settings, Preview section);
 * - the chosen entry is remembered per project in the project-local setting
 *   `kinetic.preview.safeZones.lastSet` (`.kinetic/prefs.json`, never project.json): choosing an
 *   entry (None too) writes it; a newly opened project gets its remembered entry on its first
 *   frame (main sends the prefs with the open payload). A remembered entry that no longer exists or doesn't fit the
 *   video shows as None and stays remembered, so it comes back if its file does. The viewer and
 *   the crop marks are this session's view only.
 */

import type { FolderFailure } from "../../../shared/bridge.js";
import { ipcMessage } from "../../../shared/project-error.js";
import {
  coreSetting,
  SAFE_ZONES_LAST_SET_ID,
  SAFE_ZONES_SHOW_OPTIONAL_ID,
} from "../../../shared/settings/core.js";
import { t, type UiText, userText } from "../../../shared/strings/index.js";
import { setOverlay } from "../../commands/overlays.js";
import { type Command, getCommands, registerCommand, runCommand } from "../../commands/registry.js";
import { sendDiag } from "../../diagnostics.js";
import { appendOutput } from "../../output/log.js";
import {
  appFits,
  type ZoneApp,
  type ZoneChoice,
  zoneApps,
  zoneChoice,
} from "../../safe-zones/apps.js";
import { subscribeZoneSets, zoneSetFile, zoneSets } from "../../safe-zones/library.js";
import { saveSetting } from "../../settings/feedback.js";
import { getValue, SettingRefused, setValue, subscribeSettings } from "../../settings/registry.js";
import { useStore } from "../../store.js";
import { videoSizeOf } from "../../video-size.js";
import { focusAppWindow, MAIN_WINDOW } from "../../window-scope.js";
import { CMD } from "./safe-zones-menu.js";

const s = () => useStore.getState();
const hasProject = () => s().project !== null;
const videoSize = () => videoSizeOf(s().project?.load.project);

/** The chooser's entries for the library as it is now. */
export function currentZoneApps(): ZoneApp[] {
  return zoneApps(zoneSets(), zoneSetFile);
}

/** The chosen entry, if it still exists. */
export function chosenZoneApp(apps: readonly ZoneApp[] = currentZoneApps()): ZoneApp | null {
  const id = s().view.safeZones.set;
  return apps.find((a) => a.id === id) ?? null;
}

/** What shows as chosen now (`zoneChoice`): the palette's checks read what the chooser shows. */
function shownChoice(): ZoneChoice {
  return zoneChoice(currentZoneApps(), s().view.safeZones, videoSize());
}

/** A choice that no longer exists (its file is gone) or doesn't fit the video becomes None. */
export function checkSafeZonesChoice(): void {
  const { set, viewer } = s().view.safeZones;
  if (set === null) return;
  const app = chosenZoneApp();
  if (!app || (hasProject() && !appFits(app, videoSize())))
    s().setSafeZones({ set: null, viewer: null });
  else if (viewer !== null && !app.viewers.some((v) => v.id === viewer))
    s().setSafeZones({ viewer: null });
}

/** The entry remembered for the open project (null: None, or no project open). */
function rememberedSet(): string | null {
  const v = getValue(SAFE_ZONES_LAST_SET_ID);
  return typeof v === "string" ? v : null;
}

/**
 * Shows the project's remembered entry while nothing is chosen, if it exists and fits the video
 * (a newly opened project, its prefs just read; or the entry's file back in the library). Then
 * keeps the choice valid (`checkSafeZonesChoice`).
 */
export function syncSafeZonesChoice(): void {
  const remembered = rememberedSet();
  if (s().view.safeZones.set === null && remembered !== null && hasProject()) {
    const app = currentZoneApps().find((a) => a.id === remembered);
    if (app && appFits(app, videoSize())) s().setSafeZones({ set: remembered, viewer: null });
  }
  checkSafeZonesChoice();
}

/**
 * Chooses an entry (null: None) and remembers it for the open project. Remembering is a side
 * effect the user never asked for: if it fails (or is refused) the choice stays on screen, and
 * only the diagnostics log says so, never a toast.
 */
export function chooseSafeZones(id: string | null): void {
  s().setSafeZones({ set: id, viewer: null });
  if (!hasProject()) return;
  setValue(SAFE_ZONES_LAST_SET_ID, id).catch((e: unknown) => {
    sendDiag({
      type: "log",
      payload: {
        t: new Date().toISOString(),
        level: "warn",
        proc: "ui",
        msg:
          e instanceof SettingRefused
            ? "Couldn't remember the chosen safe zones: no project prefs to write"
            : "Couldn't remember the chosen safe zones",
        data: { error: String(e) },
      },
    });
  });
}

/** Turns Show Optional Areas over (the user setting); a failed save says so and puts it back. */
export function toggleSafeZonesShowOptional(): Promise<boolean> {
  const def = coreSetting(SAFE_ZONES_SHOW_OPTIONAL_ID, "boolean");
  return saveSetting(def, getValue(def.id) !== true);
}

/** Output's words (console text, English by design) for a folder that couldn't be shown. */
const FOLDER_FAILED = "Couldn't show the safe zones folder";

/** What to do, in the window's language: from main's `step` (never its English words). */
export function folderFix(step: FolderFailure["step"] | null): UiText<"errorFix"> {
  switch (step?.key) {
    case "allowWriting":
      return t("safeZones.folder.fix.allowWriting", { folder: userText(step.folder) });
    case "makeIt":
      return t("safeZones.folder.fix.makeIt", { folder: userText(step.folder) });
    case "openIt":
      return t("safeZones.folder.fix.openIt", { folder: userText(step.folder) });
    case "removeLink":
      return t("safeZones.folder.fix.removeLink");
    case "moveFile":
      return t("safeZones.folder.fix.moveFile");
    case "restart":
      return t("safeZones.folder.fix.restart");
    default:
      return t("safeZones.folder.fix.retry");
  }
}

/** Opens the safe zones folder in the file manager. A failure is said twice: the whole reason in
    Output (English), and one toast with what failed and the fix (translated). */
export async function showSafeZonesFolder(): Promise<void> {
  let failure: { reason: string; fix: string; step: FolderFailure["step"] | null } | null;
  try {
    failure = await window.kinetic.library.showSafeZonesFolder();
  } catch (e) {
    failure = { reason: ipcMessage(e), fix: "Try again.", step: null };
  }
  if (!failure) return;
  const reason = /[.!?]$/.test(failure.reason) ? failure.reason : `${failure.reason}.`;
  appendOutput({
    level: "error",
    source: "Safe zones",
    text: `${FOLDER_FAILED}: ${reason} ${failure.fix}`,
  });
  useStore
    .getState()
    .toast(
      t("app.error.toast", { what: t("safeZones.folder.failed"), fix: folderFix(failure.step) }),
      "bad",
    );
}

/** The commands for each entry and viewer of the library as it is now. */
function libraryCommands(): Command[] {
  const apps = currentZoneApps();
  const out: Command[] = [];
  for (const a of apps) {
    out.push({
      id: CMD.set(a.id),
      get title() {
        return t("command.safeZones.set", { set: userText(a.name) });
      },
      get does() {
        return t("command.safeZones.set.does", { set: userText(a.name) });
      },
      category: "View",
      menu: false,
      needsProject: true,
      when: () => hasProject() && appFits(a, videoSize()),
      // one of: the palette checks the chosen set
      checked: () => shownChoice().app?.id === a.id,
      run: () => chooseSafeZones(a.id),
    });
    if (a.user && a.viewers.length > 1)
      for (const v of a.viewers)
        out.push({
          id: CMD.viewer(v.id),
          get title() {
            return t("command.safeZones.viewer", { viewer: userText(v.name) });
          },
          get does() {
            return t("command.safeZones.viewer.does", { viewer: userText(v.name) });
          },
          category: "View",
          menu: false,
          needsProject: true,
          // with its set's row: shown while that set is the one shown (it fits the video)
          when: () => hasProject() && shownChoice().app?.id === a.id,
          checked: () => shownChoice().viewer?.id === v.id,
          run: () => s().setSafeZones({ viewer: v.id }),
        });
  }
  return out;
}

const chosen = () => hasProject() && shownChoice().app !== null;

/**
 * Runs a chooser item's command. The chooser's list is frozen while it is open, so a set whose
 * file left the library during a slow read keeps its row after its command is gone: choosing that
 * row does nothing (runCommand would reject for an id that isn't registered).
 */
export async function runZoneCommand(id: string): Promise<void> {
  if (!getCommands().some((c) => c.id === id)) return;
  await runCommand(id);
}

export function registerSafeZoneCommands(): () => void {
  const fixed: Command[] = [
    {
      id: CMD.none,
      get title() {
        return t("command.safeZones.set", { set: t("safeZones.none") });
      },
      get does() {
        return t("command.safeZones.none.does");
      },
      category: "View",
      menu: false,
      needsProject: true,
      // hidden with the sets on the start screen (the one-of rows come and go together)
      when: hasProject,
      checked: () => shownChoice().app === null,
      run: () => chooseSafeZones(null),
    },
    {
      id: CMD.crop,
      get title() {
        return t("command.safeZones.crop");
      },
      category: "View",
      menu: false,
      needsProject: true,
      when: chosen,
      // the menu's check: the crop marks of this session's view
      checked: () => s().view.safeZones.crop,
      run: () => s().setSafeZones({ crop: !s().view.safeZones.crop }),
    },
    {
      id: CMD.showOptional,
      get title() {
        return t("command.safeZones.optional");
      },
      category: "View",
      menu: false,
      needsProject: true,
      when: chosen,
      // the menu's check: the user setting
      checked: () => getValue(SAFE_ZONES_SHOW_OPTIONAL_ID) === true,
      run: async () => {
        await toggleSafeZonesShowOptional();
      },
    },
    {
      id: CMD.edit,
      get title() {
        return t("command.safeZones.edit");
      },
      get does() {
        return t("command.safeZones.edit.does");
      },
      opens: true,
      category: "View",
      menu: false,
      needsProject: true,
      run: () => {
        setOverlay("zoneEditor", { in: MAIN_WINDOW });
        focusAppWindow(MAIN_WINDOW);
      },
    },
    {
      id: CMD.showFolder,
      get title() {
        return t("command.safeZones.showFolder");
      },
      opens: true,
      get does() {
        return t("command.safeZones.showFolder.does");
      },
      category: "View",
      menu: false,
      run: showSafeZonesFolder,
    },
  ];
  const offFixed = fixed.map((c) => registerCommand(c));
  let offLibrary: (() => void)[] = [];
  const syncLibrary = () => {
    for (const off of offLibrary) off();
    offLibrary = libraryCommands().map((c) => registerCommand(c));
    syncSafeZonesChoice();
  };
  syncLibrary();
  const offSets = subscribeZoneSets(syncLibrary);
  // A new project (or a new video size) may not fit the chosen set any more, or may now fit the
  // remembered one.
  const offStore = useStore.subscribe((now, before) => {
    if (now.project?.load !== before.project?.load) syncSafeZonesChoice();
  });
  // The project's prefs read: its remembered entry fills an empty choice. It never clears one: a
  // failed remember puts the old value back, and the chosen set stays (a project switch starts at
  // None anyway, `applyPayload` in store.ts).
  let remembered = rememberedSet();
  const offSettings = subscribeSettings(() => {
    const now = rememberedSet();
    if (now === remembered) return;
    remembered = now;
    syncSafeZonesChoice();
  });
  return () => {
    offSettings();
    offStore();
    offSets();
    for (const off of offLibrary) off();
    for (const off of offFixed) off();
  };
}

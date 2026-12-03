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
 * - `view.safeZones.showFolder` "Show Safe Zones Folder": opens the library folder (made if
 *   missing) in the file manager.
 * The entry and viewer commands follow the library: they are registered again whenever it is read.
 *
 * "Show Optional Areas" is remembered per user with the layout (`safeZonesShowOptional` in
 * settings.json, not project state): read at start, written through `window.kinetic.settings`.
 */

import { ipcMessage } from "../../../shared/project-error.js";
import { type Command, getCommands, registerCommand, runCommand } from "../../commands/registry.js";
import { appendOutput } from "../../output/log.js";
import { appFits, type ZoneApp, zoneApps } from "../../safe-zones/apps.js";
import { subscribeZoneSets, zoneSetFile, zoneSets } from "../../safe-zones/library.js";
import { useStore } from "../../store.js";
import { videoSizeOf } from "../../video-size.js";
import { CMD, CROP_MARKS, SAFE_ZONES, SHOW_FOLDER, SHOW_OPTIONAL } from "./safe-zones-menu.js";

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

export function chooseSafeZones(id: string | null): void {
  s().setSafeZones({ set: id, viewer: null });
}

export function toggleSafeZonesShowOptional(): void {
  const on = !s().safeZonesShowOptional;
  s().setSafeZonesShowOptional(on);
  void window.kinetic.settings.update({ safeZonesShowOptional: on }).catch(() => {});
}

/** Reads the remembered "Show Optional Areas" into the store (at start). */
export async function loadSafeZonesShowOptional(): Promise<void> {
  try {
    const v = (await window.kinetic.settings.get()).safeZonesShowOptional;
    if (typeof v === "boolean") s().setSafeZonesShowOptional(v);
  } catch {
    // settings unreadable: the default (on) stays
  }
}

const FOLDER_FAILED = "Couldn't show the safe zones folder";

/** Opens the safe zones folder in the file manager. A failure is said twice: the whole reason in
    Output, and one toast with what failed and the fix. */
export async function showSafeZonesFolder(): Promise<void> {
  let failure: { reason: string; fix: string } | null;
  try {
    failure = await window.kinetic.library.showSafeZonesFolder();
  } catch (e) {
    failure = { reason: ipcMessage(e), fix: "Try again." };
  }
  if (!failure) return;
  const reason = /[.!?]$/.test(failure.reason) ? failure.reason : `${failure.reason}.`;
  appendOutput({
    level: "error",
    source: "Safe zones",
    text: `${FOLDER_FAILED}: ${reason} ${failure.fix}`,
  });
  useStore.getState().toast(`${FOLDER_FAILED}. ${failure.fix}`, "bad");
}

/** The commands for each entry and viewer of the library as it is now. */
function libraryCommands(): Command[] {
  const apps = currentZoneApps();
  const out: Command[] = [];
  for (const a of apps) {
    out.push({
      id: CMD.set(a.id),
      title: `${SAFE_ZONES}: ${a.name}`,
      category: "View",
      menu: false,
      when: () => hasProject() && appFits(a, videoSize()),
      run: () => chooseSafeZones(a.id),
    });
    if (a.user && a.viewers.length > 1)
      for (const v of a.viewers)
        out.push({
          id: CMD.viewer(v.id),
          title: `${SAFE_ZONES} Viewer: ${v.name}`,
          category: "View",
          menu: false,
          when: () => hasProject() && s().view.safeZones.set === a.id,
          run: () => s().setSafeZones({ viewer: v.id }),
        });
  }
  return out;
}

const chosen = () => hasProject() && chosenZoneApp() !== null;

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
      title: `${SAFE_ZONES}: None`,
      category: "View",
      menu: false,
      run: () => chooseSafeZones(null),
    },
    {
      id: CMD.crop,
      title: `${SAFE_ZONES}: ${CROP_MARKS}`,
      category: "View",
      menu: false,
      when: chosen,
      run: () => s().setSafeZones({ crop: !s().view.safeZones.crop }),
    },
    {
      id: CMD.showOptional,
      title: `${SAFE_ZONES}: ${SHOW_OPTIONAL}`,
      category: "View",
      menu: false,
      when: chosen,
      run: toggleSafeZonesShowOptional,
    },
    {
      id: CMD.showFolder,
      title: SHOW_FOLDER,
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
    checkSafeZonesChoice();
  };
  syncLibrary();
  const offSets = subscribeZoneSets(syncLibrary);
  // A new project (or a new video size) may not fit the chosen set any more.
  const offStore = useStore.subscribe((now, before) => {
    if (now.project?.load !== before.project?.load) checkSafeZonesChoice();
  });
  return () => {
    offStore();
    offSets();
    for (const off of offLibrary) off();
    for (const off of offFixed) off();
  };
}

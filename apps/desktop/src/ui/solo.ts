/**
 * The open project's soloed tracks (#55; the rule: `shared/solo.ts`): read and set the
 * project-local setting `kinetic.timeline.solo`. Setting it writes `.kinetic/prefs.json` only:
 * no project change, no history entry. A failed write says so once (`saveSetting`) and the solo
 * stays as it was.
 */
import { useSyncExternalStore } from "react";
import { coreSetting, TIMELINE_SOLO_ID } from "../shared/settings/core.js";
import { resetSetting, saveSetting } from "./settings/feedback.js";
import { getValue, subscribeSettings } from "./settings/registry.js";

const NONE: readonly string[] = [];
let read: { raw: unknown; ids: readonly string[] } = { raw: undefined, ids: NONE };

/** The soloed tracks' ids (none while no project is open). The same array until it changes. */
export function soloTracks(): readonly string[] {
  const raw = getValue(TIMELINE_SOLO_ID);
  if (raw !== read.raw)
    read = {
      raw,
      ids: Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : NONE,
    };
  return read.ids;
}

export const useSoloTracks = (): readonly string[] =>
  useSyncExternalStore(subscribeSettings, soloTracks);

/** Solos `track` (on) or takes its solo off; the other soloed tracks stay. */
export function setTrackSolo(track: string, on: boolean): Promise<boolean> {
  const now = soloTracks();
  if (now.includes(track) === on) return Promise.resolve(true);
  const next = on ? [...now, track] : now.filter((t) => t !== track);
  const def = coreSetting(TIMELINE_SOLO_ID, "json");
  // none left: the setting goes back to its default, so prefs.json keeps no empty list
  return next.length > 0 ? saveSetting(def, next) : resetSetting(def);
}

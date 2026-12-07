/**
 * The open project's soloed tracks (#55; the rule: `shared/solo.ts`): read and set the
 * project-local setting `kinetic.timeline.solo`. Setting it writes `.kinetic/prefs.json` only:
 * no project change, no history entry. A failed write says so once (`saveSetting`) and the solo
 * stays as it was.
 */
import { useMemo, useSyncExternalStore } from "react";
import { coreSetting, TIMELINE_SOLO_ID } from "../shared/settings/core.js";
import { soloedTracks } from "../shared/solo.js";
import { resetSetting, saveSetting } from "./settings/feedback.js";
import { getValue, subscribeSettings } from "./settings/registry.js";
import { useStore } from "./store.js";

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

type Soloed = readonly { id: string; name: string }[];

/** The open project's tracks as its document holds them (none while no project is open). */
function tracksOf(doc: unknown): readonly Record<string, unknown>[] {
  const tracks =
    typeof doc === "object" && doc !== null ? (doc as { tracks?: unknown }).tracks : undefined;
  return Array.isArray(tracks)
    ? tracks.filter((t): t is Record<string, unknown> => typeof t === "object" && t !== null)
    : [];
}

/** The open project's soloed tracks that exist, with their names (`soloedTracks`). */
export function soloedNow(): Soloed {
  return soloedTracks(tracksOf(useStore.getState().project?.load.project), soloTracks());
}

/** `soloedNow` as a React hook: the same array until the tracks or the solo change. */
export function useSoloed(): Soloed {
  const doc = useStore((s) => s.project?.load.project);
  const solo = useSoloTracks();
  return useMemo(() => soloedTracks(tracksOf(doc), solo), [doc, solo]);
}

/** Turns solo off for every track: the setting back to its default (Turn Off Solo, the status
    bar's solo badge). */
export function turnOffSolo(): Promise<boolean> {
  return resetSetting(coreSetting(TIMELINE_SOLO_ID, "json"));
}

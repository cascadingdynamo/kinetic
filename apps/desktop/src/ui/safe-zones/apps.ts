/**
 * The chooser's entries (owner, 2026-12-02): one per app, never one per phone. A built-in app is
 * the worst case over every phone of its viewers (`BUILTIN_APPS`: TikTok joins Android and iPhone;
 * Reels is the main feed only). Each user set is its own entry, except that the user's sets with
 * the same `app` are one entry whose sets are its viewers (the Viewer group); only one viewer is
 * drawn at a time.
 *
 * Which video an entry fits: the built-ins fit 9:16 only. A user entry whose screens are all
 * taller than wide fits vertical video, all wider than tall fits landscape video, anything else
 * fits every video.
 */
import { BUILTIN_APPS, BUILTIN_SETS } from "../../shared/safe-zones/builtins.js";
import type { Viewer } from "../../shared/safe-zones/core.js";
import type { ZoneSet } from "../../shared/safe-zones/schema.js";
import { t, type UiText } from "../../shared/strings/index.js";
import { safeAreasApply } from "../video-size.js";
import { phonesOf } from "./library.js";

export interface AppViewer {
  /** The set's id. */
  id: string;
  /** The viewer's name ("Stories"; "Main Feed" when the set names none). */
  name: string;
  set: ZoneSet;
}

export interface ZoneApp {
  /** A built-in app's id ("reels"), or the id of a user entry's first set. */
  id: string;
  name: string;
  user: boolean;
  /** The user entry's (first) file name. */
  file?: string;
  viewers: AppViewer[];
  /** Region ids left out of the drawing. */
  omit: readonly string[];
  shape: "9:16" | "tall" | "wide" | "any";
}

const viewerOf = (set: ZoneSet): AppViewer => ({
  id: set.id,
  name: set.viewer ?? t("safeZones.mainFeed"),
  set,
});

function shapeOf(sets: readonly ZoneSet[]): ZoneApp["shape"] {
  const screens = sets.flatMap((s) => phonesOf(s));
  if (screens.length > 0 && screens.every((d) => d.h > d.w)) return "tall";
  if (screens.length > 0 && screens.every((d) => d.w > d.h)) return "wide";
  return "any";
}

/** The entries for `sets` (the registry's order: the built-ins, then the user's by file name). */
export function zoneApps(
  sets: readonly ZoneSet[],
  fileOf: (id: string) => string | undefined,
): ZoneApp[] {
  const builtinIds = new Set(BUILTIN_SETS.map((s) => s.id));
  const out: ZoneApp[] = [];
  for (const a of BUILTIN_APPS) {
    const viewers = a.viewers
      .map((id) => sets.find((s) => s.id === id))
      .filter((s): s is ZoneSet => s !== undefined)
      .map(viewerOf);
    if (viewers.length > 0)
      out.push({ id: a.id, name: a.name, user: false, viewers, omit: a.omit ?? [], shape: "9:16" });
  }
  const byApp = new Map<string, ZoneApp>();
  for (const s of sets) {
    if (builtinIds.has(s.id)) continue;
    const grouped = s.app === undefined ? undefined : byApp.get(s.app);
    if (grouped) {
      grouped.viewers.push(viewerOf(s));
      continue;
    }
    const file = fileOf(s.id);
    const entry: ZoneApp = {
      id: s.id,
      name: s.name,
      user: true,
      ...(file === undefined ? {} : { file }),
      viewers: [viewerOf(s)],
      omit: [],
      shape: "any",
    };
    if (s.app !== undefined) byApp.set(s.app, entry);
    out.push(entry);
  }
  for (const e of out) if (e.user) e.shape = shapeOf(e.viewers.map((v) => v.set));
  return out;
}

/** Can the entry be drawn on a video of this size? */
export function appFits(app: ZoneApp, video: { width: number; height: number }): boolean {
  if (app.shape === "9:16") return safeAreasApply(video.width, video.height);
  if (app.shape === "tall") return video.height > video.width;
  if (app.shape === "wide") return video.width > video.height;
  return true;
}

/** Why an entry that doesn't fit is greyed out (its tooltip and accessible description). */
export function unfitReason(app: ZoneApp): UiText<"description"> {
  // The built-ins fit 9:16 only; a user's tall set fits any video taller than wide (4:5 too).
  if (app.shape === "wide") return t("safeZones.unfit.wide");
  return app.shape === "tall" ? t("safeZones.unfit.tall") : t("safeZones.unfit.square");
}

/** The viewers drawn: every one of a built-in app; one of a user entry (the chosen one, else the
    first). */
export function appViewers(app: ZoneApp, viewer: string | null): AppViewer[] {
  if (!app.user) return app.viewers;
  const v = app.viewers.find((x) => x.id === viewer) ?? app.viewers[0];
  return v ? [v] : [];
}

/** What shows as chosen (`zoneChoice`). */
export interface ZoneChoice {
  /** The chosen entry; null (None) when nothing is chosen, it is gone or it doesn't fit. */
  app: ZoneApp | null;
  /** A user entry's viewer: the chosen one, else the first (the one drawn). Null for a built-in
      app, which draws every viewer. */
  viewer: AppViewer | null;
}

/**
 * What shows as chosen, from the view state: one reading for the drawing, the chooser, its
 * toolbar button and the palette's checks, so none of them disagrees with another. A set that is
 * gone or doesn't fit the video shows as None (it stays in the state and comes back when it fits).
 */
export function zoneChoice(
  apps: readonly ZoneApp[],
  state: { set: string | null; viewer: string | null },
  video: { width: number; height: number },
): ZoneChoice {
  const app = apps.find((a) => a.id === state.set);
  if (!app || !appFits(app, video)) return { app: null, viewer: null };
  return { app, viewer: app.user ? (appViewers(app, state.viewer)[0] ?? null) : null };
}

/** The viewers as core's worst case takes them: each set without the omitted regions (and
    without its optional ones when those are off), with its phones. */
export function viewersToDraw(
  viewers: readonly AppViewer[],
  omit: readonly string[],
  showOptional: boolean,
): Viewer[] {
  return viewers.map((v) => ({
    set: {
      ...v.set,
      regions: v.set.regions.filter((r) => !omit.includes(r.id) && (showOptional || !r.sometimes)),
    },
    screens: phonesOf(v.set),
  }));
}

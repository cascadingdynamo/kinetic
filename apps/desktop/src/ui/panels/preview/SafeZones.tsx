/**
 * The safe-zone overlay (design §8.3), drawn over the picture in video pixels. Suggestions only:
 * nothing is checked against them. The editor draws a set with the same `ZonePicture`.
 */
import { useMemo, useSyncExternalStore } from "react";
import { SAFE_ZONES_SHOW_OPTIONAL_ID } from "../../../shared/settings/core.js";
import {
  appViewers,
  viewersToDraw,
  type ZoneApp,
  zoneApps,
  zoneChoice,
} from "../../safe-zones/apps.js";
import { zoneDrawing } from "../../safe-zones/drawing.js";
import { subscribeZoneSets, zoneSetFile, zoneSets } from "../../safe-zones/library.js";
import { ZonePicture } from "../../safe-zones/ZonePicture.js";
import { useSetting } from "../../settings/use-setting.js";
import { useStore } from "../../store.js";

/** The chooser's entries, kept current with the library. */
export function useZoneApps(): ZoneApp[] {
  const sets = useSyncExternalStore(subscribeZoneSets, zoneSets);
  return useMemo(() => zoneApps(sets, zoneSetFile), [sets]);
}

/** Draws the chosen set, if it fits this video (else nothing). */
export function SafeZonesOverlay({ width, height }: { width: number; height: number }) {
  const apps = useZoneApps();
  const choice = useStore((s) => s.view.safeZones);
  const showOptional = useSetting<boolean>(SAFE_ZONES_SHOW_OPTIONAL_ID);
  const app = zoneChoice(apps, choice, { width, height }).app;
  const d = useMemo(
    () =>
      app
        ? zoneDrawing(
            viewersToDraw(appViewers(app, choice.viewer), app.omit, showOptional),
            choice.crop,
            { w: width, h: height },
          )
        : null,
    [app, choice.viewer, choice.crop, showOptional, width, height],
  );
  if (!app || !d) return null;
  return (
    <div className="k-safe" data-safe-zones={app.id} aria-hidden="true">
      <ZonePicture drawing={d} />
    </div>
  );
}

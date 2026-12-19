/**
 * The safe-zone overlay (design §8.3), drawn over the picture in video pixels (the drawing scales
 * with the zoom): a veil over what always covers the video, a 45° hatch over what covers it only
 * sometimes, faint sketches of each app's buttons and captions, the Safe and Safest outlines and
 * the crop marks. No words and no phone frame; every mark is the text colour at a low strength,
 * so nothing reads as a warning. Suggestions only: nothing is checked against them.
 * The shapes come from `safe-zones-draw.ts`.
 */
import { useId, useMemo, useSyncExternalStore } from "react";
import { SAFE_ZONES_SHOW_OPTIONAL_ID } from "../../../shared/settings/core.js";
import { appViewers, type ZoneApp, zoneApps, zoneChoice } from "../../safe-zones/apps.js";
import { subscribeZoneSets, zoneSetFile, zoneSets } from "../../safe-zones/library.js";
import { useSetting } from "../../settings/use-setting.js";
import { useStore } from "../../store.js";
import { zoneDrawing } from "./safe-zones-draw.js";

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
  const hatchId = useId();
  const app = zoneChoice(apps, choice, { width, height }).app;
  const d = useMemo(
    () =>
      app
        ? zoneDrawing(appViewers(app, choice.viewer), app.omit, showOptional, choice.crop, {
            w: width,
            h: height,
          })
        : null,
    [app, choice.viewer, choice.crop, showOptional, width, height],
  );
  if (!app || !d) return null;
  return (
    <div className="k-safe" data-safe-zones={app.id} aria-hidden="true">
      <svg
        className="k-safe-svg"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        focusable="false"
        aria-hidden="true"
      >
        <defs>
          <pattern
            id={hatchId}
            width={d.hatchSize}
            height={d.hatchSize}
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect className="k-safe-hatch-bar" width={d.hatchBar} height={d.hatchSize} />
          </pattern>
        </defs>
        <path className="k-safe-veil" d={d.veil} data-safe-veil />
        {d.hatch && (
          <path className="k-safe-hatch" d={d.hatch} fill={`url(#${hatchId})`} data-safe-hatch />
        )}
        <g className="k-safe-sketch">
          {d.sketches.map((g, i) =>
            g.kind === "rect" ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: sketches are redrawn whole, never reordered
              <rect key={i} x={g.x} y={g.y} width={g.w} height={g.h} rx={g.rx} />
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: as above
              <circle key={i} cx={g.cx} cy={g.cy} r={g.r} />
            ),
          )}
        </g>
        <path
          className="k-safe-line"
          d={d.safe}
          vectorEffect="non-scaling-stroke"
          data-safe-line="safe"
        />
        {d.safest && (
          <path
            className="k-safe-line-faint"
            d={d.safest}
            vectorEffect="non-scaling-stroke"
            data-safe-line="safest"
          />
        )}
        {d.crop && (
          <g className="k-safe-crop" data-safe-crop>
            {d.crop.x.map((x) => (
              <line
                key={x}
                className="k-safe-crop-line"
                x1={x}
                y1={0}
                x2={x}
                y2={height}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {d.crop.y.map((y) => (
              <line
                key={y}
                className="k-safe-crop-line"
                x1={0}
                y1={y}
                x2={width}
                y2={y}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <path d={d.crop.ticks} vectorEffect="non-scaling-stroke" />
          </g>
        )}
      </svg>
    </div>
  );
}

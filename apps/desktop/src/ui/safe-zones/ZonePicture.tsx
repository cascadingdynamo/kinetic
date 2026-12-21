/**
 * The one picture of a set's areas, used by the Preview's overlay and the editor: a veil over what
 * always covers the video, a 45° hatch over what covers it only sometimes, faint sketches of each
 * app's buttons and captions, the Safe and Safest outlines and the crop marks. No words and no
 * phone frame; every mark is the text colour at a low strength, so nothing reads as a warning.
 * The shapes come from `drawing.ts`, in video pixels, so the picture scales with the zoom.
 */
import { useId } from "react";
import type { ZoneDrawing } from "./drawing.js";
import "./zone-picture.css";

function Hatch({ id, size, bar }: { id: string; size: number; bar: number }) {
  return (
    <defs>
      <pattern
        id={id}
        width={size}
        height={size}
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect className="k-safe-hatch-bar" width={bar} height={size} />
      </pattern>
    </defs>
  );
}

/** Fills its box. The caller places it over the video. */
export function ZonePicture({ drawing: d }: { drawing: ZoneDrawing }) {
  const hatchId = useId();
  return (
    <svg
      className="k-safe-svg"
      viewBox={`0 0 ${d.w} ${d.h}`}
      preserveAspectRatio="none"
      focusable="false"
      aria-hidden="true"
    >
      <Hatch id={hatchId} size={d.hatchSize} bar={d.hatchBar} />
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
              y2={d.h}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {d.crop.y.map((y) => (
            <line
              key={y}
              className="k-safe-crop-line"
              x1={0}
              y1={y}
              x2={d.w}
              y2={y}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <path d={d.crop.ticks} vectorEffect="non-scaling-stroke" />
        </g>
      )}
    </svg>
  );
}

/** An area's swatch in a list: veiled when it always covers the video, hatched when sometimes. */
export function ZoneKey({ optional }: { optional: boolean }) {
  const hatchId = useId();
  return (
    <svg className="k-safe-key" focusable="false" aria-hidden="true">
      {optional && <Hatch id={hatchId} size={5} bar={2} />}
      <rect
        className={optional ? undefined : "k-safe-veil"}
        fill={optional ? `url(#${hatchId})` : undefined}
        width="100%"
        height="100%"
      />
    </svg>
  );
}

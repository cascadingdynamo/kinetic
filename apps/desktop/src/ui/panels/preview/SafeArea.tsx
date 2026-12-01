/**
 * Safe-area overlays: where each app's own buttons, captions and bars cover a vertical video.
 * The shaded bands are covered; keep text and faces inside the outlined box.
 *
 * THE INSETS LIVE HERE, AND ONLY HERE: fractions of the video's width (left, right) and height
 * (top, bottom), so they fit any resolution. They are approximations of each platform's published
 * guidance for 1080×1920 and change from time to time; the owner reviews them at check-in 2.
 */
import type { SafeArea } from "../../store.js";

export interface SafeAreaSpec {
  id: Exclude<SafeArea, "none">;
  name: string;
  /** Covered fraction from each edge. */
  insets: { top: number; right: number; bottom: number; left: number };
}

export const SAFE_AREAS: readonly SafeAreaSpec[] = [
  // TikTok: status and tabs at the top; caption, sound and the side buttons at the bottom right.
  { id: "tiktok", name: "TikTok", insets: { top: 0.08, right: 0.12, bottom: 0.2, left: 0.06 } },
  // YouTube Shorts: title, channel and the subscribe row at the bottom; buttons on the right.
  {
    id: "shorts",
    name: "YouTube Shorts",
    insets: { top: 0.08, right: 0.14, bottom: 0.21, left: 0.05 },
  },
  // Instagram Reels: Meta's guidance is 14% top, 35% bottom and 6% at each side.
  {
    id: "reels",
    name: "Instagram Reels",
    insets: { top: 0.14, right: 0.06, bottom: 0.35, left: 0.06 },
  },
];

export function safeAreaSpec(id: SafeArea): SafeAreaSpec | undefined {
  return SAFE_AREAS.find((a) => a.id === id);
}

/** Drawn over the picture in video pixels (the SVG scales with the zoom). */
export function SafeAreaOverlay({
  area,
  width,
  height,
}: {
  area: SafeArea;
  width: number;
  height: number;
}) {
  const spec = safeAreaSpec(area);
  if (!spec) return null;
  const { top, right, bottom, left } = spec.insets;
  const x = left * width;
  const y = top * height;
  const w = width * (1 - left - right);
  const h = height * (1 - top - bottom);
  // The covered band: the whole frame minus the safe box (even-odd fill).
  const band = `M0 0H${width}V${height}H0Z M${x} ${y}V${y + h}H${x + w}V${y}Z`;
  return (
    <div className="k-safe" data-safe-area={spec.id} aria-hidden="true">
      <svg
        className="k-safe-svg"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        focusable="false"
        aria-hidden="true"
      >
        <title>{spec.name} safe area</title>
        <path className="k-safe-band" d={band} fillRule="evenodd" />
        <rect
          className="k-safe-box"
          x={x}
          y={y}
          width={w}
          height={h}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span className="k-safe-label" style={{ left: `${left * 100}%`, top: `${top * 100}%` }}>
        {spec.name} safe area
      </span>
    </div>
  );
}

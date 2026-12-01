/** Graphics in a crash report, in words (used by Copy as text and the viewer). No Node. */

/** The GPU features worth one line, in the user's words. */
const GPU_FEATURES: [key: string, name: string][] = [
  ["gpu_compositing", "GPU compositing"],
  ["webgl", "WebGL"],
  ["rasterization", "rasterization"],
  ["video_decode", "video decode"],
];

/**
 * One line about graphics from Electron's GPU feature status ("GPU compositing on, WebGL on,
 * rasterization off"), the note Kinetic stored when it couldn't read it, or undefined (old
 * reports, or nothing recognisable). Report files are not re-validated, so `gpu` is unknown.
 */
export function graphicsSummary(gpu: unknown): string | undefined {
  if (typeof gpu === "string") return gpu || undefined;
  if (typeof gpu !== "object" || gpu === null) return undefined;
  const status = gpu as Record<string, unknown>;
  const parts = GPU_FEATURES.flatMap(([key, name]) => {
    const v = status[key];
    if (typeof v !== "string") return [];
    return [`${name} ${v.startsWith("enabled") ? "on" : "off"}`];
  });
  return parts.length > 0 ? parts.join(", ") : undefined;
}

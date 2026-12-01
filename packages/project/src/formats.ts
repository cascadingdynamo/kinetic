/** Popular video sizes by name. Any size works in project.json; these are the named ones. */
export interface VideoFormat {
  id: string;
  name: string;
  width: number;
  height: number;
  /** Aspect ratio as "w:h". */
  aspect: string;
  /** Where this size is usually used; empty when there is no single answer. */
  use: string;
}

const f = (
  id: string,
  name: string,
  width: number,
  height: number,
  aspect: string,
  use = "",
): VideoFormat => ({ id, name, width, height, aspect, use });

export const VIDEO_FORMATS: readonly VideoFormat[] = [
  f("720p", "720p HD", 1280, 720, "16:9", "YouTube, screens"),
  f("1080p", "1080p Full HD", 1920, 1080, "16:9", "YouTube, screens"),
  f("1440p", "1440p QHD", 2560, 1440, "16:9", "YouTube, screens"),
  f("4k", "4K UHD", 3840, 2160, "16:9", "YouTube, screens"),
  f("720p-vertical", "720p vertical", 720, 1280, "9:16", "Shorts, Reels, TikTok"),
  f("1080p-vertical", "1080p vertical", 1080, 1920, "9:16", "Shorts, Reels, TikTok"),
  f("4k-vertical", "4K vertical", 2160, 3840, "9:16", "Shorts, Reels, TikTok"),
  f("square", "Square", 1080, 1080, "1:1", "Feeds"),
  f("portrait-feed", "Portrait feed", 1080, 1350, "4:5", "Instagram and Facebook feeds"),
  f("classic-4-3", "4:3 classic", 1440, 1080, "4:3"),
  f("ultrawide", "Ultrawide", 2560, 1080, "21:9", "Cinematic"),
];

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

export function findFormat(width: number, height: number): VideoFormat | undefined {
  return VIDEO_FORMATS.find((x) => x.width === width && x.height === height);
}

/** The aspect of a known format, or of any size with the same ratio; else the reduced ratio. */
export function aspectLabel(width: number, height: number): string {
  const exact = findFormat(width, height);
  if (exact) return exact.aspect;
  const same = VIDEO_FORMATS.find((x) => x.width * height === x.height * width);
  if (same) return same.aspect;
  const g = gcd(width, height) || 1;
  return `${width / g}:${height / g}`;
}

/** Short text such as "1080 × 1920 · 9:16 vertical". */
export function describeSize(width: number, height: number): string {
  const aspect = aspectLabel(width, height);
  const known = VIDEO_FORMATS.some((x) => x.aspect === aspect);
  const suffix = known && aspect === "9:16" ? " vertical" : "";
  return `${width} × ${height} · ${aspect}${suffix}`;
}

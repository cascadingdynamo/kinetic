/**
 * Projects for the Timeline's tests in the real window. The length fits the final clip unless a
 * test sets one (`"fit"`, new projects' default since release 3): a drag's preview changes that
 * length, so every Timeline test meets it (release fix C1, where a fixed length hid a rescale).
 */
export function timelineProject(
  tracks: readonly Record<string, unknown>[],
  o: { durationFrames?: number | "fit"; fps?: number } = {},
): Record<string, unknown> {
  return {
    schemaVersion: 3,
    settings: {
      width: 1080,
      height: 1920,
      fps: o.fps ?? 30,
      durationFrames: o.durationFrames ?? "fit",
      background: "#0b0820",
    },
    assets: [],
    tracks,
  };
}

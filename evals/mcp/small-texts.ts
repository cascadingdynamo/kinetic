/** A short video of a background and texts, one after the other on tracks of their own. */
export function smallTexts(texts: Record<string, string>) {
  const clip = (id: string, name: string, component: string, props: object) => ({
    id,
    name,
    component,
    from: 0,
    duration: 90,
    props,
  });
  const track = (id: string, name: string, only: object) => ({
    id,
    name,
    kind: "visual",
    clips: [only],
  });
  return {
    schemaVersion: 3,
    settings: { width: 1080, height: 1920, fps: 30, durationFrames: "fit", background: "#101018" },
    assets: [],
    tracks: [
      track("back", "Back", clip("panel", "Panel", "Rect", { fill: "#203040" })),
      ...Object.entries(texts).map(([name, text]) => {
        const id = name.toLowerCase();
        return track(`${id}-track`, name, clip(id, name, "Text", { text, size: 80 }));
      }),
    ],
  };
}

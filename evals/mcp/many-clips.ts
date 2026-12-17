/** A project of 500 clips, made rather than kept: too many to read in one answer. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { copyFont, FONT } from "./font.js";

const FRAMES = 45;

const track = (id: string, name: string, count: number, clip: (i: number) => object) => ({
  id,
  name,
  kind: "visual",
  clips: Array.from({ length: count }, (_, i) => ({
    id: `${id}-${i}`,
    from: i * FRAMES,
    duration: FRAMES,
    ...clip(i),
  })),
});

/** The document: 100 backgrounds of one name, 200 titles and 200 captions. The clips to look for:
    `titles-137` says "Black Friday", and `captions-40` only mentions it. */
export function manyClips() {
  const text = (key: string, from: number, words: string) => ({
    component: "Text",
    props: {
      text: words,
      font: FONT.id,
      size: {
        keyframes: [
          { id: `k_${key}_in`, frame: from, value: 80, easing: "easeOutQuad" },
          { id: `k_${key}_out`, frame: from + 12, value: 120 },
        ],
      },
    },
  });
  return {
    schemaVersion: 3,
    settings: { width: 1080, height: 1920, fps: 30, durationFrames: "fit", background: "#101018" },
    assets: [FONT],
    tracks: [
      track("backgrounds", "Backgrounds", 100, () => ({
        name: "Panel",
        component: "Rect",
        props: { fill: "#203040" },
      })),
      track("titles", "Titles", 200, (i) => ({
        name: `Title ${i + 1}`,
        ...text(`t${i}`, i * FRAMES, i === 137 ? "Black Friday" : `Offer ${i + 1}`),
      })),
      track("captions", "Captions", 200, (i) => ({
        name: `Caption ${i + 1}`,
        ...text(`c${i}`, i * FRAMES, i === 40 ? "Black Friday is coming" : `Line ${i + 1}`),
      })),
    ],
  };
}

/** Writes it as the project in `dir`. */
export function writeManyClips(dir: string): void {
  copyFont(dir);
  writeFileSync(join(dir, "project.json"), JSON.stringify(manyClips(), null, 2));
}

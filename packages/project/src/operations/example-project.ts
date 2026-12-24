import type { ProjectDoc } from "./types.js";

/**
 * The project every operation's example and documented refusal runs on (`OperationAbout`): the
 * generated operations doc prints it, so the ids in the examples are ones a reader can see. It
 * uses only built-in components and modifiers, and it has no validation errors (a guard checks).
 *
 * - assets: `logo` (an image, used by the clip `mark`), `music` (audio, used by `song`),
 *   `inter` (a font nothing uses), `heading` (a font, used by `title`);
 * - tracks, bottom to top: `background` (clip `bg`), `main` (`title` with a keyframed size and
 *   the modifiers `shadow` and `blur`; `box`), `locked` (a locked track: `mark`), `audio` (an
 *   audio track: `song`);
 * - one marker: `mk_drop`, named Drop, where `box` starts;
 * - one muted check: `offscreen` for `box`.
 */
export function exampleProject(): ProjectDoc {
  return {
    schemaVersion: 3,
    settings: { width: 1920, height: 1080, fps: 30, durationFrames: 300, background: "#101018" },
    assets: [
      { id: "logo", type: "image", path: "images/logo.png" },
      { id: "music", type: "audio", path: "audio/music.mp3" },
      { id: "inter", type: "font", path: "fonts/Inter-Bold.ttf" },
      { id: "heading", type: "font", path: "fonts/Heading.ttf" },
    ],
    markers: [{ id: "mk_drop", name: "Drop", frame: 120 }],
    tracks: [
      {
        id: "background",
        name: "Background",
        kind: "visual",
        clips: [
          {
            id: "bg",
            component: "Gradient",
            from: 0,
            duration: 300,
            props: { from: "#1c1145", to: "#07060f" },
          },
        ],
      },
      {
        id: "main",
        name: "Main",
        kind: "visual",
        clips: [
          {
            id: "title",
            component: "Text",
            from: 0,
            duration: 90,
            props: {
              text: "Hello",
              font: "heading",
              size: {
                keyframes: [
                  { id: "k_in", frame: 0, value: 48, easing: "easeOutCubic" },
                  { id: "k_out", frame: 10, value: 96 },
                ],
              },
            },
            modifiers: [
              { id: "shadow", type: "Shadow", props: {} },
              { id: "blur", type: "Blur", props: {} },
            ],
          },
          {
            id: "box",
            component: "Rect",
            from: 120,
            duration: 60,
            props: { fill: "#ff5a36", w: 200, h: 200 },
          },
        ],
      },
      {
        id: "locked",
        name: "Locked",
        kind: "visual",
        locked: true,
        clips: [
          {
            id: "mark",
            component: "Image",
            from: 0,
            duration: 300,
            props: { asset: "logo" },
          },
        ],
      },
      {
        id: "audio",
        name: "Music",
        kind: "audio",
        clips: [{ id: "song", asset: "music", from: 0, duration: 300 }],
      },
    ],
    checks: { muted: [{ check: "offscreen", clip: "box", reason: "it slides in from the left" }] },
  };
}

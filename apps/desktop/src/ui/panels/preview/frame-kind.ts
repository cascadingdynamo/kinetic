/**
 * The `frame` value type and the `playhead` kind of value (value homes,
 * `apps/desktop/src/ui/values/`). The type is how a frame is typed, shared by every kind that is a
 * frame (later the in and out points, a clip's start): whole frames in 0..last of the open
 * project, read as a frame number, a time in any of the time formats, and the Preview's error
 * words. The playhead's home is the Preview's frame number (the Transport registers it while
 * mounted); G (`playback.goTo`) asks for it. It is an app value: off screen, the palette asks.
 */
import { t, userText } from "../../../shared/strings/index.js";
import { parseTime, timeExample } from "../../../shared/time-format.js";
import { currentTimeFormat } from "../../settings/time-format.js";
import { useStore } from "../../store.js";
import {
  BUILT_IN_OWNER,
  defineBuiltInValueKind,
  defineValueType,
  type ValueKind,
  type ValueType,
} from "../../values/index.js";

export const FRAME_TYPE = "frame";
export const PLAYHEAD = "playhead";

// With no project the fallbacks below (last frame 0, 30 fps) are placeholders that are never
// shown: `current` is null then, so G finds nothing to edit and neither home nor box opens.
const project = () => useStore.getState().project;
const lastFrame = () => Math.max(0, (project()?.durationFrames ?? 1) - 1);
const fps = () => project()?.fps ?? 30;

export const frameType: ValueType<number> = {
  id: FRAME_TYPE,
  field: () => {
    const last = lastFrame();
    return {
      min: 0,
      max: last,
      error: {
        what: t("preview.frame.invalid.what"),
        fix: t("preview.frame.invalid.fix", {
          first: "0",
          last: String(last),
          example: userText(timeExample(fps(), last, currentTimeFormat())),
        }),
      },
    };
  },
  format: (frame) => String(frame),
  hint: () =>
    t("preview.frame.formats", {
      example: userText(timeExample(fps(), lastFrame(), currentTimeFormat())),
    }),
  range: () => t("preview.frame.range", { last: String(lastFrame()) }),
  // Any time format whatever the setting: frames, seconds, timecode or m:ss.ff (`parseTime`).
  parse: (text) => ok(parseTime(text, fps(), lastFrame())),
};

const ok = (v: number | undefined) =>
  v === undefined ? ({ ok: false } as const) : ({ ok: true, value: v } as const);

export const playheadKind: ValueKind<number> = {
  id: PLAYHEAD,
  owner: BUILT_IN_OWNER,
  home: "preview",
  type: FRAME_TYPE,
  // where you are looking is app state, not project data: asked in the palette when the Preview
  // is not on screen
  scope: "app",
  current: () => (project() ? useStore.getState().playback.frame : null),
};

/** Defines the type and the kind; returns a function that removes both. */
export function defineFrameValues(): () => void {
  const offType = defineValueType(frameType);
  try {
    const offKind = defineBuiltInValueKind(playheadKind);
    return () => {
      offKind();
      offType();
    };
  } catch (e) {
    offType();
    throw e;
  }
}

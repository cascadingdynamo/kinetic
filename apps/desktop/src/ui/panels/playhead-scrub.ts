/**
 * The playhead on a time ruler (the kit Scrubber): what the Preview's scrub bar and the Timeline's
 * ruler both do with it, from one place. A key on the focused ruler steps as the step commands do
 * (playback pauses first); a drag pauses playback for the drag and carries on from the new spot on
 * release (or from where it was, after Esc). The screen reader hears the frame, and the time in
 * the user's format after it. The picture in a draft's review has a playhead of its own (`player`).
 */
import { useRef } from "react";
import { t, userText } from "../../shared/strings/index.js";
import { formatTime, type TimeFormat } from "../../shared/time-format.js";
import type { ScrubberProps } from "../look/kit/Scrubber.js";
import { useStore } from "../store.js";

/** What a ruler's playhead moves: the Preview's playback, or that of a picture of its own. */
export interface Player {
  playing(): boolean;
  play(): void;
  pause(): void;
  setFrame(frame: number): void;
}
const preview: Player = {
  playing: () => useStore.getState().playback.playing,
  play: () => useStore.getState().play(),
  pause: () => useStore.getState().pause(),
  setFrame: (f) => useStore.getState().setFrame(f),
};

export function usePlayheadScrub(
  fps: number,
  format: TimeFormat,
  player = preview,
): Pick<ScrubberProps, "onChange" | "onGestureStart" | "onGestureEnd" | "valueText"> {
  const resume = useRef(false);
  return {
    valueText: (f) =>
      format === "frames"
        ? t("preview.playhead.value.alone", { frame: f })
        : t("preview.playhead.value", { frame: f, time: userText(formatTime(f, fps, format)) }),
    onChange: (f) => {
      // a drag has paused it already, and carries on at the end
      if (player.playing()) player.pause();
      player.setFrame(f);
    },
    onGestureStart: () => {
      resume.current = player.playing();
      if (resume.current) player.pause();
    },
    onGestureEnd: () => {
      if (resume.current) player.play();
      resume.current = false;
    },
  };
}

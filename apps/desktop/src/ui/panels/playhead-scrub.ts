/**
 * The playhead on a time ruler (the kit Scrubber): what the Preview's scrub bar and the Timeline's
 * ruler both do with it, from one place. A key on the focused ruler steps as the step commands do
 * (playback pauses first); a drag pauses playback for the drag and carries on from the new spot on
 * release (or from where it was, after Esc). The screen reader hears the frame, and the time in
 * the user's format after it.
 */
import { useRef } from "react";
import { t, userText } from "../../shared/strings/index.js";
import { formatTime, type TimeFormat } from "../../shared/time-format.js";
import type { ScrubberProps } from "../look/kit/Scrubber.js";
import { useStore } from "../store.js";

export function usePlayheadScrub(
  fps: number,
  format: TimeFormat,
): Pick<ScrubberProps, "onChange" | "onGestureStart" | "onGestureEnd" | "valueText"> {
  const resume = useRef(false);
  return {
    valueText: (f) =>
      format === "frames"
        ? t("preview.playhead.value.alone", { frame: f })
        : t("preview.playhead.value", { frame: f, time: userText(formatTime(f, fps, format)) }),
    onChange: (f) => {
      // a drag has paused it already, and carries on at the end
      const s = useStore.getState();
      if (s.playback.playing) s.pause();
      s.setFrame(f);
    },
    onGestureStart: () => {
      const s = useStore.getState();
      resume.current = s.playback.playing;
      if (s.playback.playing) s.pause();
    },
    onGestureEnd: () => {
      if (resume.current) useStore.getState().play();
      resume.current = false;
    },
  };
}

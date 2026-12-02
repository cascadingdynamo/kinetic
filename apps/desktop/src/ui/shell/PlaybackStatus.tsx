/** The status bar's playback facts: frame and time, the shuttle speed while playing, dropping frames. */
import { describeSize } from "@kinetic/project";
import { StatusItem } from "../look/kit/StatusItem.js";
import { formatTime } from "../panels/preview/clock.js";
import { useStore } from "../store.js";
import { videoSizeOf } from "../video-size.js";

export function PlaybackStatus() {
  const project = useStore((s) => s.project);
  const frame = useStore((s) => s.playback.frame);
  const playing = useStore((s) => s.playback.playing);
  const speed = useStore((s) => s.playback.speed);
  const dropping = useStore((s) => s.playback.dropping);
  if (!project) return null;
  return (
    <>
      <span className="k-status-group" data-status="frame">
        <StatusItem>
          Frame {frame} · {formatTime(frame, project.fps)}
        </StatusItem>
      </span>
      {playing && speed !== 1 && (
        <span className="k-status-group" data-status="speed">
          <StatusItem>{`${speed}×`}</StatusItem>
        </span>
      )}
      {dropping && (
        <span className="k-status-group" data-status="dropping">
          <StatusItem tone="warn">Dropping frames</StatusItem>
        </span>
      )}
    </>
  );
}

/** The video's size and aspect ratio, next to the project name. */
export function VideoSizeStatus() {
  const project = useStore((s) => s.project);
  if (!project) return null;
  const { width, height } = videoSizeOf(project.load.project);
  const text = describeSize(width, height);
  return (
    <span
      className="k-status-group"
      data-status="size"
      role="img"
      aria-label={`Video size: ${text}`}
    >
      <StatusItem tooltip="Video size and aspect ratio">{text}</StatusItem>
    </span>
  );
}

/** The status bar's playback facts: frame and time, the shuttle speed while playing, dropping frames. */
import { StatusItem } from "../look/kit/StatusItem.js";
import { formatTime } from "../panels/preview/clock.js";
import { useStore } from "../store.js";

export function PlaybackStatus() {
  const project = useStore((s) => s.project);
  const frame = useStore((s) => s.playback.frame);
  const playing = useStore((s) => s.playback.playing);
  const speed = useStore((s) => s.playback.speed);
  const dropping = useStore((s) => s.playback.dropping);
  if (!project) return null;
  return (
    <>
      <span data-status="frame">
        <StatusItem>
          Frame {frame} · {formatTime(frame, project.fps)}
        </StatusItem>
      </span>
      {playing && speed !== 1 && (
        <span data-status="speed">
          <StatusItem>{`${speed}×`}</StatusItem>
        </span>
      )}
      {dropping && (
        <span data-status="dropping">
          <StatusItem tone="warn">Dropping frames</StatusItem>
        </span>
      )}
    </>
  );
}

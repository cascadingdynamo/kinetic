/** The status bar's playback facts: frame and time, the shuttle speed while playing, dropping frames. */
import { describeSize } from "@kinetic/project";
import { t, userText } from "../../shared/strings/index.js";
import { formatTime } from "../../shared/time-format.js";
import { AlertIcon } from "../look/icons.js";
import { Badge } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { StatusItem } from "../look/kit/StatusItem.js";
import { useTimeFormat } from "../settings/time-format.js";
import { useStore } from "../store.js";
import { videoSizeOf } from "../video-size.js";

export function PlaybackStatus() {
  const project = useStore((s) => s.project);
  const frame = useStore((s) => s.playback.frame);
  const playing = useStore((s) => s.playback.playing);
  const speed = useStore((s) => s.playback.speed);
  const dropping = useStore((s) => s.playback.dropping);
  const format = useTimeFormat();
  if (!project) return null;
  return (
    <>
      <span className="k-status-group" data-status="frame">
        <StatusItem>
          {format === "frames"
            ? t("status.frame.alone", { frame })
            : t("status.frame", { frame, time: userText(formatTime(frame, project.fps, format)) })}
        </StatusItem>
      </span>
      {playing && speed !== 1 && (
        <span className="k-status-group" data-status="speed">
          <StatusItem>{`${speed}×`}</StatusItem>
        </span>
      )}
      <DroppingStatus dropping={dropping} />
    </>
  );
}

/**
 * Dropping frames (E26): a warning badge whose words are its tooltip and accessible name. Its slot
 * is there whenever a project is open, so the badge coming and going moves nothing.
 */
export function DroppingStatus({ dropping }: { dropping: boolean }) {
  return (
    <span className="k-status-group" data-status="dropping">
      <BadgeGroup
        label={dropping ? t("status.dropping") : ""}
        announce={false}
        slots="icon"
        badges={[
          dropping ? (
            <Badge key="dropping" name="dropping" tone="warn" icon={<AlertIcon />} />
          ) : null,
        ]}
      />
    </span>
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
      aria-label={t("status.size.aria", { size: userText(text) })}
    >
      <StatusItem tooltip={t("status.size")}>{text}</StatusItem>
    </span>
  );
}

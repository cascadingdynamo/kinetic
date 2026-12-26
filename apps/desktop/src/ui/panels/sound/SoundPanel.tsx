/** The saved mix, measured on demand. Moving to a finding doesn't edit the project. */
import "../panel.css";
import "./sound.css";
import { rescaleFrame } from "@kinetic/project";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SoundAnswer } from "../../../shared/bridge.js";
import type { SoundCheck } from "../../../shared/sound-check.js";
import { currentLocale, t, type UiText, userText } from "../../../shared/strings/index.js";
import { formatTime, type TimeFormat } from "../../../shared/time-format.js";
import { runCommand } from "../../commands/registry.js";
import { knownClip } from "../../history-names.js";
import {
  AlertIcon,
  ErrorIcon,
  FileMissingIcon,
  RestartIcon,
  SoundIcon,
  SpeakerOffIcon,
  StopIcon,
} from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { BadgeGroup } from "../../look/kit/BadgeGroup.js";
import { Button } from "../../look/kit/Button.js";
import { nextIndex } from "../../look/kit/card-grid-math.js";
import { EmptyState } from "../../look/kit/EmptyState.js";
import { giveFocusBack } from "../../look/kit/focus-modality.js";
import { endHeldKeystrokes } from "../../look/kit/keystroke.js";
import { Notice } from "../../look/kit/Notice.js";
import { ProgressBar } from "../../look/kit/ProgressBar.js";
import { RowButton } from "../../look/kit/RowButton.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import { Announce, VisuallyHidden } from "../../look/kit/VisuallyHidden.js";
import { useTimeFormat } from "../../settings/time-format.js";
import { clampFrame, useStore } from "../../store.js";
import { isOutdated } from "./reading.js";

type Mix = NonNullable<SoundCheck["sound"]>;
type Refusal = Extract<SoundAnswer, { problem: string }>;
type Kind = "clipped" | "silent" | "broken";
type Finding = Mix["clipped"]["stretches"][number] | NonNullable<Mix["broken"]>[number];
type Position = {
  frame: number;
  text: string;
  frames: number;
  disabled: boolean;
  measured: { at: number; fps: number } | null;
};

function measuredLabel(position: Position, kind: UiText, info: UiText | "") {
  if (!position.measured) return;
  const finding = t("sound.measured", { ...position.measured, kind, info });
  return position.disabled ? finding : t("sound.jumpMeasured", { frame: position.frame, finding });
}

/** A rename leaves the mix unchanged. Number simultaneous cuts before any user-supplied name. */
function brokenRows(rows: NonNullable<Mix["broken"]>, doc: unknown) {
  const counts = new Map<number, number>();
  for (const { from_frame } of rows) counts.set(from_frame, (counts.get(from_frame) ?? 0) + 1);
  return rows.map((row, i) => {
    const name = userText(knownClip({ doc }, row.clip_id) ?? row.clip_name);
    return {
      ...row,
      clip_name:
        counts.get(row.from_frame) === 1
          ? name
          : t("sound.broken.numbered", { index: i + 1, name }),
    };
  });
}

function jump(frame: number) {
  const state = useStore.getState();
  if (state.playback.playing) state.pause();
  state.setFrame(frame);
}

function summary(kind: Kind, count: number) {
  if (kind === "broken") return t("sound.broken.count", { count });
  if (kind === "silent") return t("sound.silent.count", { count });
  return count ? t("sound.clipped.count", { count }) : t("sound.clipped.none");
}

/** One tab stop per list, including when it has a thousand rows. */
function Findings({
  kind,
  rows,
  count,
  time,
}: {
  kind: Kind;
  rows: Finding[];
  count: number;
  time: (first: number, last?: number) => Position;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [at, setAt] = useState(0);
  const warning = count > 0 && kind !== "silent";
  const icon =
    kind === "silent" ? (
      <SpeakerOffIcon />
    ) : kind === "broken" ? (
      <FileMissingIcon />
    ) : warning ? (
      <AlertIcon />
    ) : (
      <SoundIcon />
    );
  const words = summary(kind, count);
  const title =
    kind === "clipped"
      ? t("sound.clipped")
      : kind === "silent"
        ? t("sound.silent")
        : t("sound.broken");
  return (
    <section data-sound-list={kind}>
      <h3 className="sound-heading">
        {title}
        <BadgeGroup
          place="inline"
          announce={false}
          label={
            rows.length < count ? t("sound.limited", { summary: words, limit: rows.length }) : words
          }
          badges={[
            <Badge
              key={kind}
              name={kind}
              tone={warning ? "warn" : "dim"}
              icon={icon}
              count={count}
            />,
          ]}
        />
      </h3>
      <ul className="sound-list" ref={list}>
        {rows.map((row, i) => {
          const position = time(row.from_frame, "to_frame" in row ? row.to_frame : undefined);
          const { frame, text, frames } = position;
          const length =
            "to_frame" in row ? t("sound.frames", { count: frames }) : userText(row.clip_name);
          const label =
            measuredLabel(position, title, length) ??
            ("clip_id" in row
              ? t("sound.broken.jump", { frame, name: length })
              : kind === "clipped"
                ? t("sound.clipped.jump", { frame, length })
                : t("sound.silent.jump", { frame, length }));
          return (
            <li key={"clip_id" in row ? row.clip_id : row.from_frame}>
              <Tooltip title={label} placement="side">
                <RowButton
                  className="sound-jump"
                  disabled={position.disabled}
                  label={label}
                  tabIndex={i === Math.min(at, rows.length - 1) ? 0 : -1}
                  onKeyDown={(e) => {
                    if (e.ctrlKey || e.metaKey || e.altKey) return;
                    const { key } = e;
                    if (key !== "ArrowUp" && key !== "ArrowDown" && key !== "Home" && key !== "End")
                      return;
                    e.preventDefault();
                    e.stopPropagation();
                    const next = nextIndex(key, i, rows.length, 1);
                    setAt(next);
                    list.current?.children[next]?.querySelector("button")?.focus();
                  }}
                  onClick={() => jump(frame)}
                >
                  <span className="sound-time">{text}</span>
                  <span className="sound-length">{length}</span>
                </RowButton>
              </Tooltip>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function refusal({ problem, details }: Refusal) {
  if (problem === "busy") return { what: t("sound.busy"), fix: t("sound.wait") };
  if (problem === "unsaved") return { what: t("sound.unsaved"), fix: t("sound.save") };
  return { what: t("sound.failed"), fix: details?.length ? undefined : t("sound.retry") };
}

function Failed({ answer }: { answer: Refusal }) {
  return (
    <div className="sound-error">
      <Notice tone="bad" icon={<ErrorIcon />} text={refusal(answer)} live={false} />
      {answer.details && (
        <ul className="sound-list">
          {[...new Set(answer.details)].map((why) => (
            <li key={why} className="sound-detail">
              {userText(why)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function level(n: number) {
  return userText(
    n.toLocaleString(currentLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  );
}

/** Keep the fixed rows, including when a measurement is refused. Progress never rebuilds the lists. */
export const SoundResults = memo(function SoundResults({
  answer,
  format,
  fps,
  length,
  doc,
}: {
  answer: SoundAnswer;
  format: TimeFormat;
  fps: number;
  length: number;
  doc?: unknown;
}) {
  const reading = answer && "check" in answer ? answer : null;
  const mix = reading?.check.sound;
  // When several measured frames can land on one destination, keep the entire list in
  // measured units. Only the destination follows the current rate and the project's end.
  const rate = reading?.check.fps ?? fps;
  const scale = (frame: number) => rescaleFrame(frame, rate, fps);
  const original = length === 0 || fps < rate || scale(reading?.check.frames ?? 0) > length;
  const time = (first: number, last = first) => {
    const frame = clampFrame(scale(first), length);
    return {
      frame,
      frames: original ? last - first + 1 : scale(last + 1) - frame,
      text: original ? formatTime(first, rate, format) : formatTime(frame, fps, format),
      disabled: length === 0,
      measured: original ? { at: first, fps: rate } : null,
    };
  };
  const peak = mix?.true_peak;
  const peakTime = peak && time(peak.frame);
  const peakLevel = peak ? t("sound.peak.value", { value: level(peak.dbtp) }) : "";
  const measuredPeak = peakTime && measuredLabel(peakTime, t("sound.peak"), peakLevel);
  const empty = (
    <span className="sound-empty">
      <VisuallyHidden>{t("sound.unmeasured")}</VisuallyHidden>
    </span>
  );
  const loudness = mix?.loudness_lufs;
  const peakCells = (
    <>
      <span className="sound-label">{t("sound.peak")}</span>
      <span className="sound-value">{peakLevel || empty}</span>
      <span className="sound-time">{peakTime?.text}</span>
    </>
  );
  return (
    <>
      <Tooltip title={t("sound.loudness.tip")}>
        <span className="sound-level">
          <span className="sound-label">{t("sound.loudness")}</span>
          <span className="sound-value">
            {loudness == null ? empty : t("sound.loudness.value", { value: level(loudness) })}
          </span>
        </span>
      </Tooltip>
      <Tooltip title={measuredPeak ?? t("sound.peak.tip")}>
        {peakTime ? (
          <RowButton
            className="sound-level sound-peak"
            disabled={peakTime.disabled}
            label={measuredPeak ?? t("sound.jumpPeak", { frame: peakTime.frame, level: peakLevel })}
            onClick={() => jump(peakTime.frame)}
          >
            {peakCells}
          </RowButton>
        ) : (
          <span className="sound-level sound-peak">{peakCells}</span>
        )}
      </Tooltip>
      <div className="sound-scroll">
        {answer && "problem" in answer && <Failed answer={answer} />}
        {mix === null && <EmptyState title={t("sound.none")} icon={<SpeakerOffIcon />} />}
        {mix && (
          <>
            <Findings
              kind="clipped"
              count={mix.clipped.count}
              rows={mix.clipped.stretches}
              time={time}
            />
            <Findings
              kind="silent"
              count={mix.silent.count}
              rows={mix.silent.stretches}
              time={time}
            />
            {mix.broken?.length ? (
              <Findings
                kind="broken"
                count={reading?.brokenCount ?? mix.broken.length}
                rows={brokenRows(mix.broken, doc)}
                time={time}
              />
            ) : null}
          </>
        )}
      </div>
    </>
  );
});

function completion(answer: SoundAnswer): UiText | "" {
  if (!answer) return "";
  if ("problem" in answer) return refusal(answer).what;
  const count = answer.check.sound?.clipped.count;
  return count ? t("sound.done.warning", { warning: summary("clipped", count) }) : t("sound.done");
}

export function SoundPanel() {
  const project = useStore((s) => s.project);
  const job = useStore((s) => s.sound);
  const answer = job?.answer ?? null;
  const running = job?.status === "running";
  const key = answer && "key" in answer ? answer.key : undefined;
  const stale = useMemo(() => key !== undefined && isOutdated(project, key), [key, project]);
  const format = useTimeFormat();
  const command = running ? "sound.cancel" : "sound.measure";
  // A new result can remove the peak or a row while the keyboard is still there.
  const focused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = focused.current;
    if (!el || el.isConnected) return;
    focused.current = null;
    const doc = el.ownerDocument;
    if (!doc.activeElement || doc.activeElement === doc.body) giveFocusBack(el);
  });
  return (
    <div
      className="k-panel sound-panel"
      data-panel-body="sound"
      onFocusCapture={(e) => {
        focused.current = e.target;
        // The dock focuses without scrolling, including when Show Sound brings us back.
        e.target.scrollIntoView({ block: "nearest" });
      }}
      onBlurCapture={(e) => {
        if (e.target.ownerDocument.activeElement !== e.target) focused.current = null;
      }}
    >
      <div className="sound-bar">
        <Button
          size="row"
          className="sound-action"
          data-command={command}
          data-autofocus=""
          icon={running ? <StopIcon /> : <SoundIcon />}
          onClick={(e) => {
            if (e.detail > 1) return;
            endHeldKeystrokes();
            void runCommand(command);
          }}
        >
          <span aria-hidden="true">{running ? t("sound.cancel") : t("sound.measure")}</span>
          <VisuallyHidden>
            {running ? t("command.sound.cancel") : t("command.sound.measure")}
          </VisuallyHidden>
        </Button>
        <div className="sound-progress">
          {running && <ProgressBar percent={job.percent} label={t("sound.measuring")} />}
        </div>
        <BadgeGroup
          place="inline"
          slots="icon"
          label={stale ? t("sound.stale") : ""}
          badges={[
            stale ? (
              <Badge key="outdated" name="outdated" tone="warn" icon={<RestartIcon />} />
            ) : null,
          ]}
        />
      </div>
      <SoundResults
        answer={answer}
        format={format}
        fps={project?.fps ?? 1}
        length={project?.length ?? 0}
        doc={
          answer && "check" in answer && answer.check.sound?.broken?.length
            ? project?.load.project
            : undefined
        }
      />
      <Announce nth={job?.run ?? 0}>
        {running ? "" : job?.status === "canceled" ? t("sound.canceled") : completion(answer)}
      </Announce>
    </div>
  );
}

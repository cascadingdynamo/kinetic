/**
 * KeyButton (look page option A): a property's keyframe control, three buttons in a row, each a
 * 24 px target (WCAG 2.5.8; `--k-num-field-h`, one Inspector row). The diamond's picture is the
 * state, in colour and fill: off is a faint outline (`--k-faint`), between keyframes a hollow
 * accent outline, on a keyframe an accent fill, with no button background; its shape is the
 * easing (linear a diamond, eased an hourglass, hold a square, custom a circle). The previous
 * and next arrows show once the value is animated (`animated`, default: the state is not off),
 * and are `visibility: hidden` before, so their room is kept and nothing moves. At the ends
 * they are `aria-disabled` (`hasPrev`, `hasNext`): dimmed, a press ignored, a focused arrow
 * keeps the focus. For assistive tech the diamond is a toggle named "Keyframe" (aria-pressed on
 * a keyframe), described by its easing, or by "Between Keyframes" between two. The button only
 * reports presses; the commands behind them belong to the caller.
 */
import { t } from "../../../shared/strings/index.js";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  KeyframeIcon,
  type KeyframeMark,
  type KeyframeShape,
} from "../icons.js";
import { IconButton } from "./IconButton.js";

export interface KeyButtonProps {
  state: KeyframeMark;
  /** How the value moves on from the keyframe; the shape of the diamond. */
  easing: KeyframeShape;
  /** Add a keyframe at the playhead, or remove the one under it. */
  onToggle: () => void;
  onPrev: () => void;
  onNext: () => void;
  /** The value is animated (it has keyframes): shows the arrows. Default: the state is not off. */
  animated?: boolean;
  prevFrame?: number | undefined;
  nextFrame?: number | undefined;
  prevShortcut?: string | undefined;
  nextShortcut?: string | undefined;
  hasPrev: boolean;
  hasNext: boolean;
  disabled?: boolean;
  /** Placement only. */
  className?: string;
}

/** The easing's name, one literal key each (the strings guard reads keys, not templates). */
function easingName(easing: KeyframeShape) {
  switch (easing) {
    case "linear":
      return t("kit.keyButton.linear");
    case "eased":
      return t("kit.keyButton.eased");
    case "hold":
      return t("kit.keyButton.hold");
    case "custom":
      return t("kit.keyButton.custom");
  }
}

export function KeyButton({
  state,
  easing,
  onToggle,
  onPrev,
  onNext,
  animated = state !== "off",
  prevFrame,
  nextFrame,
  prevShortcut,
  nextShortcut,
  hasPrev,
  hasNext,
  disabled,
  className,
}: KeyButtonProps) {
  const description =
    state === "on-key"
      ? easingName(easing)
      : state === "between"
        ? t("kit.keyButton.between")
        : undefined;
  return (
    <span
      className={`k-keybutton${className ? ` ${className}` : ""}`}
      data-animated={animated || undefined}
    >
      <span className="k-keybutton-arrow">
        <IconButton
          size="row"
          icon={<ChevronLeftIcon size="sm" />}
          label={
            prevFrame === undefined
              ? t("kit.keyButton.prev")
              : t("kit.keyButton.prevFrame", { frame: String(prevFrame) })
          }
          {...(prevShortcut ? { shortcut: prevShortcut } : {})}
          disabled={disabled ?? false}
          {...(hasPrev ? {} : { "aria-disabled": true })}
          onClick={hasPrev ? onPrev : undefined}
        />
      </span>
      <IconButton
        size="row"
        className="k-keybutton-key"
        data-state={state}
        icon={<KeyframeIcon shape={easing} mark={state} />}
        label={t("kit.keyButton.label")}
        pressed={state === "on-key"}
        {...(description ? { "aria-description": description } : {})}
        disabled={disabled}
        onClick={onToggle}
      />
      <span className="k-keybutton-arrow">
        <IconButton
          size="row"
          icon={<ChevronRightIcon size="sm" />}
          label={
            nextFrame === undefined
              ? t("kit.keyButton.next")
              : t("kit.keyButton.nextFrame", { frame: String(nextFrame) })
          }
          {...(nextShortcut ? { shortcut: nextShortcut } : {})}
          disabled={disabled ?? false}
          {...(hasNext ? {} : { "aria-disabled": true })}
          onClick={hasNext ? onNext : undefined}
        />
      </span>
    </span>
  );
}

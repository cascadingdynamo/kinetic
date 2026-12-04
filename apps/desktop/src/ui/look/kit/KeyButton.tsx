/**
 * KeyButton: a property's keyframe control, three buttons in a row: the previous keyframe's
 * arrow, the diamond, the next keyframe's arrow. The diamond's picture is the state: an outline
 * (no keyframe here), an outline with a dot (the playhead is between keyframes), filled (on a
 * keyframe); its shape is the easing (linear a diamond, eased a rounded one, hold a square,
 * custom a diamond with a dot at each side). For assistive tech the diamond is a toggle named
 * "Keyframe" (aria-pressed on a keyframe), described by its easing, or by "Between Keyframes"
 * when the playhead is between two. The arrows are `aria-disabled` at the ends (`hasPrev`,
 * `hasNext`): they look dimmed and ignore a press, but a focused arrow keeps the focus. Every
 * part keeps its size in every state. The button only reports presses; the commands behind
 * them belong to the caller.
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
    <span className={`k-keybutton${className ? ` ${className}` : ""}`}>
      <IconButton
        size="sm"
        icon={<ChevronLeftIcon size="sm" />}
        label={t("kit.keyButton.prev")}
        disabled={disabled ?? false}
        {...(hasPrev ? {} : { "aria-disabled": true })}
        onClick={hasPrev ? onPrev : undefined}
      />
      <IconButton
        size="sm"
        icon={<KeyframeIcon shape={easing} mark={state} />}
        label={t("kit.keyButton.label")}
        pressed={state === "on-key"}
        on={state === "on-key"}
        {...(description ? { "aria-description": description } : {})}
        disabled={disabled}
        onClick={onToggle}
      />
      <IconButton
        size="sm"
        icon={<ChevronRightIcon size="sm" />}
        label={t("kit.keyButton.next")}
        disabled={disabled ?? false}
        {...(hasNext ? {} : { "aria-disabled": true })}
        onClick={hasNext ? onNext : undefined}
      />
    </span>
  );
}

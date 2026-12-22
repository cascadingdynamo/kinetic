/** The easings' names: the Timeline's keyframe menu and an agent's draft say them alike. */
import type { EasingName } from "@kinetic/engine";
import { t, type UiText } from "../../shared/strings/index.js";

const NAMES: Record<EasingName, () => UiText<"menu">> = {
  linear: () => t("timeline.key.linear"),
  hold: () => t("timeline.key.hold"),
  easeInCubic: () => t("timeline.key.easeInCubic"),
  easeOutCubic: () => t("timeline.key.easeOutCubic"),
  easeInOutCubic: () => t("timeline.key.easeInOutCubic"),
  easeInQuad: () => t("timeline.key.easeInQuad"),
  easeOutQuad: () => t("timeline.key.easeOutQuad"),
  easeInOutQuad: () => t("timeline.key.easeInOutQuad"),
  easeInBack: () => t("timeline.key.easeInBack"),
  easeOutBack: () => t("timeline.key.easeOutBack"),
  easeInOutBack: () => t("timeline.key.easeInOutBack"),
};

/** A key's easing by its name; a curve of its own is "Custom". */
export const easingName = (easing: unknown): UiText<"menu"> =>
  typeof easing === "string" && Object.hasOwn(NAMES, easing)
    ? NAMES[easing as EasingName]()
    : t("timeline.key.custom");

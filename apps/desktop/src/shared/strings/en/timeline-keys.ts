import type { StringEntry } from "../types.js";

/** English strings, area: Timeline keyframes and easing. Merged with the other areas in ./index.ts. */
export const timelineKeys = {
  "command.timeline.keyMenu": {
    text: "Edit Keyframe…",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "command.timeline.keyMenu.does": {
    text: "Changes the frame or easing of the selected keyframe",
    slot: "description",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.step": {
    text: "Use the up and down arrows to select a keyframe and Shift+F10 to edit it",
    slot: "description",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.selected": {
    text: "{name}, frame {frame}",
    slot: "status",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.frame": {
    text: "Frame",
    slot: "label",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.invalid": {
    text: "Type a whole frame of {min} or more.",
    slot: "errorFix",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.occupied": {
    text: "Frame already has a key.",
    slot: "errorWhat",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.more": {
    text: "More Easing",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.back": {
    text: "Back",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.custom": {
    text: "Custom",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.in": {
    text: "Ease In",
    slot: "title",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.out": {
    text: "Ease Out",
    slot: "title",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.both": {
    text: "Ease in and Out",
    slot: "title",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.linear": {
    text: "Linear",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.hold": {
    text: "Hold",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeInCubic": {
    text: "Ease In",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeOutCubic": {
    text: "Ease Out",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeInOutCubic": {
    text: "Ease in and Out",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeInQuad": {
    text: "Quadratic In",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeOutQuad": {
    text: "Quadratic Out",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeInOutQuad": {
    text: "Quadratic in and Out",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeInBack": {
    text: "Back In",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeOutBack": {
    text: "Back Out",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeInOutBack": {
    text: "Back in and Out",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
} as const satisfies Record<string, StringEntry>;

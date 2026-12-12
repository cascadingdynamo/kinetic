import type { StringEntry } from "../types.js";

/** Shared control labels, input errors and keyboard hints. */
export const kit = {
  // The kit's own words
  "kit.dialog.close": {
    text: "Close",
    slot: "aria",
    note: "Accessible name of the X at the top right of every dialog (it has no tooltip): closes the dialog.",
  },
  "kit.search.clear": {
    text: "Clear Search",
    slot: "aria",
    note: "Accessible name of the X inside a search field (Settings, New Project's templates): empties the field, so everything shows again.",
  },
  "kit.confirm.cancel": {
    text: "Cancel",
    slot: "button",
    note: "Button in every confirmation dialog, next to the action's own button: closes the dialog and changes nothing. It has the focus first.",
  },
  "kit.confirm.dontAsk": {
    text: "Don't Ask Again",
    slot: "label",
    note: "Checkbox, unticked, in a confirmation dialog for an action that can be undone: ticking it and choosing the action stops that question; a setting in Settings turns it back on.",
  },
  "kit.toast.dismiss": {
    text: "Close",
    slot: "aria",
    note: "Accessible name of the X on a notification (it has no tooltip): closes that notification (E08).",
  },
  "kit.iconButton.named": {
    text: "{label}: {value}",
    slot: "aria",
    note: "Accessible name of a toolbar button that shows a value or a name beside its icon, and its tooltip when that name is cut: {label} is the button's name (Safe Zones, Zoom), {value} what it shows now (Reels, Fit, 100%). Change the colon or the order if your language needs to.",
  },
  "kit.tooltip.shortcut": {
    text: "{name} ({shortcut})",
    slot: "tooltip",
    note: "A tooltip that names a command and its keyboard shortcut: {name} is the command's name (Play Reverse), {shortcut} the keys (J, Ctrl+K). Change the brackets if your language writes them otherwise.",
  },
  "kit.toasts.label": {
    text: "Notifications",
    slot: "aria",
    note: "Accessible name of the region at the bottom right that holds the notifications (toasts).",
  },
  // InlineNumber's field form (the Inspector's number fields)
  "kit.inlineNumber.valueText": {
    text: "{value} {unit}",
    slot: "aria",
    note: "What a screen reader says for the value of a number field with a unit: {value} is the number as shown (12.5), {unit} the unit after it (px, %, °). Change the order or the space if your language needs to.",
  },
  "kit.scrubber.in": {
    text: "In Point",
    slot: "aria",
    note: "Accessible name of the in point's handle on a time ruler (the bracket where the range starts). Arrows move it a frame.",
  },
  "kit.scrubber.out": {
    text: "Out Point",
    slot: "aria",
    note: "Accessible name of the out point's handle on a time ruler (the bracket where the range ends). Arrows move it a frame.",
  },
  // ColorField and KeyButton (the Inspector's color rows and keyframe diamonds)
  "kit.colorField.pick": {
    text: "Pick Color",
    slot: "aria",
    note: "Accessible name of a color field's swatch (the square showing the color): opens the system color picker.",
  },
  "kit.colorField.hex": {
    text: "Hex Color",
    slot: "aria",
    note: "Accessible name of the box beside a color swatch where the color's hex code (#ff6a4d) is typed.",
  },
  "kit.colorField.alpha": {
    text: "Alpha",
    slot: "label",
    note: "Name before the number box that sets how see-through a color is (0% clear, 100% solid). Shown beside the unit %.",
  },
  "kit.colorField.alphaUnit": {
    text: "%",
    slot: "label",
    note: "Unit after a color's alpha value.",
  },
  "kit.colorField.alphaWhat": {
    text: "Not a number.",
    slot: "errorWhat",
    note: "Under a color field when the alpha box holds text that is not a number.",
  },
  "kit.colorField.alphaFix": {
    text: "Type 0 to 100.",
    slot: "errorFix",
    note: "After 'Not a number.' for a color's alpha: the range it takes, in percent.",
  },
  "kit.colorField.hexWhat": {
    text: "Not a color.",
    slot: "errorWhat",
    note: "Under a color field when the typed hex code is not a color.",
  },
  "kit.colorField.hexFix": {
    text: "Type 6 digits, like #ff6a4d.",
    slot: "errorFix",
    note: "After 'Not a color.': the hex form that works (# and six digits; the # may be left out). Keep the example code as it is.",
  },
  "kit.keyButton.label": {
    text: "Keyframe",
    slot: "aria",
    note: "Accessible name and tooltip of the diamond button beside a property: adds a keyframe at the playhead, or removes the one under it. Whether the property has one here is its pressed state, and its easing is read as its description.",
  },
  "kit.keyButton.between": {
    text: "Between Keyframes",
    slot: "aria",
    note: "Description read after the keyframe diamond's name when the playhead sits between two keyframes of the property (the diamond is not pressed).",
  },
  "kit.keyButton.linear": {
    text: "Linear",
    slot: "aria",
    note: "Easing name: the value changes at a steady rate from one keyframe to the next. Read as the keyframe diamond's description when the playhead is on a keyframe.",
  },
  "kit.keyButton.eased": {
    text: "Eased",
    slot: "aria",
    note: "Easing name: the value speeds up and slows down between keyframes. Read as the keyframe diamond's description when the playhead is on a keyframe.",
  },
  "kit.keyButton.hold": {
    text: "Hold",
    slot: "aria",
    note: "Easing name: the value stays put until the next keyframe, then jumps. Read as the keyframe diamond's description when the playhead is on a keyframe.",
  },
  "kit.keyButton.custom": {
    text: "Custom",
    slot: "aria",
    note: "Easing name: a curve the user shaped. Read as the keyframe diamond's description when the playhead is on a keyframe.",
  },
  "kit.keyButton.prevFrame": {
    text: "Previous Keyframe, Frame {frame}",
    slot: "aria",
    note: "Accessible name and tooltip for the previous keyframe arrow. {frame} is its destination in project frames.",
  },
  "kit.keyButton.nextFrame": {
    text: "Next Keyframe, Frame {frame}",
    slot: "aria",
    note: "Accessible name and tooltip for the next keyframe arrow. {frame} is its destination in project frames.",
  },
  "kit.keyButton.prev": {
    text: "Previous Keyframe",
    slot: "aria",
    note: "Accessible name and tooltip of the arrow beside the keyframe diamond: moves the playhead to the property's previous keyframe.",
  },
  "kit.keyButton.next": {
    text: "Next Keyframe",
    slot: "aria",
    note: "Accessible name and tooltip of the arrow beside the keyframe diamond: moves the playhead to the property's next keyframe.",
  },
  "kit.mixed": {
    text: "Mixed",
    slot: "aria",
    note: "What a screen reader says for a field when the selected clips have different values there (the field shows a dash): a number field's value, a text box's, a list's or a color's description. Typing or choosing a value sets them all.",
  },
} as const satisfies Record<string, StringEntry>;

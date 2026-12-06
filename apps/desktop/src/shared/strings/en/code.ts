import type { StringEntry } from "../types.js";

/** English strings, area: the code views (the Code viewer and the Code Editor window): CodeMirror's own words. Merged with the other areas in ./index.ts. */
export const code = {
  "code.view.foldLine": {
    text: "Fold lines",
    slot: "tooltip",
    note: "Code view: tooltip of the marker beside a line that starts a block (a function, an object), in the gutter left of the code. Clicking hides the block's lines.",
  },
  "code.view.unfoldLine": {
    text: "Show folded lines",
    slot: "tooltip",
    note: "Code view: tooltip of the marker beside a line whose block is folded (its lines hidden). Clicking shows them again.",
  },
  "code.view.foldedCode": {
    text: "Folded Code",
    slot: "aria",
    note: "Code view: accessible name of the small mark that stands in for folded (hidden) lines inside the code.",
  },
  "code.view.unfold": {
    text: "Show folded lines",
    slot: "tooltip",
    note: "Code view: tooltip of the small mark that stands in for folded (hidden) lines inside the code. Clicking it shows them.",
  },
  "code.view.foldedLines": {
    text: "Folded lines",
    slot: "console",
    note: "Code view: start of what a screen reader says after lines are folded, followed by a line range: 'Folded lines 4 to 12.' CodeMirror joins the parts.",
  },
  "code.view.unfoldedLines": {
    text: "Unfolded lines",
    slot: "console",
    note: "Code view: start of what a screen reader says after folded lines are shown again, followed by a line range: 'Unfolded lines 4 to 12.' CodeMirror joins the parts.",
  },
  "code.view.lineRangeTo": {
    text: "to",
    slot: "console",
    note: "Code view: the word between two line numbers in a range a screen reader says ('Folded lines 4 to 12.'). One word, lower case.",
  },
  "code.view.selectionDeleted": {
    text: "Selection deleted",
    slot: "console",
    note: "Code view: what a screen reader says after the selected code is deleted.",
  },
  "code.view.controlCharacter": {
    text: "Control Character",
    slot: "aria",
    note: "Code view: accessible name of the mark shown in place of an invisible control character in the code, followed by its name (such as 'Control character tab').",
  },
  "code.view.close": {
    text: "Close",
    slot: "aria",
    note: "Code view: accessible name of the close button of a panel inside the code view (such as a search bar).",
  },
} as const satisfies Record<string, StringEntry>;

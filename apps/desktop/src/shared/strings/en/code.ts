import type { StringEntry } from "../types.js";

/** English strings, area: the code views (the Code viewer and the Code Editor window): CodeMirror's own words, and the Code panel's. Merged with the other areas in ./index.ts. */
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
  // The Code panel (panels/code/): a read-only viewer of the selected clip's component
  "code.viewer.readOnly": {
    text: "Read only",
    slot: "status",
    note: "Code panel: the short name beside a padlock in the panel's header, and the same words as its tooltip and accessible name: the code shown can't be changed here (the Code Editor window changes it). Keep it short: about 10 characters show, longer words end in an ellipsis.",
  },
  "code.viewer.goneTip": {
    text: "File not found",
    slot: "status",
    note: "Code panel: tooltip and accessible name of the header's badge when the file the panel is pinned to was deleted or moved.",
  },
  "code.viewer.pin": {
    text: "Pin File",
    slot: "button",
    note: "Code panel: name and tooltip of the pin button in the header. Pressed, the panel keeps showing this file whatever clip is selected; pressed again, it follows the selected clip.",
  },
  "code.viewer.unpin": {
    text: "Unpin",
    slot: "button",
    note: "Code panel: button under 'File not found' when the pinned file is gone. The panel goes back to showing the selected clip's code.",
  },
  "code.viewer.notFound": {
    text: "File not found",
    slot: "emptyTitle",
    note: "Code panel: the file it is pinned to was deleted or moved. An Unpin button follows.",
  },
  "code.viewer.nothing": {
    text: "No clip selected",
    slot: "emptyTitle",
    note: "Code panel: shown when no clip is selected; the panel shows the selected clip's component code.",
  },
  "code.viewer.builtIn": {
    text: "Built-in component",
    slot: "emptyTitle",
    note: "Code panel: the selected clip uses one of the app's own components, which has no code file in the project.",
  },
  "code.viewer.noCode": {
    text: "No code file",
    slot: "emptyTitle",
    note: "Code panel: no file in the project's components folder defines the selected clip's component (or the clip is an audio clip).",
  },
  "code.viewer.unreadable": {
    text: "Can't show this file",
    slot: "emptyTitle",
    note: "Code panel: the component's file is there but can't be shown. A line under it says why.",
  },
  "code.viewer.why.tooLarge": {
    text: "It's over {mb} MB.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': the file is larger than code files may be. {mb} is the limit in megabytes (1).",
  },
  "code.viewer.why.notText": {
    text: "It isn't a text file.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': the file holds binary data, not text.",
  },
  "code.viewer.why.noAccess": {
    text: "Its permissions don't allow reading it.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': the system's file permissions don't let the app read the file.",
  },
  "code.viewer.why.busy": {
    text: "Another program holds it.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': another program has the file locked.",
  },
  "code.viewer.why.failed": {
    text: "The disk refused to read it.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': reading the file failed for another reason (a disk error).",
  },
  "code.viewer.why.noView": {
    text: "The code view didn't load.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': the part of the app that draws code failed to load (a damaged install). Selecting another clip tries again.",
  },
  "command.code.pin": {
    text: "Pin Code File",
    slot: "menu",
    note: "Command and menu item (View), checked while on: the Code panel keeps showing the file it shows now, whatever clip is selected. Off again, it follows the selected clip.",
  },
} as const satisfies Record<string, StringEntry>;

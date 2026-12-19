import type { StringEntry } from "../types.js";

/** English strings for the Safe Zones editor. Merged in ./index.ts. */
export const zoneEditor = {
  "zoneEditor.start": {
    text: "Start From",
    slot: "label",
    note: "Select a blank set, an existing file or a copy of a built-in viewer.",
  },
  "zoneEditor.new": {
    text: "New Set",
    slot: "label",
    note: "Start with a blank screen at the current video's size.",
  },
  "zoneEditor.file": {
    text: "Edit {name} ({file})",
    slot: "label",
    note: "The file name distinguishes sets that share a name.",
  },
  "zoneEditor.fileViewer": {
    text: "Edit {name} ({viewer}, {file})",
    slot: "label",
    note: "The viewer and file name distinguish sets for the same app.",
  },
  "zoneEditor.import": {
    text: "Import",
    slot: "button",
    note: "Pick a file to open as an unsaved draft.",
  },
  "zoneEditor.open": {
    text: "Open Editor",
    slot: "button",
    note: "Open the chosen safe zones in the editor.",
  },
  "zoneEditor.exported": {
    text: "Exported a copy.",
    slot: "notice",
    note: "The draft is still open for editing after export.",
  },
  "zoneEditor.checkSave": {
    text: "Couldn't verify the save.",
    slot: "errorWhat",
    note: "The file service disconnected during a save. A file may exist already.",
  },
  "zoneEditor.recover": {
    text: "Export a copy or check the library before reopening the set.",
    slot: "errorFix",
    note: "After a possible save, a second write could create a duplicate.",
  },
  "zoneEditor.blockedSave": {
    text: "To avoid a duplicate, export a copy or reopen the set before saving.",
    slot: "tooltip",
    note: "Description for Save and Export after a file may have been published.",
  },
  "zoneEditor.untitled": {
    text: "Untitled",
    slot: "label",
    note: "Initial name of a blank Safe Zones set.",
  },
  "zoneEditor.viewer": {
    text: "Copy of {name} ({viewer})",
    slot: "label",
    note: "Distinguishes the viewers when making a copy of a built-in set.",
  },
  "zoneEditor.copy": {
    text: "Copy of {name}",
    slot: "label",
    note: "Suggested name when a built-in Safe Zones set opens as a copy.",
  },
  "zoneEditor.areaName": {
    text: "Area {n}",
    slot: "label",
    note: "Suggested name for a newly drawn covered area.",
  },
  "zoneEditor.screenName": {
    text: "Screen {n}",
    slot: "label",
    note: "Suggested name for a custom screen in the Safe Zones editor.",
  },
  "zoneEditor.title": {
    text: "Safe Zones",
    slot: "title",
    note: "Dialog for making or editing a set of safe zones.",
  },
  "zoneEditor.setName": {
    text: "Set Name",
    slot: "label",
    note: "Name of the set in the Safe Zones menu.",
  },
  "zoneEditor.undo": {
    text: "Undo",
    slot: "button",
    note: "Undo one edit in this Safe Zones draft.",
  },
  "zoneEditor.redo": {
    text: "Redo",
    slot: "button",
    note: "Redo one edit in this Safe Zones draft.",
  },
  "zoneEditor.save": {
    text: "Save",
    slot: "button",
    note: "Keep this set in the Safe Zones library.",
  },
  "zoneEditor.export": {
    text: "Export",
    slot: "button",
    note: "Write a separate copy of this draft.",
  },
  "zoneEditor.discard": {
    text: "Don't Save",
    slot: "button",
    note: "Close the editor and lose unsaved changes to the set.",
  },
  "zoneEditor.discardQuestion": {
    text: "Discard changes to the safe zones?",
    slot: "confirm",
    note: "Asked before closing a draft with unsaved changes.",
  },
  "zoneEditor.draw": {
    text: "Draw Area",
    slot: "label",
    note: "Switch to drawing even inside an existing covered area.",
  },
  "zoneEditor.drawHint": {
    text: "Drag to draw a new area, even over another area.",
    slot: "tooltip",
    note: "How to draw over an existing covered area.",
  },
  "zoneEditor.show": {
    text: "Show Areas",
    slot: "aria",
    note: "Show covered areas and crop on the screen.",
  },
  "zoneEditor.fitMode": {
    text: "Video Sizing",
    slot: "aria",
    note: "How the video fits the screen.",
  },
  "zoneEditor.fit": {
    text: "Fit",
    slot: "label",
    note: "Scale the video so the entire frame is visible.",
  },
  "zoneEditor.cover": {
    text: "Cover",
    slot: "label",
    note: "Fill the screen, cropping the video if necessary.",
  },
  "zoneEditor.width": {
    text: "Width",
    slot: "label",
    note: "Fit the width of the video area.",
  },
  "zoneEditor.height": {
    text: "Height",
    slot: "label",
    note: "Fit the height of the video area.",
  },
  "zoneEditor.avoid": {
    text: "Avoid Optional Areas",
    slot: "label",
    note: "Include areas set to Sometimes in the coverage preview.",
  },
  "zoneEditor.avoidHint": {
    text: "Keep the clear area away from areas set to Sometimes.",
    slot: "tooltip",
    note: "Choosing this previews the most coverage.",
  },
  "zoneEditor.noClear": {
    text: "No clear area",
    slot: "status",
    note: "All pixels are covered or cropped on this screen.",
  },
  "zoneEditor.cropX": {
    text: "Crop of {n} px on each side",
    slot: "status",
    note: "Pixels cut off the left and right edges of the video.",
  },
  "zoneEditor.cropY": {
    text: "Crop of {n} px at top and bottom",
    slot: "status",
    note: "Pixels cut off both the top and bottom of the video.",
  },
  "zoneEditor.stage": {
    text: "Screen Preview",
    slot: "aria",
    note: "Focus here to move a selected area with arrow keys.",
  },
  "zoneEditor.viewFit": {
    text: "Fit Preview",
    slot: "aria",
    note: "Reset pan and zoom in the editor.",
  },
  "zoneEditor.target": {
    text: "Edit",
    slot: "aria",
    note: "Choose which part of the set to edit.",
  },
  "zoneEditor.areas": {
    text: "Areas",
    slot: "label",
    note: "Edit the parts of the display covering the video.",
  },
  "zoneEditor.screens": {
    text: "Screens",
    slot: "label",
    note: "Edit the devices used with a set.",
  },
  "zoneEditor.addArea": {
    text: "Add Area",
    slot: "button",
    note: "Add a covered area in the middle of the screen.",
  },
  "zoneEditor.deleteArea": {
    text: "Delete Area",
    slot: "button",
    note: "Remove the selected area from the set.",
  },
  "zoneEditor.empty": {
    text: "No areas yet",
    slot: "emptyTitle",
    note: "Prompt when the set has no covered areas yet.",
  },
  "zoneEditor.areaLabel": {
    text: "Area Name",
    slot: "label",
    note: "Name of the selected covered area.",
  },
  "zoneEditor.row": {
    text: "{name}, {when} Covers Video",
    slot: "aria",
    note: "Covered area in the list and whether it appears always or sometimes.",
  },
  "zoneEditor.selectedRow": {
    text: "{name}, {when} Covers Video, Selected",
    slot: "aria",
    note: "Selected covered area in the list and when it appears.",
  },
  "zoneEditor.covers": {
    text: "Covers Video",
    slot: "aria",
    note: "How often this area covers the video.",
  },
  "zoneEditor.always": {
    text: "Always",
    slot: "label",
    note: "The viewer always covers this area.",
  },
  "zoneEditor.sometimes": {
    text: "Sometimes",
    slot: "label",
    note: "An optional area, such as a shop sticker.",
  },
  "zoneEditor.horizontal": {
    text: "Horizontal Anchor",
    slot: "aria",
    note: "Edge the horizontal distances are measured from.",
  },
  "zoneEditor.vertical": {
    text: "Vertical Anchor",
    slot: "aria",
    note: "Edge the vertical distances are measured from.",
  },
  "zoneEditor.left": {
    text: "Left",
    slot: "label",
    note: "Left edge of a screen.",
  },
  "zoneEditor.right": {
    text: "Right",
    slot: "label",
    note: "Right edge of a screen.",
  },
  "zoneEditor.top": {
    text: "Top",
    slot: "label",
    note: "Top edge of a screen.",
  },
  "zoneEditor.bottom": {
    text: "Bottom",
    slot: "label",
    note: "Bottom edge of a screen.",
  },
  "zoneEditor.full": {
    text: "Full",
    slot: "label",
    note: "Span the full width or height of the screen.",
  },
  "zoneEditor.anchorInset": {
    text: "Anchoring here would move or resize the area.",
    slot: "tooltip",
    note: "An inset prevents anchoring to this edge without changing the visible area.",
  },
  "zoneEditor.x": {
    text: "X Offset",
    slot: "label",
    note: "Points from the horizontal anchor, after the system inset.",
  },
  "zoneEditor.y": {
    text: "Y Offset",
    slot: "label",
    note: "Points from the vertical anchor, after the system inset.",
  },
  "zoneEditor.areaWidth": {
    text: "Area Width",
    slot: "label",
    note: "Area width in screen points after any system inset.",
  },
  "zoneEditor.areaHeight": {
    text: "Area Height",
    slot: "label",
    note: "Area height in screen points after any system inset.",
  },
  "zoneEditor.pt": {
    text: "pt",
    slot: "label",
    note: "Unit for screen dimensions, offsets and insets in points.",
  },
  "zoneEditor.number": {
    text: "Type a number.",
    slot: "errorWhat",
    note: "The screen measurement is not a number.",
  },
  "zoneEditor.range": {
    text: "Use a value from {min} to {max}.",
    slot: "errorFix",
    note: "Range accepted for a distance in points.",
  },
  "zoneEditor.screen": {
    text: "Screen",
    slot: "label",
    note: "Select which screen to edit and preview.",
  },
  "zoneEditor.addScreen": {
    text: "Add Screen",
    slot: "button",
    note: "Add a custom screen based on the current one.",
  },
  "zoneEditor.deleteScreen": {
    text: "Remove Screen",
    slot: "button",
    note: "Remove this screen from the set.",
  },
  "zoneEditor.deviceName": {
    text: "Screen Name",
    slot: "label",
    note: "Name of a custom device in this set.",
  },
  "zoneEditor.screenWidth": {
    text: "Screen Width",
    slot: "label",
    note: "Width of the selected screen in points.",
  },
  "zoneEditor.screenHeight": {
    text: "Screen Height",
    slot: "label",
    note: "Height of the selected screen in points.",
  },
  "zoneEditor.insets": {
    text: "System Insets",
    slot: "title",
    note: "Screen space reserved for system controls on each side.",
  },
  "zoneEditor.invalidName": {
    text: "Type a name on one line.",
    slot: "errorFix",
    note: "A blank name or a name with control characters cannot be saved.",
  },
  "zoneEditor.failed": {
    text: "Couldn't finish the request.",
    slot: "errorWhat",
    note: "A library action failed in the editor.",
  },
  "zoneEditor.retry": {
    text: "Try again.",
    slot: "errorFix",
    note: "Retry a failed library action.",
  },
} as const satisfies Record<string, StringEntry>;

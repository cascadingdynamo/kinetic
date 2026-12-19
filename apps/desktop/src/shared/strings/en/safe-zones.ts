import type { StringEntry } from "../types.js";

/** English strings, area: Safe zones. Merged with the other areas in ./index.ts. */
export const safeZones = {
  // Safe zones (panels/preview/safe-zones*.ts, safe-zones/apps.ts)
  "command.safeZones.set": {
    text: "Safe Zones: {set}",
    slot: "menu",
    note: "Ctrl+K command that shows one set of safe zones over the Preview; {set} is the set's name (Reels, TikTok, a user's set) or 'None'.",
  },
  "command.safeZones.viewer": {
    text: "Safe Zones Viewer: {viewer}",
    slot: "menu",
    note: "Ctrl+K command that picks which viewer of the chosen user set is drawn; {viewer} is its name from the set file (Stories, Main Feed).",
  },
  "command.safeZones.crop": {
    text: "Safe Zones: Crop Marks",
    slot: "menu",
    note: "Ctrl+K on/off command with a check: marks where screens crop the video.",
  },
  "command.safeZones.optional": {
    text: "Safe Zones: Optional Areas",
    slot: "menu",
    note: "Ctrl+K on/off command with a check: the same as Show Optional Areas in the Safe Zones menu.",
  },
  "command.safeZones.edit": {
    text: "Edit Safe Zones…",
    slot: "menu",
    note: "Preview menu and palette action that opens the Safe Zones editor.",
  },
  "command.safeZones.edit.does": {
    text: "Creates, edits or imports a set of safe zones",
    slot: "description",
    note: "Palette action line for the Safe Zones editor.",
  },
  "command.safeZones.showFolder": {
    text: "Show Safe Zones Folder",
    slot: "menu",
    note: "Command and the last item of the Safe Zones menu: opens the folder of the user's own safe zone sets in the file manager.",
  },
  "safeZones.none": {
    text: "None",
    slot: "menu",
    note: "First item of the Safe Zones menu: no safe zones drawn. Also the {set} of 'Safe Zones: {set}'.",
  },
  "safeZones.crop": {
    text: "Crop Marks",
    slot: "menu",
    note: "On/off item of the Safe Zones menu: marks where screens crop the video.",
  },
  "safeZones.optional": {
    text: "Show Optional Areas",
    slot: "menu",
    note: "On/off item of the Safe Zones menu: also hatches the areas an app covers only sometimes (the same setting as the Settings row).",
  },
  "safeZones.crop.hint": {
    text: "Mark where screens crop the video.",
    slot: "description",
    note: "Tooltip beside the Crop Marks item of the Safe Zones menu.",
  },
  "safeZones.optional.hint": {
    text: "Also hatch areas the chosen app covers only in some states, such as a shop sticker or a taller caption.",
    slot: "description",
    note: "Tooltip beside the Show Optional Areas item of the Safe Zones menu.",
  },
  "safeZones.folder.hint": {
    text: "Add a set file here to list it in this menu.",
    slot: "description",
    note: "Tooltip beside Show Safe Zones Folder in the Safe Zones menu.",
  },
  "safeZones.noSet": {
    text: "Choose a set first.",
    slot: "description",
    note: "Tooltip of the Crop Marks and Show Optional Areas items while they are grayed out because no set is chosen.",
  },
  "safeZones.fromFile": {
    text: "From {file} in the safe zones folder",
    slot: "tooltip",
    note: "Tooltip of the folder badge on a user's own set in the Safe Zones menu; {file} is its file name (my-brand.json).",
  },
  "safeZones.viewer": {
    text: "Viewer",
    slot: "title",
    note: "Name of the group in the Safe Zones menu that lists the viewers of the chosen user set (Stories, Main Feed).",
  },
  "safeZones.mainFeed": {
    text: "Main Feed",
    slot: "label",
    note: "The name of a safe zone set's viewer when its file names none: the app's main feed.",
  },
  "safeZones.unfit.wide": {
    text: "Use with landscape video.",
    slot: "description",
    note: "Tooltip of a grayed-out set in the Safe Zones menu that is made for landscape video.",
  },
  "safeZones.unfit.tall": {
    text: "Use with vertical video.",
    slot: "description",
    note: "Tooltip of a grayed-out set in the Safe Zones menu that is made for vertical video.",
  },
  "safeZones.unfit.square": {
    text: "Use with 9:16 video.",
    slot: "description",
    note: "Tooltip of a grayed-out set in the Safe Zones menu that needs a 9:16 video exactly.",
  },
  "safeZones.folder.failed": {
    text: "Couldn't show the safe zones folder.",
    slot: "errorWhat",
    note: "Error toast after Show Safe Zones Folder failed; a sentence saying what to do follows.",
  },
  "safeZones.folder.fix.retry": {
    text: "Try again.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.' when no other step helps.",
  },
  "safeZones.folder.fix.allowWriting": {
    text: "Allow writing to {folder}, then try again.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.': Kinetic may not make the folder there. {folder} is the parent folder's path.",
  },
  "safeZones.folder.fix.removeLink": {
    text: "Remove the link or make the folder it points to, then try again.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.': the folder is a link to a folder that doesn't exist.",
  },
  "safeZones.folder.fix.moveFile": {
    text: "Move the file that is in the way, then try again.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.': a file is where the folder (or a folder above it) should be.",
  },
  "safeZones.folder.fix.makeIt": {
    text: "Make the folder {folder} yourself, then try again.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.': it couldn't be made. {folder} is its full path.",
  },
  "safeZones.folder.fix.openIt": {
    text: "Open the folder {folder} yourself.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.': the file manager didn't start. {folder} is its full path.",
  },
  "safeZones.folder.fix.restart": {
    text: "Restart Kinetic.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.': this run of Kinetic has no folder for its own data.",
  },
} as const satisfies Record<string, StringEntry>;

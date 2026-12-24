/** English strings, area: the Assets panel (ui/panels/assets/). Merged with the other areas in ./index.ts. */
import type { StringEntry } from "../types.js";

export const assets = {
  "panel.assets.title": {
    text: "Assets",
    slot: "title",
    note: "Name of a panel (the pictures, sounds and fonts the project has): its dock tab, Window > Show {panel}, the move menus.",
  },
  "assets.list": {
    text: "Assets",
    slot: "aria",
    note: "Accessible name of the Assets panel's list.",
  },
  "assets.list.hint": {
    text: "Enter adds a picture or sound at the playhead. Delete removes an asset no clip uses.",
    slot: "description",
    note: "Accessible description of each row of the Assets list: what the keys Enter and Delete do there. Read by screen readers only.",
  },
  "assets.row.image": {
    text: "{name}, Picture, {count, plural, =0 {Not Used} one {Used by # Clip} other {Used by # Clips}}",
    slot: "aria",
    note: "Accessible name and tooltip of a picture in the Assets list. {name}: the file's name (its path when two files have the same name); {count}: how many clips use it, 0 or more.",
  },
  "assets.row.audio": {
    text: "{name}, Sound, {count, plural, =0 {Not Used} one {Used by # Clip} other {Used by # Clips}}",
    slot: "aria",
    note: "Accessible name and tooltip of a sound in the Assets list. {name}: the file's name (its path when two files have the same name); {count}: how many clips use it, 0 or more.",
  },
  "assets.row.font": {
    text: "{name}, Font, {count, plural, =0 {Not Used} one {Used by # Clip} other {Used by # Clips}}",
    slot: "aria",
    note: "Accessible name and tooltip of a font in the Assets list. {name}: the file's name (its path when two files have the same name); {count}: how many clips use it, 0 or more.",
  },
  "assets.row.missing": {
    text: "{row}, File Missing",
    slot: "aria",
    note: "Accessible name and tooltip of an asset whose file isn't in the project's folder any more. {row}: the row's name as for any other ('photo.png, Picture, Not Used').",
  },
  "assets.row.unreadable": {
    text: "{row}, File Unreadable",
    slot: "aria",
    note: "Accessible name and tooltip of an asset whose file is there but can't be opened, or is damaged. {row}: the row's name as for any other ('photo.png, Picture, Not Used').",
  },
  "assets.remove": {
    text: "Remove Asset",
    slot: "menu",
    note: "Icon button at the end of an unused asset's row, its tooltip and accessible name, and an item of the row's right-click menu: takes the asset out of the project. The file stays in the folder.",
  },
  "assets.remove.used": {
    text: "{count, plural, one {# clip uses it} other {# clips use it}}",
    slot: "tooltip",
    note: "Why Remove Asset is dimmed in the right-click menu of an asset. {count}: how many clips use it, 1 or more.",
  },
  "assets.remove.what": {
    text: "Couldn't remove {file}.",
    slot: "errorWhat",
    note: "Error toast, first sentence: Delete was pressed on an asset that clips use. {file}: the file's name.",
  },
  "assets.remove.fix": {
    text: "Change or delete the {count, plural, one {clip} other {# clips}} using it first.",
    slot: "errorFix",
    note: "Error toast, second sentence, after 'Couldn't remove photo.jpg.' {count}: how many clips use the asset, 1 or more. Change: give the clip another picture, sound or font.",
  },
  "assets.search": {
    text: "Search assets",
    slot: "placeholder",
    note: "Assets panel: placeholder of the search field over the list. It finds assets by their file's name.",
  },
  "assets.search.label": {
    text: "Search Assets",
    slot: "aria",
    note: "Assets panel: accessible name of the search field over the list.",
  },
  "assets.search.found": {
    text: "{count, plural, one {# asset matches} other {# assets match}}",
    slot: "status",
    note: "Assets panel: read out by a screen reader as the user types in the search field. {count}: how many rows are left (1 or more).",
  },
  "assets.noMatch": {
    text: "No assets match",
    slot: "emptyTitle",
    note: "Assets panel: shown in place of the list when no asset matches the search.",
  },
  "assets.empty": {
    text: "No assets",
    slot: "emptyTitle",
    note: "Assets panel while the project has no pictures, sounds or fonts. The button Import Files… is under it.",
  },
  "assets.place": {
    text: "Add at Playhead",
    slot: "menu",
    note: "Item of an asset's right-click menu in the Assets panel: puts the picture or sound on the Timeline as a clip, at the playhead.",
  },
  "assets.place.font": {
    text: "Only pictures and sounds can be clips",
    slot: "tooltip",
    note: "Why Add at Playhead is dimmed in the right-click menu of a font.",
  },
  "assets.place.missing": {
    text: "Its file is missing",
    slot: "tooltip",
    note: "Why Add at Playhead is dimmed in the right-click menu of an asset: its file isn't in the project's folder any more.",
  },
  "assets.place.unreadable": {
    text: "Its file can't be read",
    slot: "tooltip",
    note: "Why Add at Playhead is dimmed in the right-click menu of an asset: its file is there but can't be opened, or is damaged.",
  },
  "assets.place.arriving": {
    text: "Its file is being read",
    slot: "tooltip",
    note: "Why Add at Playhead is dimmed for a moment in the right-click menu of an asset that was just added.",
  },
  "assets.place.what": {
    text: "Couldn't add {file}.",
    slot: "errorWhat",
    note: "Error toast, first sentence: an asset chosen in the Assets panel became no clip, as its file couldn't be read. {file}: the file's name.",
  },
  "assets.place.fix": {
    text: "Check that its file is in the project folder and opens in other apps.",
    slot: "errorFix",
    note: "Error toast, second sentence, after 'Couldn't add photo.jpg.'",
  },
} as const satisfies Record<string, StringEntry>;

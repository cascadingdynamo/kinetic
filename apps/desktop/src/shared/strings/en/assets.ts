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
    text: "Enter adds. Shift+Enter selects clips. P plays or stops sound. R finds or replaces files. Delete removes unused assets.",
    slot: "description",
    note: "Accessible description of each row of the Assets list: what the keys Enter, P, Shift+Enter, R and Delete do there. P also stops the sound; R asks for the file of an asset whose own is missing; Delete says why when a clip uses the asset. Read by screen readers only.",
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
  "assets.row.playing": {
    text: "{row}, Playing",
    slot: "aria",
    note: "Accessible name and tooltip of a sound in the Assets list while it plays. {row}: the row's name as for any other ('voice.wav, Sound, Not Used').",
  },
  "assets.play": {
    text: "Play Sound",
    slot: "menu",
    note: "Icon button over a sound's waveform in the Assets list, its tooltip, and an item of the row's right-click menu: plays the file by itself, once from its start.",
  },
  "assets.stop": {
    text: "Stop Sound",
    slot: "menu",
    note: "The same button and menu item as Play Sound while that sound plays.",
  },
  "assets.play.brokeOff.what": {
    text: "Couldn't play {file} to the end.",
    slot: "errorWhat",
    note: "Error toast, first sentence: a sound played in the Assets panel stopped in the middle, as the rest of its file can't be read. {file}: the file's name.",
  },
  "assets.play.brokeOff.fix": {
    text: "Replace it with a copy that plays in full.",
    slot: "errorFix",
    note: "Error toast, second sentence, after 'Couldn't play voice.wav to the end.' The file is damaged or was cut short.",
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
  "assets.view": {
    text: "Sort and Filter",
    slot: "menu",
    note: "Icon button (a funnel) at the top of the Assets panel, its tooltip and accessible name, and the name of the menu it opens: the list's order, and Unused Only.",
  },
  "assets.view.narrowed": {
    text: "Assets that clips use are hidden.",
    slot: "description",
    note: "Read by screen readers as the description of the Sort and Filter button while Unused Only is on; the button is tinted then.",
  },
  "assets.view.sortBy": {
    text: "Sort By",
    slot: "title",
    note: "Heading of a group in the Assets panel's Sort and Filter menu: Name, Kind, Newest.",
  },
  "assets.view.name": {
    text: "Name",
    slot: "menu",
    note: "Item in the Assets panel's Sort and Filter menu, under Sort By: by the files' names.",
  },
  "assets.view.kind": {
    text: "Kind",
    slot: "menu",
    note: "Item in the Assets panel's Sort and Filter menu, under Sort By: pictures, then sounds, then fonts, each by name.",
  },
  "assets.view.newest": {
    text: "Newest",
    slot: "menu",
    note: "Item in the Assets panel's Sort and Filter menu, under Sort By: what came into the project last is first.",
  },
  "assets.view.unusedOnly": {
    text: "Unused Only",
    slot: "menu",
    note: "Item in the Assets panel's Sort and Filter menu, checked while only assets no clip uses are listed.",
  },
  "assets.unused.none": {
    text: "No unused assets",
    slot: "emptyTitle",
    note: "Assets panel: shown in place of the list while Unused Only is on and clips use every asset. The button Show All Assets is under it.",
  },
  "assets.unused.showAll": {
    text: "Show All Assets",
    slot: "button",
    note: "Button under 'No unused assets' (or 'No assets match') in the Assets panel: turns Unused Only off and empties the search.",
  },
  "assets.unused.found": {
    text: "{count, plural, one {# unused asset} other {# unused assets}}",
    slot: "status",
    note: "Assets panel: read out by a screen reader when Unused Only is turned on. {count}: how many rows are left (1 or more).",
  },
  "command.assets.sortName": {
    text: "Sort Assets by Name",
    slot: "menu",
    note: "Command (Ctrl+K), checked while on: orders the Assets panel's list by the files' names.",
  },
  "command.assets.sortName.does": {
    text: "Lists the assets by their file's name",
    slot: "description",
    note: "Palette action line of Sort Assets by Name.",
  },
  "command.assets.sortKind": {
    text: "Sort Assets by Kind",
    slot: "menu",
    note: "Command (Ctrl+K), checked while on: orders the Assets panel's list by kind.",
  },
  "command.assets.sortKind.does": {
    text: "Lists pictures, then sounds, then fonts",
    slot: "description",
    note: "Palette action line of Sort Assets by Kind.",
  },
  "command.assets.sortNewest": {
    text: "Sort Assets Newest First",
    slot: "menu",
    note: "Command (Ctrl+K), checked while on: orders the Assets panel's list with what came in last first.",
  },
  "command.assets.sortNewest.does": {
    text: "Lists the newest assets first",
    slot: "description",
    note: "Palette action line of Sort Assets Newest First. Newest: what came into the project last.",
  },
  "command.assets.unusedOnly": {
    text: "Show Unused Assets Only",
    slot: "menu",
    note: "Command (Ctrl+K), checked while on: the Assets panel lists only the assets no clip uses.",
  },
  "command.assets.unusedOnly.does.on": {
    text: "Hides the assets that clips use",
    slot: "description",
    note: "Palette action line of Show Unused Assets Only while it is off.",
  },
  "command.assets.unusedOnly.does.off": {
    text: "Lists every asset again",
    slot: "description",
    note: "Palette action line of Show Unused Assets Only while it is on.",
  },
  "command.assets.play": {
    text: "Play/Stop Sound",
    slot: "menu",
    note: "Command (Ctrl+K, and P in the Assets list): plays the sound chosen in the Assets panel by itself, or stops it.",
  },
  "command.assets.play.does": {
    text: "Plays the chosen sound, or stops it while it plays",
    slot: "description",
    note: "Palette action line of Play/Stop Sound. Chosen: in the Assets panel.",
  },
  "command.assets.play.notSound": {
    text: "Only sounds can be played",
    slot: "description",
    note: "Why Play/Stop Sound is dimmed in the palette: a picture or font is chosen in the Assets panel.",
  },
  "command.assets.noneChosen": {
    text: "No asset chosen in the Assets panel",
    slot: "description",
    note: "Why Play/Stop Sound, Select Asset's Clips and Replace File… are dimmed in the palette: no row of the Assets panel was chosen yet.",
  },
  "command.assets.selectClips": {
    text: "Select Asset's Clips",
    slot: "menu",
    note: "Command (Ctrl+K) and item of an asset's right-click menu in the Assets panel: selects every clip that uses the asset.",
  },
  "command.assets.selectClips.does": {
    text: "Selects every clip that uses the chosen asset",
    slot: "description",
    note: "Palette action line of Select Asset's Clips.",
  },
  "command.assets.selectClips.unused": {
    text: "No clip uses this asset",
    slot: "description",
    note: "Why Select Asset's Clips is dimmed, in the palette and in an asset's right-click menu.",
  },
  "command.assets.replace": {
    text: "Replace File…",
    slot: "menu",
    note: "Command (Ctrl+K), item of an asset's right-click menu in the Assets panel, and the History row: asks for another file in the system's file dialog, which every clip that uses the asset then shows or plays. An asset whose file is missing has Find File… instead.",
  },
  "command.assets.replace.does": {
    text: "Asks for another file for the chosen asset and its clips",
    slot: "description",
    note: "Palette action line of Replace File…. Chosen: in the Assets panel.",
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
    slot: "description",
    note: "Why Add at Playhead, Play Sound, Play/Stop Sound or Replace File… (in the palette) is dimmed in the right-click menu of an asset: its file isn't in the project's folder any more.",
  },
  "assets.place.unreadable": {
    text: "Its file can't be read",
    slot: "description",
    note: "Why Add at Playhead, Play Sound or Play/Stop Sound (in the palette) is dimmed in the right-click menu of an asset: its file is there but can't be opened, or is damaged.",
  },
  "assets.place.arriving": {
    text: "Its file is being read",
    slot: "description",
    note: "Why Add at Playhead, Play Sound, Play/Stop Sound or Replace File… (in the palette) is dimmed for a moment in the right-click menu of an asset that was just added.",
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

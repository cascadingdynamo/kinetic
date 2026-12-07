import type { StringEntry } from "../types.js";

/** English strings, area: New Project (the dialog and its templates). Merged in ./index.ts. */
export const newProject = {
  "newProject.title": {
    text: "New Project",
    slot: "title",
    note: "Title of the New Project dialog, where the user picks a template, a size, a name and a folder and makes a new project.",
  },
  "newProject.startFrom": {
    text: "Start From",
    slot: "label",
    note: "New Project dialog: label over the grid of template cards (Blank, Example…) the new project starts from.",
  },
  "newProject.template.blank": {
    text: "Blank",
    slot: "label",
    note: "New Project dialog: name on the card of the template that makes an empty project.",
  },
  "newProject.template.example": {
    text: "Example",
    slot: "label",
    note: "New Project dialog: name on the card of the template that copies a short example video project to learn from.",
  },
  "newProject.name.untitled": {
    text: "Untitled",
    slot: "label",
    note: "The name the Name field starts with for a Blank project; it becomes the project's folder name. When a folder of that name exists, a number follows ('Untitled 2').",
  },
  "newProject.name.example": {
    text: "Example",
    slot: "label",
    note: "The name the Name field starts with for the Example template; it becomes the project's folder name. When a folder of that name exists, a number follows ('Example 2').",
  },
  "newProject.size": {
    text: "Size",
    slot: "label",
    note: "New Project dialog: label of the list of video sizes in pixels (1920 × 1080…, then Custom).",
  },
  "newProject.size.custom": {
    text: "Custom",
    slot: "label",
    note: "New Project dialog: last item of the size list; it shows width and height fields for a size of the user's own.",
  },
  "newProject.width": {
    text: "Width",
    slot: "label",
    note: "New Project dialog: label of the field for a custom video width in pixels (16 to 7680, even).",
  },
  "newProject.height": {
    text: "Height",
    slot: "label",
    note: "New Project dialog: label of the field for a custom video height in pixels (16 to 7680, even).",
  },
  "newProject.fps": {
    text: "{fps, number} fps",
    slot: "label",
    note: "New Project dialog: the frame rate every new project has, shown beside the size. {fps} is the number of frames per second (30). fps is the unit: frames per second.",
  },
  "newProject.name": {
    text: "Name",
    slot: "label",
    note: "New Project dialog: label of the field for the project's name, which becomes its folder's name.",
  },
  "newProject.folder": {
    text: "Folder",
    slot: "label",
    note: "New Project dialog: label of the field showing the folder the project's own folder is made in.",
  },
  "newProject.chooseFolder": {
    text: "Choose Folder",
    slot: "button",
    note: "New Project dialog: button beside the Folder field that opens the system's folder picker.",
  },
  "newProject.search": {
    text: "Search templates",
    slot: "placeholder",
    note: "New Project dialog: placeholder of the search field over the template cards (shown once there are many templates). It finds templates by name.",
  },
  "newProject.search.label": {
    text: "Search Templates",
    slot: "aria",
    note: "New Project dialog: accessible name of the search field over the template cards. It finds templates by name.",
  },
  "newProject.search.found": {
    text: "{count, plural, one {# template matches} other {# templates match}}",
    slot: "status",
    note: "New Project dialog: read out by a screen reader as the user types in the template search. {count} is how many template cards are shown (1 or more).",
  },
  "newProject.noMatch": {
    text: "No templates match",
    slot: "emptyTitle",
    note: "New Project dialog: shown in place of the template cards when none matches the search.",
  },
  "newProject.cancel": {
    text: "Cancel",
    slot: "button",
    note: "New Project dialog: closes it without making a project.",
  },
  "newProject.create": {
    text: "Create",
    slot: "button",
    note: "New Project dialog: the button that makes the project and opens it.",
  },
  "newProject.error.empty": {
    text: "Type a name for the project.",
    slot: "errorWhat",
    note: "Error line under the New Project dialog's Name field when it is empty or only spaces.",
  },
  "newProject.error.badChars": {
    text: "A name can't contain < > : \" / \\ | ? * or control characters.",
    slot: "errorWhat",
    note: "Error line under the New Project dialog's Name field: the name has a character no Windows folder name may have. Keep the characters as they are.",
  },
  "newProject.error.trailing": {
    text: "A name can't end with a period or a space.",
    slot: "errorWhat",
    note: "Error line under the New Project dialog's Name field: Windows doesn't allow a folder name that ends with '.' or a space.",
  },
  "newProject.error.reserved": {
    text: "Windows reserves “{name}” for a device.",
    slot: "errorWhat",
    note: "Error line under the New Project dialog's Name field: the name is one Windows keeps for devices (CON, NUL, COM1…), even with an extension, so no folder can have it. {name}: the name as typed.",
  },
  "newProject.error.tooLong": {
    text: "A name can have at most 100 characters, fewer with emoji or Asian text.",
    slot: "errorWhat",
    note: "Error line under the New Project dialog's Name field when the name is too long for a folder name: over 100 characters, or over the 255 bytes a folder name may take (an emoji takes 4 bytes, a Chinese, Japanese, Korean, Hindi or Thai character 3).",
  },
  "newProject.error.taken": {
    text: "A folder with this name already exists.",
    slot: "errorWhat",
    note: "Error line under the New Project dialog's Name field: the chosen folder already has a folder of this name, and Kinetic never writes over one.",
  },
  "newProject.error.io": {
    text: "Couldn't make the folder “{folder}”.",
    slot: "errorWhat",
    note: "New Project dialog's error line when making the project failed (no permission for the folder, a full disk). {folder}: the new project's folder name. The exact cause goes to the Output panel (in English).",
  },
  "newProject.error.ioNoName": {
    text: "Couldn't make the project folder.",
    slot: "errorWhat",
    note: "New Project dialog's error line when making the project failed and the dialog has no name to give for its folder (the form was closed meanwhile). The exact cause goes to the Output panel (in English).",
  },
  "newProject.error.badName": {
    text: "“{folder}” can't be a folder name on this computer.",
    slot: "errorWhat",
    note: "New Project dialog's error line when the system refused the folder name while making the project. {folder}: the name.",
  },
  "newProject.error.badSize": {
    text: "Width and height must be even numbers from 16 to 7680.",
    slot: "errorWhat",
    note: "New Project dialog's error line when Kinetic refused the video size while making the project: width and height must each be a whole even number of pixels from 16 to 7680.",
  },
  "newProject.error.noTemplate": {
    text: "The chosen template's extension was turned off; choose another.",
    slot: "errorWhat",
    note: "New Project dialog's error line when the chosen template was removed (its extension turned off) before the project was made.",
  },
  "newProject.test.title": {
    text: "T{n}",
    slot: "label",
    note: "Test only, do not translate: the name on the card of a generated test template, used by integration tests that fill the New Project picker. {n} is the template's number, plain digits.",
  },
  "newProject.test.name": {
    text: "Template {n}",
    slot: "label",
    note: "Test only, do not translate: the name a generated test template starts the Name field with, used by integration tests. {n} is the template's number, plain digits.",
  },
} as const satisfies Record<string, StringEntry>;

import type { StringEntry } from "../types.js";

/** Newer releases of Kinetic: the badge, the row in Settings, and the answer to a check. */
export const updates = {
  "updates.available": {
    text: "Verified release {version} is available",
    slot: "status",
    note: "Tooltip and accessible name of the status bar's update badge. {version} is the newer release, such as 0.60.0.",
  },
  "updates.downloading": {
    text: "Downloading release {version}, {percent}%",
    slot: "status",
    note: "Tooltip and accessible name of the status bar's update badge during the download. {version} is the release, such as 0.60.0; {percent} a whole number.",
  },
  "updates.downloading.started": {
    text: "Downloading release {version}",
    slot: "status",
    note: "Said by a screen reader when the download starts. {version} is the release, such as 0.60.0.",
  },
  "updates.notDownloaded": {
    text: "Release {version} wasn't downloaded",
    slot: "status",
    note: "Tooltip and accessible name of the status bar's update badge after a failed download. {version} is the release, such as 0.60.0.",
  },
  "updates.downloaded": {
    text: "Release {version} downloaded and verified",
    slot: "status",
    note: "Tooltip and accessible name of the status bar's update badge after the download. {version} is the release, such as 0.60.0.",
  },
  "updates.row.label": {
    text: "Kinetic {version}",
    slot: "label",
    note: "Settings row label, in Updates: the newer release the row downloads. {version} is that release, such as 0.60.0.",
  },
  "updates.row.download": {
    text: "Download",
    slot: "button",
    note: "Settings, Updates: downloads the newer release's file to the Downloads folder.",
  },
  "updates.row.cancel": {
    text: "Cancel",
    slot: "button",
    note: "Settings, Updates: stops the download.",
  },
  "updates.row.retry": {
    text: "Try Again",
    slot: "button",
    note: "Settings, Updates: starts a failed download again.",
  },
  "updates.row.show": {
    text: "Show in Folder",
    slot: "button",
    note: "Settings, Updates: shows the downloaded file, selected, in the system's file manager.",
  },
  "updates.row.notes": {
    text: "Open Release Notes",
    slot: "aria",
    note: "Settings, Updates: tooltip and accessible name of the icon button that opens the newer release's page in the browser.",
  },
  "updates.row.size": {
    text: "{mb} MB",
    slot: "notice",
    note: "Settings, Updates: the size of the newer release's file, beside Download.",
  },
  "updates.row.progress": {
    text: "{percent}% of {mb} MB",
    slot: "notice",
    note: "Settings, Updates: how much of the file is downloaded, beside Cancel.",
  },
  "updates.row.done": {
    text: "Downloaded and verified",
    slot: "notice",
    note: "Settings, Updates: the file is in the Downloads folder and is exactly the one that was released.",
  },
  "updates.problem.connection.what": {
    text: "Couldn't download the release.",
    slot: "errorWhat",
    note: "Settings, Updates: GitHub didn't send the whole file: no connection, one that broke off, too many requests, or a file that is gone.",
  },
  "updates.problem.connection.fix": {
    text: "Check the connection or try again later.",
    slot: "errorFix",
    note: "Follows 'Couldn't download the release.', beside a Try Again button.",
  },
  "updates.problem.altered.what": {
    text: "The downloaded file didn't match the release.",
    slot: "errorWhat",
    note: "Settings, Updates: the downloaded file isn't exactly the one that was released, and Kinetic removes it. Beside a Try Again button.",
  },
  "updates.problem.space.what": {
    text: "Not enough disk space for the release.",
    slot: "errorWhat",
    note: "Settings, Updates: too little disk space. Kinetic keeps some free, so that projects can still be saved.",
  },
  "updates.problem.space.fix": {
    text: "Free {mb} MB.",
    slot: "errorFix",
    note: "Follows 'Not enough disk space for the release.', beside a Try Again button. {mb} is how much more has to be free.",
  },
  "updates.problem.folder.what": {
    text: "Couldn't save in the downloads folder.",
    slot: "errorWhat",
    note: "Settings, Updates: the download failed because the system doesn't let Kinetic write there.",
  },
  "updates.problem.folder.fix": {
    text: "Check its permissions.",
    slot: "errorFix",
    note: "Follows 'Couldn't save in the downloads folder.', beside a Try Again button.",
  },
  "updates.problem.unmarked.what": {
    text: "Couldn't mark the file as downloaded from the internet.",
    slot: "errorWhat",
    note: "Settings, Updates: macOS and Windows check a file with this mark before they open it. Without the mark Kinetic removes the file.",
  },
  "updates.problem.unmarked.fix": {
    text: "Get it from the release page.",
    slot: "errorFix",
    note: "Follows 'Couldn't mark the file as downloaded from the internet.', beside a Try Again button and the Open Release Notes icon, which opens that page.",
  },
  "updates.found": {
    text: "Verified release {version} is available",
    slot: "toast",
    note: "Answer to Check for Updates when there is a newer release. {version} is that release, such as 0.60.0.",
  },
  "updates.current": {
    text: "No newer verified release found",
    slot: "toast",
    note: "Answer to Check for Updates when GitHub lists no newer release. Don't say 'up to date': Kinetic can't know that. 'Verified' is about the release, never the download.",
  },
  "updates.failed": {
    text: "Couldn't check for updates; try again later",
    slot: "toast",
    note: "Answer to Check for Updates when there is no connection, GitHub asks to wait, or the release isn't ready or can't be verified.",
  },
  "updates.unsupported": {
    text: "This copy of Kinetic can't check for updates",
    slot: "toast",
    note: "Answer to Check for Updates in a copy that isn't a released package, such as a development build.",
  },
  "settings.section.updates": {
    text: "Updates",
    slot: "title",
    note: "Settings window, App tab: section about checks for new releases of Kinetic.",
  },
  "settings.updates.automatic.title": {
    text: "Automatic Update Checks",
    slot: "label",
    note: "Settings row label: whether Kinetic looks for new releases in the background on this computer.",
  },
  "settings.updates.automatic.notify": {
    text: "Notify",
    slot: "label",
    note: "Choice of Automatic Update Checks: look once a day and show a badge when a newer release is available.",
  },
  "settings.updates.automatic.off": {
    text: "Off",
    slot: "label",
    note: "Choice of Automatic Update Checks: never look for new releases in the background.",
  },
} as const satisfies Record<string, StringEntry>;

/**
 * A command on a Mac (`kinetic mcp` and every other one) is the same program as the window app, so
 * macOS treats it as a second Kinetic. This keeps it out of the Dock, Cmd+Tab and the menu bar, and
 * hands on what macOS gives it: `open -a Kinetic`, Finder and the Dock all go to the Kinetic that
 * runs longest, also to one without a window.
 */
import { execFile } from "node:child_process";
import { dirname } from "node:path";
import { app } from "electron";
import { parseLaunch } from "./launch-args.js";

/** Call before the app is ready, as early as possible: until then the Dock may show an icon. */
export function runInBackground(): void {
  app.setActivationPolicy("accessory");
  // never by itself at the start: Electron sends it only for macOS's reopen event, which goes to
  // an app that already runs (applicationShouldHandleReopen)
  app.on("activate", () => openWindowApp());
  app.on("open-file", (event, path) => {
    event.preventDefault();
    openWindowApp(path);
  });
}

/** What the window about to open gets: each of many files opened together is an event of its own. */
let next: { folder?: string } | undefined;

/** Starts the window app as Finder does: the user's normal one, in a process of its own that
    outlives this one. With a window open already, that one comes to the front instead. */
function openWindowApp(path?: string): void {
  // macOS has just put this process in the Dock, to show the window it expects
  app.setActivationPolicy("accessory");
  // from source the bundle is Electron's own, which knows nothing of Kinetic
  if (!app.isPackaged) return;
  if (!next) {
    next = {};
    setTimeout(start, 100);
  }
  if (path !== undefined && parseLaunch([path]).mode === "window") next.folder = path;
}

function start(): void {
  const bundle = dirname(dirname(dirname(process.execPath)));
  const args = ["-n", bundle, ...(next?.folder ? ["--args", next.folder] : [])];
  next = undefined;
  // `open` passes its variables on, and the server's profile and log folder aren't the user's
  const { KINETIC_USER_DATA: _, KINETIC_DIAGNOSTICS_DIR: __, ...env } = process.env;
  execFile("/usr/bin/open", args, { env }, (e) => {
    if (e) process.stderr.write(`kinetic: could not open the window: ${e.message}\n`);
  });
}

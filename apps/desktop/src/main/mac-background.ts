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
  app.on("activate", () => openWindowApp());
  app.on("open-file", (event, path) => {
    event.preventDefault();
    openWindowApp(path);
  });
}

/** Starts the window app as Finder does: a process of its own that outlives this one, without what
    the AI app set for it. With a window open already, that one comes to the front instead. */
function openWindowApp(path?: string): void {
  // macOS has just put this process in the Dock, to show the window it expects
  app.setActivationPolicy("accessory");
  // from source the bundle is Electron's own, which knows nothing of Kinetic
  if (!app.isPackaged) return;
  const bundle = dirname(dirname(dirname(process.execPath)));
  const profile = process.env.KINETIC_USER_DATA;
  const isFolder = path !== undefined && parseLaunch([path]).mode === "window";
  const args = [
    "-n",
    bundle,
    ...(profile ? ["--env", `KINETIC_USER_DATA=${profile}`] : []),
    ...(isFolder ? ["--args", path] : []),
  ];
  execFile("/usr/bin/open", args, (e) => {
    if (e) process.stderr.write(`kinetic: could not open the window: ${e.message}\n`);
  });
}

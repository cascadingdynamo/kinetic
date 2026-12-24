/** `full` as the system itself writes it: on a Mac its own fixed links as where they lead (`/tmp`,
    `/var` and `/etc` are in `/private` on every Mac), on Windows the drive's letter as a capital. By
    the text alone, so that a question can show a file's real path. */
export const systemPath = (full: string, platform: NodeJS.Platform = process.platform): string => {
  if (platform === "win32") return full.replace(/^[a-z]:/, (drive) => drive.toUpperCase());
  return platform === "darwin" ? full.replace(/^\/(?:tmp|var|etc)(?=\/|$)/, "/private$&") : full;
};

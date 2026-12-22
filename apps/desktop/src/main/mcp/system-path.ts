/** `full` with the Mac's own fixed links written as where they lead: `/tmp`, `/var` and `/etc` are in
    `/private` on every Mac. By the text alone, so that a question can show a file's real path. */
export const systemPath = (full: string, platform: NodeJS.Platform = process.platform): string =>
  platform === "darwin" ? full.replace(/^\/(?:tmp|var|etc)(?=\/|$)/, "/private$&") : full;

/**
 * The setup block of `kinetic mcp` names the screen as it was when it was made, and a new login can
 * move it. Without a screen Electron ends with "Missing X server or $DISPLAY", which helps nobody:
 * this says it first. Linux only.
 */
import { existsSync, writeSync } from "node:fs";
import { posix } from "node:path";

const { join, resolve } = posix;

/** What to tell the user when the screen that `env` names isn't there; undefined when it is, or when
    that can't be looked up. A hint only: the server still tries to start. */
export function goneScreen(
  env: Readonly<Record<string, string | undefined>>,
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  const { DISPLAY, WAYLAND_DISPLAY, XDG_RUNTIME_DIR, XAUTHORITY } = env;
  if (WAYLAND_DISPLAY && exists(resolve(XDG_RUNTIME_DIR ?? "/", WAYLAND_DISPLAY))) return;
  // ":1", ":1.0" or "unix:1"; anything else names another computer's screen
  const local = /^(?:unix)?:(\d+)/.exec(DISPLAY ?? "")?.[1];
  if (DISPLAY && local === undefined) return;
  if (local && exists(join("/tmp/.X11-unix", `X${local}`)) && (!XAUTHORITY || exists(XAUTHORITY)))
    return;
  const named = Object.entries({ WAYLAND_DISPLAY, DISPLAY, XAUTHORITY })
    .flatMap(([name, value]) => (value ? [`${name}=${value}`] : []))
    .join(", ");
  return `kinetic: can't find the screen this setup names (${named || "no DISPLAY"}). If Kinetic ends now, the setup may be from an earlier login: make it again with \`kinetic mcp <folder> --config\` and replace it in your AI app.`;
}

/** Writes that hint to standard error when `args` start the server on Linux. Not for `--config`,
    which makes the setup. */
export function hintGoneScreen(
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
  write: (text: string) => void = (text) => void writeSync(2, text),
): void {
  if (platform !== "linux" || args[0] !== "mcp" || args.includes("--config")) return;
  const hint = goneScreen(env);
  if (!hint) return;
  try {
    write(`${hint}\n`);
  } catch {
    // nobody reads standard error: no reason not to start
  }
}

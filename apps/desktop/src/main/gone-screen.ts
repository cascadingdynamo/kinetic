/**
 * The setup block of `kinetic mcp` names the screen as it was when it was made, and a new login can
 * move it. Without a screen Electron ends with "Missing X server or $DISPLAY", which helps nobody:
 * this says it first. Linux only.
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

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
  return `kinetic: the screen this setup names isn't there (${named || "no DISPLAY"}). If Kinetic ends now, the setup is from an earlier login: make it again with \`kinetic mcp <folder> --config\` and replace it in your AI app.`;
}

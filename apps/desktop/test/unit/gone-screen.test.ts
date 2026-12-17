import { describe, expect, it } from "vitest";
import { goneScreen } from "../../src/main/gone-screen.js";

const on = (env: Record<string, string>, ...there: string[]) =>
  goneScreen(env, (path) => there.includes(path));

describe("goneScreen", () => {
  it.each([
    ["X11", { DISPLAY: ":1" }, ["/tmp/.X11-unix/X1"]],
    ["X11 with a screen number", { DISPLAY: ":1.0" }, ["/tmp/.X11-unix/X1"]],
    ["X11 with its key", { DISPLAY: ":1", XAUTHORITY: "/k" }, ["/tmp/.X11-unix/X1", "/k"]],
    [
      "Wayland, whatever became of X11's key",
      { WAYLAND_DISPLAY: "wayland-0", XDG_RUNTIME_DIR: "/run/u", DISPLAY: ":1", XAUTHORITY: "/k" },
      ["/run/u/wayland-0"],
    ],
    ["Wayland by its full path", { WAYLAND_DISPLAY: "/w" }, ["/w"]],
    ["another computer's screen, which can't be looked up", { DISPLAY: "localhost:10.0" }, []],
  ])("says nothing about %s", (_name, env, there) => {
    expect(on(env, ...there)).toBeUndefined();
  });

  it.each([
    ["X11 is gone", { DISPLAY: ":1" }, [], "DISPLAY=:1"],
    [
      "X11's key is gone",
      { DISPLAY: ":1", XAUTHORITY: "/k" },
      ["/tmp/.X11-unix/X1"],
      "XAUTHORITY=/k",
    ],
    [
      "Wayland is gone",
      { WAYLAND_DISPLAY: "wayland-0", XDG_RUNTIME_DIR: "/run/u" },
      [],
      "WAYLAND_DISPLAY=wayland-0",
    ],
    ["no screen is named", {}, [], "no DISPLAY"],
  ])("names what is missing and the way out when %s", (_name, env, there, named) => {
    const text = on(env, ...there);
    expect(text).toContain(named);
    expect(text).toContain("kinetic mcp <folder> --config");
  });
});

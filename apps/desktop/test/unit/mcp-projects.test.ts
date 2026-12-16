/** Which folders the MCP server's tools reach, who the client is, and the setup block (`--config`). */
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseArgs } from "../../src/main/cli-commands.js";
import {
  agentOfClient,
  confine,
  resolveProject,
  resolveProjects,
  setupBlock,
} from "../../src/main/mcp/projects.js";
import { AGENT_NAME } from "../../src/shared/change-by.js";

let base: string;
let one: string;
let two: string;
let outside: string;
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "kinetic-mcp-projects-")));
  [one, two, outside] = ["one", "two", "outside"].map((name) => {
    mkdirSync(join(base, name));
    return join(base, name);
  }) as [string, string, string];
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

/** A link to a folder; Windows lets any user make a junction. */
const link = (target: string, path: string) => symlinkSync(target, path, "junction");
const OUTSIDE = { code: "path.outside", field: "out_file", fix: expect.any(String) };
const UNREACHABLE = { code: "project.notReachable", field: "project", fix: expect.any(String) };

describe("the folders in the command", () => {
  it("needs at least one", () => {
    expect(parseArgs(["mcp"])).toMatchObject({ ok: false, message: "mcp: missing <folder>" });
    expect(parseArgs(["mcp", one, two])).toMatchObject({ ok: true, rest: [one, two] });
    expect(parseArgs(["mcp", "--config", one])).toMatchObject({
      ok: true,
      rest: [one],
      options: { config: true },
    });
  });

  it("are the real ones, each once", async () => {
    link(one, join(base, "link"));
    expect(await resolveProjects([join(base, "link"), one, join(one, "..", "two")])).toEqual([
      one,
      two,
    ]);
  });

  it("must be there", async () => {
    await expect(resolveProjects([one, join(base, "gone")])).rejects.toThrow(join(base, "gone"));
  });
});

describe("resolveProject", () => {
  it("needs no argument while one project is reachable", async () => {
    expect(await resolveProject([one])).toBe(one);
  });

  it("needs one when there are several, and names them", async () => {
    expect(await resolveProject([one, two])).toMatchObject({
      code: "project.needed",
      field: "project",
      accepted: [one, two],
    });
    expect(await resolveProject([one, two], two)).toBe(two);
  });

  it("takes a link to a reachable project", async () => {
    link(one, join(base, "link"));
    expect(await resolveProject([one, two], join(base, "link"))).toBe(one);
  });

  it("refuses every other folder the same way, there or not", async () => {
    link(outside, join(base, "link"));
    mkdirSync(join(one, "inner"));
    const others = [
      outside,
      base,
      join(one, "inner"),
      `${one}${sep}..${sep}outside`,
      join(base, "link"),
      join(base, "gone"),
      "one",
      "\0",
    ];
    for (const given of others)
      expect(await resolveProject([one], given), given).toMatchObject(UNREACHABLE);
  });

  it("refuses a project whose folder now leads elsewhere", async () => {
    renameSync(one, join(base, "moved"));
    expect(await resolveProject([one])).toMatchObject({ code: "project.gone" });
    link(outside, one);
    expect(await resolveProject([one])).toMatchObject({ code: "project.gone" });
    expect(await resolveProject([one], one)).toMatchObject({ code: "project.gone" });
  });
});

describe("confine", () => {
  const at = (path: string) => confine(one, path, "out_file");

  it("gives the real path of what is inside, there or not yet", async () => {
    mkdirSync(join(one, "exports"));
    link(join(one, "exports"), join(one, "out"));
    expect(await at("exports")).toBe(join(one, "exports"));
    expect(await at(join("exports", "new", "a.mp4"))).toBe(join(one, "exports", "new", "a.mp4"));
    expect(await at(join("out", "a.mp4"))).toBe(join(one, "exports", "a.mp4"));
    expect(await at(join(one, "a..b.mp4"))).toBe(join(one, "a..b.mp4"));
  });

  it("refuses `..`, the folder itself, another folder and a NUL", async () => {
    for (const path of [join("..", "outside", "a"), "..", ".", "", outside, `${one}2`, "a\0b"])
      expect(await at(path), path).toMatchObject(OUTSIDE);
  });

  it("refuses a link that leads out, also one to nothing yet", async () => {
    link(outside, join(one, "out"));
    link(join(base, "later"), join(one, "dangling"));
    expect(await at(join("out", "a.mp4"))).toMatchObject(OUTSIDE);
    expect(await at(join("dangling", "a.mp4"))).toMatchObject(OUTSIDE);
    expect(await at("dangling")).toMatchObject(OUTSIDE);
  });

  it("refuses another drive or a network path without touching it", async () => {
    const { win32 } = await import("node:path");
    const asked: string[] = [];
    const real = async (p: string) => {
      asked.push(p);
      return p;
    };
    const win = { path: win32, realpath: real };
    for (const path of ["D:\\a.mp4", "\\\\host\\share\\a.mp4", "\\\\?\\D:\\a.mp4"])
      expect(await confine("C:\\films\\one", path, "out_file", win), path).toMatchObject(OUTSIDE);
    expect(await resolveProject(["C:\\films\\one"], "\\\\host\\share", win)).toMatchObject(
      UNREACHABLE,
    );
    expect(asked.filter((p) => !p.startsWith("C:"))).toEqual([]);
  });

  it("refuses everything once the project's own folder is gone or leads elsewhere", async () => {
    renameSync(one, join(base, "moved"));
    expect(await at("a.mp4")).toMatchObject(OUTSIDE);
    link(outside, one);
    expect(await at("a.mp4")).toMatchObject(OUTSIDE);
  });
});

describe("agentOfClient", () => {
  it.each([
    ["claude-code", "agent:claude-code"],
    ["Claude Code", "agent:Claude Code"],
    ["  Café/Éditeur (beta) ", "agent:Cafe-Editeur -beta"],
    [undefined, "agent:mcp"],
    ["", "agent:mcp"],
    ["日本語", "agent:mcp"],
    ["\n\0", "agent:mcp"],
    [7, "agent:mcp"],
  ])("%j is %s", (name, agent) => {
    expect(agentOfClient(name)).toBe(agent);
  });

  it("always fits an agent's name", () => {
    for (const name of ["a".repeat(500), `${"a".repeat(63)} b`, "x\u{1F600}y", "-- you --"])
      expect(agentOfClient(name).slice("agent:".length)).toMatch(AGENT_NAME);
  });
});

describe("the setup block", () => {
  const folder = `/films/Größe "1" it's`;
  const block = (o: Partial<Parameters<typeof setupBlock>[1]>) =>
    JSON.parse(
      setupBlock([folder], {
        platform: "darwin",
        execPath: "/Apps/Kinetic",
        bridge: "/dist/mcp-bridge.cjs",
        env: {},
        ...o,
      }),
    ).mcpServers.kinetic;

  it("starts this install with the project's full path", () => {
    expect(block({})).toEqual({ command: "/Apps/Kinetic", args: ["mcp", folder] });
    expect(block({ script: "/dist/main.cjs" }).args).toEqual(["/dist/main.cjs", "mcp", folder]);
  });

  it("starts the go-between on Windows, in Electron's Node mode", () => {
    const win = {
      platform: "win32",
      execPath: "C:\\K\\Kinetic.exe",
      bridge: "C:\\K\\b.cjs",
    } as const;
    expect(block(win)).toEqual({
      command: "C:\\K\\Kinetic.exe",
      args: ["C:\\K\\b.cjs", "mcp", folder],
      env: { ELECTRON_RUN_AS_NODE: "1" },
    });
    expect(block({ ...win, script: "C:\\K\\main.cjs" }).args).toEqual([
      "C:\\K\\b.cjs",
      "C:\\K\\main.cjs",
      "mcp",
      folder,
    ]);
  });

  it("carries on Linux what reaches the screen and the user's settings, and nothing else", () => {
    const env = {
      DISPLAY: ":1",
      WAYLAND_DISPLAY: "wayland-0",
      XDG_RUNTIME_DIR: "/run/user/1000",
      XDG_CONFIG_HOME: "/cfg",
      XAUTHORITY: "",
    };
    expect(block({ platform: "linux", env: { ...env, SECRET: "x" } }).env).toEqual({
      DISPLAY: ":1",
      WAYLAND_DISPLAY: "wayland-0",
      XDG_RUNTIME_DIR: "/run/user/1000",
      XDG_CONFIG_HOME: "/cfg",
    });
  });

  it("names the AppImage itself, not the folder it is mounted on for now", () => {
    const run = { platform: "linux", execPath: "/tmp/.mount_x/kinetic" } as const;
    expect(block({ ...run, env: { APPIMAGE: "/apps/K.AppImage" } }).command).toBe(
      "/apps/K.AppImage",
    );
  });

  it("carries the profile folder in use: its settings say what agents may do", () => {
    expect(block({ env: { KINETIC_USER_DATA: "/profile" } }).env).toEqual({
      KINETIC_USER_DATA: "/profile",
    });
  });
});

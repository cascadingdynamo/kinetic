/** Which folders the MCP server's tools reach, who the client is, and the setup block (`--config`). */
import { existsSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import nodePath, { isAbsolute, join, relative, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseArgs } from "../../src/main/cli-commands.js";
import {
  agentOfClient,
  confine,
  ownSetupBlock,
  resolveProject,
  resolveProjects,
  setupBlock,
} from "../../src/main/mcp/projects.js";
import { wayOut } from "../../src/main/way-out.js";
import { AGENT_NAME } from "../../src/shared/change-by.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let base: string;
let one: string;
let two: string;
let outside: string;
beforeEach(() => {
  base = realTempDir("kinetic-mcp-projects-");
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
    writeFileSync(join(base, "file"), "");
    await expect(resolveProjects([one, join(base, "file")])).rejects.toThrow(join(base, "file"));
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
    // right from here, but the client's folder is another (from another drive it is a full path)
    const fromHere = relative(process.cwd(), one);
    if (!isAbsolute(fromHere))
      expect(await resolveProject([one], fromHere)).toMatchObject(UNREACHABLE);
  });

  it("takes a Windows path however its slashes and drive are written", async () => {
    const { win32 } = await import("node:path");
    const win = {
      path: win32,
      realpath: async (p: string) => win32.normalize(p).replace(/^c:/, "C:"),
    };
    const own = "C:\\films\\one";
    for (const given of ["C:/films/one", "c:/films/one", "C:\\films\\two\\..\\one"])
      expect(await resolveProject([own], given, win), given).toBe(own);
  });

  it("takes a folder that is made while it looks for what it is", async () => {
    const made = join(one, ".kinetic");
    const o = {
      path: nodePath,
      realpath: async (p: string) => {
        if (p !== made || existsSync(made)) return realpath(p);
        mkdirSync(made);
        throw Object.assign(new Error("not there"), { code: "ENOENT" });
      },
    };
    expect(await resolveProject([one], one, o)).toBe(one);
    expect(existsSync(made)).toBe(true);
  });

  it.each([".kinetic", "project.json"])(
    "refuses a project whose %s leads out of it",
    async (name) => {
      const target = join(outside, name);
      if (name === ".kinetic") mkdirSync(target);
      else if (process.platform === "win32")
        return; // a file link needs a right there
      else writeFileSync(target, "{}");
      link(target, join(one, name));
      const refused = { code: "project.linksOut", message: expect.stringContaining(name) };
      expect(await resolveProject([one])).toMatchObject(refused);
      expect(await resolveProject([one], one)).toMatchObject(refused);
      rmSync(join(one, name));
      // inside it, a link is the user's own business
      if (name === ".kinetic") mkdirSync(join(one, "kept"));
      else writeFileSync(join(one, "kept"), "{}");
      link(join(one, "kept"), join(one, name));
      expect(await resolveProject([one])).toBe(one);
    },
  );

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

  it("says what is wrong with a path that only looks inside", async () => {
    writeFileSync(join(one, "project.json"), "{}");
    const said = async (path: string) => {
      const r = await at(path);
      return typeof r === "string" ? r : `${r.code}: ${r.message}`;
    };
    expect(await said(join("project.json", "a.mp4"))).toMatch(/^path\.unusable: .*not a folder/);
    expect(await said(`${"n".repeat(300)}.mp4`)).toMatch(/^path\.unusable: .*too long/);
    // Windows says only that such a name isn't there
    const notThere = async (p: string) => {
      if (p === one) return p;
      throw Object.assign(new Error("not there"), { code: "ENOENT" });
    };
    const long = join("new", "n".repeat(256), "a.mp4");
    expect(
      await confine(one, long, "out_file", { path: nodePath, realpath: notThere }),
    ).toMatchObject({ code: "path.unusable", message: expect.stringContaining("too long") });
    if (process.platform !== "win32") {
      symlinkSync(join(one, "round"), join(one, "round"));
      expect(await said(join("round", "a.mp4"))).toMatch(/^path\.outside: .*link/);
    }
    expect(await said("a\0b")).toMatch(/^path\.outside: /);
  });

  it("refuses everything once the project's own folder is gone or leads elsewhere", async () => {
    renameSync(one, join(base, "moved"));
    expect(await at("a.mp4")).toMatchObject(OUTSIDE);
    link(outside, one);
    expect(await at("a.mp4")).toMatchObject(OUTSIDE);
  });
});

describe("wayOut", () => {
  it("is null inside, also by a link, and for what isn't there yet", async () => {
    mkdirSync(join(one, "exports"));
    link(join(one, "exports"), join(one, "out"));
    for (const path of ["a.mp4", join("new", "a.mp4"), join("out", "a.mp4"), join(one, "a.mp4")])
      expect(await wayOut(one, path), path).toBeNull();
  });

  it("is where the path leaves, also by links one after another", async () => {
    expect(await wayOut(one, join("..", "a.mp4"))).toBe(join(base, "a.mp4"));
    expect(await wayOut(one, `${one}2`)).toBe(`${one}2`);
    link(outside, join(one, "far"));
    link(join(one, "far"), join(one, "near"));
    expect(await wayOut(one, join("near", "new", "a.mp4"))).toBe(join(outside, "new", "a.mp4"));
  });

  it("follows `..` in a link from where the link before it led", async () => {
    if (process.platform === "win32") return;
    mkdirSync(join(one, "a", "b"), { recursive: true });
    symlinkSync(join("a", "b"), join(one, "deep"));
    symlinkSync("deep/../../../c.mp4", join(one, "up"));
    expect(await wayOut(one, "up")).toBe(join(base, "c.mp4"));
    // the same in a link's full path: `deep/..` is the folder `a`
    symlinkSync(outside, join(one, "a", "x"));
    symlinkSync(`${one}/deep/../x`, join(one, "tricky"));
    expect(await wayOut(one, join("tricky", "d.mp4"))).toBe(join(outside, "d.mp4"));
    symlinkSync(one, join(one, "self"));
    expect(await wayOut(one, join("self", "d.mp4"))).toBeNull();
    symlinkSync("round", join(one, "round"));
    expect(await wayOut(one, "round")).not.toBeNull();
  });

  it("knows the folder by the name it was opened by too", async () => {
    const also = join(base, "alias");
    link(one, also);
    mkdirSync(join(one, "media"));
    link(join(also, "media"), join(one, "by-alias"));
    link(`${also}2`, join(one, "other"));
    for (const path of [join("by-alias", "a.png"), join(also, "media", "a.png")]) {
      expect(await wayOut(one, path, { also }), path).toBeNull();
      expect(await wayOut(one, path), path).toBe(join(also, "media", "a.png"));
    }
    expect(await wayOut(one, join("other", "a.png"), { also })).toBe(join(`${also}2`, "a.png"));
    expect(await wayOut(one, join(also, "..", "a.png"), { also })).toBe(join(base, "a.png"));
  });

  it("knows Windows' paths, and asks the disk only about the project", async () => {
    const { win32 } = await import("node:path");
    const asked: string[] = [];
    const readlink = async (p: string) => {
      asked.push(p);
      if (p === "C:\\films\\one\\far") return "\\\\host\\share";
      throw Object.assign(new Error("no link"), { code: "EINVAL" });
    };
    const win = { path: win32, readlink };
    const at = (path: string) => wayOut("C:\\films\\one", path, win);
    for (const path of ["D:\\a.mp4", "\\\\host\\share\\a.mp4", "\\\\?\\D:\\a.mp4"])
      expect(await at(path)).toBe(path);
    expect(await at("far\\a.mp4")).toBe("\\\\host\\share\\a.mp4");
    expect(await at("c:\\FILMS\\one\\new/a.mp4")).toBeNull();
    expect(asked.filter((p) => !p.startsWith("C:\\films\\one\\"))).toEqual([]);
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

  it("is plain ASCII, so that no clipboard or code page changes a path", () => {
    const folders = ["C:\\Größe\\映画 🎬", "C:\\plain"];
    const printed = setupBlock(folders, {
      platform: "win32",
      execPath: "C:\\Users\\Zoë\\Kinetic.exe",
      bridge: "C:\\é\\mcp-bridge.cjs",
      env: { KINETIC_USER_DATA: "C:\\ñ" },
    });
    expect(printed).toMatch(/^[\n\x20-\x7e]+$/);
    expect(printed).toContain("\\ud83c\\udfac");
    expect(JSON.parse(printed).mcpServers.kinetic).toEqual({
      command: "C:\\Users\\Zoë\\Kinetic.exe",
      args: ["C:\\é\\mcp-bridge.cjs", "mcp", ...folders],
      env: { ELECTRON_RUN_AS_NODE: "1", KINETIC_USER_DATA: "C:\\ñ" },
    });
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

  it("of this run: this program, the folder with links followed, then what is added", async () => {
    const real = realTempDir("kinetic-own-setup-");
    try {
      const { kinetic } = JSON.parse(await ownSetupBlock([real], ["--dev"])).mcpServers;
      expect(kinetic.command).toBe(process.execPath);
      expect(kinetic.args.slice(-3)).toEqual(["mcp", real, "--dev"]);
      await expect(ownSetupBlock([join(real, "gone")])).rejects.toThrow(/no folder/);
    } finally {
      rmSync(real, { recursive: true, force: true });
    }
  });
});

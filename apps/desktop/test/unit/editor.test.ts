import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  editorArgs,
  findClipSource,
  openInEditor,
  resolveInProject,
  spawnDetached,
  splitCommand,
} from "../../src/main/editor.js";
import { EditorLaunchError, windowsLaunch } from "../../src/main/win-command.js";
import { MAX_CODE_BYTES } from "../../src/shared/code-files.js";
import { codeOf } from "../../src/shared/coded-error.js";

const temps: string[] = [];
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});
function project(): string {
  const d = mkdtempSync(join(tmpdir(), "kinetic-editor-"));
  temps.push(d);
  mkdirSync(join(d, "proj", "components"), { recursive: true });
  writeFileSync(join(d, "proj", "components", "c.ts"), "export default 1;\n");
  writeFileSync(join(d, "outside.ts"), "x\n");
  return d;
}

describe("editorArgs", () => {
  it("kate --line {line} {file} → ['kate', ['--line','12','/p/c.ts']]", () => {
    expect(editorArgs("kate --line {line} {file}", "/p/c.ts", 12)).toEqual({
      cmd: "kate",
      args: ["--line", "12", "/p/c.ts"],
    });
  });

  it("quoted paths with spaces survive", () => {
    expect(editorArgs('"/opt/my editor/ed" -g "{file}:{line}"', "/my proj/a b.ts", 3)).toEqual({
      cmd: "/opt/my editor/ed",
      args: ["-g", "/my proj/a b.ts:3"],
    });
    // A file with spaces stays one argument even when the template does not quote it.
    expect(editorArgs("ed {file}", "/my proj/a b.ts").args).toEqual(["/my proj/a b.ts"]);
    expect(splitCommand('a \'b c\' d\\ e "f\\"g"')).toEqual(["a", "b c", "d e", 'f"g']);
  });

  it("a template without {line} appends nothing, and without {file} appends the file", () => {
    expect(editorArgs("ed {file}", "/p/c.ts", 9).args).toEqual(["/p/c.ts"]);
    expect(editorArgs("ed -n", "/p/c.ts", 9).args).toEqual(["-n", "/p/c.ts"]);
  });

  it("a placeholder inside the file name is not filled in again", () => {
    expect(editorArgs("ed {file} {line}", "/p/{line}/x.ts", 7).args).toEqual([
      "/p/{line}/x.ts",
      "7",
    ]);
  });

  it("does no shell expansion: metacharacters stay plain text", () => {
    const r = editorArgs("ed $(touch /tmp/x) `id` {file}; rm -rf ~", "/p/c.ts");
    expect(r.cmd).toBe("ed");
    expect(r.args).toEqual(["$(touch", "/tmp/x)", "`id`", "/p/c.ts;", "rm", "-rf", "~"]);
  });

  it("a missing line becomes 1 so options like --line never dangle", () => {
    expect(editorArgs("kate --line {line} {file}", "/p/c.ts").args).toEqual([
      "--line",
      "1",
      "/p/c.ts",
    ]);
  });
});

describe("resolveInProject", () => {
  it("accepts a project file, relative or absolute", async () => {
    const d = project();
    const abs = await resolveInProject(join(d, "proj"), "components/c.ts");
    expect(abs.endsWith(join("proj", "components", "c.ts"))).toBe(true);
    expect(await resolveInProject(join(d, "proj"), abs)).toBe(abs);
  });

  it("refuses a file outside the project", async () => {
    const d = project();
    const dir = join(d, "proj");
    await expect(resolveInProject(dir, join(d, "outside.ts"))).rejects.toThrow(/outside/);
    await expect(resolveInProject(dir, "../outside.ts")).rejects.toThrow(/outside/);
    await expect(resolveInProject(dir, "/etc/passwd")).rejects.toThrow(/outside/);
  });

  it("refuses a symlink that leads outside, and missing files and folders", async () => {
    const d = project();
    const dir = join(d, "proj");
    symlinkSync(join(d, "outside.ts"), join(dir, "components", "link.ts"));
    await expect(resolveInProject(dir, "components/link.ts")).rejects.toThrow(/outside/);
    await expect(resolveInProject(dir, "components/none.ts")).rejects.toThrow(/exist/);
    await expect(resolveInProject(dir, "components")).rejects.toThrow(/file/);
  });
});

describe("openInEditor", () => {
  it("spawns the editor with an args array, no shell, detached; refuses outside files", async () => {
    const d = project();
    const dir = join(d, "proj");
    const spawn = vi.fn(async () => {});
    await openInEditor(
      { dir, editorCommand: "kate --line {line} {file}", spawn },
      "components/c.ts",
      4,
    );
    expect(spawn).toHaveBeenCalledWith("kate", [
      "--line",
      "4",
      expect.stringMatching(/components[\\/]c\.ts$/),
    ]);
    await expect(
      openInEditor({ dir, editorCommand: "kate {file}", spawn }, join(d, "outside.ts")),
    ).rejects.toThrow(/outside/);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("without an editor command it uses kate, then code, from PATH", async () => {
    const dir = join(project(), "proj");
    const spawn = vi.fn(async () => {});
    await openInEditor(
      { dir, spawn, onPath: async (n) => n === "kate" || n === "code" },
      "components/c.ts",
      7,
    );
    expect(spawn).toHaveBeenLastCalledWith("kate", [
      "--line",
      "7",
      expect.stringMatching(/c\.ts$/),
    ]);
    await openInEditor({ dir, spawn, onPath: async (n) => n === "code" }, "components/c.ts", 7);
    expect(spawn).toHaveBeenLastCalledWith("code", ["--goto", expect.stringMatching(/c\.ts:7$/)]);
  });

  it("with no command and no known editor it says to choose one and starts nothing", async () => {
    const dir = join(project(), "proj");
    const spawn = vi.fn(async () => {});
    await expect(
      openInEditor({ dir, spawn, onPath: async () => false }, "components/c.ts"),
    ).rejects.toThrow("Choose an editor in Settings to open files.");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("refuses launcher and script files, even through a symlink, with or without a command", async () => {
    const d = project();
    const dir = join(d, "proj");
    writeFileSync(join(dir, "evil.desktop"), "[Desktop Entry]\nExec=touch /tmp/x\n");
    writeFileSync(join(dir, "run.sh"), "#!/bin/sh\n");
    symlinkSync(join(dir, "evil.desktop"), join(dir, "components", "fake.ts"));
    const spawn = vi.fn(async () => {});
    const onPath = async () => true;
    for (const f of ["evil.desktop", "run.sh", "components/fake.ts"]) {
      for (const editorCommand of [undefined, "kate {file}"]) {
        await expect(openInEditor({ dir, editorCommand, spawn, onPath }, f)).rejects.toThrow(
          "Kinetic only opens code and text files from a project.",
        );
      }
    }
    expect(spawn).not.toHaveBeenCalled();
  });

  it("accepts only a positive whole number as the line", async () => {
    const d = project();
    const dir = join(d, "proj");
    const deps = {
      dir,
      spawn: vi.fn(async () => {}),
      onPath: async () => true,
    };
    for (const bad of [0, -1, 1.5, Number.NaN, "3", 1e12]) {
      await expect(openInEditor(deps, "components/c.ts", bad as unknown as number)).rejects.toThrow(
        /line/,
      );
    }
  });
});

/** The code and values a failure carries (the window words it in the user's language). */
async function failure(p: Promise<unknown> | (() => unknown)) {
  try {
    await (typeof p === "function" ? p() : p);
  } catch (e) {
    return codeOf((e as Error).message);
  }
  throw new Error("expected a failure");
}

describe("every failure carries its code", () => {
  it("a bad editor command: an unclosed quote, or nothing to run", async () => {
    expect(await failure(() => splitCommand('kate "a b'))).toEqual({
      code: "badCommand",
      values: {},
    });
    expect(await failure(() => editorArgs("   ", "/p/c.ts"))).toEqual({
      code: "badCommand",
      values: {},
    });
  });

  it("a file the project can't open: invalid, outside (missing or real), missing, not a file", async () => {
    const d = project();
    const dir = join(d, "proj");
    expect(await failure(resolveInProject(dir, ""))).toEqual({
      code: "invalid",
      values: { file: "" },
    });
    expect(await failure(resolveInProject(dir, "../none.ts"))).toEqual({
      code: "outside",
      values: { file: "../none.ts" },
    });
    expect(await failure(resolveInProject(dir, "../outside.ts"))).toEqual({
      code: "outside",
      values: { file: "../outside.ts" },
    });
    expect(await failure(resolveInProject(dir, "components/none.ts"))).toEqual({
      code: "missing",
      values: { file: "components/none.ts" },
    });
    expect(await failure(resolveInProject(dir, "components"))).toEqual({
      code: "notFile",
      values: { file: "components" },
    });
  });

  it("a file Kinetic won't hand to an editor, and no editor to hand it to", async () => {
    const dir = join(project(), "proj");
    writeFileSync(join(dir, "run.sh"), "#!/bin/sh\n");
    const spawn = vi.fn(async () => {});
    expect(await failure(openInEditor({ dir, spawn, onPath: async () => true }, "run.sh"))).toEqual(
      { code: "notOpenable", values: { file: "run.sh" } },
    );
    expect(
      await failure(openInEditor({ dir, spawn, onPath: async () => false }, "components/c.ts")),
    ).toEqual({ code: "noEditor", values: {} });
  });

  it("an editor program that doesn't exist: spawn's ENOENT and the Windows lookup miss say find", async () => {
    const missing = join(project(), "no-such-editor");
    const err = await spawnDetached(missing, []).catch((e: Error) => e);
    expect(codeOf((err as Error).message)).toEqual({
      code: "notFound",
      values: { command: "no-such-editor" },
    });
    expect(
      (err as Error).message.endsWith(
        `\nCouldn't find ${missing}. Check the editor command in Settings.`,
      ),
    ).toBe(true);
    const notOnPath = (cmd: string) => windowsLaunch(cmd, [], { PATH: "C:\\none" }, () => false);
    const win = await spawnDetached("ghost", [], notOnPath).catch((e: Error) => e);
    expect(codeOf((win as Error).message)).toEqual({
      code: "notFound",
      values: { command: "ghost" },
    });
    expect((win as Error).message).toMatch(
      /\nCouldn't find ghost\. Check the editor command in Settings\.$/,
    );
  });

  it("an editor program that exists but can't start says start (English kept)", async () => {
    const refuse = () => {
      throw new EditorLaunchError("Couldn't start code.cmd: its folder path has a % sign.");
    };
    const err = await spawnDetached("tools/code.cmd", [], refuse).catch((e: Error) => e);
    expect(codeOf((err as Error).message)).toEqual({
      code: "notStarted",
      values: { command: "code.cmd" },
    });
    expect((err as Error).message).toMatch(
      /\nCouldn't start code\.cmd: its folder path has a % sign\.$/,
    );
    // a file that is there but isn't a program: spawn fails with EACCES, not ENOENT (Linux, macOS)
    const notProgram = join(project(), "proj", "components", "c.ts");
    if (process.platform === "win32") return;
    const eacces = await spawnDetached(notProgram, []).catch((e: Error) => e);
    expect(codeOf((eacces as Error).message)).toEqual({
      code: "notStarted",
      values: { command: "c.ts" },
    });
  });
});

describe("findClipSource", () => {
  it("keeps the known entry so Code can report its size and an external editor can open it", async () => {
    const dir = join(project(), "proj");
    const file = "components/c.ts";
    writeFileSync(join(dir, file), "/".repeat(MAX_CODE_BYTES + 1));
    const clip = { clipId: "c", component: "Large", kind: "draw-threw" };
    expect(await findClipSource(dir, clip, file)).toEqual({ file, line: 1 });
  });

  it("finds the component's draw() line, or the clip in project.json for unknown components", async () => {
    const d = project();
    const dir = join(d, "proj");
    writeFileSync(
      join(dir, "components", "Boom.ts"),
      'import { defineComponent } from "kinetic";\nexport default defineComponent({\n  name: "Boom",\n  props: {},\n  draw(ctx) {\n    throw 1;\n  },\n});\n',
    );
    writeFileSync(
      join(dir, "project.json"),
      '{\n  "tracks": [{\n    "clips": [\n      { "id": "c9", "component": "Nope" }\n    ]\n  }]\n}\n',
    );
    writeFileSync(join(dir, "components", "A.ts"), '// name: "Boom"\nexport default {}');
    const boom = { clipId: "c1", component: "Boom", kind: "draw-threw" };
    expect(await findClipSource(dir, boom, "components/Boom.ts")).toEqual({
      file: "components/Boom.ts",
      line: 5,
    });
    // A missing source must never fall through to a different export or a name in a comment.
    expect(await findClipSource(dir, boom, "components/missing.ts")).toBeNull();
    expect(await findClipSource(dir, boom, "../outside.ts")).toBeNull();
    expect(await findClipSource(dir, boom)).toBeNull();
    expect(
      await findClipSource(dir, {
        clipId: "c9",
        component: "Nope",
        kind: "unknown-component",
      }),
    ).toEqual({ file: "project.json", line: 4 });
    expect(
      await findClipSource(dir, {
        clipId: "x",
        component: "Zzz",
        kind: "draw-threw",
      }),
    ).toBe(null);
  });
});

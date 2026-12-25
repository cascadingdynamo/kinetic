/** `kinetic import` (#436): the command over the same import as the MCP tool. What an agent may
    reach: mcp-import.test.ts. The copying itself: import-files.test.ts. */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Diagnostics } from "../../src/diagnostics/index.js";
import { listDrafts } from "../../src/main/agent-drafts.js";
import { WORK_MODE_ID } from "../../src/main/agent-work-mode.js";
import { REAL_IO, TargetChanged } from "../../src/main/atomic-file.js";
import { pngFile, wavFile } from "../helpers/media-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const at = vi.hoisted(() => ({ dir: "" }));
vi.mock("electron", () => ({ app: { getPath: () => at.dir, isPackaged: true } }));
vi.mock("../../src/main/render-host.js", () => ({
  RenderHost: { start: () => Promise.reject(new Error("an import draws nothing")) },
  RenderBlockedError: class extends Error {},
  NothingToExportError: class extends Error {},
}));
const { runCli } = await import("../../src/main/cli.js");
const { DEV_RESOURCE_PATHS } = await import("../../src/main/templates/resource-dir.js");

const PNG = pngFile(30, 20, { alpha: true });
const EDITS = "kinetic.agents.editing";
const OUTSIDE = "kinetic.agents.outsideFiles";
let project = "";
let from = "";
let out = "";
let err = "";
/** Runs while the files are copied, when the progress is shown. */
let copying = () => {};
beforeEach(() => {
  at.dir = realTempDir("kinetic-cli-import-");
  project = join(at.dir, "project");
  from = join(at.dir, "Pictures");
  mkdirSync(project);
  mkdirSync(from);
  writeFileSync(
    join(project, "project.json"),
    JSON.stringify({
      schemaVersion: 3,
      settings: { width: 100, height: 100, fps: 30, durationFrames: 30, background: "#000000" },
      assets: [],
      tracks: [],
    }),
  );
  const keep = (add: (text: string) => void) =>
    ((text: unknown, done?: unknown) => {
      add(String(text));
      if (typeof done === "function") done();
      return true;
    }) as typeof process.stdout.write;
  vi.spyOn(process.stdout, "write").mockImplementation(
    keep((t) => {
      out += t;
      if (t.includes("Copying")) copying();
    }),
  );
  vi.spyOn(process.stderr, "write").mockImplementation(
    keep((t) => {
      err += t;
    }),
  );
});
afterEach(() => {
  copying = () => {};
  vi.restoreAllMocks();
  rmSync(at.dir, { recursive: true, force: true });
});

const diag = {
  log: () => {},
  reportCrash: async () => undefined,
  listReports: async () => [],
} as unknown as Diagnostics;
const run = async (...args: string[]) => {
  out = "";
  err = "";
  return runCli(["import", project, ...args], diag);
};
const json = async (...args: string[]) => {
  const code = await run(...args, "--json");
  return { code, ...JSON.parse(out) };
};
const source = (name: string, bytes: Buffer = PNG): string => {
  writeFileSync(join(from, name), bytes);
  return join(from, name);
};
const assets = (): { path: string }[] =>
  JSON.parse(readFileSync(join(project, "project.json"), "utf8")).assets;
const copies = (folder = "images") => {
  const dir = join(project, "assets", folder);
  return existsSync(dir) ? readdirSync(dir).sort() : [];
};
const settings = (values: Record<string, string>) =>
  writeFileSync(join(at.dir, "settings.json"), JSON.stringify({ version: 2, values }));

/** Both rows Allowed. */
const allow = () => settings({ [EDITS]: "allowed", [OUTSIDE]: "readAndSave" });

it("takes a HEIC photo on a Mac, and says elsewhere what would work", async () => {
  allow();
  const bytes = readFileSync(join(import.meta.dirname, "../fixtures/heic/turned.heic"));
  const r = await json(source("photo.heic", bytes));
  if (process.platform === "darwin")
    expect(r.assets).toMatchObject([{ path: "assets/images/photo.jpg", width: 48, height: 64 }]);
  else expect(r.refusedFiles).toMatchObject([{ code: "import.heic" }]);
});

describe("without --as, an agent's all the same, as with kinetic apply", () => {
  it.each([
    [{ [EDITS]: "blocked", [OUTSIDE]: "readAndSave" }, "agentAccess.blocked"],
    [{ [EDITS]: "ask", [OUTSIDE]: "readAndSave" }, "agentAccess.ask"],
    [{ [EDITS]: "nonsense", [OUTSIDE]: "readAndSave" }, "agentAccess.unreadable"],
    [{ [EDITS]: "allowed", [OUTSIDE]: "blocked" }, "agentAccess.blocked"],
    [{ [EDITS]: "allowed" }, "agentAccess.ask"],
    [{ [EDITS]: "allowed", [OUTSIDE]: "nonsense" }, "agentAccess.unreadable"],
    [
      { [EDITS]: "allowed", [OUTSIDE]: "readAndSave", [WORK_MODE_ID]: "draft" },
      "workMode.noRequest",
    ],
  ])("%j refuses a file outside, and copies nothing", async (values, code) => {
    settings(values);
    const file = source("photo.png");
    for (const as of [[], ["--as", "Claude"]]) {
      expect(await json(file, ...as)).toMatchObject({ code: 1, refused: { code } });
      expect(copies()).toEqual([]);
      expect(assets()).toEqual([]);
    }
  });

  it.each([
    ["to the project", []],
    ["to a draft", ["--request", "r1", "--draft"]],
  ])("the settings are asked again when it is saved %s", async (_, more) => {
    const tty = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
    Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
    try {
      for (const change of [{ [EDITS]: "blocked" }, { [OUTSIDE]: "blocked" }]) {
        allow();
        copying = () => settings({ [EDITS]: "allowed", [OUTSIDE]: "readAndSave", ...change });
        expect(await run(source("photo.png"), ...more)).toBe(1);
        expect(err).toContain("agentAccess.blocked");
        expect(assets()).toEqual([]);
        expect(copies()).toEqual([]);
        expect(await listDrafts(project)).toEqual([]);
      }
    } finally {
      if (tty) Object.defineProperty(process.stdout, "isTTY", tty);
      else Reflect.deleteProperty(process.stdout, "isTTY");
    }
  });

  it("a request goes on from kinetic apply's without --as", async () => {
    allow();
    const r = await json(source("photo.png"), "--request", "r1", "--draft");
    expect(r).toMatchObject({ code: 0, written: false, draft: expect.any(String) });
    expect(await listDrafts(project)).toMatchObject([{ agent: "kinetic apply" }]);
  });
});

describe("an import", () => {
  beforeEach(allow);
  it("brings the files in as one change", async () => {
    const r = await json(source("photo.png"), source("hit.wav", wavFile(1)));
    expect(r).toMatchObject({
      code: 0,
      ok: true,
      written: true,
      assets: [
        { name: "photo.png", kind: "image", width: 30, height: 20, alreadyThere: false },
        { name: "hit.wav", kind: "audio", seconds: 1, fromFile: join(from, "hit.wav") },
      ],
      refusedFiles: [],
    });
    expect(assets().map((a) => a.path)).toEqual([
      "assets/images/photo.png",
      "assets/audio/hit.wav",
    ]);
    expect(readdirSync(join(project, ".kinetic", "snapshots"))).toHaveLength(1);
  });

  it("names each file that didn't come in, exits 1, and keeps the others", async () => {
    const [photo, notes] = [source("photo.png"), source("notes.txt", Buffer.from("hello"))];
    expect(await run(photo, notes, join(from, "gone.png"))).toBe(1);
    expect(out).toMatch(/^Imported assets\/images\/photo\.png \(image, 30 x 20\), asset "/);
    const lines = err.trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("notes.txt");
    expect(lines[1]).toMatch(/gone\.png.*\(import\.notFound\)$/);
    expect(assets()).toHaveLength(1);

    expect(await run(photo)).toBe(0);
    expect(out).toContain("Already there: assets/images/photo.png");
    expect(assets()).toHaveLength(1);
  });

  it("is a refused command when nothing came in", async () => {
    const r = await json(join(from, "gone.png"));
    expect(r).toMatchObject({
      code: 1,
      type: "error",
      ok: false,
      written: false,
      refused: { code: "import.notFound" },
      refusedFiles: [{ code: "import.notFound" }],
    });
    await run(join(from, "gone.png"));
    expect(err.trim().split("\n")).toHaveLength(2);
    expect(err).toContain("Nothing was imported.");
  });

  it("stopped by Ctrl+C adds nothing, leaves no copy and exits 130", async () => {
    const before = process.listenerCount("SIGINT");
    const on = process.on.bind(process) as (event: string, heard: () => void) => typeof process;
    vi.spyOn(process, "on").mockImplementation(((event: string, heard: () => void) => {
      on(event, heard);
      if (event === "SIGINT") queueMicrotask(() => process.emit("SIGINT"));
      return process;
    }) as typeof process.on);
    const done = json(source("photo.png"));
    expect(await done).toMatchObject({ code: 130, ok: false, stopped: "SIGINT", written: false });
    expect(copies()).toEqual([]);
    expect(assets()).toEqual([]);
    expect(process.listenerCount("SIGINT")).toBe(before);
  });

  it("says what its options need", async () => {
    expect(await run("a.png", "--draft")).toBe(2);
    expect(await run("a.png", "--as", "Claude", "--draft")).toBe(2);
    expect(await run()).toBe(2);
  });
});

describe("Kinetic's own fonts (--starter-fonts)", () => {
  beforeEach(() => {
    // as in the packaged app
    const resources = join(at.dir, "resources");
    for (const [to, from] of Object.entries(DEV_RESOURCE_PATHS))
      cpSync(join(import.meta.dirname, "../../../..", from), join(resources, to), {
        recursive: true,
      });
    Object.assign(process, { resourcesPath: resources });
  });
  afterEach(() => {
    Object.assign(process, { resourcesPath: undefined });
  });

  it("bring the fonts and their licenses in by name, with or without files", async () => {
    allow();
    const r = await json(source("a.png"), "--starter-fonts", "Anton, Inter Bold");
    expect(r).toMatchObject({
      code: 0,
      written: true,
      assets: [{ kind: "image" }, { fromFile: "Anton" }, { fromFile: "Inter Bold" }],
    });
    expect(readdirSync(join(project, "assets/fonts")).sort()).toEqual([
      "Anton-OFL.txt",
      "Anton-Regular.ttf",
      "Inter-Bold.ttf",
      "Inter-LICENSE.txt",
    ]);
    expect(await json("--starter-fonts", "Anton")).toMatchObject({
      code: 0,
      written: false,
      assets: [{ alreadyThere: true }],
    });
  });

  it("nothing to import, or a font Kinetic doesn't have, is a usage error", async () => {
    allow();
    expect(await run()).toBe(2);
    expect(err).toContain("--starter-fonts");
    expect(await run("--starter-fonts", "Anton,Comic Sans")).toBe(2);
    expect(err).toContain("Comic Sans");
    expect(err).toContain("DM Serif Display");
    expect(assets()).toEqual([]);
  });

  describe("leave no font and no license behind", () => {
    const fonts = () => copies("fonts");
    const tty = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
    beforeEach(() => {
      allow();
      Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
    });
    afterEach(() => {
      if (tty) Object.defineProperty(process.stdout, "isTTY", tty);
      else Reflect.deleteProperty(process.stdout, "isTTY");
    });

    it.each([[[]], [["--request", "r1", "--draft"]]])(
      "when the change is refused %j",
      async (more) => {
        copying = () => settings({ [EDITS]: "blocked" });
        expect(await run("--starter-fonts", "Anton,Inter Bold,Inter Regular", ...more)).toBe(1);
        expect(err).toContain("agentAccess.blocked");
        expect(fonts()).toEqual([]);
      },
    );

    it("when a license can't be copied", async () => {
      rmSync(join(at.dir, "resources/fonts/anton/OFL.txt"));
      expect(await run("--starter-fonts", "Inter Bold,Anton")).toBe(1);
      expect(err).toContain("import.disk");
      expect(fonts()).toEqual([]);
      expect(assets()).toEqual([]);
    });

    it.each([
      ["the disk is full", "import.diskFull", Object.assign(new Error(), { code: "ENOSPC" })],
      ["another program changes the copy", "import.disk", new TargetChanged()],
    ])("when %s at a license, and says %s", async (_, code, error) => {
      const { link } = REAL_IO;
      const fails = vi
        .spyOn(REAL_IO, "link")
        .mockImplementation((from, to) =>
          to.endsWith("Anton-OFL.txt") ? Promise.reject(error) : link(from, to),
        );
      try {
        expect(await run("--starter-fonts", "Inter Bold,Anton")).toBe(1);
        expect(err).toContain(`(${code})`);
        expect(fonts()).toEqual([]);
        expect(assets()).toEqual([]);
      } finally {
        fails.mockRestore();
      }
    });

    it("when it is stopped once they are copied", async () => {
      copying = () => {
        if (fonts().includes("Anton-Regular.ttf")) process.emit("SIGINT");
      };
      expect(await run("--starter-fonts", "Anton")).toBe(130);
      expect(fonts()).toEqual([]);
    });

    it("but what was there before stays, and is used by the next import", async () => {
      expect(await run("--starter-fonts", "Inter Bold", "--request", "r1", "--draft")).toBe(0);
      const inter = ["Inter-Bold.ttf", "Inter-LICENSE.txt"];
      expect(fonts()).toEqual(inter);
      // the license this one makes is Inter Bold's too
      rmSync(join(project, "assets/fonts/Inter-LICENSE.txt"));
      rmSync(join(at.dir, "resources/fonts/anton/OFL.txt"));
      expect(await run("--starter-fonts", "Inter Regular,Anton")).toBe(1);
      expect(fonts()).toEqual(inter);
      expect(await run("--starter-fonts", "Inter Bold")).toBe(0);
      expect(assets().map((a) => a.path)).toEqual(["assets/fonts/Inter-Bold.ttf"]);
      expect(fonts()).toEqual(inter);
    });
  });

  it("one that is there without its license gets it", async () => {
    allow();
    await run("--starter-fonts", "Anton");
    const license = join(project, "assets/fonts/Anton-OFL.txt");
    rmSync(license);
    expect(await json("--starter-fonts", "Anton")).toMatchObject({ code: 0, written: false });
    expect(existsSync(license)).toBe(true);
  });

  it("make nothing in a folder that is no project", async () => {
    allow();
    rmSync(join(project, "project.json"));
    expect(await run("--starter-fonts", "Anton")).toBe(1);
    expect(readdirSync(project)).toEqual([]);
  });
});

describe("an agent's import (--as)", () => {
  const asAgent = ["--as", "Claude", "--request", "r1"];

  it("refuses each file outside unless the user allows it, telling nothing of it", async () => {
    settings({ [EDITS]: "allowed" });
    writeFileSync(join(project, "own.png"), PNG);
    const files = [join(project, "own.png"), source("photo.png"), join(from, "gone.png")];
    const r = await json(...files, ...asAgent);
    expect(r).toMatchObject({ code: 1, written: true, assets: [{ path: "own.png" }] });
    const [there, gone] = r.refusedFiles;
    expect(there.code).toBe("agentAccess.ask");
    expect({ ...gone, file: "" }).toEqual({ ...there, file: "" });

    settings({ [EDITS]: "allowed", [OUTSIDE]: "readAndSave" });
    // the same bytes as own.png
    expect(await json(files[1] as string, ...asAgent)).toMatchObject({ code: 0, written: false });
  });

  it("never follows a link outside to another place, also when allowed", async () => {
    settings({ [EDITS]: "allowed", [OUTSIDE]: "readAndSave" });
    symlinkSync(source("photo.png"), join(from, "link.png"));
    const r = await json(join(from, "link.png"), ...asAgent);
    expect(r).toMatchObject({ code: 1, refused: { code: "import.otherPlace" } });
    expect(r.error).toContain(join(from, "photo.png"));
    expect(assets()).toEqual([]);
  });

  it("goes into the request's draft, whether asked for or the user's choice", async () => {
    settings({ [EDITS]: "allowed", [OUTSIDE]: "readAndSave" });
    const r = await json(source("photo.png"), ...asAgent, "--draft");
    expect(r).toMatchObject({ code: 0, written: false, draft: expect.any(String) });
    expect(assets()).toEqual([]);
    expect(copies()).toEqual(["photo.png"]);
    expect(await listDrafts(project)).toHaveLength(1);
    // the request goes on in its draft, and has the asset
    const again = await json(source("photo.png"), ...asAgent);
    expect(again).toMatchObject({ code: 0, draft: r.draft, assets: [{ alreadyThere: true }] });

    settings({ [EDITS]: "allowed", [OUTSIDE]: "readAndSave", [WORK_MODE_ID]: "draft" });
    expect(await json(source("b.png", pngFile(5, 5)), "--as", "Claude")).toMatchObject({
      refused: { code: "workMode.noRequest" },
    });
  });
});

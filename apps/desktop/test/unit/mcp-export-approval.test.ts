/**
 * `export` under Ask First: one question for all this export needs, and a yes that does exactly that
 * and gets past no other check. The rules of every question: mcp-approval.test.ts; which file an
 * export may write: mcp-powers.test.ts.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, win32 } from "node:path";
import { exampleProject, refusalLint } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noSpace } from "../../src/main/export-checks.js";
import { claimPartial, writeVideoChunk } from "../../src/main/export-partial.js";
import { ALLOW_ONCE, Approvals, type Reply } from "../../src/main/mcp/approval.js";
import { notAsAsked } from "../../src/main/mcp/export-file.js";
import { type PowerHost, powersOf, settingsReader } from "../../src/main/mcp/powers.js";
import { type CallContext, runTool, type ToolAnswer } from "../../src/main/mcp/run-tool.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import { exportTool } from "../../src/main/mcp/tools/export.js";
import { wayOut } from "../../src/main/way-out.js";
import { agentAccess } from "../../src/shared/agent-access.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

/** Every path the disk was asked about, by whatever way. */
const touched = vi.hoisted(() => [] as string[]);
/** Runs right before the disk is asked. */
const disk = vi.hoisted(() => ({ before: (_name: string, _path: string) => {} }));
vi.mock("node:fs/promises", async (original) => {
  const real = await original<Record<string, unknown>>();
  const recorded = Object.fromEntries(
    Object.entries(real).map(([name, value]) => [
      name,
      typeof value === "function"
        ? (...given: unknown[]) => {
            disk.before(name, String(given[0]));
            touched.push(String(given[0]));
            return value(...given);
          }
        : value,
    ]),
  );
  return { ...recorded, default: recorded };
});

const EXPORTS = "kinetic.agents.exporting";
const OUTSIDE = "kinetic.agents.outsideFiles";
const NO_SETTINGS = { userDataDir: "/none", settings: [] };
const VIDEO = Buffer.from("a new video");

let base: string;
let dir: string;
let values: Record<string, unknown>;
let approvals: Approvals;
let powers: ReturnType<typeof powersOf>;
/** What happens right before an export claims its file, and while its video is drawn. */
let starting: () => unknown;
let drawing: () => unknown;
const exportMp4 = vi.fn<PowerHost["exportMp4"]>();
const checkExport = vi.fn<PowerHost["checkExport"]>(async () => ({ software: false }));

beforeEach(() => {
  base = realTempDir("kinetic-mcp-export-approval-");
  dir = join(base, "Moon Mail");
  mkdirSync(join(dir, "out"), { recursive: true });
  mkdirSync(join(base, "Movies"));
  writeFileSync(join(dir, "project.json"), JSON.stringify(exampleProject()));
  values = { [EXPORTS]: "ask" };
  approvals = new Approvals();
  powers = powersOf(
    [dir],
    async () => ({ exportMp4, checkExport }),
    new SeenProjects(),
    NO_SETTINGS,
  );
  starting = drawing = disk.before = () => {};
  exportMp4.mockReset().mockImplementation(async (_project, out, _told, signal, beforeRename) => {
    await starting();
    const claimed = await claimPartial(out, beforeRename ? { beforeRename } : {});
    try {
      await drawing();
      signal?.throwIfAborted();
      await writeVideoChunk(claimed.handle, 0, VIDEO, 0);
      await claimed.finish(out);
    } catch (e) {
      await claimed.discard();
      throw e;
    }
    return { problems: [], clipErrors: [] };
  });
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const call = (input: object, reply?: Reply, o: Partial<CallContext> = {}) =>
  runTool(exportTool, input, {
    project: async () => dir,
    isOutside: async (of, file) => (await wayOut(of, file)) !== null,
    reads: () => Promise.reject(new Error("not here")) as never,
    agent: "agent:Test Client",
    signal: new AbortController().signal,
    settings: settingsReader(NO_SETTINGS),
    renderer: () => Promise.reject(new Error("not here")),
    gate: async (asked) => agentAccess(asked, { values }),
    powers: (asked) => powers("agent:Test Client", asked),
    report: (e) => {
      throw e;
    },
    form: { approvals, ...(reply ? { reply } : {}) },
    ...o,
  });
const text = (a: ToolAnswer) => a.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
const question = (a: ToolAnswer) => {
  if (!a.asks) throw new Error(`no form: ${text(a)}`);
  return a.asks.question.text;
};
const yes = (a: ToolAnswer): Reply => ({
  state: a.asks?.state,
  answer: { action: "accept", content: { choice: ALLOW_ONCE } },
});
/** Asks, lets `meanwhile` happen, and sends the yes. */
const agreed = async (input: object, meanwhile: () => unknown = () => {}, o = {}) => {
  const reply = yes(await call(input));
  await meanwhile();
  return call(input, reply, o);
};
const put = (file: string, what = "the user's") => writeFileSync(join(dir, file), what);
const read = (file: string) => readFileSync(join(dir, file), "utf8");
/** A video of this server's own. */
const made = async (file: string) => {
  const before = values;
  values = { [EXPORTS]: "allowed", [OUTSIDE]: "readAndSave" };
  expect((await call({ out_file: file })).isError).toBeUndefined();
  values = before;
  exportMp4.mockClear();
};
// biome-ignore lint/suspicious/noExplicitAny: a project as plain JSON
const save = (change: (doc: any) => void) => {
  const doc = JSON.parse(read("project.json"));
  change(doc);
  put("project.json", JSON.stringify(doc));
};
const usesAsset = (path: string) =>
  save((doc) => {
    doc.assets = [...(doc.assets ?? []), { id: "v", type: "video", path }];
  });
const A = { out_file: "a.mp4" };

describe("one question for all an export needs", () => {
  it("refuses invalid comparison frames before a question or a write", async () => {
    for (const choice of ["ask", "allowed"]) {
      values = { [EXPORTS]: choice, [OUTSIDE]: choice === "allowed" ? "readAndSave" : choice };
      for (const compare_frames of [
        [],
        [-1],
        [1.5],
        [1, 1],
        [3, 2],
        [300],
        Array.from({ length: 9 }, (_, i) => i),
      ]) {
        const answer = await call({ out_file: "../Movies/a.mp4", compare_frames });
        expect(answer.asks).toBeUndefined();
        expect(answer.isError).toBe(true);
        expect(text(answer)).toContain("compare_frames");
      }
    }
    expect(exportMp4).not.toHaveBeenCalled();
    expect(readdirSync(join(base, "Movies"))).toEqual([]);
  });

  it("approves only the chosen frames and keeps the saved video when there is no picture", async () => {
    const input = { ...A, compare_frames: [0, 299] };
    const asked = await call(input);
    expect(question(asked)).toContain("frames 0, 299");
    expect((await call({ ...A, compare_frames: [1] }, yes(asked))).asks).toBeDefined();
    expect(exportMp4).not.toHaveBeenCalled();
    const answer = await call(input, yes(asked));
    expect(answer.structuredContent).toMatchObject({ file: A.out_file, comparison_id: null });
    expect(read(A.out_file)).toBe(VIDEO.toString());
    expect(question(await call({ ...A, overwrite: true }))).toContain("replace");
  });

  it("asks nobody about an export that can't start", async () => {
    checkExport.mockRejectedValueOnce(noSpace(312e6, "before"));
    const answer = await call({ ...A, from_frame: 60 });
    expect(answer.asks).toBeUndefined();
    expect(text(answer)).toContain("export.noSpace");
    const { calls } = checkExport.mock;
    expect(calls.at(-1)?.slice(1, 3)).toEqual([join(dir, "a.mp4"), { first: 60, last: 299 }]);
    // a drive outside isn't looked at before the yes: the export itself checks it
    values = { [EXPORTS]: "ask", [OUTSIDE]: "ask" };
    question(await call({ out_file: "../Movies/a.mp4" }));
    expect(calls.at(-1)?.[1]).toBeUndefined();
    const asked = calls.length;
    values = { [EXPORTS]: "allowed" };
    expect((await call(A)).isError).toBeUndefined();
    expect(calls).toHaveLength(asked);
  });

  it("shows the range, and a yes to one never allows another", async () => {
    const input = { ...A, from_frame: 60, to_frame: 119 };
    const asked = await call(input);
    expect(question(asked)).toBe(
      '"Test Client" wants to export frames 60 to 119 of "Moon Mail" to "a.mp4".',
    );
    expect(question(await call({ ...A, from_frame: 299 }))).toContain("export frame 299 of");
    for (const other of [
      A,
      { ...A, from_frame: 60 },
      { ...A, to_frame: 119 },
      { ...input, from_frame: 61 },
      { ...input, to_frame: 120 },
    ])
      expect((await call(other, yes(asked))).asks, JSON.stringify(other)).toBeDefined();
    // nor a yes to the whole video a part of it
    expect((await call(input, yes(await call(A)))).asks).toBeDefined();
    expect(exportMp4).not.toHaveBeenCalled();
    const done = await call(input, yes(asked));
    expect(done.structuredContent, text(done)).toMatchObject({
      exported: { from_frame: 60, to_frame: 119 },
    });
    expect(exportMp4.mock.calls[0]?.[6]).toEqual({ first: 60, last: 119 });
  });

  it("exports nothing else when the project got shorter after the yes", async () => {
    const shorter = () =>
      save((doc) => {
        doc.settings.durationFrames = 100;
      });
    const gone = await agreed({ ...A, from_frame: 60, to_frame: 119 }, shorter);
    expect(text(gone)).toContain("export.badRange");
    save((doc) => {
      doc.settings.durationFrames = 300;
    });
    // an open end now means other frames: asked again
    const open = await agreed({ ...A, from_frame: 60 }, shorter);
    expect(question(open)).toContain("frames 60 to 99 of");
    expect(exportMp4).not.toHaveBeenCalled();
  });

  it("keeps the approved range when the project gets shorter while the video is drawn", async () => {
    drawing = () =>
      save((doc) => {
        doc.settings.durationFrames = 100;
      });
    const done = await agreed({ ...A, from_frame: 60 });
    expect(done.structuredContent, text(done)).toMatchObject({
      seconds: 8,
      exported: { from_frame: 60, to_frame: 299 },
    });
  });

  it.each([
    ["both rows", { [EXPORTS]: "ask", [OUTSIDE]: "ask" }],
    ["only the row for files outside", { [EXPORTS]: "allowed" }],
    ["only the row for exports", { [EXPORTS]: "ask", [OUTSIDE]: "readAndSave" }],
  ])("when Ask First: %s", async (_, rows) => {
    values = rows;
    const input = { out_file: "../Movies/a.mp4" };
    const asked = await call(input);
    expect(question(asked)).toBe(
      `"Test Client" wants to export "Moon Mail" to "a.mp4" in "${join(base, "Movies")}", a folder outside the project.`,
    );
    expect(asked.content).toEqual([]);
    expect(exportMp4).not.toHaveBeenCalled();
    const done = await call(input, yes(asked));
    expect(done.asks).toBeUndefined();
    expect(done.structuredContent, text(done)).toMatchObject({ file: "../Movies/a.mp4" });
    expect(existsSync(join(base, "Movies", "a.mp4"))).toBe(true);
  });

  it("says where in the project, and when it replaces a video", async () => {
    expect(question(await call({ out_file: "out/a.mp4" }))).toBe(
      `"Test Client" wants to export "Moon Mail" to "${join("out", "a.mp4")}".`,
    );
    // nothing is there to replace
    expect(question(await call({ ...A, overwrite: true }))).toMatch(/to "a\.mp4"\.$/);
    await made("a.mp4");
    expect(question(await call({ ...A, overwrite: true }))).toBe(
      '"Test Client" wants to export "Moon Mail" to "a.mp4" and replace the video this server made there.',
    );
    await made("../Movies/a.mp4");
    expect(question(await call({ out_file: "../Movies/a.mp4", overwrite: true }))).toBe(
      `"Test Client" wants to export "Moon Mail" to "a.mp4" in "${join(base, "Movies")}", a folder outside the project, and replace the video this server made there.`,
    );
  });

  it("names the folder a link leads to, whatever the link is called", async () => {
    if (process.platform === "win32") return;
    symlinkSync(join(base, "Movies"), join(dir, "safe"));
    expect(question(await call({ out_file: "safe/a.mp4" }))).toContain(
      `to "a.mp4" in "${join(base, "Movies")}", a folder outside the project`,
    );
  });

  it("shows a long name and a deep folder whole", async () => {
    const file = `${"x".repeat(150)}.mp4`;
    const folder = join(base, "f".repeat(200), "g".repeat(200));
    expect(question(await call({ out_file: join(folder, file) }))).toBe(
      `"Test Client" wants to export "Moon Mail" to "${file}" in "${folder}", a folder outside the project.`,
    );
    const inside = join("out", file);
    expect(question(await call({ out_file: inside }))).toContain(`to "${inside}".`);
    const far = join(base, ...Array.from({ length: 20 }, () => "h".repeat(200)), "a.mp4");
    expect(text(await call({ out_file: far }))).toContain("export.cantShow");
  });

  it("shows a range and a long path outside together, both whole, and a yes covers both", async () => {
    const folder = join(base, "f".repeat(200), "g".repeat(200));
    const file = `${"x".repeat(150)}.mp4`;
    mkdirSync(folder, { recursive: true });
    const input = {
      out_file: join(folder, file),
      from_frame: 60,
      to_frame: 119,
      compare_frames: [60, 119],
    };
    const asked = await call(input);
    expect(question(asked)).toBe(
      `"Test Client" wants to export frames 60 to 119 of "Moon Mail" to "${file}" in "${folder}", a folder outside the project and compare frames 60, 119.`,
    );
    expect(
      (await call({ ...input, from_frame: 61, compare_frames: [61] }, yes(asked))).asks,
    ).toBeDefined();
    expect(
      (await call({ ...input, out_file: join(folder, "b.mp4") }, yes(asked))).asks,
    ).toBeDefined();
    const done = await call(input, yes(asked));
    expect(done.structuredContent, text(done)).toMatchObject({
      exported: { from_frame: 60, to_frame: 119 },
    });
    expect(existsSync(join(folder, file))).toBe(true);
  });

  it("isn't put for a name or a folder it can't show as it is", async () => {
    for (const odd of ["\u200d", "\ufe0f", "\u034f", "\u200b", "\u201d", "  "])
      for (const out_file of [`vid${odd}eo.mp4`, `../vid${odd}eo.mp4`, `../Mo${odd}vies/a.mp4`]) {
        const answer = await call({ out_file });
        expect(answer.asks, JSON.stringify(out_file)).toBeUndefined();
        expect(text(answer), JSON.stringify(out_file)).toContain("export.cantShow");
      }
    expect(question(await call({ out_file: "a\u00a0b.mp4" }))).toContain(
      'to "a b.mp4" (character 2 is U+00A0).',
    );
  });

  it("tells projects of the same look apart, and shows a long name whole", async () => {
    const names = ["Moon Mail", "Moon\u200bMail", "Moon\u00a0Mail", "Moon Mail  ", "n".repeat(150)];
    const folders = [...names.map((n) => join(base, "p", n)), join(base, "q", "Moon Mail")];
    const asked = [];
    for (const project of folders) {
      mkdirSync(project, { recursive: true });
      writeFileSync(join(project, "project.json"), JSON.stringify(exampleProject()));
      dir = project;
      powers = powersOf(
        folders,
        async () => ({ exportMp4, checkExport }),
        new SeenProjects(),
        NO_SETTINGS,
      );
      asked.push(question(await call({ ...A, project })));
    }
    expect(new Set(asked).size).toBe(folders.length);
    expect(asked[0]).toContain(`export "Moon Mail" in "${join(base, "p")}" to "a.mp4"`);
    expect(asked[1]).toContain('export "Moon Mail" (character 5 is U+200B) to');
    expect(asked[4]).toContain(`"${"n".repeat(150)}"`);
  });

  it.each([
    ["x'\u2019y", "x\u2019\u2019y"],
    ["a\u00a0 b", "a\u00a0\u0301b"],
  ])("isn't put about %j beside %j, which would read the same in it", async (...names) => {
    const folders = names.map((n) => join(base, "p", n));
    for (const project of folders) {
      mkdirSync(project, { recursive: true });
      writeFileSync(join(project, "project.json"), JSON.stringify(exampleProject()));
    }
    const serving = (projects: string[]) => {
      powers = powersOf(
        projects,
        async () => ({ exportMp4, checkExport }),
        new SeenProjects(),
        NO_SETTINGS,
      );
    };
    for (const project of folders) {
      dir = project;
      serving(folders);
      const answer = await call({ ...A, project });
      expect(answer.asks).toBeUndefined();
      expect(text(answer)).toContain("path.unusable");
      expect(text(answer)).toContain("rename one of the two folders");
      serving([project]);
      expect(question(await call({ ...A, project }))).toContain("wants to export");
    }
    // nothing is asked, so nothing can be mistaken
    serving(folders);
    values[EXPORTS] = "allowed";
    expect((await call({ ...A, project: dir })).isError).toBeUndefined();
  });

  it("stops the check before it when the call is stopped", async () => {
    const stop = new AbortController();
    checkExport.mockImplementationOnce(async (_project, _out, _range, signal) => {
      stop.abort();
      signal?.throwIfAborted();
      return { software: false };
    });
    const answer = await call(A, undefined, { signal: stop.signal });
    expect(answer.asks).toBeUndefined();
    expect(checkExport.mock.lastCall?.[3]?.aborted).toBe(true);
  });

  it("is a refusal, as before, for a client that shows no form", async () => {
    const answer = await call({ out_file: "../a.mp4" }, undefined, { form: undefined });
    expect(answer.asks).toBeUndefined();
    expect(text(answer)).toContain("agentAccess.ask");
    expect(text(answer)).toContain('"Agent Exports" and "Files Outside the Project"');
  });

  it("isn't put about an export that would be refused anyway", async () => {
    put("there.mp4");
    put("asset.mp4");
    usesAsset("asset.mp4");
    for (const [input, code] of [
      [{ out_file: "a.mov" }, "export.notMp4"],
      [{ out_file: "there.mp4" }, "export.exists"],
      [{ out_file: "there.mp4", overwrite: true }, "export.notYours"],
      [{ out_file: "asset.mp4", overwrite: true }, "export.inUse"],
      [{ out_file: ".kinetic/a.mp4" }, "export."],
      [{ out_file: "../a.mov" }, "export.notMp4"],
    ] as const) {
      const answer = await call(input);
      expect(answer.asks, input.out_file).toBeUndefined();
      expect(text(answer), input.out_file).toContain(code);
    }
    values[OUTSIDE] = "blocked";
    expect(text(await call({ out_file: "../a.mp4" }))).toContain("agentAccess.blocked");
  });

  it("isn't put about a project that can't be exported", async () => {
    const good = read("project.json");
    save((doc) => {
      doc.tracks = [];
      doc.settings.durationFrames = "fit";
    });
    const empty = await call(A);
    expect(empty.asks).toBeUndefined();
    expect(text(empty)).toContain("export.nothing");
    put("project.json", good);
    mkdirSync(join(dir, "components"));
    put("components/Bad.ts", "const = ;");
    const broken = await call(A);
    expect(broken.asks).toBeUndefined();
    expect(text(broken)).toContain("export.blocked");
  });

  it.each<[string, (doc: Record<string, unknown>) => unknown]>([
    [
      "a length that is no number",
      (doc) => Object.assign(doc.settings as object, { durationFrames: "long" }),
    ],
    ["a newer Kinetic's format", (doc) => Object.assign(doc, { schemaVersion: 99 })],
    [
      "only settings",
      (doc) => {
        for (const key of Object.keys(doc)) if (key !== "settings") delete doc[key];
      },
    ],
  ])("nor about one that can't be drawn: %s", async (_, change) => {
    save(change);
    for (const out_file of ["a.mp4", "../Movies/a.mp4"]) {
      const answer = await call({ out_file });
      expect(answer.asks).toBeUndefined();
      expect(text(answer)).toContain("export.blocked");
    }
  });
});

describe("nothing outside the project is looked at before a yes", () => {
  /** What was asked of the disk about anything but the project. */
  const outside = () => touched.filter((p) => p !== dir && !p.startsWith(join(dir, "/")));
  const rows = [
    ["a folder beside it", "../Movies/a.mp4"],
    ["another drive", "/Volumes/Other/a.mp4"],
  ] as const;

  it.each(rows)("%s", async (_, out_file) => {
    for (const form of [undefined, { approvals }]) {
      touched.length = 0;
      const answer = await call({ out_file, overwrite: true }, undefined, { form });
      expect(answer.asks === undefined).toBe(form === undefined);
      if (form) expect(touched).not.toEqual([]);
      expect(outside()).toEqual([]);
    }
  });

  it("a network path, and another drive, on Windows", async () => {
    powers = powersOf(
      [dir],
      async () => ({ exportMp4, checkExport }),
      new SeenProjects(),
      NO_SETTINGS,
      "win32",
    );
    const win = { path: win32, readlink: (p: string) => Promise.reject(new Error(p)) };
    for (const [out_file, folder] of [
      ["\\\\evil.example\\share\\a.mp4", "\\\\evil.example\\share\\"],
      ["D:\\Movies\\a.mp4", "D:\\Movies"],
    ] as const) {
      touched.length = 0;
      const answer = await call({ out_file }, undefined, {
        isOutside: async (of, file) => (await wayOut(of, file, win)) !== null,
      });
      expect(question(answer)).toContain(`"a.mp4" in "${folder}", a folder outside the project`);
      expect(outside()).toEqual([]);
    }
  });

  it("where a link in the project leads", async () => {
    if (process.platform === "win32") return;
    symlinkSync(join(base, "Movies"), join(dir, "safe"));
    touched.length = 0;
    expect(question(await call({ out_file: "safe/a.mp4" }))).toContain(join(base, "Movies"));
    expect(outside()).toEqual([]);
  });

  it("an asset that project.json puts there, also when the export stays inside", async () => {
    put("../Movies/x.png");
    for (const path of ["../Movies/x.png", join(base, "Movies", "x.png"), "/Volumes/evil/x.png"]) {
      save((doc) => {
        doc.assets = [{ id: "v", type: "image", path }];
      });
      for (const row of ["ask", "allowed"]) {
        values = { [EXPORTS]: row };
        touched.length = 0;
        await call({ out_file: "d.mp4" });
        expect(touched).toContain(join(dir, "project.json"));
        expect(outside(), `${path} ${row}`).toEqual([]);
        rmSync(join(dir, "d.mp4"), { force: true });
      }
    }
  });

  it("a folder that becomes a link outside after it was judged is refused, not asked about", async () => {
    if (process.platform === "win32") return;
    disk.before = (name, path) => {
      if (name !== "realpath" || path !== join(dir, "out", "a.mp4")) return;
      disk.before = () => {};
      renameSync(join(dir, "out"), join(dir, "old"));
      symlinkSync(join(base, "Movies"), join(dir, "out"));
    };
    // it was a link when the settings were read
    const answer = await call({ out_file: "out/a.mp4" }, undefined, {
      isOutside: async () => true,
    });
    expect(answer.asks).toBeUndefined();
    expect(text(answer)).toContain("path.outside");
  });

  it("the answer is the same for what is there and what isn't", async () => {
    put("../Movies/there.mp4");
    const said = async (out_file: string, form: object | undefined) => {
      const answer = await call({ out_file }, undefined, { form } as Partial<CallContext>);
      return (form ? question(answer) : text(answer)).replaceAll(/there|gone|Movies|None/g, "x");
    };
    for (const form of [undefined, { approvals }]) {
      const there = await said("../Movies/there.mp4", form);
      expect(await said("../Movies/gone.mp4", form)).toBe(there);
      expect(await said("../None/gone.mp4", form)).toBe(there);
    }
  });

  it("after the yes a missing folder and a file of the user's are refused", async () => {
    put("../Movies/there.mp4");
    for (const [out_file, code] of [
      ["../None/a.mp4", "export.noFolder"],
      ["../Movies/there.mp4", "export.exists"],
    ] as const)
      expect(text(await agreed({ out_file }))).toContain(code);
    expect(exportMp4).not.toHaveBeenCalled();
  });

  it("a yes to a path that turns out to lead elsewhere writes nothing, and the real one asks", async () => {
    if (process.platform === "win32") return;
    symlinkSync(join(base, "Movies"), join(base, "Safe"));
    const answer = await agreed({ out_file: "../Safe/a.mp4" });
    expect(text(answer)).toContain("approval.notAsAsked");
    expect(text(answer)).toContain(join(base, "Movies", "a.mp4"));
    expect(refusalLint(notAsAsked("a.mp4", "b.mp4"), ["out_file"]).hard).toEqual([]);
    expect(exportMp4).not.toHaveBeenCalled();
    expect(readdirSync(join(base, "Movies"))).toEqual([]);
    const real = { out_file: join(base, "Movies", "a.mp4") };
    expect((await agreed(real)).isError).toBeUndefined();
    // nobody was asked about a path when the user allows them all
    values = { [OUTSIDE]: "readAndSave" };
    expect((await call({ out_file: "../Safe/b.mp4" })).isError).toBeUndefined();
  });

  it("a video that another export put there since the question is never replaced on it", async () => {
    const input = { out_file: "../Movies/a.mp4", overwrite: true };
    const reply = yes(await call(input));
    let looks = 0;
    const gate: CallContext["gate"] = async (asked) => {
      const answer = agentAccess(asked, { values });
      // after the yes was used, before the file is looked at
      if (++looks === 3) await made("../Movies/a.mp4");
      return answer;
    };
    const answer = await call(input, reply, { gate });
    expect(text(answer)).toContain("approval.notAsAsked");
    expect(exportMp4).not.toHaveBeenCalled();
  });
});

describe("a yes is for exactly the export it was asked about", () => {
  it.each<[string, object]>([
    ["another file", { out_file: "b.mp4" }],
    ["the same file spelled otherwise", { out_file: "out/../a.mp4" }],
    ["overwrite", { ...A, overwrite: true }],
  ])("%s asks again", async (_, other) => {
    const reply = yes(await call(A));
    expect((await call(other, reply)).asks).toBeDefined();
    expect(exportMp4).not.toHaveBeenCalled();
  });

  it.each<[string, () => unknown]>([
    [
      "the project",
      () =>
        save((doc) => {
          doc.settings.background = "#202020";
        }),
    ],
    [
      "a component",
      () => {
        mkdirSync(join(dir, "components"));
        put("components/New.ts", "globalThis.n = 1;");
      },
    ],
  ])("a change of %s meanwhile asks again", async (_, change) => {
    expect((await agreed(A, change)).asks).toBeDefined();
    expect(exportMp4).not.toHaveBeenCalled();
  });

  it("a folder that became a link meanwhile asks again, with where it leads now", async () => {
    if (process.platform === "win32") return;
    const answer = await agreed({ out_file: "out/a.mp4" }, () => {
      renameSync(join(dir, "out"), join(dir, "old"));
      symlinkSync(join(base, "Movies"), join(dir, "out"));
    });
    expect(question(answer)).toContain("a folder outside the project");
    expect(exportMp4).not.toHaveBeenCalled();
  });

  it("a yes to a new file never replaces one", async () => {
    const input = { ...A, overwrite: true };
    const answer = await agreed(input, () => made("a.mp4"));
    expect(question(answer)).toContain("replace the video this server made");
    expect(exportMp4).not.toHaveBeenCalled();
  });

  it("nor one that another export of this server put there right after it began", async () => {
    starting = () => {
      starting = () => {};
      return made("a.mp4");
    };
    const answer = await agreed({ ...A, overwrite: true });
    expect(answer.isError).toBe(true);
    expect(text(answer)).toContain("export.cannotWrite");
  });

  it("is used up once, also by an export that failed", async () => {
    const reply = yes(await call(A));
    exportMp4.mockRejectedValueOnce(
      Object.assign(new Error("full"), { code: "ENOSPC", syscall: "write" }),
    );
    expect(text(await call(A, reply))).toContain("export.cannotWrite");
    expect((await call(A, reply)).asks).toBeDefined();
    expect(exportMp4).toHaveBeenCalledTimes(1);
  });
});

describe("a yes gets past no other check", () => {
  const changes: [string, object, () => unknown, string][] = [
    ["a file of the user's", A, () => put("a.mp4"), "export.exists"],
    [
      "a file of the user's, with overwrite",
      { ...A, overwrite: true },
      () => put("a.mp4"),
      "export.notYours",
    ],
    ["Agent Exports blocked", A, () => (values[EXPORTS] = "blocked"), "agentAccess.blocked"],
    [
      "Files Outside the Project blocked",
      { out_file: "../Movies/a.mp4" },
      () => (values[OUTSIDE] = "blocked"),
      "agentAccess.blocked",
    ],
  ];
  // after the answer the project is another one: that asks again, and is refused before
  const used: (typeof changes)[number] = [
    "the project using the file",
    A,
    () => usesAsset("a.mp4"),
    "export.inUse",
  ];
  const exported = (input: object) =>
    existsSync(join(dir, (input as typeof A).out_file)) &&
    readFileSync(join(dir, (input as typeof A).out_file)).equals(VIDEO);

  it.each([...changes, used])("%s, after the answer", async (_, input, change, code) => {
    const answer = await agreed(input, change);
    expect(answer.asks).toBeUndefined();
    expect(text(answer)).toContain(code);
    expect(exportMp4).not.toHaveBeenCalled();
  });

  it.each([...changes, used])("%s, while it is drawn", async (_, input, change, code) => {
    drawing = change;
    const answer = await agreed(input);
    // no form either: an export that began asks nothing more
    expect(answer.asks).toBeUndefined();
    expect(text(answer)).toContain(code);
    expect(exported(input)).toBe(false);
    expect(readdirSync(dir).filter((n) => n.includes(".partial"))).toEqual([]);
  });

  it("the user's change to the server's own video, after the answer and while it is drawn", async () => {
    const input = { ...A, overwrite: true };
    await made("a.mp4");
    expect(text(await agreed(input, () => put("a.mp4", "cut by you")))).toContain(
      "export.notYours",
    );
    rmSync(join(dir, "a.mp4"));
    await made("a.mp4");
    drawing = () => put("a.mp4", "cut by you");
    expect(text(await agreed(input))).toContain("export.notYours");
    expect(read("a.mp4")).toBe("cut by you");
  });

  it("exports what was asked about, also when the project changes while it is drawn", async () => {
    drawing = () =>
      save((doc) => {
        doc.settings.background = "#202020";
      });
    expect((await agreed(A)).isError).toBeUndefined();
    const [drawn] = exportMp4.mock.calls[0] as Parameters<PowerHost["exportMp4"]>;
    expect(JSON.stringify(drawn.json)).not.toContain("#202020");
  });

  it("checks the file and permission again but compares the video already drawn", async () => {
    const input = { ...A, compare_frames: [299] };
    drawing = () => (values[EXPORTS] = "blocked");
    expect(text(await agreed(input))).toContain("agentAccess.blocked");
    expect(existsSync(join(dir, A.out_file))).toBe(false);
    values[EXPORTS] = "ask";
    drawing = () =>
      save((doc) => {
        doc.settings.durationFrames = 12;
      });
    expect((await agreed(input)).structuredContent).toMatchObject({ file: A.out_file });
  });
});

describe("stopping it", () => {
  const stopped = async (when: "waiting" | "drawing" | "finishing") => {
    const stop = new AbortController();
    const gate: CallContext["gate"] = async (asked) => {
      const answer = agentAccess(asked, { values });
      if (when === "finishing" && ready) stop.abort();
      return answer;
    };
    let ready = false;
    drawing = () => {
      ready = true;
      if (when === "drawing") stop.abort();
    };
    const meanwhile = () => when === "waiting" && stop.abort();
    const answer = await agreed(A, meanwhile, { signal: stop.signal, gate });
    expect(text(answer)).toContain("call.stopped");
    expect(answer.asks).toBeUndefined();
    expect(readdirSync(dir).filter((n) => n.startsWith("a.mp4"))).toEqual([]);
  };
  it.each(["waiting", "drawing", "finishing"] as const)("leaves no video: %s", stopped);

  it("while the question is worked out shows none", async () => {
    const stop = new AbortController();
    let looks = 0;
    const gate: CallContext["gate"] = async (asked) => {
      if (++looks === 2) stop.abort();
      return agentAccess(asked, { values });
    };
    const answer = await call(A, undefined, { signal: stop.signal, gate });
    expect(answer.asks).toBeUndefined();
    expect(text(answer)).toContain("call.stopped");
  });
});

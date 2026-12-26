/** `import` (#436): what the user is asked, what nobody looks at before the yes, and what comes in.
    Through the server's wrapper, over real files. The copying itself: import-files.test.ts. */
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
import { basename, join } from "node:path";
import { say } from "@kinetic/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storedUserSettings } from "../../src/main/agent-access.js";
import { listDrafts } from "../../src/main/agent-drafts.js";
import { WORK_MODE_ID } from "../../src/main/agent-work-mode.js";
import { REAL_IO } from "../../src/main/atomic-file.js";
import { ALLOW_ONCE, Approvals, DONT_ALLOW } from "../../src/main/mcp/approval.js";
import { MAX_ANSWER, MAX_REFUSAL } from "../../src/main/mcp/budgets.js";
import { EditQueue } from "../../src/main/mcp/edit-queue.js";
import { knownCode } from "../../src/main/mcp/friction.js";
import { powersOf, settingsReader } from "../../src/main/mcp/powers.js";
import { resolveProject } from "../../src/main/mcp/projects.js";
import { pathToGive } from "../../src/main/mcp/quote.js";
import { refusalText, runTool, type ToolAnswer } from "../../src/main/mcp/run-tool.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import { systemPath } from "../../src/main/mcp/system-path.js";
import type { Tool } from "../../src/main/mcp/tool.js";
import { edit } from "../../src/main/mcp/tools/edit.js";
import { find } from "../../src/main/mcp/tools/find.js";
import { importTool } from "../../src/main/mcp/tools/import.js";
import { resourceFolder } from "../../src/main/templates/resource-dir.js";
import { wayOut } from "../../src/main/way-out.js";
import { agentAccess } from "../../src/shared/agent-access.js";
import { CORE_SETTINGS } from "../../src/shared/settings/core.js";
import { STARTER_FONTS } from "../../src/shared/starter-fonts.js";
import { agentWordProblems } from "../agent-words.js";
import { fontFile, ftyp, gifFile, m4aBoxes, pngFile, wavFile } from "../helpers/media-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let root: string;
let project: string;
let from: string;
let values: Record<string, unknown>;
let server: ReturnType<typeof serve>;
const PNG = pngFile(30, 20, { alpha: true });
const EDITS = "kinetic.agents.editing";
const OUTSIDE = "kinetic.agents.outsideFiles";

beforeEach(() => {
  root = realTempDir("kinetic-mcp-import-");
  project = join(root, "Spring Sale");
  from = join(root, "Pictures");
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
  values = {};
  server = serve();
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

interface Data {
  saved: boolean;
  note?: string;
  draft?: string;
  read_id?: string;
  assets: { id: string; path: string; note?: string }[];
  refused: { file: string; code: string; message: string; fix?: string }[];
  left_out?: { assets: number };
}
type Answer = ToolAnswer & { text: string; data: Data };
type Reply = "yes" | "no";
function serve(agent: `agent:${string}` = "agent:Claude") {
  const userDataDir = join(root, "profile");
  mkdirSync(userDataDir, { recursive: true });
  const fonts = (resource: string) =>
    resourceFolder(join(import.meta.dirname, "../../../.."), resource, false);
  const profile = { userDataDir, settings: CORE_SETTINGS, fonts };
  const seen = new SeenProjects();
  const queue = new EditQueue();
  const approvals = new Approvals();
  const powers = powersOf([project], () => Promise.reject(new Error("none")), seen, profile);
  const call = async (
    input: object,
    o: {
      asked?: Answer;
      reply?: Reply;
      tool?: Tool;
      form?: false;
      signal?: AbortSignal;
      progress?: (done: number, total: number) => void;
    } = {},
  ): Promise<Answer> => {
    writeFileSync(join(userDataDir, "settings.json"), JSON.stringify({ version: 2, values }));
    const turn = queue.enter();
    const choice = o.reply === "no" ? DONT_ALLOW : ALLOW_ONCE;
    const reply = o.asked && {
      state: o.asked.asks?.state,
      answer: { action: "accept", content: { choice } },
    };
    const answer = await runTool(o.tool ?? importTool, input, {
      project: (given) => resolveProject([project], given),
      isOutside: async (dir, file) => typeof (await wayOut(dir, file)) === "string",
      reads: seen.hear(input, [project]),
      settings: settingsReader(profile),
      agent,
      signal: o.signal ?? new AbortController().signal,
      renderer: () => Promise.reject(new Error("none here")),
      view: (dir, request) => powers.view(agent, dir, request),
      gate: async (categories) => agentAccess(categories, await storedUserSettings(userDataDir)),
      powers: (asking) => powers(agent, asking, turn),
      ...(o.progress ? { progress: o.progress } : {}),
      report: (e) => {
        throw e;
      },
      form: o.form === false ? undefined : { approvals, ...(reply ? { reply } : {}) },
    }).finally(() => turn.end());
    return {
      ...answer,
      text: answer.content.map((c) => ("text" in c ? c.text : "")).join("\n"),
      data: (answer.structuredContent ?? {}) as unknown as Data,
    };
  };
  return { call };
}

const source = (name: string, bytes: Buffer = PNG): string => {
  writeFileSync(join(from, name), bytes);
  return join(from, name);
};
const own = (name: string, bytes: Buffer = PNG): string => {
  writeFileSync(join(project, name), bytes);
  return name;
};
const given = (...files: string[]) => ({ files, request_id: "r1" });
const code = (a: Answer) => /^Refused \((\S+)\)/.exec(a.text)?.[1];
const projectText = () => readFileSync(join(project, "project.json"), "utf8");
const assets = (): { id: string; type: string; path: string }[] => JSON.parse(projectText()).assets;
const copies = (folder = "images") =>
  existsSync(join(project, "assets", folder))
    ? readdirSync(join(project, "assets", folder)).sort()
    : [];
const allowOutside = () => {
  values[OUTSIDE] = "readAndSave";
};
/** Asks and answers yes. */
const withYes = async (input: object) => {
  const asked = await server.call(input);
  expect(asked.asks, asked.text).toBeDefined();
  return server.call(input, { asked });
};

describe("what comes in", () => {
  it("gives each asset's facts, writes once as the agent, and says what was refused", async () => {
    allowOutside();
    const files = [
      source("photo.png"),
      source("voice.wav", wavFile(1.5)),
      source("Brand.ttf", fontFile()),
      source("loop.gif", gifFile(2)),
      source("a.heic", ftyp("heic")),
      join(from, "none.png"),
    ];
    const steps: number[] = [];
    const r = await server.call(given(...files), {
      progress: (done, all) => steps.push(done / all),
    });
    expect(r.data.saved, r.text).toBe(true);
    expect(r.data.assets).toMatchObject([
      {
        name: "photo.png",
        path: "assets/images/photo.png",
        kind: "image",
        width: 30,
        height: 20,
        transparency: true,
        already_there: false,
        from_file: files[0],
      },
      { path: "assets/audio/voice.wav", kind: "audio", seconds: 1.5 },
      { path: "assets/fonts/Brand.ttf", kind: "font" },
      { note: "It holds more than one picture: Kinetic shows only the first." },
    ]);
    expect(assets().map((a) => a.id)).toEqual(r.data.assets.map((a) => a.id));
    expect(r.data.refused).toMatchObject([
      // only a Mac looks further, and finds nothing behind the header
      { file: files[4], code: process.platform === "darwin" ? "import.damaged" : "import.heic" },
      { file: files[5], code: "import.notFound" },
    ]);
    expect(steps.at(-1)).toBe(1);
    const note = JSON.parse(readFileSync(join(project, ".kinetic", "agent-write.json"), "utf8"));
    expect(JSON.stringify(note)).toContain("agent:Claude");
  });

  it.runIf(process.platform === "darwin")("gives a HEIC photo as find then does", async () => {
    allowOutside();
    const bytes = readFileSync(join(import.meta.dirname, "../fixtures/heic/turned.heic"));
    const r = await server.call(given(source("photo.heic", bytes)));
    const path = "assets/images/photo.jpg";
    expect(r.data.assets, r.text).toMatchObject([{ path, width: 48, height: 64 }]);
    const found = await server.call({ kind: "asset" }, { tool: find });
    expect(found.data, found.text).toMatchObject({
      items: [{ id: r.data.assets[0]?.id, name: path, width: 48, height: 64 }],
    });
  });

  it("caps the length a sound claims, and says so", async () => {
    allowOutside();
    // its last sample says that it lasts more than a day
    const lying = m4aBoxes({ seconds: 3 });
    lying.writeUInt32BE(0xffff_ffff, lying.indexOf("stts") + 24);
    const r = await server.call(given(source("liar.m4a", lying)));
    expect(r.data.assets, r.text).toMatchObject([{ kind: "audio", seconds: 86_400 }]);
    expect(r.data.assets[0]?.note).toContain("may be wrong");
    expect(agentWordProblems(r.data.assets[0]?.note)).toEqual([]);
  });

  it("sent again adds nothing, also on another server", async () => {
    allowOutside();
    const input = given(source("photo.png"));
    const first = await server.call(input);
    const text = projectText();
    for (const s of [server, serve()]) {
      const again = await s.call(input);
      expect(again.data).toMatchObject({ saved: false, assets: [{ already_there: true }] });
      expect(again.data.assets[0]?.id).toBe(first.data.assets[0]?.id);
      expect(again.data.note).toBe("No asset was added: the project has these files already.");
    }
    expect(projectText()).toBe(text);
    expect(copies()).toEqual(["photo.png"]);
  });

  it("doesn't count as another's change: the agent's read_id still holds", async () => {
    allowOutside();
    const read = await server.call({}, { tool: find });
    const r = await server.call(given(source("photo.png")));
    const id = r.data.assets[0]?.id;
    const edited = await server.call(
      {
        read_id: read.data.read_id,
        request_id: "r1",
        calls: [{ type: "removeAsset", payload: { asset: id } }],
      },
      { tool: edit },
    );
    expect(edited.data.saved, edited.text).toBe(true);
    expect(assets()).toEqual([]);
  });

  it("gives an asset whose file is missing another one, as guide:import says", async () => {
    allowOutside();
    const beach = { id: "beach", type: "image", path: "beach.png" };
    const doc = { ...JSON.parse(projectText()), assets: [beach] };
    writeFileSync(join(project, "project.json"), JSON.stringify(doc));
    const read = await server.call({}, { tool: find });
    const r = await server.call(given(source("photo.png")));
    const { id, path } = r.data.assets[0] as { id: string; path: string };
    const edited = await server.call(
      {
        read_id: read.data.read_id,
        request_id: "r1",
        calls: [
          { type: "setAssetPath", payload: { asset: "beach", path } },
          { type: "removeAsset", payload: { asset: id } },
        ],
      },
      { tool: edit },
    );
    expect(edited.data.saved, edited.text).toBe(true);
    expect(assets()).toEqual([{ ...beach, path }]);
    expect(copies()).toEqual(["photo.png"]);
  });

  it("fits the budget with the most files and long names, and so does its refusal", async () => {
    allowOutside();
    const long = (i: number) => `${String(i).padStart(3, "0")}${"n".repeat(200)}`;
    const good = Array.from({ length: 20 }, (_, i) =>
      source(`${long(i)}.png`, pngFile(30 + i, 20)),
    );
    const r = await server.call(given(...good));
    expect(r.text.length).toBeLessThanOrEqual(MAX_ANSWER.concise);
    expect(r.data.assets.length + (r.data.left_out?.assets ?? 0)).toBe(20);
    expect(assets()).toHaveLength(20);
    const none = await server.call(given(...good.map((f) => `${f}.no`)));
    expect(code(none)).toBe("import.none");
    expect(none.text.length).toBeLessThanOrEqual(MAX_REFUSAL);
    expect(none.text).toContain("import.notFound");
  });
});

describe("Kinetic's own fonts", () => {
  const fonts = (...names: string[]) => ({ starter_fonts: names, request_id: "r1" });
  const starter = (name: string, file: "font" | "licence" = "font") => {
    const f = STARTER_FONTS.find((x) => x.name === name) as (typeof STARTER_FONTS)[number];
    const root = join(import.meta.dirname, "../../../..");
    return readFileSync(join(resourceFolder(root, f.resource, false), f[file]));
  };

  it("come in by name, each with its license, as one change with the files", async () => {
    const both = { files: [own("logo.png")], ...fonts("Anton", "Space Mono") };
    const a = await server.call(both);
    expect(a.data.assets).toMatchObject([
      { kind: "image", from_file: "logo.png" },
      { kind: "font", path: "assets/fonts/Anton-Regular.ttf", from_file: "Anton" },
      { kind: "font", path: "assets/fonts/SpaceMono-Regular.ttf", from_file: "Space Mono" },
    ]);
    expect(a.data).toMatchObject({ saved: true, refused: [] });
    expect(assets()).toHaveLength(3);
    const there = [
      "Anton-OFL.txt",
      "Anton-Regular.ttf",
      "SpaceMono-OFL.txt",
      "SpaceMono-Regular.ttf",
    ];
    expect(copies("fonts")).toEqual(there);
    // again: nothing new
    const again = await server.call(both);
    expect(again.data).toMatchObject({ saved: false, assets: [{}, {}, {}] });
    expect(again.data.assets.map((x) => x.id)).toEqual(a.data.assets.map((x) => x.id));
    expect(copies("fonts")).toEqual(there);
  });

  it("need Agent Edits alone, and the question names them", async () => {
    values[EDITS] = "ask";
    const asked = await server.call(fonts("Anton", "Pacifico"));
    expect(asked.asks?.question.text).toContain(
      'wants to add the starter fonts "Anton" and "Pacifico" to "Spring Sale".',
    );
    expect(copies("fonts")).toEqual([]);
    const more = await server.call({ files: [own("logo.png")], ...fonts("Anton") });
    expect(more.asks?.question.text).toContain('"logo.png"; and to add the starter font "Anton".');
    // a yes is for the fonts it named
    const other = await server.call(fonts("Anton"), { asked });
    expect(other.asks).toBeDefined();
    const r = await server.call(fonts("Anton", "Pacifico"), { asked });
    expect(r.data.assets).toHaveLength(2);
  });

  it("go into a draft like any file", async () => {
    const a = await server.call({ ...fonts("Anton"), mode: "draft" });
    expect(a.data).toMatchObject({ saved: false, draft: expect.any(String) });
    expect(assets()).toEqual([]);
    expect(copies("fonts")).toContain("Anton-Regular.ttf");
  });

  it("a name Kinetic has no font for is refused with those it has, and so is a call with nothing", async () => {
    const a = await server.call(fonts("Comic Sans"));
    expect(a.isError).toBe(true);
    for (const f of STARTER_FONTS) expect(a.text).toContain(f.name);
    const none = await server.call({ request_id: "r1" });
    expect(code(none)).toBe("import.nothing");
    expect(none.text).toContain("starter_fonts");
  });

  it("one the project has under another name is that asset, and no second file", async () => {
    const [name, bytes] = ["my-headline.ttf", starter("Anton")];
    const mine = (await server.call(given(own(name, bytes)))).data.assets[0]?.id;
    const r = await server.call(fonts("Anton"));
    expect(r.data).toMatchObject({
      saved: false,
      assets: [{ id: mine, path: name, already_there: true, from_file: "Anton" }],
    });
    expect(copies("fonts")).toEqual([]);
  });

  it("one whose name a missing asset waits for gets another, and can then be given to that asset", async () => {
    const heading = { id: "heading", type: "font", path: "assets/fonts/Anton-Regular.ttf" };
    const doc = { ...JSON.parse(projectText()), assets: [heading] };
    writeFileSync(join(project, "project.json"), JSON.stringify(doc));
    // stopped once it is copied: the font and its license go, and the asset is as it was
    const stop = new AbortController();
    const stopped = await server.call(fonts("Anton"), {
      signal: stop.signal,
      progress: (done, total) => {
        if (done === total) stop.abort();
      },
    });
    expect(stopped.isError).toBe(true);
    expect(copies("fonts")).toEqual([]);
    expect(assets()).toEqual([heading]);

    const read = await server.call({}, { tool: find });
    const r = await server.call(fonts("Anton"));
    const { id, path } = r.data.assets[0] as { id: string; path: string };
    expect(path).toBe("assets/fonts/Anton-Regular-2.ttf");
    const there = ["Anton-OFL.txt", "Anton-Regular-2.ttf"];
    expect(copies("fonts")).toEqual(there);
    const calls = [
      { type: "setAssetPath", payload: { asset: "heading", path } },
      { type: "removeAsset", payload: { asset: id } },
    ];
    const input = { read_id: read.data.read_id, request_id: "r1", calls };
    const edited = await server.call(input, { tool: edit });
    expect(edited.data.saved, edited.text).toBe(true);
    expect(assets()).toEqual([{ ...heading, path }]);
    expect(copies("fonts")).toEqual(there);
  });

  it("one that is there without its license gets it, if the user still allows changes", async () => {
    mkdirSync(join(project, "assets/fonts"), { recursive: true });
    await server.call(given(own("assets/fonts/Anton-Regular.ttf", starter("Anton"))));
    expect(copies("fonts")).toEqual(["Anton-Regular.ttf"]);
    values[EDITS] = "ask";
    const asked = await server.call(fonts("Anton"));
    expect(copies("fonts")).toEqual(["Anton-Regular.ttf"]);
    // the user's no comes while the other font is copied
    values[EDITS] = "allowed";
    const no = await server.call(fonts("Anton", "Pacifico"), {
      progress: () =>
        writeFileSync(
          join(root, "profile/settings.json"),
          JSON.stringify({ version: 2, values: { [EDITS]: "blocked" } }),
        ),
    });
    expect(code(no)).toBe("agentAccess.blocked");
    expect(copies("fonts")).toEqual(["Anton-Regular.ttf"]);
    values[EDITS] = "ask";
    const r = await server.call(fonts("Anton"), { asked });
    expect(r.data, r.text).toMatchObject({ saved: false, assets: [{ already_there: true }] });
    expect(copies("fonts")).toEqual(["Anton-OFL.txt", "Anton-Regular.ttf"]);
  });

  it("one that is there with its license under the license's own name gets no second one", async () => {
    // as in a project made from the Example template
    mkdirSync(join(project, "assets/fonts"), { recursive: true });
    await server.call(given(own("assets/fonts/Inter-Bold.ttf", starter("Inter Bold"))));
    own("assets/fonts/LICENSE.txt", starter("Inter Bold", "licence"));
    const r = await server.call(fonts("Inter Bold"));
    expect(r.data, r.text).toMatchObject({ assets: [{ already_there: true }] });
    expect(copies("fonts")).toEqual(["Inter-Bold.ttf", "LICENSE.txt"]);
  });

  it("come in when the call also has an empty list of files, or the other way round", async () => {
    const a = await server.call({ files: [], ...fonts("Anton") });
    expect(a.data.assets, a.text).toHaveLength(1);
    const b = await server.call({ files: [own("logo.png")], ...fonts() });
    expect(b.data.assets, b.text).toHaveLength(1);
    expect(code(await server.call({ files: [], ...fonts() }))).toBe("import.nothing");
  });

  it("a folder that can't take them stops the import, which leaves nothing", async () => {
    mkdirSync(join(project, "assets"));
    writeFileSync(join(project, "assets/fonts"), "not a folder");
    const r = await server.call({ files: [own("logo.png")], ...fonts("Anton") });
    expect(code(r), r.text).toBe("import.disk");
    expect(assets()).toEqual([]);
  });
});

describe("the question", () => {
  it("shows the full path of a file, where a link in the project leads too", async () => {
    const file = source("photo.png");
    const asked = await server.call(given(file));
    expect(asked.asks?.question.text).toBe(
      `"Claude" wants to copy 1 file from outside the project into "Spring Sale": "${file}".`,
    );
    symlinkSync(from, join(project, "linked"), "dir");
    const linked = await server.call(given("linked/photo.png"));
    expect(linked.asks?.question.text).toContain(`"${file}"`);
    expect(assets()).toEqual([]);
    expect(copies()).toEqual([]);
  });

  it("shows every file's path uncut, those in the project apart, and one yes covers all", async () => {
    const deep = join(from, "d".repeat(120), "e".repeat(120));
    mkdirSync(deep, { recursive: true });
    const far = join(deep, "far.png");
    writeFileSync(far, pngFile(9, 9));
    const input = given(source("photo.png"), far, own("logo.png", pngFile(8, 8)));
    const asked = await server.call(input);
    expect(asked.asks?.question.text).toBe(
      `"Claude" wants to copy 2 files from outside the project into "Spring Sale": "${join(from, "photo.png")}" and "${far}"; and to use 1 file in the project's folder: "logo.png".`,
    );
    const r = await server.call(input, { asked });
    expect(r.data.assets, r.text).toHaveLength(3);
    expect(assets()).toHaveLength(3);
  });

  it("asks once for Agent Edits and the outside file, and for a file in the project alone", async () => {
    values[EDITS] = "ask";
    const r = await withYes(given(source("photo.png")));
    expect(r.data.saved, r.text).toBe(true);
    const asked = await server.call(given(own("logo.png", pngFile(8, 8))));
    expect(asked.asks?.question.text).toBe(
      `"Claude" wants to use 1 file in the project's folder as assets of "Spring Sale": "logo.png".`,
    );
  });

  it("isn't put when its paths can't be shown exactly", async () => {
    const files = Array.from({ length: 20 }, (_, i) => join(from, `${i}${"x".repeat(220)}.png`));
    const r = await server.call(given(...files));
    expect(code(r)).toBe("import.cantShow");
    expect(r.asks).toBeUndefined();
    // it would read as another file's, also when it is in the project. Not made: Windows has no name
    // with a line break, but an agent can give one
    for (const c of "\u200b\u200c\u200d\ufe0f\u034f\ufeff\u2800\u3164\u202e\n\t") {
      const r = await server.call(given(own("own.png"), join(from, `pho${c}to.png`)));
      expect(code(r), JSON.stringify(c)).toBe("import.cantShow");
      expect(code(await server.call(given(`o${c}wn.png`, source("photo.png"))))).toBe(
        "import.cantShow",
      );
    }
  });

  it("says which space is one of another kind, as a Mac's screenshot has", async () => {
    const asks = async (name: string) =>
      (await server.call(given(source(name)))).asks?.question.text;
    const names = [" ", "\u00a0", "\u202f", "\u2000", "\u2002", "\u3000"].map(
      (c) => `a b${c}c.png`,
    );
    const texts = await Promise.all(names.map(asks));
    expect(texts[0]).toMatch(/[\\/]a b c\.png"\.$/);
    const at = join(from, "a b").length + 1;
    expect(texts[1]).toMatch(
      new RegExp(`[\\\\/]a b c\\.png" \\(character ${at} is U\\+00A0\\)\\.$`),
    );
    expect(new Set(texts).size).toBe(names.length);
    const file = join(from, names[2] as string);
    expect((await withYes(given(file))).data).toMatchObject({ saved: true });
  });

  it("shows an accent composed, however the name stores it, and imports the file asked about", async () => {
    const input = given(source("Cafe\u0301.png"));
    const asked = await server.call(input);
    expect(asked.asks?.question.text).toContain("Caf\u00e9.png");
    expect((await server.call(input, { asked })).data).toMatchObject({ saved: true });
  });

  it("is another one for a draft: a yes to a direct import isn't one to a draft, or back", async () => {
    const input = given(source("photo.png"));
    const asked = await server.call(input);
    const r = await server.call({ ...input, mode: "draft" }, { asked });
    expect(r.asks?.question.text).toContain("for a draft to review");
    expect(copies()).toEqual([]);
  });

  it("asks again when Agent Work became Prepare Draft since: the yes was to a direct import", async () => {
    const input = given(source("photo.png"));
    const asked = await server.call(input);
    values[WORK_MODE_ID] = "draft";
    const r = await server.call(input, { asked });
    expect(r.asks?.question.text).toContain("for a draft to review");
    expect(copies()).toEqual([]);
    expect(await listDrafts(project)).toEqual([]);
  });

  it("names a Mac's /tmp, /var and /etc by where they lead, by text alone", () => {
    const mac = (p: string) => systemPath(p, "darwin");
    expect(["/tmp/a.png", "/var", "/etc/x"].map(mac)).toEqual([
      "/private/tmp/a.png",
      "/private/var",
      "/private/etc/x",
    ]);
    for (const p of ["/tmpfile", "/Users/tmp/a", "/private/tmp/a"]) expect(mac(p)).toBe(p);
    expect(systemPath("/tmp/a.png", "linux")).toBe("/tmp/a.png");
  });

  it("names a Windows drive by its capital letter, as the disk does", () => {
    const win = (p: string) => systemPath(p, "win32");
    expect(win("c:\\Users\\sam\\a.png")).toBe("C:\\Users\\sam\\a.png");
    for (const p of ["D:\\a.png", "\\\\server\\share\\a.png", "photos\\a.png"])
      expect(win(p)).toBe(p);
    expect(systemPath("c:/a.png", "linux")).toBe("c:/a.png");
  });

  it.runIf(process.platform === "win32")(
    "asks once about a file given with a small drive letter, by its real path",
    async () => {
      const real = source("photo.png");
      const small = real.charAt(0).toLowerCase() + real.slice(1);
      expect(small).not.toBe(real);
      const asked = await server.call(given(small));
      expect(asked.asks?.question.text).toContain(`"${real}"`);
      expect((await server.call(given(small), { asked })).data).toMatchObject({ saved: true });
    },
  );

  it.runIf(process.platform === "darwin")(
    "asks once about a file given through /var, by its real path",
    async () => {
      const real = source("photo.png");
      const short = real.replace(/^\/private/, "");
      expect(short).toMatch(/^\/var\//);
      const asked = await server.call(given(short));
      expect(asked.asks?.question.text).toContain(`"${real}"`);
      expect((await server.call(given(short), { asked })).data).toMatchObject({
        saved: true,
        assets: [{ from_file: short }],
      });
      // the project's own file by the short name is still its own: nothing outside is asked for
      const mine = join(project, own("own.png", pngFile(4, 4))).replace(/^\/private/, "");
      expect((await server.call(given(mine))).data.saved).toBe(true);
    },
  );

  it("a yes is for these files only, once, and a no brings in nothing", async () => {
    const [a, b] = [source("a.png"), source("b.png", pngFile(5, 5))];
    const asked = await server.call(given(a));
    expect((await server.call(given(a, b), { asked })).asks).toBeDefined();
    expect(code(await server.call(given(a), { asked, reply: "no" }))).toBe("approval.declined");
    expect((await server.call(given(a), { asked })).asks).toBeDefined();
    expect(assets()).toEqual([]);
    const input = given(a);
    const again = await server.call(input);
    expect((await server.call(input, { asked: again })).data.saved).toBe(true);
    expect((await server.call(input, { asked: again })).asks).toBeDefined();
  });

  it("a link in the project that leads elsewhere by then needs a new yes", async () => {
    source("photo.png");
    const other = join(root, "Other");
    mkdirSync(other);
    writeFileSync(join(other, "photo.png"), pngFile(7, 7));
    symlinkSync(from, join(project, "linked"), "dir");
    const asked = await server.call(given("linked/photo.png"));
    rmSync(join(project, "linked"));
    symlinkSync(other, join(project, "linked"), "dir");
    const r = await server.call(given("linked/photo.png"), { asked });
    expect(r.asks?.question.text).toContain(join(other, "photo.png"));
    expect(assets()).toEqual([]);
  });

  it("a yes doesn't follow a link outside: the refusal names the real path, which can be asked for", async () => {
    const real = source("private.png");
    const link = join(from, "nice.png");
    symlinkSync(real, link);
    const r = await withYes(given(link));
    expect(code(r)).toBe("import.otherPlace");
    expect(r.text).toContain(`"${real}"`);
    expect(copies()).toEqual([]);
    expect((await withYes(given(real))).data.saved).toBe(true);
  });
});

describe("before the yes", () => {
  /** Every path outside the project that a step of the disk was asked about. */
  const outsideLooks = () => {
    const seen: string[] = [];
    for (const step of ["open", "realpath", "lstat", "stamp", "readFile", "readdir"] as const) {
      const real = REAL_IO[step] as (...a: unknown[]) => unknown;
      vi.spyOn(REAL_IO, step).mockImplementation(((path: string, ...more: unknown[]) => {
        if (String(path).startsWith(from)) seen.push(`${step} ${path}`);
        return real(path, ...more);
      }) as never);
    }
    return seen;
  };

  it("nothing tells whether an outside file is there, or what it is", async () => {
    const there = source("photo.png");
    const kinds = [there, source("a.txt", Buffer.from("x")), join(from, "none.png"), from];
    const seen = outsideLooks();
    const said = [];
    for (const file of kinds) {
      const asked = await server.call(given(file));
      const declined = await server.call(given(file), { asked, reply: "no" });
      const unshown = await server.call(given(file), { form: false });
      expect(code(unshown)).toBe("agentAccess.ask");
      said.push(
        [asked.asks?.question.text, declined.text, unshown.text]
          .join("\n")
          .replaceAll(file, "<file>"),
      );
    }
    values[OUTSIDE] = "blocked";
    for (const [i, file] of kinds.entries())
      said[i] += (await server.call(given(file))).text.replaceAll(file, "<file>");
    expect(new Set(said).size).toBe(1);
    expect(seen).toEqual([]);
  });
});

describe("a call that is allowed in part", () => {
  it.each([
    ["Blocked", "blocked", {}, "agentAccess.blocked"],
    ["Ask First with no way to ask", "ask", { form: false } as const, "agentAccess.ask"],
    ["an old Allowed, with no way to ask", "allowed", { form: false } as const, "agentAccess.ask"],
    ["a value nobody knows", "perhaps", {}, "agentAccess.unreadable"],
  ])(
    "%s: the outside files are refused with why, the project's own come in",
    async (_, value, o, want) => {
      values[OUTSIDE] = value;
      const file = source("photo.png");
      const r = await server.call(given(file, own("logo.png", pngFile(8, 8))), o);
      expect(r.data.assets, r.text).toMatchObject([{ path: "logo.png", kind: "image" }]);
      expect(r.data.refused).toMatchObject([{ file, code: want }]);
      expect(r.data.refused[0]?.fix).toBeTruthy();
      expect(r.data.refused[0]?.message).toContain("Files Outside the Project");
      expect(copies()).toEqual([]);
      const all = await server.call(given(file, source("b.png")), o);
      expect(code(all)).toBe(want);
    },
  );

  it("Agent Edits Blocked refuses all of it", async () => {
    values[EDITS] = "blocked";
    allowOutside();
    const r = await server.call(given(own("logo.png"), source("photo.png")));
    expect(code(r)).toBe("agentAccess.blocked");
    expect(assets()).toEqual([]);
  });

  it("a no that comes while files are copied leaves nothing", async () => {
    allowOutside();
    for (const [row, want] of [
      [OUTSIDE, "agentAccess.blocked"],
      [EDITS, "agentAccess.blocked"],
    ] as const) {
      const settings = join(root, "profile", "settings.json");
      const r = await server.call(given(source("photo.png")), {
        progress: () =>
          writeFileSync(
            settings,
            JSON.stringify({ version: 2, values: { ...values, [row]: "blocked" } }),
          ),
      });
      expect(code(r)).toBe(want);
      expect(assets()).toEqual([]);
      expect(copies()).toEqual([]);
    }
  });
});

describe("a draft", () => {
  const input = (...files: string[]) => ({ ...given(...files), mode: "draft" });

  it("copies the files, stages the assets, and is found again by the same request", async () => {
    allowOutside();
    const before = projectText();
    const file = source("photo.png");
    const r = await server.call(input(file));
    expect(r.data, r.text).toMatchObject({ saved: false, assets: [{ already_there: false }] });
    expect(r.data.draft).toBeTruthy();
    expect(r.data.note).toContain("Review Agent Drafts");
    expect(agentWordProblems(r.data.note)).toEqual([]);
    expect(projectText()).toBe(before);
    expect(copies()).toEqual(["photo.png"]);
    for (const s of [server, serve()]) {
      const again = await s.call(input(file));
      expect(again.data).toMatchObject({
        saved: false,
        draft: r.data.draft,
        assets: [{ id: r.data.assets[0]?.id, already_there: true }],
      });
    }
    expect(await listDrafts(project)).toHaveLength(1);
    // a draft's request stays one, whatever the call says
    const more = await server.call(given(source("b.png", pngFile(5, 5))));
    expect(more.data).toMatchObject({ saved: false });
    expect(more.data.draft).not.toBe(r.data.draft);
    expect(projectText()).toBe(before);
    const read = await server.call({ request_id: "r1", kind: "asset" }, { tool: find });
    expect(read.data, read.text).toMatchObject({
      items: [{ id: r.data.assets[0]?.id }, { name: "assets/images/b.png", width: 5, height: 5 }],
    });
  });

  it("is asked about as one, and Prepare Draft makes one unasked", async () => {
    values[WORK_MODE_ID] = "draft";
    const file = source("photo.png");
    const asked = await server.call(given(file));
    expect(asked.asks?.question.text).toBe(
      `"Claude" wants to copy 1 file from outside the project into "Spring Sale", for a draft to review: "${file}".`,
    );
    const r = await server.call(given(file), { asked });
    expect(r.data, r.text).toMatchObject({ saved: false, assets: [{ already_there: false }] });
    expect(code(await server.call({ ...given(file), request_id: "r2", mode: "direct" }))).toBe(
      "workMode.creatorOnly",
    );
  });

  it("goes on when the project is saved while files are copied", async () => {
    allowOutside();
    const r = await server.call(input(source("photo.png")), {
      progress: () => {
        const doc = JSON.parse(projectText());
        doc.settings.width = 64;
        writeFileSync(join(project, "project.json"), JSON.stringify(doc));
      },
    });
    expect(r.data.draft, r.text).toBeTruthy();
  });

  it("that can't be read copies nothing", async () => {
    allowOutside();
    await server.call(input(source("photo.png")));
    const dir = join(project, ".kinetic");
    for (const f of readdirSync(dir, { recursive: true, encoding: "utf8" }))
      if (f.includes("draft") && f.endsWith(".json")) writeFileSync(join(dir, f), "{");
    const r = await server.call(input(source("b.png", pngFile(5, 5))));
    expect(code(r)).toMatch(/^draft\./);
    expect(copies()).toEqual(["photo.png"]);
  });
});

describe("when something goes wrong", () => {
  const fault = (c: string) => Object.assign(new Error(c), { code: c, syscall: "write" });

  it("a full disk or a write that fails adds nothing and leaves nothing", async () => {
    allowOutside();
    const file = source("photo.png");
    const { open } = REAL_IO;
    for (const [step, c, want] of [
      ["open", "ENOSPC", "import.diskFull"],
      ["mkdir", "EACCES", "import.disk"],
      ["rename", "EACCES", undefined],
    ] as const) {
      const fails = vi.spyOn(REAL_IO, step).mockRejectedValue(fault(c));
      // the file itself can still be read
      if (step === "open")
        fails.mockImplementation(((path: string, how: "read" | "new") =>
          how === "read" ? open(path, how) : Promise.reject(fault(c))) as never);
      const r = await server.call(given(file));
      vi.restoreAllMocks();
      expect(r.isError, step).toBe(true);
      if (want) expect(code(r)).toBe(want);
      expect(knownCode(code(r) as string, importTool)).toBe(code(r));
      expect(agentWordProblems(/^Fix: (.*)$/m.exec(r.text)?.[1])).toEqual([]);
      expect(assets()).toEqual([]);
      expect(copies()).toEqual([]);
    }
  });

  it("a file swapped for another between the yes and the copy never comes in from elsewhere", async () => {
    const file = source("photo.png");
    const secret = join(root, "Secret");
    mkdirSync(secret);
    writeFileSync(join(secret, "photo.png"), pngFile(99, 99));
    const asked = await server.call(given(file));
    renameSync(from, `${from}-old`);
    symlinkSync(secret, from, "dir");
    const r = await server.call(given(file), { asked });
    expect(code(r)).toBe("import.otherPlace");
    expect(assets()).toEqual([]);
    expect(copies()).toEqual([]);
  });

  it("the user's no, or a project folder replaced, while files are copied stages nothing", async () => {
    allowOutside();
    const input = { ...given(source("photo.png")), mode: "draft" };
    const profile = join(root, "profile", "settings.json");
    const no = await server.call(input, {
      progress: () =>
        writeFileSync(profile, JSON.stringify({ version: 2, values: { [OUTSIDE]: "blocked" } })),
    });
    expect(code(no)).toBe("agentAccess.blocked");
    const moved = await server.call(input, {
      progress: () => {
        if (existsSync(`${project}-old`)) return;
        renameSync(project, `${project}-old`);
        symlinkSync(`${project}-old`, project, "dir");
      },
    });
    expect(code(moved)).toBe("import.project");
    expect(await listDrafts(`${project}-old`)).toEqual([]);
  });

  it("each file is told by the name it was given, also when two names are one file", async () => {
    const files = [
      own("logo.png"),
      "./logo.png",
      join(project, "logo.png"),
      "gone.png",
      "./gone.png",
    ];
    const { data } = await server.call(given(...files));
    expect(data.assets.map((a) => (a as { from_file?: string }).from_file)).toEqual(
      files.slice(0, 3),
    );
    expect(data.refused.map((r) => r.file)).toEqual(files.slice(3));
  });

  it("the path to give next is never cut", async () => {
    allowOutside();
    const deep = join(from, ...Array.from({ length: 3 }, (_, i) => `${i}`.repeat(150)));
    mkdirSync(deep, { recursive: true });
    writeFileSync(join(deep, "photo.png"), PNG);
    symlinkSync(join(deep, "photo.png"), join(from, "link.png"));
    const { data } = await server.call(given(own("logo.png"), join(from, "link.png")));
    expect(data.refused).toMatchObject([{ code: "import.otherPlace" }]);
    expect(data.refused[0]?.message).toContain(join(deep, "photo.png"));
  });

  it("nor when every file is refused", async () => {
    allowOutside();
    const links = [1, 2, 3].map((n) => {
      const deep = join(from, `${n}`.repeat(200), "d".repeat(200), "e".repeat(200));
      mkdirSync(deep, { recursive: true });
      const real = join(deep, `photo${n}.png`);
      writeFileSync(real, PNG);
      symlinkSync(real, join(from, `${n}.png`));
      return { link: join(from, `${n}.png`), real };
    });
    const r = await server.call(given(...links.map((l) => l.link)));
    expect(code(r)).toBe("import.none");
    for (const { real } of links) expect(r.text).toContain(real);
  });

  it("nor escaped a second time in the list: a Windows path is there as it is", async () => {
    allowOutside();
    const odd = source("pho\u00a0to.png");
    symlinkSync(odd, join(from, "link.png"));
    const r = await server.call(given(join(from, "link.png"), join(from, "none.png")));
    expect(code(r)).toBe("import.none");
    const said = /leads to (".*") \(as JSON\)\. Import/.exec(r.text)?.[1];
    expect(JSON.parse(said as string), r.text).toBe(odd);
    const share = "\\\\server\\share\\a.png";
    const reasons = [say`It leads to ${pathToGive(share)}.`];
    const text = refusalText(importTool, { code: "import.none", message: say`None.`, reasons });
    expect(text).toContain(`- It leads to "${share}".`);
  });

  it.each(["pho\u200bto.png", "pho\u00a0to.png", "x\u{e0001}.png", 'a"b.png'])(
    "the path to give next names %j exactly, as JSON",
    async (name) => {
      if (process.platform === "win32" && name.includes('"')) return;
      allowOutside();
      const real = source(name);
      symlinkSync(real, join(from, "link.png"));
      const { data, text } = await server.call(given(own("logo.png"), join(from, "link.png")));
      const said = /leads to (".*") \(as JSON\)\. Import/.exec(data.refused[0]?.message ?? "")?.[1];
      expect(said, text).toMatch(/^[ -~]*$/);
      expect(JSON.parse(said as string)).toBe(real);
    },
  );

  it("a stopped call leaves no copy and no edit", async () => {
    allowOutside();
    const stop = new AbortController();
    const r = await server.call(given(source("photo.png")), {
      signal: stop.signal,
      progress: () => stop.abort(),
    });
    expect(r.isError).toBe(true);
    expect(assets()).toEqual([]);
    expect(copies()).toEqual([]);
  });

  it("two of the same call at once make one asset", async () => {
    allowOutside();
    const input = given(source("photo.png"));
    const both = await Promise.all([server.call(input), server.call(input)]);
    expect(new Set(both.map((r) => r.data.assets[0]?.id)).size).toBe(1);
    expect(assets()).toHaveLength(1);
  });

  it("a path no file can have is that file's refusal", async () => {
    const r = await server.call(given("a\0b.png", own("logo.png")));
    expect(r.data.refused, r.text).toMatchObject([{ code: "import.badPath" }]);
    expect(r.data.assets).toHaveLength(1);
    expect(basename(r.data.assets[0]?.path ?? "")).toBe("logo.png");
  });

  it("every code of the import is one the friction record knows", () => {
    const main = join(import.meta.dirname, "../../src/main");
    const text = ["import-files.ts", "media-header.ts", "mcp/powers.ts", "agent-import.ts"]
      .map((f) => readFileSync(join(main, f), "utf8"))
      .join("\n");
    const codes = [...text.matchAll(/code: "(import\.\w+)"/g)].map((m) => m[1] as string);
    expect(codes.length).toBeGreaterThan(20);
    for (const c of codes) expect(knownCode(c, importTool)).toBe(c);
  });
});

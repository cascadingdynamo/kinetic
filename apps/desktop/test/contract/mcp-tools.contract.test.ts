/**
 * What every tool Kinetic gives agents promises (ADR 0017): its plain call on 500 clips fits the
 * budget (guard 3), and each of its refusals has a code, a cause and what to do (guard 5). Both run
 * through the wrapper, as an agent's call does. A tool needs its refusals listed here.
 */

import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS, type Sentence } from "@kinetic/engine";
import { refusalLint, validateProject } from "@kinetic/project";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEvalTask } from "../../../../evals/mcp/load-task.js";
import { manyClips, writeManyClips } from "../../../../evals/mcp/many-clips.js";
import { type DraftError, draftRefusal } from "../../src/main/agent-drafts.js";
import { CLI_COMMANDS } from "../../src/main/cli-commands.js";
import { noEncoder, noSoundEncoder, noSpace } from "../../src/main/export-checks.js";
import { MAX_ANSWER, MAX_OLD_VALUE, MAX_REFUSAL } from "../../src/main/mcp/budgets.js";
import { powersOf, settingsReader } from "../../src/main/mcp/powers.js";
import { listTools } from "../../src/main/mcp/registry.js";
import { type CallContext, runTool } from "../../src/main/mcp/run-tool.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import type { Tool } from "../../src/main/mcp/tool.js";
import type { LoadedProject } from "../../src/main/project-folder.js";
import { CORE_SETTINGS } from "../../src/shared/settings/core.js";
import { describeComponents } from "../../src/worker/describe-components.js";
import { agentWordProblems } from "../agent-words.js";
import { pngFile } from "../helpers/media-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

/** Valid, as a play range keeps what it doesn't know, and too long to give back. */
const LONG_RANGE = { in: 0, out: 9, note: "x".repeat(MAX_OLD_VALUE) };

/** Every refusal a tool has of its own, by a call that gets it on the 500 clips. */
const REFUSALS: Record<string, Record<string, object>> = {
  check: { "check.badRange": { from_frame: 9, to_frame: 3 } },
  learn: {
    "learn.unknownTopic": { topic: "operation:movClip" },
    "learn.unreadable": { topic: "technique:empty" },
    "learn.topicOrQuery": { topic: "moveClip", query: "clip" },
    "learn.cursorGone": { cursor: "cur_nope" },
  },
  look: {
    "look.comparisonGone": { comparison_id: "cmp_nope" },
    "look.comparisonAlone": { comparison_id: "cmp_nope", frames: [0] },
    "look.noFullSize": {
      project: "short",
      comparison_id: "<smaller>",
      crop: { x: 0, y: 0, width: 5, height: 5 },
    },
    "look.cropTooLarge": {
      comparison_id: "<compared>",
      crop: { x: 0, y: 0, width: 1080, height: 1920 },
    },
    "look.oneWay": { frames: [1], every_frames: 2 },
    "look.badFrame": { frames: [900_000] },
    "look.badRange": { from_frame: 9, to_frame: 3 },
    "look.noChanges": { at: "changes", from_frame: 1, to_frame: 2 },
    "look.noMotion": { at: "motion", from_frame: 1, to_frame: 2 },
    "look.motionBefore": { at: "motion", before: "<before>" },
    "look.badCrop": { crop: { x: 0, y: 0, width: 5000, height: 5 } },
    "look.zoneNotForSize": { project: "wide", safe_zone: "reels" },
    "look.cantDraw": { project: "broken" },
    "look.stalled": { project: "stalls" },
    "look.beforeGone": { before: "rd_nope" },
    "look.tooMany": { before: "<before>", frames: [0, 1, 2, 3, 4, 5, 6, 7, 8] },
    "look.notAlike": { project: "resized", before: "<resized>" },
    "look.oneList": { only_clips: ["titles-1"], hide_clips: ["titles-1"] },
    "look.oneCrop": { follow_clip: "titles-1", crop: { x: 0, y: 0, width: 5, height: 5 } },
    "look.noClip": { only_clips: ["nope"] },
    "look.notThere": { follow_clip: "titles-1", frames: [0, 900] },
    "look.cantFollow": { follow_clip: "titles-1" },
  },
  find: {
    "item.ambiguous": { item: "Panel" },
    "item.notFound": { item: "Title 13x" },
    "find.badRange": { from_frame: 9, to_frame: 3 },
    "find.leftOut": { item: "titles-1", track: "captions" },
    "find.clipsOnly": { kind: "track", from_frame: 3 },
    "find.whichClip": { values_at_frames: [3] },
    "find.nearAlone": { near: "Goal", kind: "clip" },
    "find.nearWhat": { within_frames: 9 },
    "values.badFrame": { item: "titles-1", values_at_frames: [3] },
    "values.none": { project: "short", item: "titles-9", values_at_frames: [405] },
    "find.cursorGone": { cursor: "cur_nope" },
    "find.cursorElse": { cursor: "<cursor>", kind: "track" },
    "project.unreadable": { project: "broken" },
    "read.otherProject": { read_id: "<other>" },
  },
  export: {
    "export.badFrames": { out_file: "draft.mp4", compare_frames: [2, 1] },
    "export.badRange": { out_file: "draft.mp4", from_frame: 9, to_frame: 3 },
    "export.badName": { out_file: "NUL.mp4" },
    "export.notMp4": { out_file: "a.mov" },
    "export.noFolder": { out_file: "nowhere/a.mp4" },
    "export.exists": { out_file: "there.mp4" },
    "export.notYours": { out_file: "there.mp4", overwrite: true },
    "export.inUse": { project: "uses", out_file: "used.mp4" },
    "export.nothing": { out_file: "nothing.mp4" },
    "export.blocked": { out_file: "blocked.mp4" },
    "export.cannotWrite": { out_file: "full.mp4" },
    "export.noSpace": { out_file: "small.mp4" },
    "export.badSounds": { out_file: "sounds.mp4" },
    "export.noEncoder": { out_file: "odd.mp4" },
    "export.noSoundEncoder": { out_file: "mute.mp4" },
  },
  list_settings: {
    "setting.idAlone": { setting_id: "kinetic.editing.timeFormat", query: "time" },
    "setting.cursorGone": { cursor: "cur_0000000000000000_5" },
  },
  set_setting: {
    "setting.valueOrReset": { setting_id: "kinetic.editing.timeFormat" },
    "setting.valueTooLong": {
      setting_id: "kinetic.preview.playRange",
      value: LONG_RANGE,
    },
    "setting.oldValueTooLong": { setting_id: "kinetic.preview.playRange", reset: true },
  },
  // those of import-files.ts and agent-import.ts, which the command line shares: mcp-import.test.ts
  import: {
    "import.nothing": { request_id: "r" },
    "import.none": { files: ["nope.png", "there.mp4"], request_id: "r" },
  },
  // its refusals are the operations' and the server's: mcp-edit.test.ts
  edit: {},
};

/** The plain call of a tool that needs to know the project. */
const PLAIN: Record<string, object> = {
  export: { out_file: "draft.mp4" },
  edit: {
    read_id: "<read>",
    request_id: "faster",
    calls: [{ type: "updateSettings", payload: { fps: 60 } }],
    dry_run: true,
  },
  set_setting: { setting_id: "kinetic.editing.timeFormat", value: "frames" },
  import: { files: ["photo.png"], request_id: "photo" },
};

let base: string;
beforeAll(() => {
  base = realTempDir("kinetic-tools-");
  writeManyClips(base);
  writeFileSync(join(base, "there.mp4"), "the user's");
  writeFileSync(join(base, "photo.png"), pngFile(30, 20));
  mkdirSync(join(base, "techniques", "empty"), { recursive: true });
  mkdirSync(join(base, ".kinetic"), { recursive: true });
  writeFileSync(
    join(base, ".kinetic", "prefs.json"),
    JSON.stringify({ version: 2, values: { "kinetic.preview.playRange": LONG_RANGE } }),
  );
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const seen = new SeenProjects();
/** The user's settings: in a folder of the test's own. */
const profile = () => ({ userDataDir: join(base, "profile"), settings: CORE_SETTINGS });
/** Makes no video: what goes wrong is named by the file. */
const FAILS: Record<string, Error> = {
  "nothing.mp4": Object.assign(new Error("nothing to export"), { name: "NothingToExportError" }),
  "blocked.mp4": Object.assign(new Error("The project cannot be rendered: no such component."), {
    name: "RenderBlockedError",
  }),
  "full.mp4": Object.assign(new Error("ENOSPC: no space left on device, write"), {
    syscall: "write",
  }),
  "small.mp4": noSpace(312e6, "before"),
  "sounds.mp4": Object.assign(new Error("The project cannot be rendered: a sound."), {
    name: "RenderBlockedError",
    sounds: true,
  }),
  "mute.mp4": noSoundEncoder(),
  "odd.mp4": noEncoder({ width: 1080, height: 1920, fps: 30, total: 1 }),
};
const exportMp4 = async (_: unknown, file: string) => {
  const error = FAILS[basename(file)];
  if (error) throw error;
  return { problems: [], clipErrors: [] };
};
const context = (dir = base): CallContext => ({
  project: async () => dir,
  isOutside: async () => false,
  reads: (of) => seen.of(of),
  settings: settingsReader(profile()),
  agent: "agent:test",
  signal: new AbortController().signal,
  renderer: async () => ({
    inspect: async () => ({ problems: [], components: describeComponents(BUILTIN_COMPONENTS) }),
    renderFrame: async () => {
      if (dir.endsWith("stalls"))
        throw Object.assign(new DOMException("stopped", "AbortError"), { stopped: ["c1"] });
      return { png: new Uint8Array(), problems: [], clipErrors: [], bounds: {} };
    },
    checkFrames: async (
      _: unknown,
      { first, last }: { first: number; last: number },
      onChecked: (frame: number, errors: [], cost?: undefined, moved?: null) => void,
    ) => {
      if (dir.endsWith("stalls"))
        throw Object.assign(new DOMException("stopped", "AbortError"), { stopped: ["c1"] });
      // every frame drawn alike
      for (let f = first; f <= last; f++)
        onChecked(f, [], undefined, f === first ? undefined : null);
    },
    strip: async () => new Uint8Array(),
    componentTable: () => null,
  }),
  gate: async () => ({ access: "allowed" }),
  powers: (asked) =>
    powersOf(
      [dir],
      async () => ({ exportMp4, checkExport: async () => ({ software: false }) }),
      seen,
      profile(),
      "win32",
    )("agent:test", asked),
  report: (e) => {
    throw e;
  },
});
const textOf = (a: Awaited<ReturnType<typeof runTool>>) =>
  a.content.map((c) => ("text" in c ? c.text : "")).join("\n");

/** Checks a refusal as the agent reads it. */
function lint(tool: Tool, text: string, code: string) {
  const said = /^Refused \((\S+)\): (.*)\n/.exec(text);
  expect(said?.[1], text).toBe(code);
  const field = /^Argument: (.*)$/m.exec(text)?.[1];
  const refusal = {
    code,
    message: said?.[2] as Sentence,
    ...(field === undefined ? {} : { field }),
    ...(/^(Accepted|Example):/m.test(text) ? { accepted: [] } : {}),
  };
  expect(refusalLint(refusal, Object.keys(tool.input.shape)), text).toEqual({
    hard: [],
    defaults: [],
  });
  const fix = /^Fix: (\S.*)$/m.exec(text)?.[1];
  expect(agentWordProblems(refusal.message), code).toEqual([]);
  expect(agentWordProblems(fix), `${code} fix`).toEqual([]);
  // an agent here has no command line
  expect(text).not.toMatch(/\bkinetic [a-z]|(^|[\s`])--[a-z]/);
  expect(text.length).toBeLessThanOrEqual(MAX_REFUSAL);
}

describe.each(listTools().map((tool) => [tool.name, tool] as const))("%s", (name, tool) => {
  it("answers its plain call on 500 clips within the budget", async () => {
    const find = listTools().find((t) => t.name === "find") as Tool;
    const read = (await runTool(find, { response_format: "detailed" }, context()))
      .structuredContent;
    const plain = JSON.stringify(PLAIN[name] ?? {}).replace("<read>", String(read?.read_id));
    const input = JSON.parse(plain);
    const answer = await runTool(tool, input, context());
    expect(answer.isError, textOf(answer)).toBeUndefined();
    expect(textOf(answer).length).toBeLessThanOrEqual(MAX_ANSWER.concise);
    const note = answer.structuredContent?.note;
    if (typeof note === "string") expect(agentWordProblems(note), `${name} note`).toEqual([]);
  });

  it("refuses in a way an agent can act on", async () => {
    expect(REFUSALS, "list this tool's refusals above").toHaveProperty(name);
    const { cursor } = ((await runTool(tool, {}, context())).structuredContent?.more ?? {}) as {
      cursor?: string;
    };
    const elsewhere = join(base, "other");
    mkdirSync(elsewhere, { recursive: true });
    writeManyClips(elsewhere);
    const other = (await runTool(tool, {}, context(elsewhere))).structuredContent?.read_id;
    const broken = join(base, "broken");
    mkdirSync(broken, { recursive: true });
    writeFileSync(join(broken, "project.json"), "{");
    const uses = join(base, "uses");
    mkdirSync(uses, { recursive: true });
    const assets = [{ id: "v", type: "video", path: "used.mp4" }];
    writeFileSync(join(uses, "project.json"), JSON.stringify({ ...manyClips(), assets }));
    for (const [name, change] of [
      ["stalls", {}],
      ["wide", { width: 3840 }],
      ["short", { durationFrames: 60 }],
    ] as const) {
      mkdirSync(join(base, name), { recursive: true });
      const doc = manyClips();
      writeFileSync(
        join(base, name, "project.json"),
        JSON.stringify({ ...doc, settings: { ...doc.settings, ...change } }),
      );
    }
    const find = listTools().find((t) => t.name === "find") as Tool;
    const readIn = async (dir: string) =>
      String((await runTool(find, {}, context(dir))).structuredContent?.read_id);
    const resized = join(base, "resized");
    mkdirSync(resized, { recursive: true });
    writeManyClips(resized);
    const ids = { before: await readIn(base), resized: await readIn(resized) };
    cpSync(join(base, "wide", "project.json"), join(resized, "project.json"));
    const png = Uint8Array.of(1);
    const saved = {
      png,
      frames: [0, 9],
      fps: 30,
      projectRevision: "r",
      componentCode: null,
      clipErrors: 0,
      problems: 0,
      loaded: {} as LoadedProject,
      full: { why: "large" as const, again: [0] },
    };
    const pair = { drawn: png, decoded: png };
    const full = { width: 1080, height: 1920, pairs: [pair, pair] };
    const smaller = String(seen.keepComparison(join(base, "short"), saved));
    const compared = String(seen.keepComparison(base, { ...saved, full }));
    for (const [code, call] of Object.entries(REFUSALS[name] ?? {})) {
      const input = JSON.parse(
        JSON.stringify(call)
          .replace("<cursor>", cursor ?? "")
          .replace("<other>", String(other))
          .replace("<before>", ids.before)
          .replace("<resized>", ids.resized)
          .replace("<smaller>", smaller)
          .replace("<compared>", compared),
      );
      const dir = input.project ? join(base, input.project) : base;
      lint(tool, textOf(await runTool(tool, input, context(dir))), code);
    }
  });

  it("refuses an argument it doesn't have", async () => {
    const text = textOf(await runTool(tool, { nonsense: 1 }, context()));
    expect(text).toContain('There is no argument "nonsense"');
    expect(text.length).toBeLessThanOrEqual(MAX_REFUSAL);
  });
});

it("flags vague refusals and filler but allows examples, timing and editing terms", () => {
  expect(agentWordProblems("Something went wrong.")).not.toEqual([]);
  expect(agentWordProblems("Please try again.")).not.toEqual([]);
  expect(agentWordProblems('Just before the edit, call `find` with {"name":"Oops!"}.')).toEqual([]);
  expect(agentWordProblems("Track A is locked. Ask the user before unlocking it.")).toEqual([]);
  expect(agentWordProblems("A seamless loop")).toEqual([]);
});

it("checks the words in tool descriptions and command help", () => {
  for (const { name, description } of listTools())
    expect(agentWordProblems(description), name).toEqual([]);
  for (const { name, summary, notes, positionals, options } of CLI_COMMANDS) {
    for (const text of [summary, ...notes]) expect(agentWordProblems(text), name).toEqual([]);
    for (const arg of [...positionals, ...options])
      expect(agentWordProblems(arg.description), `${name} ${arg.name}`).toEqual([]);
  }
});

it("checks the words of every draft refusal", () => {
  // typed, so a new code must join
  const codes: Record<DraftError["code"], true> = {
    invalid: true,
    notStorable: true,
    badProject: true,
    unreadable: true,
    oversize: true,
    missing: true,
    changed: true,
    denied: true,
    full: true,
    linked: true,
    interrupted: true,
    accepted: true,
    discarded: true,
    applied: true,
    maybeApplied: true,
  };
  for (const code of Object.keys(codes) as DraftError["code"][]) {
    const { message, fix } = draftRefusal(code);
    expect(agentWordProblems(message), code).toEqual([]);
    expect(agentWordProblems(fix), `${code} fix`).toEqual([]);
  }
});

it("no description sends an agent to a tool that isn't there", () => {
  const names = listTools().map((t) => t.name);
  for (const { name, description } of listTools())
    for (const [, named] of description.matchAll(
      /\b(?:call|use|with) (find|learn|edit|check|look|export|import|list_settings|set_setting)\b/gi,
    ))
      expect(names, name).toContain(named);
});

/** Refusals of the server itself, which no tool brings about alone: mcp-run-tool.test.ts,
    mcp-approval.test.ts, mcp-export-approval.test.ts, mcp-projects.test.ts, mcp-seen.test.ts,
    mcp-edit-draft.test.ts (an edit's, and a draft's reads) and mcp-import.test.ts (paths a
    question can't show) have them. */
const OF_THE_SERVER =
  /^(approval|arguments|call|conflict|path|tool)\.|^project\.(gone|linksOut|needed|notReachable)$|^read\.(expired|refresh|draft|draftChanged|draftView|otherDraft)$|^(import|export)\.cantShow$/;

it("every refusal in the code is listed above", () => {
  const dir = fileURLToPath(new URL("../../src/main/mcp/", import.meta.url));
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) =>
    f.endsWith(".ts"),
  );
  // the export's refusals that the command line shares
  files.push("../export-checks.ts");
  const codes = files.flatMap((file) =>
    [...readFileSync(join(dir, file), "utf8").matchAll(/\bcode: "([\w-]+\.[\w-]+)"/g)].map(
      (m) => m[1] as string,
    ),
  );
  expect(codes.length).toBeGreaterThan(10);
  const listed = Object.values(REFUSALS).flatMap((r) => Object.keys(r));
  const own = [...new Set(codes)].filter((c) => !OF_THE_SERVER.test(c));
  expect(own.filter((c) => !listed.includes(c))).toEqual([]);
  expect(listed.filter((c) => !own.includes(c))).toEqual([]);
});

it("the clip the eval task asks for can be found, and the check knows a wrong answer", async () => {
  const find = listTools().find((t) => t.name === "find") as Tool;
  const { check } = await loadEvalTask("find-a-clip");
  const answer = await runTool(find, { query: "black friday" }, context());
  const { items } = answer.structuredContent as { items: Record<string, unknown>[] };
  expect(items.map((i) => i.id)).toEqual(["titles-137", "captions-40"]);
  const say = (c: Record<string, unknown> = {}) =>
    `Clip: ${c.id}, track: ${c.track_name}, frames: ${c.from_frame} to ${c.to_frame}`;
  expect(await check({ projectDir: base, answer: say(items[0]) })).toEqual([]);
  expect(await check({ projectDir: base, answer: say(items[1]) })).toHaveLength(3);
});

it("what the eval task of learn asks for can be learned, and its check knows a wrong answer", async () => {
  const learn = listTools().find((t) => t.name === "learn") as Tool;
  const { check: called } = await loadEvalTask("learn-an-operation");
  const learned = async (topic: string) =>
    (await runTool(learn, { topic }, context())).structuredContent as {
      body: string;
      example: { type: string; payload: { modifier: object } };
    };
  const { body, example } = await learned("operation:addModifier");
  // the way to the names it has to learn; the checks: mcp-evals.test.ts
  expect(body).toContain("modifier:<name>");
  const props = { x: 12, y: 18, blur: 30, opacity: 0.5 };
  const shadow = (await learned("modifier:Shadow")).body;
  for (const name of Object.keys(props)) expect(shadow).toContain(`| ${name} |`);
  const ok = fileURLToPath(new URL("../fixtures/ok", import.meta.url));
  const payload = { clip: "c1", modifier: { type: "Shadow", props } };
  const answer = JSON.stringify({ type: example.type, payload });
  expect(Object.keys(example.payload)).toEqual(Object.keys(payload));
  expect(await called({ projectDir: ok, answer })).toEqual([]);
  expect(await called({ projectDir: ok, answer: "I don't know." })).not.toEqual([]);
});

it("the setting an eval task asks for can be found and set, and its check knows a wrong one", async () => {
  const [list, set] = ["list_settings", "set_setting"].map((name) =>
    listTools().find((t) => t.name === name),
  ) as [Tool, Tool];
  const { check } = await loadEvalTask("set-the-play-range");
  const dir = join(base, "range");
  mkdirSync(dir);
  writeManyClips(dir);
  const found = await runTool(list, { query: "play range" }, context(dir));
  const { settings } = found.structuredContent as { settings: { id: string }[] };
  expect(settings).toHaveLength(1);
  const setting_id = settings[0]?.id;
  expect(await check({ projectDir: dir, answer: "Done." })).toHaveLength(1);
  const answer = await runTool(set, { setting_id, value: { in: 30, out: 90 } }, context(dir));
  expect(answer.isError, textOf(answer)).toBeUndefined();
  expect(await check({ projectDir: dir, answer: "Done." })).toEqual([]);
  writeFileSync(join(dir, "project.json"), "{}");
  expect(await check({ projectDir: dir, answer: "Done." })).toHaveLength(1);
});

it("the 500 clips are a project without problems", () => {
  const { problems } = validateProject(manyClips(), BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
  expect(problems).toEqual([]);
});

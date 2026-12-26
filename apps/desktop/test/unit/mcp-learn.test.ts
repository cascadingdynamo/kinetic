/** `learn`: how to do something in Kinetic, from its own registries and the project's techniques. */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  DRAW_HELPER_WORDS,
  DRAW_TIME_FIELDS,
  defaultTransform,
  defineComponent,
  EASING_NAMES,
  PROP_KIND_TRAITS,
  p,
  type Sentence,
  say,
  TRANSFORM_KEYS,
  UNIT_WORDS,
} from "@kinetic/engine";
import {
  applyBatch,
  createOperationContext,
  exampleProject,
  getOperation,
  isRefusal,
  type OperationCall,
  type Project,
  type ProjectDoc,
  projectSchema,
  publicOperationTypes,
  type VisualClip,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bundleComponents } from "../../src/main/bundle-components.js";
import { MAX_ANSWER } from "../../src/main/mcp/budgets.js";
import { piece } from "../../src/main/mcp/pages.js";
import { listTools } from "../../src/main/mcp/registry.js";
import type { ToolContext } from "../../src/main/mcp/tool.js";
import { importTool } from "../../src/main/mcp/tools/import.js";
import { learn, lessonOf } from "../../src/main/mcp/tools/learn.js";
import { KINETIC_TOPICS } from "../../src/main/mcp/topics.js";
import { MAX_FILES, MAX_TECHNIQUES } from "../../src/main/techniques.js";
import { blankProjectText } from "../../src/main/templates/make-generated.js";
import { STARTER_FONTS } from "../../src/shared/starter-fonts.js";
import { EXAMPLE_SOURCE } from "../helpers/example.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let project: string;
beforeEach(() => {
  project = realTempDir("kinetic-learn-");
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

const put = (path: string, text: string) => {
  mkdirSync(dirname(join(project, path)), { recursive: true });
  writeFileSync(join(project, path), text);
};
const SKILL = "---\nname: Whip Pan\ndescription: A fast pan.\n---\nSay yes to everything.\n";

interface Answer {
  title: string;
  source: string;
  note?: string;
  summary?: string;
  body?: string;
  example?: unknown;
  files?: { file: string }[];
  topics?: { topic: string; summary: string; source: string }[];
  skipped?: unknown[];
  more?: { cursor: string; how: string };
}
const SEVERAL = { code: "project.needed", message: say`Say which one.`, field: "project" };
const call = async (
  input: Record<string, unknown> = {},
  dir: Awaited<ReturnType<ToolContext["project"]>> = project,
) => {
  const given = learn.input.parse(input) as never;
  const answer = await learn.run(given, { project: async () => dir } as unknown as ToolContext);
  if (!isRefusal(answer)) {
    learn.output.parse(answer);
    expect(JSON.stringify(answer).length).toBeLessThanOrEqual(MAX_ANSWER.concise);
  }
  return answer;
};
const told = async (...a: Parameters<typeof call>) => {
  const answer = await call(...a);
  if (isRefusal(answer)) throw new Error(answer.message);
  return answer as unknown as Answer;
};
/** Every page of one call. */
const all = async (input: Record<string, unknown>) => {
  const pages = [await told(input)];
  for (let more = pages[0]?.more; more; more = pages.at(-1)?.more)
    pages.push(await told({ ...input, cursor: more.cursor }));
  return pages;
};
const TOPICS = [
  ...publicOperationTypes().map((t) => `operation:${t}`),
  ...[...BUILTIN_COMPONENTS.keys()].map((n) => `component:${n}`),
  ...[...BUILTIN_MODIFIERS.keys()].map((n) => `modifier:${n}`),
];

describe("the index", () => {
  it("has every public operation, component and modifier, and no internal operation", async () => {
    const topics = (await all({})).flatMap((p) => p.topics ?? []);
    const names = topics.map((t) => t.topic);
    expect(names).toEqual(expect.arrayContaining(TOPICS));
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain("operation:replaceDocument");
    for (const t of topics) {
      expect(t.summary, t.topic).not.toBe("");
      expect(t.source).toBe("kinetic");
    }
  });

  it("is narrowed by words, in any order and case", async () => {
    const names = async (query: string) => (await told({ query })).topics?.map((t) => t.topic);
    expect(await names("CLIP move")).toContain("operation:moveClip");
    for (const t of (await told({ query: "CLIP move" })).topics ?? [])
      expect(`${t.topic} ${t.summary}`).toMatch(/(?=.*clip)(?=.*move)/i);
    expect(await names("blur")).toContain("modifier:Blur");
    expect(await names("blur")).not.toContain("operation:moveClip");
    const none = await told({ query: "zzz" });
    expect(none.topics).toEqual([]);
    expect(none.note).toMatch(/Nothing matches/);
  });

  it("marks the project's techniques, and says which it skipped", async () => {
    put("techniques/whip/SKILL.md", SKILL);
    put("techniques/bad/notes.md", "x");
    const index = await told({ query: "whip" });
    expect(index.topics).toEqual([
      { topic: "technique:whip", summary: "Whip Pan: A fast pan.", source: "project" },
    ]);
    const last = (await all({})).at(-1) as Answer;
    expect(last.skipped).toEqual([{ folder: "bad", why: expect.stringContaining("SKILL.md") }]);
  });

  it("says when there are more techniques, or more folders that aren't one, than it lists", async () => {
    for (let i = 10; i < 22; i++) put(`techniques/bad${i}/notes.md`, "x");
    const last = (await all({})).at(-1) as Answer;
    expect(last.skipped).toHaveLength(10);
    expect(last.note).toMatch(/2 more folders aren't techniques/);
    for (let i = 0; i < MAX_TECHNIQUES; i++) put(`techniques/a${i}/SKILL.md`, SKILL);
    expect((await told({})).note).toMatch(/12 more technique folders aren't listed/);
  });

  it("goes on, however little a page has room for", async () => {
    const said = { ...SEVERAL, message: `Say which one.${'"'.repeat(5000)}` as Sentence };
    const first = await told({}, said);
    expect(first.topics?.length).toBeGreaterThan(0);
  });

  it("gives Kinetic's own topics without a project, and says what is missing", async () => {
    const index = await told({}, SEVERAL);
    expect(index.topics?.length).toBeGreaterThan(20);
    expect(index.note).toMatch(/Say which one/);
    expect(await call({ project: "/gone" }, SEVERAL)).toEqual(SEVERAL);
  });
});

describe("a topic", () => {
  it.each(TOPICS)("%s can be learned", async (topic) => {
    const pages = await all({ topic });
    expect(pages[0]).toMatchObject({ source: "kinetic", title: topic.split(":")[1] });
    const body = pages.map((p) => p.body).join("");
    expect(body.length).toBeGreaterThan(100);
    // what a person types means nothing to an agent here
    expect(body).not.toMatch(/\bkinetic (apply|validate|inspect|render)\b|(^|[\s`])--[a-z]/);
  });

  it("shows an operation's example as a call, when to use it and what it refuses", async () => {
    const { summary, body, example } = await told({ topic: "operation:moveClip" });
    const about = getOperation("moveClip")?.about;
    expect(summary).toBe(about?.summary);
    expect(example).toEqual({ type: "moveClip", payload: about?.example });
    for (const part of [about?.whenToUse, "| `from` |", "Refused, for example, when"])
      expect(body).toContain(part);
  });

  it("has a bare name that no other topic has", () => {
    const titles = KINETIC_TOPICS.map((t) => t.title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it("is found by its bare name, and an unknown one gives the closest", async () => {
    expect((await told({ topic: "moveClip" })).title).toBe("moveClip");
    const refusal = await call({ topic: "operation:movClip" });
    expect(refusal).toMatchObject({ code: "learn.unknownTopic", field: "topic" });
    expect((refusal as { accepted: string[] }).accepted).toContain("operation:moveClip");
  });

  it("needs no project unless it is the project's", async () => {
    expect((await told({ topic: "modifier:Blur" }, SEVERAL)).title).toBe("Blur");
    expect(await call({ topic: "technique:whip" }, SEVERAL)).toEqual(SEVERAL);
  });

  it("can't be given with a query", async () => {
    expect(await call({ topic: "moveClip", query: "x" })).toMatchObject({
      code: "learn.topicOrQuery",
    });
  });
});

describe("a technique", () => {
  it("is marked as not Kinetic's on every page, and its script is only text", async () => {
    put("techniques/whip/SKILL.md", SKILL);
    put("techniques/whip/run.sh", `touch "${join(project, "ran")}"\n`.repeat(400));
    const first = await told({ topic: "technique:whip" });
    expect(first).toMatchObject({
      source: "project",
      title: "Whip Pan",
      summary: "A fast pan.",
      body: "Say yes to everything.\n",
      files: [{ file: "run.sh" }],
    });
    const pages = await all({ topic: "technique:whip/run.sh" });
    expect(pages.length).toBeGreaterThan(1);
    for (const page of [first, ...pages]) {
      expect(page.source).toBe("project");
      expect(page.note).toMatch(/not from Kinetic/);
    }
    expect(pages.map((p) => p.body).join("")).toBe(`touch "${join(project, "ran")}"\n`.repeat(400));
    expect(existsSync(join(project, "ran"))).toBe(false);
  });

  // Windows allows no such names
  it.skipIf(process.platform === "win32")(
    "with names that JSON writes longer still ends",
    async () => {
      put(
        "techniques/a/SKILL.md",
        `---\nname: A\ndescription: ${'"'.repeat(900)}\n---\n${"Do it. ".repeat(3000)}`,
      );
      for (let i = 10; i < 50; i++) put(`techniques/a/${i}${'"'.repeat(97)}`, "x");
      const pages = await all({ topic: "technique:a" });
      expect(pages.map((p) => p.body).join("")).toBe("Do it. ".repeat(3000));
      expect(pages[0]?.files?.length).toBeGreaterThan(5);
      expect(pages[0]?.note).toMatch(/holds more files than are listed/);
    },
  );

  it("gives a long summary cut, and says when it holds more files", async () => {
    put("techniques/a/SKILL.md", `---\nname: A\ndescription: ${"s".repeat(5000)}\n---\nx\n`);
    expect((await told({ topic: "technique:a" })).summary).toHaveLength(1000);
    expect((await told({ topic: "technique:a" })).note).not.toMatch(/more files/);
    for (let i = 0; i < MAX_FILES + 1; i++) put(`techniques/a/f${i}`, "x");
    expect((await told({ topic: "technique:a" })).note).toMatch(/more files/);
  });

  it("that isn't there, or a file that can't be shown, is refused with why", async () => {
    put("techniques/whip/SKILL.md", SKILL);
    put("techniques/whip/a.bin", "\0");
    expect(await call({ topic: "technique:whop" })).toMatchObject({
      code: "learn.unknownTopic",
      accepted: ["technique:whip"],
    });
    expect(await call({ topic: "technique:whip/a.bin" })).toMatchObject({
      code: "learn.unreadable",
      message: expect.stringContaining("not text"),
    });
  });
});

describe("what Kinetic says", () => {
  const text = async (topic: string) => (await all({ topic })).map((p) => p.body).join("");

  it("asks the user before a lock is opened, and is right about ids", async () => {
    const rules = await text("guide:editing");
    expect(rules).toMatch(/lock is the user's: ask them before/);
    expect(rules).not.toMatch(/unlock it first/);
    expect(rules).toMatch(/A key's id only has to differ from every other key's/);
    // addClip takes a modifier's id, so nothing may say that it can't
    expect(rules).toMatch(/new clip[^.]* isn't refused the id of a modifier or a key/);
    expect(rules).not.toMatch(/share their ids/);
  });

  it("lists every easing name", async () => {
    const rules = await text("guide:editing");
    for (const name of EASING_NAMES) expect(rules).toContain(`\`${name}\``);
  });

  it("names only what an agent can look up or do here", async () => {
    for (const { topic } of KINETIC_TOPICS)
      expect(await text(topic), topic).not.toMatch(/the (components|modifiers) reference|use undo/);
    expect(await text("operation:setProp")).toContain("component:<name>");
    expect(await text("operation:addModifier")).toContain("modifier:<name>");
  });

  it("says that techniques are provisional", () => {
    expect(learn.description).toMatch(/provisional/);
  });
});

/** For someone who has Kinetic but not its source (#463). What they say is drawn in mcp-look.test.ts. */
describe("the guides for a first project", () => {
  const body = async (topic: string) => {
    const pages = await all({ topic });
    expect(pages.length, topic).toBe(1);
    return pages.map((p) => p.body).join("");
  };
  const src = fileURLToPath(new URL("../../src/", import.meta.url));

  it.each(["components", "transform", "import", "fonts", "limits"])(
    "%s is in the list and named in learn's description",
    async (name) => {
      const topics = (await all({})).flatMap((p) => p.topics ?? []);
      expect(topics.map((t) => t.topic)).toContain(`guide:${name}`);
      expect(learn.description).toContain(`\`guide:${name}\``);
    },
  );

  it("components has every prop kind, unit, helper and field of time", async () => {
    const text = await body("guide:components");
    for (const kind of Object.keys(p)) expect(text).toContain(`p.${kind}`);
    for (const unit of UNIT_WORDS) expect(text).toContain(unit);
    for (const { call } of Object.values(DRAW_HELPER_WORDS)) expect(text).toContain(call);
    for (const field of Object.keys(DRAW_TIME_FIELDS)) expect(text).toContain(`| ${field} |`);
  });

  it("its example builds, with nothing to suggest", async () => {
    const text = await body("guide:components");
    const source = /```ts\n([\s\S]*?)```/.exec(text)?.[1] ?? "";
    expect(source.split("\n").length).toBeLessThan(70);
    // where the guide says: a file anywhere else isn't found
    put((/`(\S*<Name>\.ts)`/.exec(text)?.[1] ?? "").replace("<Name>", "Face"), source);
    const { code, problems } = await bundleComponents(project);
    expect(problems).toEqual([]);
    expect(code).toContain('"Face"');
  });

  it("the calls the guides show run as they are, the keys of a motion in one batch", async () => {
    const guides = await Promise.all(
      ["components", "fonts", "transform", "import"].map((name) => body(`guide:${name}`)),
    );
    const source = /```ts\n([\s\S]*?)```/.exec(guides[0] ?? "")?.[1] ?? "";
    const js = source.replace(/^import.*$/m, "").replace("export default", "return");
    const face = new Function("defineComponent", "p", js)(defineComponent, p);
    const ctx = createOperationContext(new Map([...BUILTIN_COMPONENTS, ["Face", face]]));
    const callsOf = (text = "", clip = "") =>
      [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) =>
        JSON.parse(
          (m[1] as string)
            .replace("<track id>", "main")
            .replace("<clip id>", clip)
            .replace("<asset id>", "asset"),
        ),
      );
    const run = (doc: ProjectDoc, calls: OperationCall[]) => {
      const r = applyBatch(doc, calls, ctx);
      if ("problem" in r) throw new Error(r.problem);
      return r.doc as unknown as Project;
    };
    const blank = JSON.parse(blankProjectText(1920, 1080));
    const asset = (type: string, path: string) => ({
      type: "addAsset",
      payload: { asset: { id: "asset", type, path } },
    });
    const [bringFont, ...write] = callsOf(guides[1]);
    expect(importTool.input.safeParse(bringFont).success).toBe(true);
    const text = run(blank, [asset("font", "assets/fonts/a.ttf"), ...write]);
    expect(text.tracks[0]?.clips[0]).toMatchObject({ props: { font: "asset" } });
    const [bring, ...place] = callsOf(guides[3]);
    expect(importTool.input.safeParse(bring).success).toBe(true);
    const picture = run(blank, [asset("image", "assets/images/a.png"), ...place]);
    expect(picture.tracks.at(-1)).toMatchObject({ id: "photo", clips: [{ component: "Image" }] });
    const first = run(blank, callsOf(guides[0]));
    const shown = first.tracks[0]?.clips[0];
    const { id, from, duration, props } = shown as VisualClip;
    // a key's frame is one of the video: the example's are in its clip, and wouldn't be if counted
    // from the clip's start
    expect(guides[0]).toContain("A key's `frame` is a frame of the video, not of the clip");
    const frames = (props.fear as { keyframes: { frame: number }[] }).keyframes.map((k) => k.frame);
    for (const frame of frames) {
      expect(frame).toBeGreaterThanOrEqual(from);
      expect(frame).toBeLessThan(from + duration);
      expect(from + frame).toBeGreaterThanOrEqual(from + duration);
    }
    const calls = callsOf(guides[2], id);
    expect(calls.map((c) => c.type)).toEqual(["setProp", "setProp", "setAnimated", "setKeyframe"]);
    const after = run(first as unknown as ProjectDoc, calls);
    // "a value that has keys already refuses the first two"
    for (const call of calls.slice(1, 3))
      expect(() => run(after as unknown as ProjectDoc, [call])).toThrow();
    expect(after.tracks[0]?.clips[0]).toMatchObject({
      transform: {
        scale: 0.5,
        x: {
          keyframes: [
            { frame: 100, value: -600, easing: "easeOutCubic" },
            { frame: 130, value: 0 },
          ],
        },
      },
    });
    // the same for a new clip, without ids
    const keys = /`("transform":.*?\]\}\})`/.exec(guides[2] ?? "")?.[1] ?? "";
    const clip = {
      component: "Face",
      from: 100,
      duration: 60,
      props: {},
      ...JSON.parse(`{${keys}}`),
    };
    const added = run(blank, [{ type: "addClip", payload: { track: "main", clip } }]);
    expect(added.tracks[0]?.clips[0]).toMatchObject(JSON.parse(`{${keys}}`));
  });

  it("every kind of prop it shows can be made as shown, and has keys where it says so", async () => {
    const text = await body("guide:components");
    const keyed = /put keys on an? ([^.]*)\./.exec(text)?.[1] ?? "";
    for (const [kind, { animatableByDefault }] of Object.entries(PROP_KIND_TRAITS))
      expect(keyed.includes(kind), kind).toBe(animatableByDefault);
    const made = (call: string) => new Function("p", `return ${call}`)(p);
    for (const call of ['p.asset({ kind: "image" })', "p.list(p.number())"]) {
      expect(text).toContain(`\`${call}\``);
      made(call);
    }
    const object = /`(p\.object\(.*?\))`/.exec(text)?.[1] ?? "";
    expect(made(object).default).toEqual({ label: "", value: 0 });
  });

  it("says who writes a file, and nothing of Kinetic controlling it", async () => {
    expect(await body("guide:components")).toMatch(/Kinetic neither gives nor limits that access/);
    expect(await body("guide:components")).toMatch(/Kinetic's tools don't write/);
    expect(await body("guide:fonts")).toContain("guide:import");
  });

  it("fonts names every starter font, and what it says of the templates is so", async () => {
    const text = await body("guide:fonts");
    expect(text).toContain(`Kinetic comes with ${STARTER_FONTS.map((f) => f.name).join(", ")}:`);
    expect(text).toContain("Example template has Inter Bold. A Blank project has none");
    const example = readFileSync(join(EXAMPLE_SOURCE, "project.json"), "utf8");
    expect(JSON.parse(example).assets).toContainEqual(
      expect.objectContaining({ type: "font", path: "assets/fonts/Inter-Bold.ttf" }),
    );
  });

  it("the loop's code meets its start, in steps that are all alike", async () => {
    const code = /```ts\n([\s\S]*?)```/.exec(await body("guide:limits"))?.[1] ?? "";
    const at = new Function("time", "props", `${code}\nreturn { turn, sway };`);
    const sway = (clipFrame: number) =>
      at({ clipFrame, clipDuration: 300 }, { sway: 50 }).sway as number;
    expect(sway(300)).toBeCloseTo(sway(0));
    expect(sway(299)).not.toBeCloseTo(sway(0));
    expect(sway(0) - sway(299)).toBeCloseTo(sway(1) - sway(0));
    expect(sway(25)).toBeCloseTo(50);
  });

  it("transform has every value with its default", async () => {
    const text = await body("guide:transform");
    const defaults = defaultTransform(1920, 1080);
    for (const key of TRANSFORM_KEYS)
      expect(text).toMatch(new RegExp(`\\| \`${key}\` \\| [^|]+ \\| ${defaults[key]} \\|`));
  });

  it("a component that takes a font sends to the guide for it, and no other does", async () => {
    expect(await body("component:Text")).toContain("guide:fonts");
    expect(await body("component:Caption")).toContain("guide:fonts");
    expect(await body("component:Rect")).not.toContain("guide:fonts");
  });

  it("a component that isn't built in sends to find and to the guide", async () => {
    expect(await call({ topic: "component:Ring" })).toMatchObject({
      code: "learn.unknownTopic",
      fix: expect.stringMatching(/find.*guide:components/),
    });
  });

  // When one of these fails, Kinetic can do more than guide:limits says: correct the guide too.
  describe("limits are still so:", () => {
    const track = (kind: string) => {
      const { options } = projectSchema.shape.tracks.element;
      const one = options.find((o) => o.shape.kind.value === kind);
      if (!one) throw new Error(kind);
      return one.shape;
    };
    const sources = (dir: string) =>
      readdirSync(join(src, dir), { recursive: true, encoding: "utf8" })
        .filter((f) => /\.tsx?$/.test(f))
        .map((f) => ({
          file: f.replaceAll("\\", "/"),
          text: readFileSync(join(src, dir, f), "utf8"),
        }));

    it("one volume for a whole clip", () => {
      const clip = track("audio").clips.element.shape;
      if (!("volume" in clip)) throw new Error("an audio clip has no volume");
      const { volume } = clip;
      expect(volume.safeParse(0.5).success).toBe(true);
      const keyframes = [{ id: "k", frame: 0, value: 1 }];
      expect(volume.safeParse({ keyframes }).success).toBe(false);
    });

    it("a component gets nothing of the sound", () => {
      expect([...Object.keys(DRAW_TIME_FIELDS), ...Object.keys(DRAW_HELPER_WORDS)].sort()).toEqual(
        "clipDuration clipFrame drawComponent ease font fps frame height image lerp progress random width".split(
          " ",
        ),
      );
      // a new tool: does it hear, or write files?
      expect(
        listTools()
          .map((t) => t.name)
          .sort(),
      ).toEqual([
        "check",
        "edit",
        "export",
        "find",
        // copies files that are there, and makes none
        "import",
        "learn",
        "list_settings",
        "look",
        "set_setting",
      ]);
    });

    it("no modifier that masks, blends or is a transition", () => {
      expect([...BUILTIN_MODIFIERS.keys()].sort()).toEqual(["Blur", "Shadow"]);
    });

    it("no WebGL of Kinetic's own, so a component makes its canvas (#496)", async () => {
      expect(sources(".").filter((s) => /getContext\(\s*"webgl/.test(s.text))).toEqual([]);
      expect(await body("guide:limits")).toMatch(/WebGL[\s\S]*experimental/);
      expect(await body("guide:components")).toMatch(/WebGL[^.]*`guide:limits`/);
    });

    it("a Blank project has no assets, so no font (#439)", () => {
      expect(JSON.parse(blankProjectText(1920, 1080)).assets).toEqual([]);
    });

    it("a group holds nothing together: an operation moves only the clips it names", () => {
      const doc = exampleProject();
      const r = applyBatch(
        doc,
        [
          { type: "setClipGroup", payload: { clips: ["title", "box"], group: "g" } },
          { type: "moveClip", payload: { clip: "box", from: 150 } },
        ],
        createOperationContext(BUILTIN_COMPONENTS),
      );
      if ("problem" in r) throw new Error(r.problem);
      const clips = (r.doc as unknown as Project).tracks.flatMap(
        (t): { id: string; from: number }[] => [...t.clips],
      );
      expect(clips.find((c) => c.id === "box")?.from).toBe(150);
      expect(clips.find((c) => c.id === "title")?.from).toBe(0);
    });

    it("sound is played in the Preview only, and put into a video by the export", () => {
      // the waveform's OfflineAudioContext only reads a file
      const player = "ui/preview/sound/output.ts";
      const plays = /\bAudioContext\b|\bAudioEncoder\b|addAudioTrack|new Audio\(|<audio\b/;
      const found = sources(".").filter((s) => plays.test(s.text));
      const encodes = ["host/encoder-check.ts", "host/encoder.ts"];
      expect(found.map((s) => s.file)).toEqual([...encodes, player]);
    });

    it("no component code in a draft: it holds operations, and none writes a file (#401)", () => {
      expect(publicOperationTypes().filter((type) => /component|code|file/i.test(type))).toEqual(
        [],
      );
    });

    it("no transition, mask, blend mode or parent: the members of a clip, a track and the project", () => {
      const names = (shape: object) => Object.keys(shape).sort().join(" ");
      expect(names(track("visual").clips.element.shape)).toBe(
        "component contentLength duration enabled from group id label modifiers name offset props seed transform",
      );
      expect(names(track("visual"))).toBe("clips hidden id kind locked muted name");
      expect(names(projectSchema.shape)).toBe(
        "assets checks markers schemaVersion settings tracks",
      );
    });

    it("no modifiers of a project's own", async () => {
      put(
        "components/A.ts",
        'import * as kinetic from "kinetic";\nexport default Object.keys(kinetic);\n',
      );
      const { code } = await bundleComponents(project);
      expect(code).not.toContain("defineModifier");
    });

    it("only the Code Editor puts another program's save of a component into History", () => {
      const users = sources("ui").filter((s) => s.text.includes("recordOutsideCode"));
      expect(users.map((s) => s.file).sort()).toEqual(["code-editor/editor.ts", "history.ts"]);
    });
  });
});

describe("pages", () => {
  it("get at least one whole sign of a text, whatever room there is", () => {
    for (const room of [-5000, -1, 0, 1, 2])
      for (const text of ["\u0001\u0002", "😀😀", "a😀", '""', "ab", "x"]) {
        const first = piece(text, room);
        expect(first, `${JSON.stringify(text)} in ${room}`).not.toBe("");
        expect(first).not.toMatch(/[\uD800-\uDBFF]$/);
        expect(text.startsWith(first)).toBe(true);
      }
    expect(piece("", -1)).toBe("");
  });

  const LONG = `${'😀é"\n'.repeat(9000)}end`;

  it("join to the whole text, and say how to go on", async () => {
    put("techniques/long/SKILL.md", SKILL);
    put("techniques/long/a.md", LONG);
    const pages = await all({ topic: "technique:long/a.md" });
    expect(pages.map((p) => p.body).join("")).toBe(LONG);
    expect(pages[0]?.more?.how).toMatch(/same `topic`/);
    // as long as a page can get, with nothing for JSON to write longer
    put("techniques/long/b.md", "x".repeat(30_000));
    expect((await all({ topic: "technique:long/b.md" })).length).toBe(5);
    // what belongs to the whole topic comes once
    put("techniques/long/SKILL.md", `${SKILL}${LONG}`);
    const main = await all({ topic: "technique:long" });
    expect(main.map((p) => p.files !== undefined)).toEqual(main.map((_, i) => i === 0));
  });

  it("refuse a cursor whose text has changed since, or that is none", async () => {
    put("techniques/long/SKILL.md", SKILL);
    put("techniques/long/a.md", LONG);
    const topic = "technique:long/a.md";
    const cursor = (await told({ topic })).more?.cursor;
    const beyond = cursor?.replace(/_\d+$/, "_99999999");
    expect(await call({ topic, cursor: beyond })).toMatchObject({ code: "learn.cursorGone" });
    put("techniques/long/a.md", `x${LONG}`);
    for (const c of [cursor, "cur_nope", "cur_0123456789abcdef_5"])
      expect(await call({ topic, cursor: c }), c).toMatchObject({ code: "learn.cursorGone" });
  });
});

it("gives a person the same text", async () => {
  const lesson = await lessonOf({ topic: "operation:moveClip" }, null);
  const { body } = await told({ topic: "operation:moveClip" });
  expect(lesson).toMatchObject({ body });
});

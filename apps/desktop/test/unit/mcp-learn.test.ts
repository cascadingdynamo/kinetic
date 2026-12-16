/** `learn`: how to do something in Kinetic, from its own registries and the project's techniques. */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS, EASING_NAMES } from "@kinetic/engine";
import { getOperation, isRefusal, publicOperationTypes } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_ANSWER } from "../../src/main/mcp/budgets.js";
import { piece } from "../../src/main/mcp/pages.js";
import type { ToolContext } from "../../src/main/mcp/tool.js";
import { learn, lessonOf } from "../../src/main/mcp/tools/learn.js";
import { KINETIC_TOPICS } from "../../src/main/mcp/topics.js";
import { MAX_FILES, MAX_TECHNIQUES } from "../../src/main/techniques.js";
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
const SEVERAL = { code: "project.needed", message: "Say which one.", field: "project" };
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
    const said = { ...SEVERAL, message: `Say which one.${'"'.repeat(5000)}` };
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

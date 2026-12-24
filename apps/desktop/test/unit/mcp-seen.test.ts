/** What an agent has seen, and which edits that lets through (the MCP spec's section 3). */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { applyBatchToText, createOperationContext } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeManyClips } from "../../../../evals/mcp/many-clips.js";
import { applyCalls } from "../../src/main/cli-apply.js";
import { MAX_UNSEEN } from "../../src/main/mcp/budgets.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import type { ToolContext } from "../../src/main/mcp/tool.js";
import { check } from "../../src/main/mcp/tools/check.js";
import { learn } from "../../src/main/mcp/tools/learn.js";
import { keepRevision, newReadId, revisionOf } from "../../src/main/revisions.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { type Call, McpAgent, nextCall } from "./helpers/mcp-agent.js";

let dir: string;
let a: McpAgent;
beforeEach(() => {
  dir = realTempDir("kinetic-seen-");
  a = new McpAgent(dir);
  write(doc());
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const write = (d: object) => writeFileSync(join(dir, "project.json"), JSON.stringify(d));
const clip = (id: string, from: number, o: object = {}) => ({
  id,
  name: id.toUpperCase(),
  component: "Text",
  from,
  duration: 30,
  props: { text: `${id} one`, size: 40 },
  ...o,
});
const keyed = (from: number) => ({
  keyframes: [
    { id: "k1", frame: from, value: 10 },
    { id: "k2", frame: from + 10, value: 20 },
  ],
});
const doc = (o: object = {}) => ({
  schemaVersion: 3,
  settings: { width: 1080, height: 1920, fps: 30, durationFrames: 300, background: "#101018" },
  assets: [{ id: "logo", type: "image", path: "assets/logo.png" }],
  tracks: [
    {
      id: "t1",
      name: "One",
      kind: "visual",
      clips: [clip("a", 0), clip("b", 60), clip("c", 120, { props: { size: keyed(120) } })],
    },
    { id: "t2", name: "Two", kind: "visual", clips: [clip("d", 0)] },
  ],
  ...o,
});

const set = (id: string, text: string): Call => ({
  type: "setProp",
  payload: { clip: id, path: ["props", "text"], value: text },
});
const key = (frame: number, value = 99): Call => ({
  type: "setKeyframe",
  payload: { clip: "c", path: ["props", "size"], frame, value },
});
const move = (id: string, from: number): Call => ({
  type: "moveClip",
  payload: { clip: id, from },
});
const pref = (value: unknown): Call => ({
  type: "setProjectPref",
  payload: { id: "test.seen.one", value },
});
const add = (id: string, from: number): Call => ({
  type: "addClip",
  payload: { track: "t2", clip: clip(id, from) },
});

// biome-ignore lint/suspicious/noExplicitAny: a document of any shape
const clipIn = (d: any, id: string) =>
  // biome-ignore lint/suspicious/noExplicitAny: a document of any shape
  d.tracks.flatMap((t: any) => t.clips).find((c: any) => c.id === id);
/** Another program changes the text of `id`. */
const userSets = (id: string, text: string) =>
  a.save((d) => {
    clipIn(d, id).props.text = text;
  });
const textOf = (id: string) => clipIn(a.json(), id).props.text;
const only = (item: string) => ({ item, response_format: "detailed" as const });

async function passes(readId: string | undefined, calls: Call | Call[]) {
  const r = await a.edit(readId, calls);
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true, written: true });
}
/** Refused with `code`, and passes once its own advice is followed, unchanged. */
async function refusedThenPasses(
  code: string | undefined,
  readId: string | undefined,
  calls: Call | Call[],
) {
  const refusal = await a.refused(readId, calls);
  if (code) expect(refusal.code, refusal.message).toBe(code);
  const next = await a.follow(refusal);
  await passes(next, calls);
  return refusal;
}
/** An id from a server before this one, made while nothing was unseen, whose revision is gone. */
async function goneId(): Promise<string> {
  const id = await a.find();
  rmSync(join(dir, ".kinetic", "revisions"), { recursive: true });
  a.save((d) => {
    d.settings.background = "#202028";
  });
  a.restart();
  return id;
}

describe("how reads add up", () => {
  it("finding something else doesn't hide the user's change", async () => {
    const first = await a.find(only("b"));
    userSets("b", "user");
    const second = await a.find({ ...only("a"), read_id: first });
    const refusal = await a.refused(second, set("b", "agent"));
    expect(refusal).toMatchObject({
      code: "conflict.changedSince",
      conflicts: [{ clip: "b", path: ["props", "text"], now: "user" }],
    });
    expect(nextCall(refusal)).toEqual({ ...only("b"), kind: "clip", read_id: second });
    await passes(await a.follow(refusal), set("b", "agent"));
    expect(textOf("b")).toBe("agent");
  });

  it("a value never shown that nobody changed is written", async () => {
    await passes(await a.find(only("a")), set("b", "agent"));
  });

  it("chained finds add up, also across requests; finds that aren't chained don't", async () => {
    const start = await a.find(only("a"));
    userSets("b", "user");
    userSets("d", "user");
    const b = await a.find({ ...only("b"), read_id: start });
    const both = await a.find({ ...only("d"), read_id: b });
    const other = await a.find({ ...only("d"), read_id: start });
    for (const id of [b, other])
      expect(await a.refused(id, [set("b", "x"), set("d", "x")])).toMatchObject({
        code: "conflict.changedSince",
      });
    expect((await a.edit(both, set("b", "x"), { request: "r1" })).ok).toBe(true);
    expect((await a.edit(both, set("d", "x"), { request: "r2" })).ok).toBe(true);
    await passes(other, set("d", "y"));
  });

  it("finds made after an older id don't count for it", async () => {
    const old = await a.find(only("a"));
    userSets("b", "user");
    const now = await a.find({ ...only("b"), read_id: old });
    expect((await a.refused(old, set("b", "x"))).code).toBe("conflict.changedSince");
    await passes(now, set("b", "x"));
  });

  it.each([true, false])(
    "two subagents: one's read isn't the other's (chained: %s)",
    async (chained) => {
      const x = await a.find(only("b"));
      userSets("b", "user");
      await a.find(only("b")); // another subagent
      const again = await a.find(chained ? { ...only("a"), read_id: x } : only("a"));
      await refusedThenPasses("conflict.changedSince", again, set("b", "agent"));
    },
  );

  it("an edit sent with a page doesn't count the next page", async () => {
    writeManyClips(dir);
    const start = await a.find({ kind: "track" });
    userSets("titles-199", "user");
    const one = await a.page({ track: "titles", response_format: "detailed", read_id: start });
    const [two, edit] = await Promise.all([
      a.pages({ cursor: one.answer.more?.cursor as string }),
      a.edit(one.answer.read_id, set("titles-199", "agent")),
    ]);
    expect(edit).toMatchObject({ ok: false, refusal: { code: "conflict.changedSince" } });
    await passes(two.at(-1)?.answer.read_id, set("titles-199", "agent"));
  });

  it("a cursor given twice gives one id, which clears only what its pages showed", async () => {
    writeManyClips(dir);
    const start = await a.find({ kind: "track" });
    userSets("titles-199", "user");
    const one = await a.page({ track: "titles", response_format: "detailed", read_id: start });
    const cursor = one.answer.more?.cursor as string;
    const [x, y] = [await a.page({ cursor }), await a.page({ cursor })];
    expect(y.answer).toEqual(x.answer);
    // one subagent goes on to the end and edits: the id both have stands for no more than before
    const last = (await a.pages({ cursor })).at(-1)?.answer.read_id;
    userSets("titles-198", "user");
    await a.find({ ...only("titles-198"), read_id: x.answer.read_id });
    await passes(last, set("titles-199", "agent"));
    userSets("titles-199", "user again");
    for (const id of ["titles-198", "titles-199"])
      expect((await a.refused(y.answer.read_id, set(id, "x"))).code).toBe("conflict.changedSince");
  });

  it("a change between pages is still unseen", async () => {
    writeManyClips(dir);
    const one = await a.page({ track: "titles", response_format: "detailed" });
    userSets("titles-199", "user");
    const all = await a.pages({ cursor: one.answer.more?.cursor as string });
    expect((await a.refused(all.at(-1)?.answer.read_id, set("titles-199", "agent"))).code).toBe(
      "conflict.changedSince",
    );
  });

  it("concise clears the timing and not a changed prop", async () => {
    const start = await a.find();
    a.save((d) => {
      clipIn(d, "b").from = 65;
      clipIn(d, "b").props.text = "user";
    });
    const id = await a
      .find({ query: "b one", read_id: start })
      .then(() => a.find({ item: "b", read_id: start }));
    expect((await a.refused(id, set("b", "x"))).conflicts).toEqual([
      { clip: "b", path: ["props", "text"], now: "user" },
    ]);
    await passes(id, move("b", 70));
  });

  it("a value cut short isn't cleared; paged whole it is, with its last part", async () => {
    const start = await a.find();
    userSets("b", "long ".repeat(20_000));
    const all = await a.pages({ ...only("b"), read_id: start });
    expect(all.length).toBeGreaterThan(2);
    for (const p of all.slice(0, -1))
      expect((await a.refused(p.answer.read_id, set("b", "x"))).code).toBe("conflict.changedSince");
    await passes(all.at(-1)?.answer.read_id, set("b", "x"));
  });

  it("a dry run and a refusal clear nothing", async () => {
    const id = await a.find();
    userSets("b", "user");
    for (let i = 0; i < 2; i++) {
      expect((await a.refused(id, set("b", "x"))).code).toBe("conflict.changedSince");
      expect(await a.edit(id, set("b", "x"), { dryRun: true })).toMatchObject({
        refusal: { code: "conflict.changedSince" },
      });
    }
    expect(await a.edit(id, set("a", "x"), { dryRun: true })).toMatchObject({ wouldWrite: true });
    expect((await a.refused(id, set("b", "x"))).code).toBe("conflict.changedSince");
  });

  it("this server's own edits are known to every chain, another process's aren't", async () => {
    const [x, y] = [await a.find(only("a")), await a.find(only("d"))];
    expect((await a.edit(x, set("b", "one"), { request: "r1" })).ok).toBe(true);
    expect((await a.edit(y, set("b", "two"), { request: "r2" })).ok).toBe(true);
    await applyCalls(dir, [set("b", "theirs")], createOperationContext(), {}, undefined, {
      agent: "Test",
    });
    await refusedThenPasses("conflict.changedSince", x, set("b", "three"));
  });

  it("a value changed and put back is unseen, and so is what Undo took back", async () => {
    const id = await a.find();
    const before = a.text();
    userSets("b", "user");
    await a.find(only("a"));
    writeFileSync(join(dir, "project.json"), before);
    expect((await a.refused(id, set("b", "x"))).code).toBe("conflict.changedSince");
    const next = await a.find();
    await passes(next, set("d", "agent"));
    writeFileSync(join(dir, "project.json"), before);
    await refusedThenPasses("conflict.changedSince", next, set("d", "again"));
  });
});

describe("a save between the check and the write", () => {
  /** An `io` in which another program saves as soon as the write has its lock. */
  const meanwhile = (change: () => void) => {
    let done = false;
    return {
      mkdir: async (...args: Parameters<typeof import("node:fs/promises").mkdir>) => {
        const fs = await import("node:fs/promises");
        const r = await fs.mkdir(...args);
        if (!done && String(args[0]).includes("write.lock")) {
          done = true;
          change();
        }
        return r;
      },
    } as never;
  };

  it("is compared again under the lock", async () => {
    const id = await a.find();
    const b = meanwhile(() => userSets("b", "user"));
    expect(await a.edit(id, set("b", "x"), {}, b)).toMatchObject({
      refusal: { code: "conflict.changedSince", conflicts: [{ clip: "b", now: "user" }] },
    });
    // another value: it passes, and the save is still unseen afterwards
    const d = meanwhile(() => userSets("d", "user"));
    expect((await a.edit(id, set("a", "x"), {}, d)).ok).toBe(true);
    expect(textOf("d")).toBe("user");
    expect((await a.refused(id, set("d", "x"))).code).toBe("conflict.changedSince");
  });

  it("leaves what was unseen before it unseen", async () => {
    const id = await a.find();
    userSets("b", "user");
    const d = meanwhile(() => userSets("d", "user"));
    expect(await a.edit(id, set("b", "x"), {}, d)).toMatchObject({
      refusal: { code: "conflict.changedSince" },
    });
    expect(textOf("b")).toBe("user");
  });
});

describe("what is this server's own write", () => {
  it("isn't the same change made by the user between the check and the write", async () => {
    const id = await a.find();
    const by: Call = { type: "moveClips", payload: { clips: ["b"], by: 10 } };
    let asked = 0;
    const allowed = async () => {
      if (asked++ === 0) {
        const done = applyBatchToText(a.text(), [by], createOperationContext());
        if ("problem" in done) throw new Error("not applied");
        writeFileSync(join(dir, "project.json"), done.text);
      }
      return null;
    };
    expect(await a.edit(id, by, { allowed })).toMatchObject({
      refusal: { code: "conflict.changedSince" },
    });
    expect(clipIn(a.json(), "b").from).toBe(70);
  });

  it("isn't any other change found while it waits to land", async () => {
    const id = await a.find();
    let landing = 0;
    const rename = async (from: string, to: string) => {
      if (basename(to) !== "project.json")
        return (await import("node:fs/promises")).rename(from, to);
      landing++;
      userSets("d", "user");
      await a.find(only("a"));
      throw Object.assign(new Error("no"), { code: "EIO" });
    };
    expect((await a.edit(id, set("b", "x"), {}, { rename } as never)).ok).toBe(false);
    expect(landing).toBeGreaterThan(0);
    expect((await a.refused(id, set("d", "x"))).code).toBe("conflict.changedSince");
  });

  it("is never taken back by a find that read the project before it", async () => {
    const id = await a.find();
    let loads = 0;
    const read = await a.seen.of(dir).snapshot(id, async () => {
      const bytes = Buffer.from(a.text());
      if (loads++ === 0) await passes(id, set("b", "agent"));
      return { bytes };
    });
    if ("code" in read) throw new Error(read.code);
    expect(loads).toBe(2);
    expect(read.loaded.bytes.toString()).toContain("agent");
    await passes(id, set("b", "again"));
  });
});

describe("the user makes the same move while the agent's write is under way", () => {
  const byTen: Call = { type: "moveClips", payload: { clips: ["b"], by: 10 } };
  /** The user's own move, which another find, after `id`, reads before the write lands. */
  const sameMove = async (id: string) => {
    const done = applyBatchToText(a.text(), [byTen], createOperationContext());
    if (!("text" in done)) throw new Error("refused");
    writeFileSync(join(dir, "project.json"), done.text);
    return a.find({ kind: "track", read_id: id });
  };
  const from = () => clipIn(a.json(), "b").from;

  it("a write that is tried again doesn't move it twice", async () => {
    const id = await a.find();
    let writes = 0;
    const writeFile = async (file: string, data: Uint8Array) => {
      await (await import("node:fs/promises")).writeFile(file, data);
      if (basename(file).startsWith("project.json") && writes++ === 0) await sameMove(id);
    };
    const r = await a.edit(id, byTen, {}, { writeFile } as never);
    expect(r).toMatchObject({ ok: false, refusal: { code: "read.expired" } });
    expect([writes, from()]).toEqual([1, 70]);
    if (!r.ok) await passes(await a.follow(r.refusal), byTen);
    expect(from()).toBe(80);
  });

  it("nor does the next edit after a write that threw", async () => {
    const id = await a.find();
    const before = { bytes: Buffer.from(a.text()), doc: a.json() };
    const thrown = a.seen.of(dir).edit(id, [byTen], createOperationContext(), async (seen) => {
      seen.unseen(before);
      const done = applyBatchToText(a.text(), [byTen], createOperationContext());
      if (!("text" in done)) throw new Error("refused");
      seen.writing({ bytes: before.bytes, next: Buffer.from(done.text) });
      await sameMove(id);
      throw new Error("boom");
    });
    await expect(thrown).rejects.toThrow("boom");
    await refusedThenPasses("read.expired", id, byTen);
    expect(from()).toBe(80);
  });

  it("nor does the next edit after a write that failed", async () => {
    const id = await a.find();
    let other = "";
    const rename = async (file: string, to: string) => {
      if (basename(to) !== "project.json")
        return (await import("node:fs/promises")).rename(file, to);
      other = await sameMove(id);
      throw Object.assign(new Error("no"), { code: "EIO" });
    };
    expect((await a.edit(id, byTen, {}, { rename } as never)).ok).toBe(false);
    // the find that read it wasn't told of it either
    expect((await a.refused(other, byTen)).code).toBe("read.expired");
    await refusedThenPasses("read.expired", id, byTen);
    expect(from()).toBe(80);
  });
});

describe("a broken project.json that is repaired (#449)", () => {
  const broken = [
    ["isn't JSON", "{"],
    ["has no track list", JSON.stringify({ ...doc(), tracks: null })],
    [
      "has a track without clips",
      JSON.stringify({ ...doc(), tracks: [{ id: "t1", clips: null }] }),
    ],
  ] as const;
  const repaired = doc();
  clipIn(repaired, "b").props.text = "user";

  it.each(broken)("a first find that %s showed nothing", async (_, text) => {
    writeFileSync(join(dir, "project.json"), text);
    expect(await a.ask()).toMatchObject({ code: "project.unreadable" });
    write(repaired);
    const id = await a.find({ kind: "track" });
    const refusal = await refusedThenPasses("read.refresh", id, set("b", "agent"));
    expect(nextCall(refusal)).toMatchObject({ ...only("b"), kind: "clip" });
    // something new replaces nothing
    await passes(id, add("new", 200));
  });

  it.each(broken)("one read earlier doesn't pass over a file that %s", async (_, text) => {
    const id = await a.find();
    writeFileSync(join(dir, "project.json"), text);
    expect(await a.ask({ read_id: id })).toMatchObject({ code: "project.unreadable" });
    write(repaired);
    await refusedThenPasses(undefined, id, set("b", "agent"));
  });
});

describe("an id or a cursor from an older session, in a call that is refused", () => {
  const cursor = `cur_${"0123456789abcdef".repeat(2)}`;
  it.each([
    ["a cursor", () => ({ cursor }), "find.cursorGone"],
    ["a cursor with its id", (read_id: string) => ({ cursor, read_id }), "find.cursorGone"],
    [
      "a bad range",
      (read_id: string) => ({ from_frame: 5, to_frame: 1, read_id }),
      "find.badRange",
    ],
    [
      "a filter that is for clips",
      (read_id: string) => ({ kind: "track" as const, track: "t1", read_id }),
      "find.clipsOnly",
    ],
    ["an item that isn't there", (read_id: string) => ({ item: "zz", read_id }), "item.notFound"],
  ])("is heard: %s", async (_, input, code) => {
    for (const kept of [true, false]) {
      const id = kept ? await a.find() : await goneId();
      userSets("b", `user ${kept}`);
      a.restart();
      expect(await a.ask(input(id))).toMatchObject({ code });
      await refusedThenPasses(undefined, await a.find({ kind: "track" }), set("b", "agent"));
    }
  });

  it("is heard while project.json can't be read", async () => {
    for (const kept of [true, false]) {
      const id = kept ? await a.find() : await goneId();
      a.restart();
      const good = a.json();
      writeFileSync(join(dir, "project.json"), "{");
      expect(await a.ask({ read_id: id })).toMatchObject({ code: "project.unreadable" });
      write(good);
      userSets("b", "user");
      await refusedThenPasses("read.refresh", await a.find({ kind: "track" }), set("b", "agent"));
    }
  });

  it("says nothing of the other projects when the call names its own", () => {
    const seen = new SeenProjects(true);
    const read_id = `rd_${"1".repeat(16)}_${"a".repeat(16)}`;
    seen.hear({ read_id, project: "/p" }, ["/p", "/q"]);
    expect([seen.of("/p").doubted, seen.of("/q").doubted]).toEqual([true, false]);
    seen.hear({ read_id, project: "elsewhere" }, ["/p", "/q"]);
    expect(seen.of("/q").doubted).toBe(true);
  });

  it("hears the id a look compares with too", () => {
    const seen = new SeenProjects();
    seen.hear({ before: `rd_${"1".repeat(16)}_${"a".repeat(16)}` }, ["/p"]);
    expect(seen.of("/p").doubted).toBe(true);
  });

  it("the cursor's refusal says to give the read_id", async () => {
    expect(await a.ask({ cursor })).toMatchObject({ fix: expect.stringContaining("`read_id`") });
  });

  it("this server's own forgotten cursor says nothing of an older session", async () => {
    writeManyClips(dir);
    const { answer } = await a.page({ kind: "clip" });
    const gone = answer.more?.cursor.replace(/.$/, (c) => (c === "0" ? "1" : "0"));
    expect(await a.ask({ cursor: gone })).toMatchObject({ code: "find.cursorGone" });
    await passes(await a.find({ kind: "track" }), set("titles-3", "x"));
  });
});

describe("learn and check", () => {
  const context = (input: object) =>
    ({
      project: async () => dir,
      reads: a.seen.hear(input, [dir]),
      signal: new AbortController().signal,
      renderer: async () => ({ inspect: async () => ({ problems: [], components: {} }) }),
    }) as unknown as ToolContext;

  it("show nothing of the project: what is unseen stays so", async () => {
    const id = await a.find();
    userSets("b", "user");
    expect(await learn.run({ topic: "operation:setProp" }, context({}))).toHaveProperty("body");
    expect(await check.run({}, context({}))).toMatchObject({ ok: true });
    await refusedThenPasses("conflict.changedSince", id, set("b", "agent"));
  });

  it("learn's own cursor says nothing of an older session", async () => {
    const folder = join(dir, "techniques", "long");
    mkdirSync(folder, { recursive: true });
    const skill = "---\nname: Long\ndescription: Much text.\n---\n";
    writeFileSync(join(folder, "SKILL.md"), skill + "a line\n".repeat(3000));
    const topic = "technique:long";
    const first = await learn.run({ topic }, context({ topic }));
    const { more } = first as { more?: { cursor: string } };
    expect(more?.cursor).toEqual(expect.any(String));
    const next = { topic, cursor: more?.cursor as string };
    expect(await learn.run(next, context(next))).toHaveProperty("body");
    expect(a.seen.of(dir).doubted).toBe(false);
  });
});

describe("after a restart", () => {
  it("a kept id starts again from the state it names", async () => {
    const id = await a.find(only("b"));
    userSets("b", "user");
    a.restart();
    const next = await a.find({ ...only("a"), read_id: id });
    await refusedThenPasses("read.refresh", next, set("b", "agent"));
    await passes(next, set("d", "agent"));
  });

  it("an id made while the change was unseen names the state before it", async () => {
    const id = await a.find(only("b"));
    userSets("b", "user");
    const later = await a.find({ ...only("a"), read_id: id });
    a.restart();
    const next = await a.find({ ...only("a"), read_id: later });
    await refusedThenPasses("read.refresh", next, set("b", "agent"));
  });

  it("the server's own edits are unseen too, until shown", async () => {
    const id = await a.find();
    await passes(id, set("b", "agent"));
    a.restart();
    const next = await a.find({ ...only("a"), read_id: id });
    await refusedThenPasses("read.refresh", next, set("b", "again"));
  });

  it("an id names the newest state with nothing unseen, its own edits in it", async () => {
    const id = await a.find();
    await passes(id, set("b", "agent"));
    const newest = revisionOf(Buffer.from(a.text()));
    userSets("d", "user");
    const later = await a.find({ ...only("a"), read_id: id });
    expect(later.slice(3, 19)).toBe(newest);
    a.restart();
    const next = await a.find({ ...only("a"), read_id: later });
    await passes(next, move("b", 62));
    // nothing tells which kept state came first: what differs in any costs a look
    await refusedThenPasses("read.refresh", next, set("b", "again"));
    await refusedThenPasses("read.refresh", next, set("d", "x"));
  });

  it("moves found in several kept states are not followed: their frames don't add up", async () => {
    const id = await a.find();
    await passes(id, move("c", 130));
    a.save((d) => {
      const c = clipIn(d, "c");
      c.from += 10;
      for (const k of c.props.size.keyframes) k.frame += 10;
    });
    a.restart();
    const next = await a.find({ ...only("a"), read_id: id });
    await refusedThenPasses("read.refresh", next, key(145));
  });

  it("with the id left out and none ever seen, the edit passes (a known gap)", async () => {
    await a.find(only("b"));
    userSets("b", "user");
    a.restart();
    await passes(await a.find(only("a")), set("b", "agent"));
  });

  it("an edit with an id from before is refused with the find to call", async () => {
    const id = await a.find();
    a.restart();
    const refusal = await refusedThenPasses("read.expired", id, set("b", "agent"));
    expect(nextCall(refusal)).toEqual({ ...only("b"), kind: "clip", read_id: id });
  });

  describe("says so (#470)", () => {
    const noteOf = async (input: Parameters<McpAgent["page"]>[0]) =>
      (await a.page(input)).answer.note;

    it("find does, beside the new read_id, when there is something it hasn't shown", async () => {
      mkdirSync(join(dir, "assets"));
      writeFileSync(join(dir, "assets", "logo.png"), "logo");
      const id = await a.find();
      a.restart();
      expect(await noteOf({ ...only("a"), read_id: id })).toBe(
        "Kinetic can't compare component code or asset files with that read_id.",
      );
      await passes(await a.find({ ...only("a"), read_id: id }), [set("a", "x"), set("b", "x")]);
      a.restart();
      const { answer } = await a.page({ ...only("d"), read_id: id });
      expect(answer.note).toMatch(/earlier run.*2 values.*changed_by_others/);
      // once: the new id is this server's own
      expect(await noteOf({ ...only("d"), read_id: answer.read_id })).toBeUndefined();
      // and not where it is being done
      expect(await noteOf({ changed_by_others: true, read_id: id })).toBe(
        "Kinetic can't compare component code or asset files with that read_id.",
      );
    });

    it.each<[string, Call[], string]>([
      ["a moved clip", [move("b", 70)], "1 value"],
      ["a moved clip with keys", [move("c", 130)], "1 value"],
      ["a moved clip with a new text", [move("b", 70), set("b", "x")], "2 values"],
      ["an added clip", [add("e", 60)], "1 value"],
      ["a removed clip", [{ type: "removeClip", payload: { clip: "b" } }], "1 value"],
      [
        "a clip on another track",
        [{ type: "moveClip", payload: { clip: "b", track: "t2" } }],
        "1 value",
      ],
    ])("counts %s as what was changed (#507)", async (_, calls, count) => {
      const id = await a.find();
      await passes(id, calls);
      a.restart();
      expect(await noteOf({ ...only("a"), read_id: id })).toContain(`and ${count} changed`);
    });

    it("find does for an id whose state is gone", async () => {
      expect(await noteOf({ ...only("a"), read_id: await goneId() })).toMatch(
        /earlier run.*nothing counts as seen/,
      );
      // no server gave this one
      expect(await noteOf({ ...only("a"), read_id: "nonsense" })).toBe(
        "Kinetic can't compare component code or asset files with that read_id.",
      );
    });

    it("a new session reads nothing of it, also beside an older one", async () => {
      const id = await a.find();
      await passes(id, set("b", "agent"));
      a.restart();
      expect(await noteOf({})).toBeUndefined();
      await a.page({ ...only("a"), read_id: id });
      expect(await noteOf({})).toBeUndefined();
    });

    it("the refusal tells never shown from changed since, and who wrote it", async () => {
      const id = await a.find();
      await passes(id, [set("b", "agent"), set("d", "agent")]);
      a.restart();
      const next = await a.find({ ...only("a"), read_id: id });
      const both = [set("b", "x"), set("d", "x")];
      const own = await a.refused(next, both);
      expect(own.code).toBe("read.refresh");
      expect(own.message).toMatch(/^2 values you write were never shown to you/);
      expect(own.message).not.toMatch(/changed/);
      expect(own.message).toMatch(/"Test" wrote them last\.$/);
      // what was saved on top of it has no note, so nobody is named
      userSets("d", "user");
      const mixed = await a.refused(next, both);
      expect(mixed.code).toBe("read.refresh");
      expect(mixed.message).toMatch(/^2 values you write changed or, .* never shown to you/);
      const since = await a.refused(next, set("d", "x"));
      expect(since.code).toBe("conflict.changedSince");
      expect(since.message).toMatch(/changed since your read/);
      const one = await a.refused(next, set("b", "x"));
      expect(one.message).toMatch(/^"props\.text" of clip "b" was never shown to you/);
      expect(one.message).not.toContain("wrote");
    });

    it("the refusal of an id from before names the restart", async () => {
      const id = await a.find();
      a.restart();
      expect((await a.refused(id, set("b", "x"))).message).toMatch(/restart/);
    });
  });
});

describe("an expired id", () => {
  it.each([true, false])("has seen nothing (the value changed: %s)", async (changed) => {
    const id = await goneId();
    if (changed) userSets("b", "user");
    const next = await a.find({ ...only("a"), read_id: id });
    const refusal = await refusedThenPasses("read.refresh", next, set("b", "agent"));
    expect(refusal.conflicts).toEqual([
      { clip: "b", path: ["props", "text"], now: changed ? "user" : "b one" },
    ]);
    expect(refusal.message).toMatch(/was never shown to you/);
  });

  it.each(["nonsense", "rd_x", `rd_${"1".repeat(16)}_${"a".repeat(16)}`, "x".repeat(50_000)])(
    "so has one that can't be read",
    async (id) => {
      const refusal = await a.refused(id, set("b", "x"));
      expect(refusal.code).toBe("read.expired");
      expect((refusal.fix ?? "").length).toBeLessThan(700);
      await passes(await a.follow(refusal), set("b", "x"));
      const next = await a.find({ ...only("a"), read_id: id });
      await refusedThenPasses("read.refresh", next, set("d", "x"));
    },
  );

  it.each(["an edit", "a find"])("leaving it out afterwards doesn't help (%s)", async (by) => {
    const id = await goneId();
    if (by === "an edit") await a.refused(id, set("b", "x"));
    else await a.find({ ...only("a"), read_id: id });
    const next = await a.find(only("a"));
    await refusedThenPasses("read.refresh", next, set("b", "x"));
  });

  it("is one with a kept revision that can't be read beside it", async () => {
    const id = await a.find();
    rmSync(join(dir, ".kinetic", "revisions", `${"a".repeat(16)}.json`), { force: true });
    mkdirSync(join(dir, ".kinetic", "revisions", `${"a".repeat(16)}.json`));
    a.restart();
    const next = await a.find({ ...only("a"), read_id: id });
    await refusedThenPasses("read.refresh", next, set("b", "x"));
  });

  it("nor does an id found before it without one", async () => {
    const id = await goneId();
    const before = await a.find(only("a"));
    await a.refused(id, set("b", "x"));
    expect((await a.refused(before, set("b", "x"))).code).toBe("read.refresh");
    await passes(before, set("a", "x"));
    await refusedThenPasses("read.refresh", before, set("b", "x"));
  });

  it.each(["before", "after"])(
    "a kept one does the same, also for what nobody changed (%s)",
    async (when) => {
      const id = await a.find();
      userSets("b", "user");
      a.restart();
      const early = await a.find(only("a"));
      await a.refused(id, set("b", "x"));
      const next = when === "before" ? early : await a.find(only("a"));
      await refusedThenPasses("read.refresh", next, set("d", "x"));
      await refusedThenPasses("read.refresh", next, set("b", "x"));
    },
  );

  it("holds through a second restart", async () => {
    const id = await goneId();
    const next = await a.find({ ...only("a"), read_id: id });
    a.restart();
    const last = await a.find({ ...only("a"), read_id: next });
    await refusedThenPasses("read.refresh", last, set("b", "x"));
  });

  it("holds through one for a chain started without an id too", async () => {
    const id = await goneId();
    await a.find(only("a")); // keeps the revision
    await a.refused(id, set("b", "x"));
    const next = await a.find(only("a"));
    a.restart();
    const last = await a.find({ ...only("a"), read_id: next });
    await refusedThenPasses("read.refresh", last, set("b", "x"));
  });

  it("names a state again once everything was shown", async () => {
    const id = await goneId();
    const part = await a.find({ response_format: "detailed", read_id: id });
    const all = await a.find({ changed_by_others: true, read_id: part });
    a.restart();
    const next = await a.find({ ...only("a"), read_id: all });
    await passes(next, set("b", "x"));
  });

  it("something new passes; a new key on what wasn't shown doesn't", async () => {
    const next = await a.find({ ...only("a"), read_id: await goneId() });
    await passes(next, add("new", 200));
    await passes(next, set("new", "mine"));
    await passes(next, {
      type: "addTrack",
      payload: { track: { id: "t9", name: "N", kind: "visual", clips: [] } },
    });
    await passes(next, {
      type: "addAsset",
      payload: { asset: { id: "n", type: "image", path: "n.png" } },
    });
    await refusedThenPasses("read.refresh", next, key(125));
    const modifier = { id: "m", type: "Shadow", props: {} };
    expect(
      (await a.refused(next, { type: "addModifier", payload: { clip: "b", modifier } })).code,
    ).toBe("read.refresh");
  });

  it("one that touches many clips is refused until all of them were shown", async () => {
    const calls = [set("b", "x"), key(125), set("d", "x")];
    const next = await a.find({ ...only("b"), read_id: await goneId() });
    const two = await a.find({ ...only("c"), read_id: next });
    expect((await a.refused(two, calls)).conflicts?.every((c) => c.clip === "d")).toBe(true);
    await refusedThenPasses("read.refresh", two, calls);
  });

  it("the forgotten id of a find without one stays in doubt", async () => {
    const id = await goneId();
    const before = await a.find(only("a"));
    await a.refused(id, set("b", "x"));
    const { chains } = a.seen.of(dir) as unknown as { chains: Map<string, unknown> };
    chains.delete(before); // as for room
    const next = await a.find({ ...only("a"), read_id: before });
    expect((await a.refused(next, set("b", "x"))).code).toBe("read.refresh");
  });

  it("and so when it was used again before the doubt came", async () => {
    const id = await goneId();
    const before = await a.find(only("a"));
    const { chains } = a.seen.of(dir) as unknown as { chains: Map<string, unknown> };
    chains.delete(before);
    const next = await a.find({ ...only("a"), read_id: before });
    await a.refused(id, set("b", "x"));
    await refusedThenPasses("read.refresh", next, set("b", "x"));
  });
});

describe("a find without an id", () => {
  it("knows nothing of any change since this server's first look", async () => {
    await a.find();
    userSets("b", "user");
    await a.find({ kind: "track" });
    userSets("d", "user");
    const next = await a.find({ kind: "track" });
    await refusedThenPasses("conflict.changedSince", next, [set("b", "x"), set("d", "x")]);
  });
});

describe("a new session", () => {
  it("isn't slowed down, also not by an empty id", async () => {
    for (const read_id of [undefined, ""]) {
      const id = await a.find(read_id === undefined ? only("a") : { ...only("a"), read_id });
      await passes(id, [set("b", String(read_id)), move("d", 100 + String(read_id).length)]);
    }
  });

  it("an edit with no id is told what to call, and nothing counts as expired", async () => {
    const refusal = await a.refused(undefined, set("b", "x"));
    expect(refusal).toMatchObject({ code: "arguments.missing", field: "read_id" });
    expect(nextCall(refusal)).toEqual({ ...only("b"), kind: "clip" });
    await a.refused("", set("b", "x"));
    await passes(await a.find(only("a")), set("b", "x"));
  });

  it("another project's id is refused, names it and leaves both alone", async () => {
    const other = mkdtempSync(join(tmpdir(), "kinetic-other-"));
    try {
      writeFileSync(join(other, "project.json"), a.text());
      const b = new McpAgent(other);
      b.seen = a.seen;
      const theirs = await b.find(only("a"));
      const refusal = await a.refused(theirs, set("b", "x"));
      expect(refusal).toMatchObject({ code: "read.otherProject", field: "read_id" });
      expect(refusal.message).toContain("kinetic-other-");
      expect(await a.ask({ read_id: theirs })).toMatchObject({ code: "read.otherProject" });
      await passes(await a.find(only("a")), set("b", "x"));
      // and an expired id of one doesn't count for the other
      await a.refused("nonsense", set("b", "y"));
      const id = await b.find(only("a"));
      expect((await b.edit(id, set("b", "x"))).ok).toBe(true);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  it("names its project in the next call when the server has several", async () => {
    a.seen = new (a.seen.constructor as typeof import("../../src/main/mcp/seen.js").SeenProjects)(
      true,
    );
    expect(nextCall(await a.refused(undefined, set("b", "x")))).toMatchObject({ project: dir });
  });
});

describe("one check", () => {
  it("an edit never reads or writes a request ledger", async () => {
    const id = await a.find();
    for (const request of ["r1", "r1"])
      expect((await a.edit(id, set("b", Math.random().toString()), { request })).ok).toBe(true);
    userSets("b", "user");
    const r = await a.edit(id, set("b", "x"), { request: "r1" });
    expect(r).toMatchObject({ refusal: { code: "conflict.changedSince" } });
    expect(readdirSync(join(dir, ".kinetic"))).not.toContain("requests");
  });

  it("a command line read id is none of this server's", async () => {
    const bytes = Buffer.from(a.text());
    await keepRevision(dir, bytes);
    expect((await a.refused(newReadId(revisionOf(bytes)), set("b", "x"))).code).toBe(
      "read.expired",
    );
  });

  it("the edit keeps its request and label for History", async () => {
    const id = await a.find();
    await a.edit(id, set("b", "x"), { request: "r7", label: "Say x" });
    const [note] = JSON.parse(
      (await import("node:fs")).readFileSync(join(dir, ".kinetic", "agent-write.json"), "utf8"),
    );
    expect(note).toMatchObject({ by: "agent:Test", label: "Say x", request: "r7" });
  });
});

describe("values that aren't simple", () => {
  const order = (d: { tracks: { clips: unknown[] }[] }) => d.tracks[0]?.clips.reverse();

  it("an order is cleared by a find that lists the whole track and by nothing less", async () => {
    const start = await a.find();
    a.save((d) => d.tracks.reverse());
    const calls: Call = { type: "reorderTracks", payload: { order: ["t1", "t2"] } };
    for (const input of [only("t1"), { kind: "clip" as const }])
      expect(
        (await a.refused(await a.find({ ...input, read_id: start }), calls)).conflicts,
      ).toEqual([{ path: ["tracks", "#order"] }]);
    await passes(await a.find({ kind: "track", read_id: start }), calls);
    await refusedThenPasses("conflict.changedSince", start, {
      type: "reorderTracks",
      payload: { order: ["t2", "t1"] },
    });
  });

  it("a track's order, also by chained pages that together list it", async () => {
    writeManyClips(dir);
    const start = await a.find({ kind: "track" });
    a.save(order);
    const { changed } = (await a.seen.of(dir).snapshot(start, async () => ({
      bytes: Buffer.from(a.text()),
    }))) as unknown as { changed: unknown };
    expect(changed).toBeUndefined();
    const left = async (id: string | undefined) => {
      const r = await a.seen.of(dir).snapshot(id, async () => ({ bytes: Buffer.from(a.text()) }));
      if ("code" in r) throw new Error(r.code);
      return JSON.stringify(r.unseen).includes("#order");
    };
    const pages = await a.pages({ track: "Backgrounds", read_id: start });
    expect(pages.length).toBeGreaterThan(1);
    expect(await Promise.all(pages.map((p) => left(p.answer.read_id)))).toEqual(
      pages.map((_, i) => i < pages.length - 1),
    );
    const others = await a.find({ changed_by_others: true, read_id: start });
    expect(await left(others)).toBe(false);
  });

  it.each([0, 1, 2])("a track of %i clips the user added can be removed once shown", async (n) => {
    const start = await a.find();
    const clips = Array.from({ length: n }, (_, i) => clip(`n${i}`, i * 50));
    a.save((d) => d.tracks.push({ id: "t9", name: "New", kind: "visual", clips }));
    const gone: Call = { type: "removeTrack", payload: { track: "t9" } };
    await refusedThenPasses("conflict.changedSince", start, gone);
  });

  it("a place by one that lists the clip", async () => {
    const start = await a.find();
    a.save((d) => d.tracks[1].clips.push(...d.tracks[0].clips.splice(1, 1)));
    const back: Call = { type: "moveClip", payload: { clip: "b", track: "t1" } };
    expect((await a.refused(await a.find({ ...only("a"), read_id: start }), back)).code).toBe(
      "conflict.changedSince",
    );
    await passes(await a.find({ item: "b", read_id: start }), back);
  });

  it("changed_by_others shows what was removed, project settings and assets, once", async () => {
    a.save((d) => {
      d.prefs = { "test.seen.one": 1, "test.seen.two": 2 };
    });
    const start = await a.find();
    a.save((d) => {
      d.tracks[0].clips.splice(1, 1);
      d.tracks.pop();
      d.prefs = { "test.seen.one": 5 };
      d.assets[0].path = "assets/new.png";
    });
    const { answer } = await a.page({ changed_by_others: true, read_id: start });
    expect(answer.more).toBeUndefined();
    expect(answer.items).toEqual([
      expect.objectContaining({ kind: "project", prefs: { "test.seen.one": 5 } }),
      expect.objectContaining({ kind: "asset", id: "logo", name: "assets/new.png" }),
      expect.objectContaining({ kind: "removed", id: "b", was: "clip" }),
      expect.objectContaining({ kind: "removed", id: "d", was: "clip" }),
      expect.objectContaining({ kind: "removed", id: "t2", was: "track" }),
    ]);
    const again = await a.page({ changed_by_others: true, read_id: answer.read_id });
    expect(again.answer.items).toEqual([]);
    expect(again.answer.note).toContain("haven't seen");
    await refusedThenPasses("conflict.changedSince", start, pref(9));
  });

  it("cleared project settings are told by a detailed find only", async () => {
    a.save((d) => {
      d.prefs = { "test.seen.one": 1 };
    });
    const start = await a.find();
    a.save((d) => {
      delete d.prefs;
    });
    const concise = await a.find({ kind: "project", read_id: start });
    expect((await a.refused(concise, pref(5))).code).toBe("conflict.changedSince");
    const detailed = { kind: "project", response_format: "detailed" } as const;
    await passes(await a.find({ ...detailed, read_id: start }), pref(5));
  });

  it("changed_by_others is narrowed by the other arguments", async () => {
    const start = await a.find();
    a.save((d) => {
      for (const id of ["a", "b", "d"]) clipIn(d, id).props.text = "user";
    });
    const ids = async (input: object) =>
      (await a.page({ changed_by_others: true, read_id: start, ...input })).answer.items.map(
        (i) => i.id,
      );
    expect(await ids({})).toEqual(["a", "b", "d"]);
    expect(await ids({ track: "One" })).toEqual(["a", "b"]);
    expect(await ids({ from_frame: 50 })).toEqual(["b"]);
    expect(await ids({ query: "d" })).toEqual(["d"]);
    expect(await ids({ kind: "asset" })).toEqual([]);
  });

  it("a key edit follows a clip the user moved, until its new timing was shown", async () => {
    const start = await a.find(only("c"));
    const moved = () =>
      a.save((d) => {
        const c = clipIn(d, "c");
        c.from += 10;
        for (const k of c.props.size.keyframes) k.frame += 10;
      });
    moved();
    const r = await a.edit(start, key(125));
    expect(r).toMatchObject({
      ok: true,
      result: { warnings: [expect.stringContaining("moved 10 frames later"), expect.anything()] },
    });
    const keys = () =>
      clipIn(a.json(), "c").props.size.keyframes.map((k: { frame: number }) => k.frame);
    expect(keys()).toEqual([130, 135, 140]);
    const shown = await a.find({ ...only("c"), read_id: start });
    await passes(shown, key(136));
    expect(keys()).toEqual([130, 135, 136, 140]);
  });

  it.each([
    move("c", 200),
    { type: "trimClip", payload: { clip: "c", edge: "end", frame: 150 } },
    { type: "splitClip", payload: { clip: "c", at: 145 } },
  ])("a move, trim or split of it is refused: $type", async (call) => {
    const start = await a.find(only("c"));
    a.save((d) => {
      const c = clipIn(d, "c");
      c.from += 10;
      for (const k of c.props.size.keyframes) k.frame += 10;
    });
    await refusedThenPasses("conflict.changedSince", start, call);
  });

  it("and not for the overlap it would make where nobody asked for it", async () => {
    const start = await a.find(only("c"));
    a.save((d) => {
      clipIn(d, "b").from = 200;
      const c = clipIn(d, "c");
      c.from += 10;
      for (const k of c.props.size.keyframes) k.frame += 10;
    });
    const refusal = await a.refused(start, move("c", 190));
    expect(refusal.code).toBe("conflict.changedSince");
    expect(refusal.conflicts?.[0]).toMatchObject({ clip: "c", path: ["from"], now: 130 });
  });

  it("300 changed values don't stop an edit elsewhere, and each clip is cleared alone", async () => {
    writeManyClips(dir);
    const start = await a.find({ kind: "track" });
    a.save((d) => {
      for (const t of d.tracks.slice(1))
        for (const c of t.clips.slice(0, 150)) c.props.text = "user";
    });
    await passes(start, set("titles-190", "x"));
    expect((await a.refused(start, set("titles-3", "x"))).code).toBe("conflict.changedSince");
    const one = await a.find({ ...only("titles-3"), read_id: start });
    await passes(one, set("titles-3", "x"));
    expect((await a.refused(one, set("titles-4", "x"))).code).toBe("conflict.changedSince");
  });

  it.each([true, false])(
    "a project that can't be compared: look again (old id: %s)",
    async (old) => {
      const id = await a.find();
      const good = a.json();
      a.save((d) => {
        d.tracks[0].clips[1].id = "a"; // two clips of one id
      });
      await a.find(only("d"));
      write(good);
      if (old) expect((await a.refused(id, set("b", "x"))).code).toBe("read.expired");
      const next = await a.find(old ? { ...only("a"), read_id: id } : only("a"));
      await refusedThenPasses("read.refresh", next, set("b", "x"));
    },
  );

  it("a changed frame rate stops frames, not a text; the next find clears the rate only", async () => {
    const start = await a.find();
    a.save((d) => {
      d.settings.fps = 60;
      for (const t of d.tracks)
        for (const c of t.clips) {
          c.from *= 2;
          c.duration *= 2;
        }
      for (const k of clipIn(d, "c").props.size.keyframes) k.frame *= 2;
    });
    await passes(start, set("b", "x"));
    const refusal = await a.refused(start, add("new", 400));
    expect(refusal.conflicts).toEqual([{ path: ["settings", "fps"], now: 60 }]);
    const next = await a.find({ kind: "asset", read_id: start });
    await passes(next, add("new", 400));
    expect((await a.refused(next, move("b", 340))).conflicts?.[0]).toMatchObject({ clip: "b" });
    await refusedThenPasses("conflict.changedSince", next, move("b", 340));
  });

  it("a change of many clips is refused for one of them, and passes once it was shown", async () => {
    const start = await a.find();
    userSets("d", "user");
    a.save((d) => {
      clipIn(d, "b").from = 64;
    });
    const gap: Call = { type: "moveClips", payload: { clips: ["b", "c"], by: -20 } };
    await refusedThenPasses("conflict.changedSince", start, gap);
    a.save((d) => {
      clipIn(d, "c").from += 4;
    });
    const rate: Call = { type: "updateSettings", payload: { fps: 60 } };
    const refusal = await refusedThenPasses("conflict.changedSince", start, rate);
    expect(refusal.conflicts?.every((c) => c.clip !== "d")).toBe(true);
  });
});

describe("markers", () => {
  const goal = { id: "mk_goal", name: "Goal", frame: 212 };
  const to = (frame: number): Call => ({ type: "moveMarker", payload: { marker: goal.id, frame } });
  const name: Call = { type: "setMarkerName", payload: { marker: goal.id, name: "Hit" } };
  const remove: Call = { type: "removeMarker", payload: { marker: goal.id } };
  const another: Call = { type: "addMarker", payload: { marker: { name: "Kick", frame: 9 } } };
  const start = async (markers: object[] = [goal]) => {
    write(doc({ markers }));
    return a.find();
  };
  const userMoves = () =>
    a.save((d) => {
      d.markers[0].frame = 230;
    });

  it("one that moved since is refused, with the find that shows it", async () => {
    const id = await start();
    userMoves();
    const refusal = await refusedThenPasses("conflict.changedSince", id, to(200));
    expect(refusal.message).toContain("230");
    expect(nextCall(refusal)).toMatchObject({ kind: "marker", item: goal.id });
    expect(a.json().markers).toEqual([{ ...goal, frame: 200 }]);
  });

  it("a find that shows its frame is enough to move it: by kind, by name, or near it", async () => {
    for (const input of [{ kind: "marker" }, { item: "Goal" }, { near: "Goal" }, {}] as const) {
      const id = await start();
      userMoves();
      await passes(await a.find({ ...input, read_id: id }), to(200));
    }
  });

  it("one an agent wasn't shown holds back nothing else", async () => {
    const id = await start([]);
    a.save((d) => {
      d.markers.push(goal);
    });
    await passes(id, set("b", "x"));
    await passes(id, another);
    await passes(id, move("b", 70));
    // and it can't be written over unseen
    await refusedThenPasses("conflict.changedSince", id, remove);
  });

  it("nor does one that changed hold back another", async () => {
    const id = await start([goal, { id: "mk_two", frame: 5 }]);
    userMoves();
    await passes(id, { type: "moveMarker", payload: { marker: "mk_two", frame: 6 } });
    await passes(id, name);
  });

  it("changed_by_others tells which came, changed or went, once", async () => {
    const id = await start([goal, { id: "mk_two", frame: 5 }]);
    a.save((d) => {
      d.markers = [
        { ...goal, frame: 230 },
        { id: "mk_new", frame: 7 },
      ];
    });
    const { answer } = await a.page({ changed_by_others: true, read_id: id });
    expect(answer.items).toEqual([
      expect.objectContaining({ kind: "marker", id: "mk_new", at_frame: 7 }),
      expect.objectContaining({ kind: "marker", id: "mk_goal", at_frame: 230 }),
      expect.objectContaining({ kind: "removed", id: "mk_two", was: "marker" }),
    ]);
    const again = await a.page({ changed_by_others: true, read_id: answer.read_id });
    expect(again.answer.items).toEqual([]);
    const only = await a.page({ changed_by_others: true, read_id: id, kind: "marker" });
    expect(only.answer.items).toHaveLength(3);
  });

  it("after a restart each write is refused until its marker was shown, and leads on", async () => {
    for (const call of [to(200), name, remove, { type: "updateSettings", payload: { fps: 60 } }]) {
      write(doc({ markers: [goal, { id: "mk_two", frame: 5 }] }));
      const id = await a.find({ ...only("a"), read_id: await goneId() });
      await refusedThenPasses("read.refresh", id, call as Call);
      await passes(id, another);
    }
  });
});

describe("the refusal's own next call works as written", () => {
  const rate: Call = { type: "updateSettings", payload: { fps: 60 } };

  it("for a project setting and an asset nobody changed", async () => {
    const id = await goneId();
    const next = await a.find({ ...only("a"), read_id: id });
    await refusedThenPasses("read.refresh", next, pref(3));
    await refusedThenPasses("read.refresh", next, {
      type: "removeAsset",
      payload: { asset: "logo" },
    });
  });

  it.each([
    ["30 clips", Array.from({ length: 30 }, (_, i) => set(`titles-${i}`, "x"))],
    ["a frame rate on 500 clips", [rate]],
  ])("for %s, as an edit and after a find", async (_, calls) => {
    writeManyClips(dir);
    const id = await goneId();
    const refusal = await a.refused(id, calls);
    expect(refusal.code).toBe("read.expired");
    const next = await a.find({ ...only("titles-100"), read_id: id });
    const second = await a.refused(next, calls);
    expect(second.code).toBe("read.refresh");
    if (calls.length === 30)
      expect(nextCall(second)).toMatchObject({ changed_by_others: true, track: "titles" });
    expect((await a.edit(await a.follow(second), calls, { dryRun: true })).ok).toBe(true);
    await passes(await a.follow(refusal), calls);
  });
});

describe("a value put back to what an id names", () => {
  const forget = {
    "after a restart": () => a.restart(),
    "once the id was forgotten for room": () =>
      (a.seen.of(dir) as unknown as { chains: Map<string, unknown> }).chains.clear(),
  };
  for (const [when, forgotten] of Object.entries(forget)) {
    it(`is unseen ${when}: the agent's own edit, undone by the user`, async () => {
      const id = await a.find();
      await passes(id, set("a", "agent"));
      userSets("a", "a one");
      forgotten();
      const next = await a.find({ ...only("b"), read_id: id });
      await refusedThenPasses(undefined, next, set("a", "agent"));
    });

    it(`is unseen ${when}: a change the agent was shown, undone by the user`, async () => {
      const id = await a.find();
      userSets("a", "user");
      userSets("d", "user"); // still unseen: the next id names the state before
      const shown = await a.find({ ...only("a"), read_id: id });
      userSets("a", "a one");
      forgotten();
      const next = await a.find({ ...only("b"), read_id: shown });
      await refusedThenPasses(undefined, next, set("a", "agent"));
    });
  }
});

describe("what no find can show", () => {
  it.each([
    ["a clip's id", { id: "i".repeat(300) }],
    ["a prop's name", { id: "long", props: { ["p".repeat(40_000)]: 1 } }],
  ])("%s that is too long: the agent isn't sent round in a circle", async (_, o) => {
    const start = await a.find();
    const id = o.id;
    a.save((d) => d.tracks[1].clips.push(clip(id, 400, o)));
    const gone: Call = { type: "removeClip", payload: { clip: id } };
    const refusal = await a.refused(start, gone);
    expect(refusal.code).toBe("conflict.changedSince");
    expect(refusal.fix).toMatch(/^No find can show all of it.*tell the user\.$/);
    // looking at all of it changes nothing, and says the same
    const seen = await a.find({ changed_by_others: true, read_id: start });
    expect((await a.refused(seen, gone)).fix).toBe(refusal.fix);
    await passes(seen, set("a", "x"));
  });

  it("an object with its own list of keys is shown like any other", async () => {
    const start = await a.find();
    const props = { text: "t", map: { keys: ["a", "b"] } };
    a.save((d) => d.tracks[1].clips.push(clip("k", 400, { props })));
    await refusedThenPasses("conflict.changedSince", start, {
      type: "removeClip",
      payload: { clip: "k" },
    });
  });
});

describe("room", () => {
  type Record = { weight: number; chains: Map<string, unknown>; log: { touched: unknown[] }[] };
  const record = () => a.seen.of(dir) as unknown as Record;
  const full = { path: ["prefs"] };

  it("is made by forgetting the chains used longest ago", async () => {
    const first = await a.find(only("a"));
    const second = await a.find(only("a"));
    await a.find({ ...only("d"), read_id: first }); // used again
    const { weight } = record();
    record().weight = MAX_UNSEEN; // as if others held the rest
    const now = await a.find(only("b"));
    expect(record().chains.has(second)).toBe(false);
    expect(a.seen.of(dir).inputsAt(second)).toBeUndefined();
    expect(record().chains.has(now)).toBe(true);
    // and no more than it takes
    expect(record().chains.has(first)).toBe(true);
    expect(weight).toBeGreaterThan(0);
    await refusedThenPasses("read.expired", second, set("b", "x"));
  });

  it("a forgotten id slows down no other chain", async () => {
    const old = await a.find(only("a"));
    const other = await a.find(only("a"));
    record().chains.delete(old);
    expect((await a.page({ ...only("a"), read_id: old })).answer.note).toContain(
      "can't compare component code or asset files",
    );
    await passes(other, set("b", "x"));
  });

  it("is made by forgetting the oldest changes: a chain from before them is expired", async () => {
    const old = await a.find();
    userSets("b", "user");
    const mid = await a.find(only("a"));
    (record().log[0] as { touched: unknown[] }).touched = Array(MAX_UNSEEN).fill(full);
    userSets("d", "user");
    const now = await a.find(only("a"));
    expect((await a.refused(old, set("b", "x"))).code).toBe("read.expired");
    // one from after them still knows what changed since
    expect((await a.refused(mid, set("d", "x"))).code).not.toBe("read.expired");
    expect((await a.refused(now, set("d", "x"))).code).not.toBe("read.expired");
  });

  it("is made by forgetting what changed since the first look: then a find shows it first", async () => {
    await a.find();
    userSets("b", "user");
    await a.find({ kind: "track" });
    const { origin } = a.seen.of(dir) as unknown as { origin: { changed: unknown[] } };
    origin.changed = Array.from({ length: MAX_UNSEEN }, (_, i) => ({ path: ["prefs", `${i}`] }));
    userSets("d", "user");
    const next = await a.find({ kind: "track" });
    await refusedThenPasses("read.refresh", next, set("b", "x"));
  });

  it("weighs what it holds, and no more", async () => {
    for (let i = 0; i < 5; i++) await a.find(only("a"));
    const { weight, chains } = record();
    const held = [...chains.values()] as { changed: unknown[]; unshown: unknown[] }[];
    expect(weight).toBe(held.reduce((n, c) => n + c.changed.length + c.unshown.length + 1, 0));
  });
});

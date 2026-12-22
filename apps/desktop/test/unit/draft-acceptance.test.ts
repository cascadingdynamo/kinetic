import {
  existsSync,
  linkSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { exampleProject } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type Draft,
  discardDraft,
  listDrafts,
  MAX_DRAFT_BYTES,
  MAX_DRAFTS,
  readDraft,
  saveDraft,
  stageDraftAcceptance,
} from "../../src/main/agent-drafts.js";
import { type FileIo, REAL_IO } from "../../src/main/atomic-file.js";
import { LOCAL_DIR } from "../../src/main/local-folder.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import { hashOf } from "../../src/main/revision-of.js";
import { WRITE_LOCK, withWriteLock } from "../../src/main/write-lock.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const key = { agent: "Agent", id: "one" };
const call = { type: "setProp", payload: { clip: "title", path: ["props", "text"], value: "New" } };
const draft: Draft = { base: exampleProject(), observed: [], steps: [{ call }] };
const before = Buffer.from(JSON.stringify(draft.base));
let dir: string;
let project: string;
let file: string;
let revision: string;

beforeEach(async () => {
  dir = realTempDir("kinetic-accept-");
  project = join(dir, "project.json");
  writeFileSync(project, before);
  const folder = join(dir, LOCAL_DIR, "drafts");
  revision = await saveDraft(dir, key, draft, null);
  file = join(folder, readdirSync(folder)[0] as string);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Hooks = NonNullable<Parameters<typeof applyProjectBatch>[7]>;
const accept = (io: Partial<FileIo> = {}, hooks: Hooks = {}) =>
  applyProjectBatch(dir, [call], io, undefined, undefined, undefined, undefined, {
    trackWrite: (next) => stageDraftAcceptance(dir, key, { revision, project: before }, next, io),
    ...hooks,
  });
const candidate = Buffer.from(before.toString().replace('"Hello"', '"New"'));
const stage = (reviewed: string, reviewedInterruption?: true) =>
  stageDraftAcceptance(
    dir,
    key,
    { revision: reviewed, project: before, ...(reviewedInterruption && { reviewedInterruption }) },
    candidate,
  );

async function interrupted() {
  const saved = await readDraft(dir, key);
  if (!saved?.interrupted) throw new Error("Missing interruption");
  expect(saved.draft).toEqual(draft);
  expect(saved.revision).not.toBe(revision);
  expect(await listDrafts(dir)).toContainEqual({
    ...key,
    revision: saved.revision,
    saved: expect.any(Number),
    interrupted: saved.interrupted,
  });
  return { revision: saved.revision, interrupted: saved.interrupted };
}

describe("accepting an agent draft", () => {
  it("marks the reviewed proposal before the project write and retires it under the same lock", async () => {
    const locked: boolean[] = [];
    const lock = join(dir, LOCAL_DIR, WRITE_LOCK);
    let staged: Awaited<ReturnType<typeof readDraft>> = null;
    let disk: Buffer | undefined;
    const saved = await accept(
      {
        async unlink(path) {
          if (path === file) locked.push(existsSync(lock));
          await REAL_IO.unlink(path);
        },
      },
      {
        async beforeWrite() {
          locked.push(existsSync(lock));
          staged = await readDraft(dir, key);
          disk = readFileSync(project);
        },
      },
    );
    expect(saved).toMatchObject({ inverse: [expect.anything()] });
    expect(locked).toEqual([true, true]);
    expect(disk).toEqual(before);
    expect(staged).toEqual({
      draft,
      revision: expect.not.stringMatching(revision),
      interrupted: { before: hashOf(before), after: hashOf(readFileSync(project)) },
    });
    expect(await readDraft(dir, key)).toBeNull();
    expect(await listDrafts(dir)).toEqual([]);
    writeFileSync(project, before);
    expect(await accept()).toHaveProperty("problem");
  });

  it("restores the original bytes on a failed save, then accepts the same review", async () => {
    const legacy = Buffer.from(`\uFEFF${readFileSync(file, "utf8")}\n`);
    writeFileSync(file, legacy);
    revision = hashOf(legacy);
    const failed = await accept({
      async rename(from, to) {
        if (to === project) throw new Error("disk full");
        await REAL_IO.rename(from, to);
      },
    });
    expect(failed).toHaveProperty("problem");
    expect(readFileSync(file)).toEqual(legacy);
    expect(await readDraft(dir, key)).toStrictEqual({ draft, revision });
    expect(await accept()).toHaveProperty("inverse");
  });

  it("prepares a separate attempt on a real writer retry, after a confirmed failure only", async () => {
    const staged: string[] = [];
    let race = false;
    const result = await accept(
      {
        async readFile(path, limit) {
          if (race && path === project) {
            race = false;
            // A transient different read makes the writer recheck. The actual file stayed put.
            return Buffer.from("stale");
          }
          return REAL_IO.readFile(path, limit);
        },
      },
      {
        async beforeWrite() {
          staged.push(hashOf(readFileSync(file)));
          race = staged.length === 1;
        },
      },
    );
    expect(result).toHaveProperty("inverse");
    expect(staged).toHaveLength(2);
    expect(staged[0]).not.toBe(staged[1]);
    expect(await listDrafts(dir)).toEqual([]);
  });

  it("blocks routine continuation and requires a fresh review of any interrupted attempt", async () => {
    await withWriteLock(dir, () => stage(revision));
    const pending = await interrupted();
    expect(pending.interrupted).toEqual({ before: hashOf(before), after: hashOf(candidate) });
    await expect(saveDraft(dir, key, draft, pending.revision)).rejects.toMatchObject({
      code: "interrupted",
    });
    await expect(discardDraft(dir, key, revision)).rejects.toMatchObject({ code: "changed" });
    await withWriteLock(dir, async () => {
      await expect(stage(revision, true)).rejects.toMatchObject({ code: "changed" });
      await expect(stage(pending.revision)).rejects.toMatchObject({ code: "interrupted" });
      const retry = await stage(pending.revision, true);
      expect((await interrupted()).revision).not.toBe(pending.revision);
      await retry(false);
    });
    expect(await interrupted()).toEqual(pending);
    const saved = await accept(
      {},
      {
        trackWrite: (next) =>
          stageDraftAcceptance(
            dir,
            key,
            { revision: pending.revision, project: before, reviewedInterruption: true },
            next,
          ),
      },
    );
    expect(saved).toHaveProperty("inverse");
    expect(await listDrafts(dir)).toEqual([]);
  });

  it.each([
    ["later attempt", true],
    ["later attempt", false],
    ["identical replacement", true],
    ["identical replacement", false],
    ["missing", true],
    ["missing", false],
  ] as const)(
    "refuses to settle after the marker changes (%s, written %s)",
    async (replacement, written) => {
      await withWriteLock(dir, async () => {
        const finish = await stage(revision);
        const pending = await interrupted();
        if (replacement === "later attempt") await stage(pending.revision, true);
        else if (replacement === "missing") rmSync(file);
        else {
          const copy = join(dir, "copy");
          writeFileSync(copy, readFileSync(file));
          renameSync(copy, file);
        }
        const latest = await readDraft(dir, key);
        await expect(finish(written)).rejects.toThrow();
        expect(await readDraft(dir, key)).toEqual(latest);
      });
    },
  );

  it("keeps an outside revision made during the project check on a coarse clock", async () => {
    const outside = readFileSync(file, "utf8").replace("New", "Alt");
    const result = await accept({
      async lstat(path) {
        const entry = await REAL_IO.lstat(path);
        if (path === file) Object.assign(entry, { mtimeMs: 10, ctimeMs: 10 });
        return entry;
      },
      async readFile(path, limit) {
        if (path === project && limit === before.length) writeFileSync(file, outside);
        return REAL_IO.readFile(path, limit);
      },
    });
    expect(result).toHaveProperty("problem");
    expect(readFileSync(file, "utf8")).toBe(outside);
    expect(readFileSync(project)).toEqual(before);
  });

  it("does not adopt a same-byte copy substituted as the marker is installed", async () => {
    const result = await accept({
      async rename(from, to) {
        await REAL_IO.rename(from, to);
        if (to !== file) return;
        const copy = join(dir, "copy");
        writeFileSync(copy, readFileSync(file));
        renameSync(copy, file);
      },
    });
    expect(result).toHaveProperty("problem");
    expect(readFileSync(project)).toEqual(before);
    await interrupted();
  });

  it("cannot reverse an uncertain settlement with a late callback", async () => {
    await withWriteLock(dir, async () => {
      const finish = await stage(revision);
      const pending = await interrupted();
      writeFileSync(project, candidate);
      await expect(finish(false)).rejects.toThrow();
      await expect(finish(true)).rejects.toThrow();
      expect(await interrupted()).toEqual(pending);
    });
  });

  it("leaves a project with another name untouched when its identity cannot be guaranteed", async () => {
    const alias = join(dir, "linked");
    linkSync(project, alias);
    expect(await accept()).toHaveProperty("problem");
    expect(readFileSync(project)).toEqual(before);
    expect(readFileSync(alias)).toEqual(before);
    expect(await readDraft(dir, key)).toEqual({ revision, draft });
  });

  it("does not trust malformed evidence or approval fields in a supplied marker", async () => {
    const data = JSON.parse(readFileSync(file, "utf8"));
    const valid = { before: hashOf(before), after: hashOf(candidate) };
    for (const interrupted of [
      { ...valid, before: "short" },
      { ...valid, approved: true },
    ]) {
      const raw = Buffer.from(JSON.stringify({ ...data, interrupted }));
      writeFileSync(file, raw);
      await expect(readDraft(dir, key)).rejects.toMatchObject({ code: "unreadable" });
      await expect(discardDraft(dir, key, hashOf(raw))).rejects.toMatchObject({
        code: "unreadable",
      });
      expect(readFileSync(file)).toEqual(raw);
    }
  });

  it.each(["changed", "rename then throw", "missing", "unreadable", "replaced"] as const)(
    "leaves the outcome for review when the original project is uncertain (%s)",
    async (problem) => {
      let writing = false;
      const result = await accept({
        async readFile(path, limit) {
          if (writing && path === project && problem === "unreadable")
            throw new Error("cannot read");
          return REAL_IO.readFile(path, limit);
        },
        async rename(from, to) {
          if (to !== project) return REAL_IO.rename(from, to);
          writing = true;
          if (problem === "changed") writeFileSync(project, "unrelated edit");
          if (problem === "rename then throw") await REAL_IO.rename(from, to);
          if (problem === "missing") rmSync(project);
          if (problem === "replaced") {
            writeFileSync(join(dir, "other"), before);
            renameSync(join(dir, "other"), project);
          }
          throw new Error("not confirmed");
        },
      });
      expect(result).toHaveProperty("problem");
      const retained = await interrupted();
      if (problem === "rename then throw")
        expect(retained.interrupted.after).toBe(hashOf(readFileSync(project)));
      await discardDraft(dir, key, retained.revision);
      expect(await listDrafts(dir)).toEqual([]);
    },
  );

  it("rejects a second writer attempt after a real outside save", async () => {
    let writes = 0;
    const result = await accept(
      {},
      {
        async beforeWrite() {
          writes++;
          writeFileSync(project, `${before.toString()}\n`);
        },
      },
    );
    expect(result).toHaveProperty("problem");
    expect(writes).toBe(1);
    await interrupted();
  });

  it.each(["missing", "revised", "project edited", "stage failed", "bad call"] as const)(
    "refuses before the write without changing either file (%s)",
    async (problem) => {
      if (problem === "missing") await discardDraft(dir, key, revision);
      if (problem === "revised") await saveDraft(dir, key, draft, revision);
      if (problem === "project edited") writeFileSync(project, `${before.toString()}\n`);
      const original = readFileSync(project);
      const pending = await readDraft(dir, key);
      let writes = 0;
      const result = await accept(
        {
          async rename(from, to) {
            if (to === file && problem === "stage failed") throw new Error("out of space");
            return REAL_IO.rename(from, to);
          },
        },
        {
          async guard() {
            return problem === "bad call"
              ? { calls: [{ ...call, payload: { ...call.payload, clip: "gone" } }], warnings: [] }
              : null;
          },
          async beforeWrite() {
            writes++;
          },
        },
      );
      expect(result).toHaveProperty("problem");
      expect(writes).toBe(0);
      expect(await readDraft(dir, key)).toEqual(pending);
      expect(readFileSync(project)).toEqual(original);
    },
  );

  it.each([true, false])(
    "keeps a cleanup failure visible after a write (saved %s)",
    async (saved) => {
      let attempted = false;
      const result = await accept({
        async rename(from, to) {
          if (to === project) attempted = true;
          if (!saved && attempted && [project, file].includes(to)) throw new Error("disk full");
          await REAL_IO.rename(from, to);
        },
        async unlink(path) {
          if (path === file) throw new Error("cannot retire");
          await REAL_IO.unlink(path);
        },
      });
      expect(result).toHaveProperty(saved ? "inverse" : "problem");
      const retained = await interrupted();
      expect(hashOf(readFileSync(project))).toBe(
        saved ? retained.interrupted.after : retained.interrupted.before,
      );
    },
  );

  it("can mark a full-size legacy draft at capacity without weakening the payload bound", async () => {
    for (let i = 1; i < MAX_DRAFTS; i++)
      await saveDraft(dir, { ...key, id: String(i) }, draft, null);
    const legacy = readFileSync(file, "utf8");
    const full = Buffer.from(
      legacy.replace("New", `New${"x".repeat(MAX_DRAFT_BYTES - Buffer.byteLength(legacy))}`),
    );
    writeFileSync(file, full);
    revision = hashOf(full);
    await withWriteLock(dir, async () => {
      const finish = await stage(revision);
      expect(readFileSync(file).length).toBeGreaterThan(MAX_DRAFT_BYTES);
      expect((await readDraft(dir, key))?.interrupted?.after).toBe(hashOf(candidate));
      expect(await listDrafts(dir)).toHaveLength(MAX_DRAFTS);
      await finish(false);
    });
    expect(readFileSync(file).equals(full)).toBe(true);
    const oversized = JSON.parse(legacy);
    oversized.interrupted = { before: hashOf(before), after: hashOf(candidate) };
    const marked = JSON.stringify(oversized);
    writeFileSync(file, marked + " ".repeat(MAX_DRAFT_BYTES + 1 - Buffer.byteLength(legacy)));
    await expect(readDraft(dir, key)).rejects.toMatchObject({ code: "oversize" });
  });
});

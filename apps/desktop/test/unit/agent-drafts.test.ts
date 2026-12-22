import {
  existsSync,
  linkSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { exampleProject } from "@kinetic/project";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Draft,
  discardDraft,
  discardUnreadableDraft,
  listDrafts,
  MAX_DRAFT_BYTES,
  MAX_DRAFTS,
  readDraft,
  saveDraft,
  waitingDrafts,
} from "../../src/main/agent-drafts.js";
import { REAL_IO } from "../../src/main/atomic-file.js";
import { LOCAL_DIR } from "../../src/main/local-folder.js";
import { KEPT_REVISIONS, keepRevision } from "../../src/main/revisions.js";
import { PublishedWithTemporaryLink, UnverifiedPublication } from "../../src/main/staged-file.js";
import { withWriteLock } from "../../src/main/write-lock.js";

const dirs: string[] = [];
function project() {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-draft-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const key = { agent: "Agent ..", id: "..: one" };
const draft = (value = "New title"): Draft => ({
  base: exampleProject(),
  steps: [
    {
      call: { type: "addTrack", payload: { track: { kind: "visual", name: "Overlay" } } },
      ids: ["t_1234"],
    },
    { call: { type: "setProp", payload: { clip: "title", path: ["props", "text"], value } } },
  ],
  observed: [{ clip: "title", path: ["props", "size"] }, { path: ["settings", "fps"] }],
});

const folder = (dir: string) => join(dir, LOCAL_DIR, "drafts");
const isDraftTemp = (dir: string, path: string) =>
  dirname(path) === folder(dir) && path.endsWith(".tmp");
const onlyFile = (dir: string) => {
  const files = readdirSync(folder(dir));
  expect(files).toHaveLength(1);
  return join(folder(dir), files[0] as string);
};

describe("pending agent drafts", () => {
  it("keeps the original base, ordered calls, ids and observations independently of revisions", async () => {
    const dir = project();
    const original = JSON.stringify(exampleProject());
    writeFileSync(join(dir, "project.json"), original);
    expect(await listDrafts(dir)).toEqual([]);
    expect(await readDraft(dir, key)).toBeNull();
    expect(existsSync(join(dir, LOCAL_DIR))).toBe(false);
    const proposal = draft();
    const revision = await saveDraft(dir, key, proposal, null);
    expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(original);
    expect(readdirSync(join(dir, LOCAL_DIR)).sort()).toEqual([".gitignore", "drafts"]);
    for (let i = 0; i <= KEPT_REVISIONS; i++)
      await keepRevision(dir, Buffer.from(original + " ".repeat(i)));
    vi.resetModules();
    const restarted = await import("../../src/main/agent-drafts.js");
    expect(await restarted.listDrafts(dir)).toEqual([
      { ...key, revision, saved: expect.any(Number) },
    ]);
    const stored = await withWriteLock(dir, () => restarted.readDraft(dir, key));
    expect(stored).toStrictEqual({ draft: proposal, revision });
    expect(stored?.draft.base).not.toBe(proposal.base);
    const updated = await saveDraft(dir, key, draft("Replacement"), revision);
    expect(updated).not.toBe(revision);
    await discardDraft(dir, key, updated);
    expect(await readDraft(dir, key)).toBeNull();
    expect(await listDrafts(dir)).toEqual([]);
    expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(original);
  });

  it("counts what waits by its files alone, also a draft it can't read or one too many", async () => {
    const dir = project();
    expect(await waitingDrafts(dir)).toEqual([]);
    expect(existsSync(join(dir, LOCAL_DIR))).toBe(false);
    const revision = await saveDraft(dir, key, draft(), null);
    const readable = basename(onlyFile(dir));
    const broken = `${"a".repeat(64)}.json`;
    writeFileSync(join(folder(dir), broken), "{");
    writeFileSync(join(folder(dir), `${"b".repeat(64)}.discarded`), "");
    writeFileSync(join(folder(dir), `.${readable}.tmp`), "");
    const readFile = vi.fn(REAL_IO.readFile);
    expect(await waitingDrafts(dir, { readFile })).toEqual([readable, broken].sort());
    expect(readFile).not.toHaveBeenCalled();
    await discardDraft(dir, key, revision);
    expect(await waitingDrafts(dir)).toEqual([broken]);
    for (let i = 0; i <= MAX_DRAFTS; i++)
      writeFileSync(join(folder(dir), `${String(i).repeat(64)}.json`), "{");
    expect(await waitingDrafts(dir)).toHaveLength(MAX_DRAFTS + 2);
  });

  it("separates folders, agents and scoped request ids, even on case-insensitive disks", async () => {
    const dir = project();
    await saveDraft(dir, key, draft(), null);
    expect(await readDraft(project(), key)).toBeNull();
    for (const other of [
      { ...key, agent: key.agent.toLowerCase() },
      { ...key, id: key.id.toUpperCase() },
    ]) {
      expect(await readDraft(dir, other)).toBeNull();
      await saveDraft(dir, other, draft(other.id), null);
    }
    expect(await listDrafts(dir)).toHaveLength(3);
    for (const bad of [
      { ...key, agent: "../other" },
      { ...key, id: "" },
    ])
      await expect(saveDraft(dir, bad, draft(), null)).rejects.toMatchObject({ code: "invalid" });
  });

  it("does not let simultaneous creators, revisers or reviewers replace the winner", async () => {
    const dir = project();
    let current: string | null = null;
    for (const v of ["a", "b"]) {
      const results = await Promise.allSettled(
        [v, `${v}2`].map((s) => saveDraft(dir, key, draft(s), current)),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.find((r) => r.status === "rejected")).toMatchObject({
        reason: { code: "changed" },
      });
      const winner = await readDraft(dir, key);
      if (!winner) throw new Error("winning draft disappeared");
      if (current !== null)
        await expect(discardDraft(dir, key, current)).rejects.toMatchObject({ code: "changed" });
      expect(winner.draft).toEqual(draft(results[0]?.status === "fulfilled" ? v : `${v}2`));
      current = winner.revision;
    }
    if (!current) throw new Error("no draft");
    await discardDraft(dir, key, current);
    await expect(saveDraft(dir, key, draft(), current)).rejects.toMatchObject({ code: "missing" });
    const fresh = await saveDraft(dir, key, draft(), null);
    await discardDraft(dir, key, fresh);
    expect(await saveDraft(dir, key, draft(), null)).not.toBe(fresh);
    await expect(discardDraft(dir, key, fresh)).rejects.toMatchObject({ code: "changed" });
  });

  it("leaves the last slot to one writer, never pruning or blocking an update", async () => {
    const dir = project();
    const first = await saveDraft(dir, key, draft(), null);
    const add = (n: number) => saveDraft(dir, { ...key, id: String(n) }, draft(), null);
    for (let i = 1; i < MAX_DRAFTS - 1; i++) await add(i);
    const results = await Promise.allSettled([add(0), add(MAX_DRAFTS)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "full" },
    });
    expect(await listDrafts(dir)).toHaveLength(MAX_DRAFTS);
    const next = await saveDraft(dir, key, draft("Still here"), first);
    await discardDraft(dir, key, next);
    await add(MAX_DRAFTS + 1);
  });

  it("validates stored data again and never replaces or discards an unreadable record", async () => {
    const dir = project();
    const revision = await saveDraft(dir, key, draft(), null);
    const path = onlyFile(dir);
    const data = JSON.parse(readFileSync(path, "utf8"));
    for (const broken of [
      "{",
      JSON.stringify({ ...data, agent: "Other" }),
      JSON.stringify({ ...data, id: "Other" }),
      JSON.stringify({ ...data, version: 2 }),
      JSON.stringify({ ...data, allow: true }),
      JSON.stringify({ ...data, draft: { ...draft(), mode: "direct" } }),
      JSON.stringify({
        ...data,
        draft: { ...draft(), steps: [{ ...draft().steps[0], choice: "skip" }] },
      }),
    ]) {
      writeFileSync(path, broken);
      for (const result of [
        () => readDraft(dir, key),
        () => saveDraft(dir, key, draft(), revision),
        () => discardDraft(dir, key, revision),
      ])
        await expect(result()).rejects.toMatchObject({ code: "unreadable" });
      expect(readFileSync(path, "utf8")).toBe(broken);
    }
    await saveDraft(dir, { ...key, id: "Other" }, draft(), null);
    expect(await listDrafts(dir)).toContainEqual({ problem: "unreadable", file: basename(path) });
    expect(await listDrafts(dir)).toContainEqual(expect.objectContaining({ id: "Other" }));
  });

  it("rejects invalid proposals, internal calls, preferences and stored approvals", async () => {
    const dir = project();
    const first = draft().steps[0];
    for (const bad of [
      { base: {} },
      { steps: [] },
      { steps: [{ call: { type: "restoreRemoved", payload: {} } }] },
      { steps: [{ call: { type: "setProjectPref", payload: { id: "a" } } }] },
      { steps: [{ call: { type: "addTrack", payload: { track: 1 } } }] },
      { steps: [{ call: { ...first?.call, approval: true } }] },
      { steps: [{ ...first, ids: [1] }] },
      { steps: [{ ...first, choice: "skip" }] },
      { observed: [{ path: 5 }] },
      { observed: [{ path: [], agent: "untrusted" }] },
      { permissions: "direct" },
    ]) {
      await expect(
        saveDraft(dir, key, { ...draft(), ...bad } as Draft, null),
      ).rejects.toMatchObject({ code: "notStorable" });
    }
    expect(await listDrafts(dir)).toEqual([]);
  });

  it("applies the byte limit to both directions, including the exact read boundary", async () => {
    const dir = project();
    const revision = await saveDraft(dir, key, draft(), null);
    const path = onlyFile(dir);
    await expect(
      saveDraft(dir, key, draft("x".repeat(MAX_DRAFT_BYTES)), revision),
    ).rejects.toMatchObject({ code: "oversize" });
    const text = readFileSync(path, "utf8");
    writeFileSync(path, text + " ".repeat(MAX_DRAFT_BYTES - Buffer.byteLength(text)));
    expect((await readDraft(dir, key))?.draft).toEqual(draft());
    writeFileSync(path, " ".repeat(MAX_DRAFT_BYTES + 1));
    await expect(readDraft(dir, key)).rejects.toMatchObject({ code: "oversize" });
    await expect(saveDraft(dir, key, draft(), null)).rejects.toMatchObject({ code: "oversize" });
    expect(await listDrafts(dir)).toEqual([{ problem: "oversize", file: basename(path) }]);
  });

  it("leaves a complete earlier draft after a failed write and after an outside edit", async () => {
    const dir = project();
    const revision = await saveDraft(dir, key, draft(), null);
    const path = onlyFile(dir);
    const next = draft("Replacement");
    await expect(
      saveDraft(dir, key, next, revision, {
        async rename(from, to) {
          if (to === path) throw Object.assign(new Error("no space"), { code: "ENOSPC" });
          await REAL_IO.rename(from, to);
        },
      }),
    ).rejects.toThrow();
    expect(onlyFile(dir)).toBe(path);
    expect(await readDraft(dir, key)).toEqual({ draft: draft(), revision });
    await expect(
      saveDraft(dir, key, next, revision, {
        async rename(from, to) {
          if (to !== path) return REAL_IO.rename(from, to);
          writeFileSync(path, "Changed outside");
          throw Object.assign(new Error("busy"), { code: "EBUSY" });
        },
      }),
    ).rejects.toMatchObject({ code: "changed" });
    expect(readFileSync(path, "utf8")).toBe("Changed outside");
  });

  it("checks permission again on a busy retry, without claiming the replacement", async () => {
    const dir = project();
    const revision = await saveDraft(dir, key, draft(), null);
    const file = onlyFile(dir);
    let busy = false;
    const recheck = async () => {
      if (busy) throw new Error("Permission withdrawn");
    };
    await expect(
      saveDraft(
        dir,
        key,
        draft("Replacement"),
        revision,
        {
          async rename(from, to) {
            if (to !== file || busy) return REAL_IO.rename(from, to);
            busy = true;
            throw Object.assign(new Error("busy"), { code: "EBUSY" });
          },
        },
        recheck,
      ),
    ).rejects.toThrow("Permission withdrawn");
    expect(busy).toBe(true);
    expect((await readDraft(dir, key))?.revision).toBe(revision);
  });

  it("reads only bounded bytes and rejects malformed UTF-8 without losing the original", async () => {
    const dir = project();
    const revision = await saveDraft(dir, key, draft(), null);
    const file = onlyFile(dir);
    let limit: number | undefined;
    const io = {
      async readFile(path: string, size?: number) {
        if (path === file) {
          limit = size;
          return Buffer.alloc(MAX_DRAFT_BYTES + 1);
        }
        return REAL_IO.readFile(path, size);
      },
    };
    await expect(saveDraft(dir, key, draft(), revision, io)).rejects.toMatchObject({
      code: "oversize",
    });
    expect(limit).toBe(MAX_DRAFT_BYTES);
    const damaged = readFileSync(file);
    damaged[damaged.indexOf("New title")] = 255;
    writeFileSync(file, damaged);
    await expect(discardDraft(dir, key, revision)).rejects.toMatchObject({ code: "unreadable" });
    expect(readFileSync(file)).toEqual(damaged);
  });

  it("retains project numbers exactly, including negative zero", async () => {
    const dir = project();
    const d = draft();
    d.base.extra = -0;
    await saveDraft(dir, key, d, null);
    expect((await readDraft(dir, key))?.draft.base.extra).toBe(-0);
  });

  it.each(["ENOTSUP", "EXDEV", "ENOSYS", "EOPNOTSUPP", "EPERM", "EISDIR"])(
    "creates exclusively after %s and preserves any competing file",
    async (code) => {
      for (const competing of [false, true]) {
        const dir = project();
        const result = saveDraft(dir, key, draft(), null, {
          async link(_tmp, to) {
            if (competing) writeFileSync(to, "winner");
            throw Object.assign(new Error("unsupported"), { code });
          },
        });
        if (competing) {
          await expect(result).rejects.toMatchObject({ code: "changed" });
          expect(readFileSync(onlyFile(dir), "utf8")).toBe("winner");
        } else {
          expect(await result).toEqual((await readDraft(dir, key))?.revision);
          onlyFile(dir);
        }
      }
    },
  );

  it("checks room again after cleaning up for a volume without hard links", async () => {
    const dir = project();
    const root = folder(dir);
    await expect(
      saveDraft(dir, key, draft(), null, {
        async link() {
          throw Object.assign(new Error("unsupported"), { code: "ENOTSUP" });
        },
        async unlink(path) {
          await REAL_IO.unlink(path);
          if (path.startsWith(root) && path.endsWith(".tmp"))
            for (let i = 0; i < MAX_DRAFTS; i++)
              writeFileSync(join(root, `${String(i).padStart(64, "0")}.json`), "other");
        },
      }),
    ).rejects.toMatchObject({ code: "full" });
    expect(readdirSync(root)).toHaveLength(MAX_DRAFTS);
    expect(await readDraft(dir, key)).toBeNull();
  });

  it("does not claim a successful creation while its staged link remains", async () => {
    const dir = project();
    let busy = true;
    const revision = await saveDraft(dir, key, draft(), null, {
      async unlink(path) {
        if (busy && isDraftTemp(dir, path)) {
          busy = false;
          throw Object.assign(new Error("busy"), { code: "EBUSY" });
        }
        return REAL_IO.unlink(path);
      },
    });
    expect(busy).toBe(false);
    onlyFile(dir);
    expect((await readDraft(dir, key))?.revision).toBe(revision);
  });

  it.each(["create", "replace", "clean up"])(
    "checks the drafts folder again before it can %s a staged file",
    async (operation) => {
      const dir = project();
      const root = folder(dir);
      const revision = operation === "replace" ? await saveDraft(dir, key, draft(), null) : null;
      let linked = false;
      const writes: string[] = [];
      await expect(
        saveDraft(dir, key, draft("Another title"), revision, {
          async lstat(path) {
            const entry = await REAL_IO.lstat(path);
            if (linked && path === root) entry.isSymbolicLink = () => true;
            return entry;
          },
          async readdir(path) {
            const files = await REAL_IO.readdir(path);
            if (path === root && operation === "create") linked = true;
            return files;
          },
          async access(path, mode) {
            await REAL_IO.access(path, mode);
            if (path === root && operation === "replace") linked = true;
          },
          async link(from, to) {
            if (operation !== "clean up") return REAL_IO.link(from, to);
            linked = true;
            throw new Error("stopped");
          },
          async writeNew(path, data) {
            if (linked && path.startsWith(root)) writes.push("write");
            await REAL_IO.writeNew(path, data);
          },
          async unlink(path) {
            if (linked && path.startsWith(root)) writes.push("unlink");
            await REAL_IO.unlink(path);
          },
        }),
      ).rejects.toThrow();
      expect(linked).toBe(true);
      expect(writes).toEqual([]);
    },
  );

  it("preserves a temporary file it failed to claim or that somebody replaced", async () => {
    for (const replaced of [false, true]) {
      const dir = project();
      await expect(
        saveDraft(dir, key, draft(), null, {
          async writeNew(path, bytes) {
            if (!replaced && isDraftTemp(dir, path)) writeFileSync(path, "winner");
            await REAL_IO.writeNew(path, bytes);
          },
          async link(from) {
            writeFileSync(join(dir, "new"), "winner");
            renameSync(join(dir, "new"), from);
            throw Object.assign(new Error("write failed"), { code: "EIO" });
          },
        }),
      ).rejects.toThrow();
      expect(readFileSync(onlyFile(dir), "utf8")).toBe("winner");
    }
  });

  it("never publishes somebody else's replacement for a staged proposal", async () => {
    const dir = project();
    const revision = await saveDraft(dir, key, draft(), null);
    const path = onlyFile(dir);
    let taken = "";
    await expect(
      saveDraft(dir, key, draft("Replacement"), revision, {
        async writeNew(tmp, bytes) {
          await REAL_IO.writeNew(tmp, bytes);
          if (tmp.startsWith(folder(dir)) && tmp.endsWith(".tmp")) {
            taken = tmp;
            writeFileSync(join(dir, "new"), "another writer");
            renameSync(join(dir, "new"), tmp);
          }
        },
      }),
    ).rejects.toMatchObject({ code: "changed" });
    expect(readFileSync(taken, "utf8")).toBe("another writer");
    expect(existsSync(path)).toBe(true);
    expect(await readDraft(dir, key)).toEqual({ draft: draft(), revision });
  });

  it.each(["replacement", "same-size rewrite", "new link"])(
    "keeps the earlier draft when the staged proposal changes during the last read (%s)",
    async (how) => {
      const dir = project();
      const revision = await saveDraft(dir, key, draft(), null);
      const file = onlyFile(dir);
      const other = join(dir, "other");
      let tmp = "";
      let altered = false;
      const result = saveDraft(dir, key, draft("Our title"), revision, {
        async writeNew(path, bytes) {
          await REAL_IO.writeNew(path, bytes);
          if (path.startsWith(folder(dir)) && path.endsWith(".tmp")) tmp = path;
        },
        async lstat(path) {
          const entry = await REAL_IO.lstat(path);
          // Simulate a drive whose timestamps can't distinguish two consecutive writes.
          if (path === tmp) Object.assign(entry, { mtimeMs: 10, ctimeMs: 10 });
          return entry;
        },
        async readFile(path, limit) {
          const bytes = await REAL_IO.readFile(path, limit);
          if (tmp && !altered && path === file) {
            altered = true;
            const rewrite = readFileSync(tmp, "utf8").replace("Our title", "Alt title");
            if (how === "new link") linkSync(tmp, other);
            else if (how === "same-size rewrite") writeFileSync(tmp, rewrite);
            else {
              writeFileSync(other, rewrite);
              renameSync(other, tmp);
            }
          }
          return bytes;
        },
      });
      await expect(result).rejects.toMatchObject({ code: "changed" });
      expect(altered).toBe(true);
      expect(await readDraft(dir, key)).toEqual({ draft: draft(), revision });
      if (how === "new link") expect(readFileSync(other, "utf8")).toContain("Our title");
      else expect(readFileSync(tmp, "utf8")).toContain("Alt title");
    },
  );

  it("refuses a second link to the staged draft before the first save", async () => {
    const dir = project();
    const other = join(dir, "other");
    await expect(
      saveDraft(dir, key, draft(), null, {
        async readdir(path) {
          const files = await REAL_IO.readdir(path);
          // Another name appears during the last capacity check, after reading our staged bytes.
          const tmp = path === folder(dir) && files.find((name) => name.endsWith(".tmp"));
          if (tmp) linkSync(join(path, tmp), other);
          return files;
        },
      }),
    ).rejects.toMatchObject({ code: "changed" });
    expect(await readDraft(dir, key)).toBeNull();
    expect(readFileSync(other, "utf8")).toContain("New title");
  });

  it.each([false, true])(
    "distinguishes a leftover link from an uncertain first save (read fails %s)",
    async (unverified) => {
      const dir = project();
      const result = saveDraft(dir, key, draft(), null, {
        async unlink(path) {
          if (path.startsWith(folder(dir)) && path.endsWith(".tmp"))
            throw Object.assign(new Error("denied"), { code: "EACCES" });
          return REAL_IO.unlink(path);
        },
        async readFile(path, limit) {
          if (unverified && path.startsWith(folder(dir)) && path.endsWith(".json"))
            throw Object.assign(new Error("could not check"), { code: "EIO" });
          return REAL_IO.readFile(path, limit);
        },
      });
      await expect(result).rejects.toBeInstanceOf(
        unverified ? UnverifiedPublication : PublishedWithTemporaryLink,
      );
      const entries = readdirSync(folder(dir));
      expect(entries).toHaveLength(2);
      for (const name of entries)
        expect(JSON.parse(readFileSync(join(folder(dir), name), "utf8")).draft).toEqual(draft());
      await expect(readDraft(dir, key)).rejects.toMatchObject({ code: "unreadable" });
    },
  );

  it("does not expose a record linked during its read", async () => {
    const dir = project();
    await saveDraft(dir, key, draft(), null);
    const path = onlyFile(dir);
    await expect(
      readDraft(dir, key, {
        async readFile(file, size) {
          const bytes = await REAL_IO.readFile(file, size);
          if (file === path) linkSync(file, join(dir, "other"));
          return bytes;
        },
      }),
    ).rejects.toMatchObject({ code: "unreadable" });
  });

  it("rechecks identity after the last read before replacing or discarding", async () => {
    for (const discard of [false, true]) {
      const dir = project();
      const revision = await saveDraft(dir, key, draft(), null);
      const path = onlyFile(dir);
      const original = readFileSync(path);
      let reads = 0;
      const io = {
        async readFile(file: string, size?: number) {
          const bytes = await REAL_IO.readFile(file, size);
          if (file === path && ++reads === 2) {
            writeFileSync(join(dir, "new"), original);
            renameSync(join(dir, "new"), file);
          }
          return bytes;
        },
      };
      const result = discard
        ? discardDraft(dir, key, revision, io)
        : saveDraft(dir, key, draft("New"), revision, io);
      await expect(result).rejects.toMatchObject({ code: "changed" });
      expect(readFileSync(onlyFile(dir))).toEqual(original);
    }
  });

  it.skipIf(process.platform === "win32")("refuses a project folder that is a link", async () => {
    const source = project();
    const alias = join(project(), "alias");
    symlinkSync(source, alias);
    await expect(saveDraft(alias, key, draft(), null)).rejects.toThrow();
    expect(readdirSync(source)).toEqual([]);
    await saveDraft(source, key, draft(), null);
    await expect(readDraft(alias, key)).rejects.toMatchObject({ code: "unreadable" });
    await expect(listDrafts(alias)).rejects.toMatchObject({ code: "unreadable" });
  });

  it.skipIf(process.platform === "win32")(
    "refuses links in every part of a draft path",
    async () => {
      const other = project();
      await saveDraft(other, key, draft(), null);
      const source = onlyFile(other);
      const before = readFileSync(source);
      for (const part of ["local", "folder", "file", "hard"]) {
        const dir = project();
        const current = await saveDraft(dir, key, draft(), null);
        const path = onlyFile(dir);
        const target =
          part === "local" ? join(dir, LOCAL_DIR) : part === "folder" ? folder(dir) : path;
        rmSync(target, { recursive: true });
        if (part === "hard") linkSync(source, path);
        else
          symlinkSync(
            part === "local" ? join(other, LOCAL_DIR) : part === "folder" ? folder(other) : source,
            target,
          );
        await expect(readDraft(dir, key)).rejects.toMatchObject({ code: "unreadable" });
        await expect(saveDraft(dir, key, draft(), null)).rejects.toThrow();
        await expect(discardDraft(dir, key, current)).rejects.toThrow();
        expect(readFileSync(source)).toEqual(before);
      }
    },
  );
});

describe("an unreadable draft", () => {
  it("is listed by its file, and the creator discards it by that name alone", async () => {
    const dir = project();
    await saveDraft(dir, key, draft(), null);
    const path = onlyFile(dir);
    const name = basename(path);
    writeFileSync(path, "{");
    const other = await saveDraft(dir, { ...key, id: "Other" }, draft(), null);
    expect(await listDrafts(dir)).toContainEqual({ problem: "unreadable", file: name });
    const readable = (await listDrafts(dir)).find((d) => "revision" in d && d.revision === other);
    expect(readable).toBeDefined();
    for (const bad of ["../project.json", join(folder(dir), name), name.slice(1), 7, undefined])
      await expect(discardUnreadableDraft(dir, bad)).rejects.toMatchObject({ code: "invalid" });
    const readableName = readdirSync(folder(dir)).find((f) => f.endsWith(".json") && f !== name);
    await expect(discardUnreadableDraft(dir, readableName)).rejects.toMatchObject({
      code: "changed",
    });
    await discardUnreadableDraft(dir, name);
    expect(existsSync(path)).toBe(false);
    expect(await listDrafts(dir)).toEqual([expect.objectContaining({ id: "Other" })]);
    await expect(readDraft(dir, key)).rejects.toMatchObject({ code: "discarded" });
    await expect(discardUnreadableDraft(dir, name)).rejects.toMatchObject({ code: "missing" });
  });

  it("lists the first ones when files put there by hand are too many, and the next as one goes", async () => {
    const dir = project();
    await saveDraft(dir, key, draft(), null);
    const mine = basename(onlyFile(dir));
    const byHand = Array.from(
      { length: MAX_DRAFTS },
      (_, i) => `${String(i).padStart(64, "0")}.json`,
    );
    for (const name of byHand) writeFileSync(join(folder(dir), name), "{");
    const problem = (file: string) => ({ problem: "unreadable", file });
    expect(await waitingDrafts(dir)).toEqual([...byHand, mine].sort());
    expect(await listDrafts(dir)).toEqual(byHand.map(problem));
    await discardUnreadableDraft(dir, byHand[0]);
    expect(await listDrafts(dir)).toEqual([
      ...byHand.slice(1).map(problem),
      expect.objectContaining({ id: key.id }),
    ]);
  });

  it("stops blocking agents once the creator discards it", async () => {
    const dir = project();
    for (let i = 0; i < MAX_DRAFTS; i++)
      await saveDraft(dir, { ...key, id: `r${i}` }, draft(), null);
    const broken = readdirSync(folder(dir)).sort()[0] as string;
    writeFileSync(join(folder(dir), broken), "{");
    await expect(saveDraft(dir, { ...key, id: "new" }, draft(), null)).rejects.toMatchObject({
      code: "full",
    });
    await discardUnreadableDraft(dir, broken);
    await expect(saveDraft(dir, { ...key, id: "new" }, draft(), null)).resolves.toMatch(
      /^[a-f0-9]{64}$/,
    );
  });
});

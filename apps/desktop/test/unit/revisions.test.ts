/**
 * Revisions (#248): `kinetic inspect` hands an agent the revision it read (the first 16 hex digits
 * of SHA-256 of project.json's bytes) and keeps those bytes in `.kinetic/revisions/<rev>.json`,
 * the newest 32, so a later write can be checked against them. Nothing is read or written through
 * a link a shared project brings.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  keepRevision,
  keptRevisions,
  newReadId,
  parseBase,
  readRevision,
  revisionOf,
} from "../../src/main/revisions.js";

const dirs: string[] = [];
const project = () => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-revisions-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const bytes = (text: string) => new TextEncoder().encode(text);

describe("revisions", () => {
  it("a revision is 16 hex digits, the same for the same bytes", () => {
    const rev = revisionOf(bytes('{"a":1}\n'));
    expect(rev).toMatch(/^[0-9a-f]{16}$/);
    expect(revisionOf(bytes('{"a":1}\n'))).toBe(rev);
    expect(revisionOf(bytes('{"a":2}\n'))).not.toBe(rev);
  });

  it("a kept revision reads back its bytes, in .kinetic with its .gitignore", async () => {
    const dir = project();
    const b = bytes('{"a":1}\n');
    const rev = await keepRevision(dir, b);
    expect(rev).toBe(revisionOf(b));
    expect(readFileSync(join(dir, ".kinetic", ".gitignore"), "utf8")).toBe("*\n");
    expect([...((await readRevision(dir, rev)) ?? [])]).toEqual([...b]);
  });

  it("keeping 33 revisions leaves the newest 32", async () => {
    const dir = project();
    const revs: string[] = [];
    for (let i = 0; i < 33; i++) revs.push(await keepRevision(dir, bytes(`{"n":${i}}\n`)));
    expect(readdirSync(join(dir, ".kinetic", "revisions")).length).toBe(32);
    expect(await readRevision(dir, revs[0] as string)).toBeNull();
    for (const rev of revs.slice(1)) expect(await readRevision(dir, rev), rev).not.toBeNull();
  });

  it("after the clock was set back, what was kept before goes first", async () => {
    const dir = project();
    const folder = join(dir, ".kinetic", "revisions");
    const keep = (n: number) => keepRevision(dir, bytes(`{"n":${n}}\n`));
    for (let i = 0; i < 32; i++) {
      const later = new Date(Date.now() + 3_600_000 + i * 1000);
      utimesSync(join(folder, `${await keep(i)}.json`), later, later);
    }
    const now = [await keep(100), await keep(101), await keep(102)];
    for (const rev of now) expect(await readRevision(dir, rev), rev).not.toBeNull();
    expect(readdirSync(folder).length).toBe(32);
  });

  it.each([
    ["", false],
    [", also when the time of the one just kept can't be read", true],
  ])("the newest stay on a drive whose clock is ahead of this computer's%s", async (_, blind) => {
    const dir = project();
    let kept = "";
    const lstat = async (path: string) => {
      if (blind && path.endsWith(`${kept}.json`)) throw new Error("no time");
      const { mtimeMs } = await (await import("node:fs/promises")).lstat(path);
      const mode = { isDirectory: () => !path.endsWith(".json"), isSymbolicLink: () => false };
      return { ...mode, isFile: () => path.endsWith(".json"), mtimeMs: mtimeMs + 3_600_000 };
    };
    const revs: string[] = [];
    for (let i = 0; i < 40; i++) {
      kept = revisionOf(bytes(`{"n":${i}}\n`));
      const rev = await keepRevision(dir, bytes(`{"n":${i}}\n`), { lstat } as never);
      // a second apart, whatever the folder's own times are rounded to
      const at = new Date(Date.now() - (40 - i) * 1000);
      utimesSync(join(dir, ".kinetic", "revisions", `${rev}.json`), at, at);
      revs.push(rev);
    }
    for (const rev of revs.slice(-32)) expect(await readRevision(dir, rev), rev).not.toBeNull();
  });

  it("a folder of revisions that can't be read counts as one unreadable revision", async () => {
    const dir = project();
    mkdirSync(join(dir, ".kinetic"));
    writeFileSync(join(dir, ".kinetic", "revisions"), "no folder");
    expect(await keptRevisions(dir)).toEqual([null]);
  });

  it("an unknown or malformed revision reads as none", async () => {
    const dir = project();
    expect(await readRevision(dir, "0123456789abcdef")).toBeNull();
    await keepRevision(dir, bytes("{}\n"));
    writeFileSync(join(dir, "x.json"), "{}");
    for (const rev of [
      "0123456789abcdef",
      "../x",
      "../../x",
      "",
      "ABCDEF0123456789",
      "x".repeat(16),
    ])
      expect(await readRevision(dir, rev), rev).toBeNull();
  });

  it("never reads or writes through a link: the revisions folder or a revision file", async () => {
    const outside = project();
    // .kinetic/revisions is a link to a folder outside the project
    const a = project();
    mkdirSync(join(a, ".kinetic"));
    symlinkSync(outside, join(a, ".kinetic", "revisions"));
    await expect(keepRevision(a, bytes("{}\n"))).rejects.toThrow(/link/);
    expect(readdirSync(outside)).toEqual([]);
    writeFileSync(join(outside, `${revisionOf(bytes("{}\n"))}.json`), "{}\n");
    expect(await readRevision(a, revisionOf(bytes("{}\n")))).toBeNull();
    // a revision file that is a link to a file outside
    const b = project();
    await keepRevision(b, bytes("{}\n"));
    const rev = revisionOf(bytes("secret"));
    writeFileSync(join(outside, "secret"), "secret");
    symlinkSync(join(outside, "secret"), join(b, ".kinetic", "revisions", `${rev}.json`));
    expect(await readRevision(b, rev)).toBeNull();
    // keeping it again replaces the link itself, never the file it points at
    await keepRevision(b, bytes("secret"));
    expect(readFileSync(join(outside, "secret"), "utf8")).toBe("secret");
    expect(existsSync(join(b, ".kinetic", "revisions", `${rev}.json`))).toBe(true);
    expect(new TextDecoder().decode((await readRevision(b, rev)) ?? undefined)).toBe("secret");
  });

  it("two reads of the same bytes have their own ids, and share one file (#399)", async () => {
    const dir = project();
    const rev = await keepRevision(dir, bytes("{}\n"));
    expect(await keepRevision(dir, bytes("{}\n"))).toBe(rev);
    const ids = [newReadId(rev), newReadId(rev)];
    expect(ids[0]).not.toBe(ids[1]);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{16}-[0-9a-f]{15}$/);
      expect(parseBase(id)).toEqual({ revision: rev, read: expect.any(Number) });
    }
    expect(readdirSync(join(dir, ".kinetic", "revisions"))).toEqual([`${rev}.json`]);
  });

  it("an id says when its read was made; two in one millisecond still differ", () => {
    const rev = "0123456789abcdef";
    const at = Date.now();
    const ids = [newReadId(rev, at), newReadId(rev, at)];
    expect(ids[0]).not.toBe(ids[1]);
    for (const id of ids) expect(parseBase(id)).toEqual({ revision: rev, read: at });
  });

  it("a base is a bare revision or a read id, nothing else", () => {
    const rev = "0123456789abcdef";
    expect(parseBase(rev)).toEqual({ revision: rev });
    for (const bad of [
      "",
      "../x",
      `${rev}-`,
      `${rev}-abc`,
      `${rev}-${"A".repeat(15)}`,
      `${rev}-${"a".repeat(14)}`,
      `${rev}-${"a".repeat(16)}`,
      `${rev}-${"a".repeat(15)}\n`,
      `${rev}abcdef`,
      `-abcdef`,
    ])
      expect(parseBase(bad), JSON.stringify(bad)).toBeNull();
  });
});

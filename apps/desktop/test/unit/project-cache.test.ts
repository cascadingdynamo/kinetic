/**
 * The project's cache folder (plan Task 39): `<project>/.kinetic/cache/<name>`, view data such as
 * a sound's waveform peaks. Never project data: `.kinetic` is made with its `.gitignore` (`*`), a
 * name is one plain file name (no path part), and nothing is read or written through a link a
 * shared project brings.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readCache, writeCache } from "../../src/main/project-cache.js";

const dirs: string[] = [];
const project = () => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-cache-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("the project's cache folder", () => {
  it("a write lands in .kinetic/cache (with .kinetic's .gitignore) and reads back", async () => {
    const dir = project();
    await writeCache({}, dir, "waveform-ab12.bin", Uint8Array.from([1, 2, 3]));
    expect([...readFileSync(join(dir, ".kinetic", "cache", "waveform-ab12.bin"))]).toEqual([
      1, 2, 3,
    ]);
    expect(readFileSync(join(dir, ".kinetic", ".gitignore"), "utf8")).toBe("*\n");
    expect([...((await readCache({}, dir, "waveform-ab12.bin")) ?? [])]).toEqual([1, 2, 3]);
    // written again: the new bytes
    await writeCache({}, dir, "waveform-ab12.bin", Uint8Array.from([9]));
    expect([...((await readCache({}, dir, "waveform-ab12.bin")) ?? [])]).toEqual([9]);
  });

  it("sweeps abandoned legacy partials but keeps unrelated files", async () => {
    const dir = project();
    await writeCache({}, dir, "first.bin", Uint8Array.of(1));
    const cache = join(dir, ".kinetic", "cache");
    const old = join(cache, ".partial-123-ab123456");
    const other = join(cache, ".partial-not-ours");
    writeFileSync(old, "interrupted");
    writeFileSync(other, "mine");
    await writeCache({}, dir, "next.bin", Uint8Array.of(2));
    expect(() => readFileSync(old)).toThrow(/ENOENT/);
    expect(readFileSync(other, "utf8")).toBe("mine");
  });

  it("a missing file, or no cache folder yet, reads as none", async () => {
    const dir = project();
    expect(await readCache({}, dir, "waveform-none.bin")).toBeNull();
    await writeCache({}, dir, "other.bin", Uint8Array.from([1]));
    expect(await readCache({}, dir, "waveform-none.bin")).toBeNull();
  });

  it("a name with a path part, or not a plain name, is refused", async () => {
    const dir = project();
    for (const name of ["../x.bin", "a/b.bin", "a\\b.bin", "..", ".hidden", "", "x".repeat(200)]) {
      await expect(writeCache({}, dir, name, Uint8Array.from([1])), name).rejects.toThrow();
      await expect(readCache({}, dir, name), name).rejects.toThrow();
    }
  });

  it("never reads or writes through a link: .kinetic, cache or the file itself", async () => {
    const outside = project();
    // .kinetic/cache is a link to a folder outside the project
    const a = project();
    mkdirSync(join(a, ".kinetic"));
    symlinkSync(outside, join(a, ".kinetic", "cache"));
    await expect(writeCache({}, a, "w.bin", Uint8Array.from([1]))).rejects.toThrow(/link/);
    // the file is a link to a file outside
    const b = project();
    writeFileSync(join(outside, "secret.bin"), "secret");
    await writeCache({}, b, "x.bin", Uint8Array.from([1]));
    symlinkSync(join(outside, "secret.bin"), join(b, ".kinetic", "cache", "w.bin"));
    expect(await readCache({}, b, "w.bin")).toBeNull();
    // a write replaces the link itself, never the file it points at
    await writeCache({}, b, "w.bin", Uint8Array.from([7]));
    expect(readFileSync(join(outside, "secret.bin"), "utf8")).toBe("secret");
    expect([...((await readCache({}, b, "w.bin")) ?? [])]).toEqual([7]);
  });
});

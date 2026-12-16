/**
 * The project's cache folder (plan Task 39): `<project>/.kinetic/cache/<name>`, view data such as
 * a sound's waveform peaks. Never project data: `.kinetic` is made with its `.gitignore` (`*`), a
 * name is one plain file name (no path part), and nothing is read or written through a link a
 * shared project brings.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REAL_IO } from "../../src/main/atomic-file.js";
import { readCache, writeCache } from "../../src/main/project-cache.js";
import { MAX_WAVEFORM_MINUTES } from "../../src/shared/waveform-limits.js";
import { PEAKS_PER_SECOND, writePeaksFile } from "../../src/ui/panels/timeline/waveform/peaks.js";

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

  it("allows exactly a full recording and skips oversized waveforms before reading (#359)", async () => {
    const dir = project();
    const name = `waveform-${"a".repeat(64)}.bin`;
    const full = writePeaksFile({
      perSecond: PEAKS_PER_SECOND,
      peaks: new Uint8Array(MAX_WAVEFORM_MINUTES * 60 * PEAKS_PER_SECOND),
    });
    await writeCache({}, dir, name, full);
    expect((await readCache({}, dir, name))?.byteLength).toBe(full.length);
    const over = new Uint8Array(full.length + 1);
    await writeCache({}, dir, name, over);
    const readFile = vi.fn(REAL_IO.readFile);
    expect(await readCache({ readFile }, dir, name)).toBeNull();
    expect(readFile).not.toHaveBeenCalled();
    await writeCache({}, dir, "other.bin", over);
    expect((await readCache({}, dir, "other.bin"))?.byteLength).toBe(over.length);
    // A custom reader that ignores the bound must never send oversized bytes to the page.
    await writeCache({}, dir, name, full);
    const unchecked = async () => Buffer.from(over);
    expect((await readCache({ readFile: unchecked }, dir, name))?.byteLength).toBeUndefined();
    // The file grows after the directory entry was checked.
    const grow = vi.fn(async (...args: Parameters<typeof REAL_IO.readFile>) => {
      writeFileSync(args[0], over);
      return REAL_IO.readFile(...args);
    });
    expect(await readCache({ readFile: grow }, dir, name)).toBeNull();
    // The limit goes with the read, and the open file itself is refused: nothing is buffered.
    expect(grow).toHaveBeenCalledWith(expect.any(String), full.length);
    await expect(
      REAL_IO.readFile(join(dir, ".kinetic", "cache", name), full.length),
    ).rejects.toThrow("within the size limit");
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

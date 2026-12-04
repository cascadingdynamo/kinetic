/** The file-I/O seam: `slowIo` delays every step of a `FileIo` and changes nothing else. */
import { describe, expect, it, vi } from "vitest";
import { type FileIo, ioOf, slowIo } from "../../src/main/atomic-file.js";

describe("slowIo", () => {
  it("waits the given time before the real call, then passes the arguments on once", async () => {
    const writeFile = vi.fn(async () => {});
    const io = slowIo(ioOf({ writeFile }), 50);
    const t0 = Date.now();
    const p = io.writeFile("/x/y", "data");
    expect(writeFile).not.toHaveBeenCalled();
    await p;
    expect(Date.now() - t0).toBeGreaterThanOrEqual(45);
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writeFile).toHaveBeenCalledWith("/x/y", "data");
  });

  it("delays every member and returns the inner result", async () => {
    const inner: FileIo = {
      rename: vi.fn(async () => {}),
      writeFile: vi.fn(async () => {}),
      readFile: vi.fn(async () => Buffer.from("a")),
      rm: vi.fn(async () => {}),
      realpath: vi.fn(async () => "/real"),
      stat: vi.fn(async () => ({ mode: 0o644, mtimeMs: 0, size: 0 })),
      access: vi.fn(async () => {}),
      chmod: vi.fn(async () => {}),
      writeNew: vi.fn(async () => {}),
      unlink: vi.fn(async () => {}),
      link: vi.fn(async () => {}),
      lstat: vi.fn(async () => ({ isSymbolicLink: () => false, isDirectory: () => false })),
      mkdir: vi.fn(async () => {}),
      readdir: vi.fn(async () => ["x"]),
    };
    const io = slowIo(inner, 10);
    expect(await io.realpath("/p")).toBe("/real");
    expect(await io.stat("/p")).toEqual({ mode: 0o644, mtimeMs: 0, size: 0 });
    expect(await io.readdir("/d")).toEqual(["x"]);
    await io.mkdir("/d", true);
    expect(inner.mkdir).toHaveBeenCalledWith("/d", true);
    expect((await io.readFile("/p")).toString()).toBe("a");
    await io.rename("a", "b");
    await io.rm("a");
    await io.access("a", 2);
    await io.chmod("a", 0o600);
    expect(inner.access).toHaveBeenCalledWith("a", 2);
    expect(inner.chmod).toHaveBeenCalledWith("a", 0o600);
  });

  it("passes a failure through after the wait", async () => {
    const io = slowIo(ioOf({ rm: async () => Promise.reject(new Error("no")) }), 5);
    await expect(io.rm("a")).rejects.toThrow("no");
  });

  it("keeps `this` for a class-based io", async () => {
    class Counting implements FileIo {
      calls = 0;
      private bump() {
        this.calls++;
      }
      rename = async () => this.bump();
      async writeFile() {
        this.bump();
      }
      async writeNew() {
        this.bump();
      }
      async readFile() {
        this.bump();
        return Buffer.from("");
      }
      async rm() {
        this.bump();
      }
      async realpath(p: string) {
        this.bump();
        return p;
      }
      async stat() {
        this.bump();
        return { mode: 0, mtimeMs: 0, size: 0 };
      }
      async access() {
        this.bump();
      }
      async chmod() {
        this.bump();
      }
      async unlink() {
        this.bump();
      }
      async link() {
        this.bump();
      }
      async lstat() {
        this.bump();
        return { isSymbolicLink: () => false, isDirectory: () => false };
      }
      async mkdir() {
        this.bump();
      }
      async readdir() {
        this.bump();
        return [];
      }
    }
    const inner = new Counting();
    const io = slowIo(inner, 1);
    await io.writeFile("a", "b");
    await io.realpath("a");
    await io.rm("a");
    expect(inner.calls).toBe(3);
  });
});

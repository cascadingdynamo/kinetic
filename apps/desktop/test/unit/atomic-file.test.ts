/** The file-I/O seam: `slowIo` delays every step of a `FileIo` and changes nothing else. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  type FileIo,
  ioOf,
  numberedName,
  REAL_IO,
  slowIo,
  unlinkWithRetry,
  writeTextAtomic,
} from "../../src/main/atomic-file.js";

describe("slowIo", () => {
  it("waits the given time before the real call, then passes the arguments on once", async () => {
    const writeFile = vi.fn(async () => {});
    const io = slowIo(ioOf({ writeFile }), 50);
    const t0 = Date.now();
    const p = io.writeFile("/x/y", "data");
    expect(writeFile).not.toHaveBeenCalled();
    await p;
    // timing-budget: slowIo's own delay, a lower bound (a timer never fires much before its time)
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
      lstat: vi.fn(async () => ({
        isSymbolicLink: () => false,
        isDirectory: () => false,
        isFile: () => true,
        size: 0,
      })),
      mkdir: vi.fn(async () => {}),
      readdir: vi.fn(async () => ["x"]),
      firstEntry: vi.fn(async () => "x"),
      readlink: vi.fn(async () => "t"),
      rmdir: vi.fn(async () => {}),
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
        return {
          isSymbolicLink: () => false,
          isDirectory: () => false,
          isFile: () => true,
          size: 0,
        };
      }
      async mkdir() {
        this.bump();
      }
      async readdir() {
        this.bump();
        return [];
      }
      async firstEntry() {
        this.bump();
        return undefined;
      }
      async readlink() {
        this.bump();
        return "";
      }
      async rmdir() {
        this.bump();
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

describe("writeTextAtomic", () => {
  it.skipIf(process.platform === "win32")(
    "finds a dangling link's target through the io, so a test's io sees every step",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "kinetic-atomic-"));
      try {
        const link = join(dir, "settings.json");
        symlinkSync(join(dir, "real.json"), link);
        const readlink = vi.fn((p: string) => REAL_IO.readlink(p));
        await writeTextAtomic(link, "x", ioOf({ readlink }));
        expect(readlink).toHaveBeenCalledWith(link);
        expect(readFileSync(join(dir, "real.json"), "utf8")).toBe("x");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

describe("numberedName", () => {
  it("names the first copy with the suffix alone, then counts from the given second number", () => {
    const backup = numberedName("/p/project.json", ".backup", 1);
    expect([1, 2, 3].map(backup)).toEqual([
      "/p/project.json.backup",
      "/p/project.json.backup.1",
      "/p/project.json.backup.2",
    ]);
    const corrupt = numberedName("/s/settings.json", ".corrupt", 2);
    expect([1, 2, 3].map(corrupt)).toEqual([
      "/s/settings.json.corrupt",
      "/s/settings.json.corrupt.2",
      "/s/settings.json.corrupt.3",
    ]);
  });
});

describe("REAL_IO.rmdir", () => {
  it("removes an empty folder and refuses one with a file in it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-rmdir-"));
    try {
      const empty = join(dir, "empty");
      const full = join(dir, "full");
      mkdirSync(empty);
      mkdirSync(full);
      writeFileSync(join(full, "keep.txt"), "x");
      await REAL_IO.rmdir(empty);
      expect(existsSync(empty)).toBe(false);
      await expect(REAL_IO.rmdir(full)).rejects.toThrow();
      expect(readFileSync(join(full, "keep.txt"), "utf8")).toBe("x");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("is delayed by slowIo like every other step", async () => {
    const rmdir = vi.fn(async () => {});
    await slowIo(ioOf({ rmdir }), 1).rmdir("/d");
    expect(rmdir).toHaveBeenCalledWith("/d");
  });
});

describe("unlinkWithRetry", () => {
  const withPlatform = async <T>(platform: string, fn: () => Promise<T>): Promise<T> => {
    const was = Object.getOwnPropertyDescriptor(process, "platform") as PropertyDescriptor;
    Object.defineProperty(process, "platform", { value: platform });
    try {
      return await fn();
    } finally {
      Object.defineProperty(process, "platform", was);
    }
  };
  const refusing = (code: string, times = Number.POSITIVE_INFINITY) => {
    let n = 0;
    const unlink = vi.fn(async () => {
      if (n++ < times) throw Object.assign(new Error(code), { code });
    });
    return unlink;
  };

  it.each(["EACCES", "EPERM"])(
    "off Windows %s means not allowed: it fails at once, with no wait (48A re-review N5)",
    async (code) => {
      const unlink = refusing(code);
      await withPlatform("linux", async () => {
        await expect(unlinkWithRetry(ioOf({}), "/x/y", unlink)).rejects.toThrow(code);
      });
      expect(unlink).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["EACCES", "EPERM"])("on Windows %s is a scanner's hold: tried again", async (code) => {
    const unlink = refusing(code, 2);
    await withPlatform("win32", () => unlinkWithRetry(ioOf({}), "/x/y", unlink));
    expect(unlink).toHaveBeenCalledTimes(3);
  });

  it("EBUSY is tried again everywhere", async () => {
    const unlink = refusing("EBUSY", 1);
    await withPlatform("linux", () => unlinkWithRetry(ioOf({}), "/x/y", unlink));
    expect(unlink).toHaveBeenCalledTimes(2);
  });
});

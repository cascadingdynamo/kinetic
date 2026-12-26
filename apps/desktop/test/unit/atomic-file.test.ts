/** The file-I/O seam: `slowIo` delays every step of a `FileIo` and changes nothing else. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { lstat, open, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  copyToFreeSync,
  type FileIo,
  ioOf,
  jsonFileText,
  MAX_SETTINGS_FILE_BYTES,
  numberedName,
  parseJsonText,
  placeAtFree,
  REAL_IO,
  readStoreSync,
  replaceIfUnchanged,
  slowIo,
  TargetChanged,
  unlinkWithRetry,
  writeJsonAtomic,
  writeJsonSync,
  writeTextAtomic,
} from "../../src/main/atomic-file.js";

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return { ...real, open: vi.fn(real.open), lstat: vi.fn(real.lstat), unlink: vi.fn(real.unlink) };
});

describe("exclusive file creation", () => {
  let dir: string;
  let path: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "kinetic-new-"));
    path = join(dir, "settings.json.pending");
  });
  afterEach(() => {
    vi.mocked(open).mockRestore();
    vi.mocked(lstat).mockRestore();
    vi.mocked(unlink).mockRestore();
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes a free name once and refuses to overwrite it", async () => {
    await REAL_IO.writeNew(path, "first");
    await expect(REAL_IO.writeNew(path, "second")).rejects.toMatchObject({ code: "EEXIST" });
    expect(readFileSync(path, "utf8")).toBe("first");
  });

  it.each([
    ["writeFile", "ours"],
    ["sync", "ours"],
    ["writeFile", "replaced"],
    ["sync", "replaced"],
    ["sync", "unknown identity"],
    ["sync", "stat failed"],
    ["sync", "cleanup failed"],
  ] as const)("a failed %s only cleans up the file it created (%s)", async (step, situation) => {
    const failure = Object.assign(new Error("full"), { code: "ENOSPC" });
    const handle = await open(path, "wx");
    vi.mocked(open).mockResolvedValueOnce(handle);
    vi.spyOn(handle, step).mockImplementationOnce(async () => {
      if (step === "writeFile") await handle.write("part");
      if (situation === "replaced") {
        renameSync(path, join(dir, "first"));
        writeFileSync(path, "next", { flag: "wx" });
      } else if (situation === "unknown identity") {
        const unknown = await handle.stat({ bigint: true });
        unknown.ino = 0n;
        vi.spyOn(handle, "stat").mockResolvedValueOnce(unknown);
        vi.mocked(lstat).mockResolvedValueOnce(unknown);
      } else if (situation === "stat failed") {
        vi.spyOn(handle, "stat").mockRejectedValueOnce(new Error("stat failed"));
      } else if (situation === "cleanup failed") {
        vi.mocked(unlink).mockRejectedValueOnce(new Error("unlink failed"));
      }
      throw failure;
    });
    await expect(REAL_IO.writeNew(path, "mine")).rejects.toBe(failure);
    expect(handle.fd).toBe(-1);
    if (situation === "ours") expect(existsSync(path)).toBe(false);
    else expect(readFileSync(path, "utf8")).toBe(situation === "replaced" ? "next" : "mine");
  });
});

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
    const stamp = { plain: true, dev: 1n, ino: 2n, size: 3n, mtimeNs: 4n };
    const file = {
      stamp: vi.fn(async () => stamp),
      read: vi.fn(async () => 1),
      append: vi.fn(async () => {}),
      sync: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
    };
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
      open: vi.fn(async () => file),
      stamp: vi.fn(async () => stamp),
      freeBytes: vi.fn(async () => 5),
    };
    const io = slowIo(inner, 10);
    const opened = await io.open("/p", "read");
    const before = Date.now();
    expect(await opened.read(new Uint8Array(1), 7)).toBe(1);
    // timing-budget: slowIo's own delay, a lower bound: each piece of an open file waits too
    expect(Date.now() - before).toBeGreaterThanOrEqual(8);
    expect(await opened.stamp()).toBe(stamp);
    await opened.append(new Uint8Array(1));
    await opened.sync();
    await opened.close();
    expect(file.read).toHaveBeenCalledWith(new Uint8Array(1), 7);
    for (const step of [file.append, file.sync, file.close]) expect(step).toHaveBeenCalledOnce();
    expect(await io.stamp("/p")).toBe(stamp);
    expect(await io.freeBytes("/p")).toBe(5);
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
      async open() {
        this.bump();
        return REAL_IO.open("nowhere", "read");
      }
      async stamp() {
        this.bump();
        return { plain: true, dev: 1n, ino: 1n, size: 0n, mtimeNs: 0n };
      }
      async freeBytes() {
        this.bump();
        return 0;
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

describe("writeTextAtomic: a long file name (#257)", () => {
  it("writes a file whose name leaves no room for the temp file's suffix", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-atomic-"));
    try {
      // the settings export writes to whatever name the save dialog gave, up to the OS's limit
      const file = join(dir, `${"汉".repeat(83)}.json`); // 254 bytes
      const writes: string[] = [];
      const writeFile = vi.fn((p: string, d: string | Uint8Array) => {
        writes.push(p);
        return REAL_IO.writeFile(p, d);
      });
      await writeTextAtomic(file, "x", ioOf({ writeFile }));
      expect(readFileSync(file, "utf8")).toBe("x");
      expect(readdirSync(dir)).toEqual([`${"汉".repeat(83)}.json`]);
      expect(writes[0]).not.toBe(file);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

it("checks the file and size before reading outside choices at shutdown", () => {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-ending-"));
  const file = join(dir, "settings.json");
  try {
    expect(() => readStoreSync(dir)).toThrow();
    writeFileSync(file, "held");
    expect(readStoreSync(file).toString()).toBe("held");
    truncateSync(file, MAX_SETTINGS_FILE_BYTES + 1);
    expect(() => readStoreSync(file)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("copyToFreeSync", () => {
  it("keeps an existing copy and refuses a pending file larger than the store limit", () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-ending-"));
    const pending = join(dir, "settings.json.pending");
    const name = numberedName(pending, ".stale", 2);
    try {
      writeFileSync(name(1), "old");
      writeFileSync(pending, "held");
      expect(copyToFreeSync(pending, name)).toBe(name(2));
      expect(readFileSync(name(1), "utf8")).toBe("old");
      expect(readFileSync(name(2), "utf8")).toBe("held");
      truncateSync(pending, MAX_SETTINGS_FILE_BYTES + 1);
      expect(() => copyToFreeSync(pending, name)).toThrow();
      expect(existsSync(name(3))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("replaceIfUnchanged", () => {
  it.each(["first", "busy"])(
    "checks the other files before the last read on a %s try",
    async (attempt) => {
      const dir = mkdtempSync(join(tmpdir(), "kinetic-recheck-"));
      const path = join(dir, "project.json");
      const steps: string[] = [];
      const io = ioOf({
        readFile: async (file) => {
          steps.push("read");
          return REAL_IO.readFile(file);
        },
        rename: async (from, to) => {
          steps.push("rename");
          if (attempt === "busy" && steps.filter((s) => s === "rename").length === 1)
            throw Object.assign(new Error("busy"), { code: "EBUSY" });
          await REAL_IO.rename(from, to);
        },
      });
      try {
        writeFileSync(path, "old");
        const result = await replaceIfUnchanged(
          path,
          Buffer.from("old"),
          Buffer.from("new"),
          io,
          () => "failed",
          undefined,
          async () => {
            steps.push("check");
            if (attempt === "first" || steps.includes("rename")) writeFileSync(path, "other");
            return null;
          },
        );
        expect(result).toBe("changed");
        expect(readFileSync(path, "utf8")).toBe("other");
        expect(steps).toEqual(
          attempt === "first" ? ["check", "read"] : ["check", "read", "rename", "check", "read"],
        );
        expect(readdirSync(dir)).toEqual(["project.json"]);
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

describe("placeAtFree", () => {
  const fail = (code: string) => async () => {
    throw Object.assign(new Error(code), { code });
  };
  const inDir = async (fn: (dir: string, from: string, to: string) => Promise<void>) => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-place-"));
    try {
      const from = join(dir, "from.json");
      writeFileSync(from, "mine");
      await fn(dir, from, join(dir, "to.json"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const names = (dir: string) => ["from.json", "to.json"].filter((n) => existsSync(join(dir, n)));

  it("places the file under the free name and leaves only that name (hard link, then by name)", async () => {
    for (const link of [true, false]) {
      await inDir(async (dir, from, to) => {
        expect(await placeAtFree(REAL_IO, from, to, { link })).toBe("placed");
        expect(names(dir)).toEqual(["to.json"]);
        expect(readFileSync(to, "utf8")).toBe("mine");
      });
    }
  });

  it("a name that is taken is never written over: by the link's EEXIST, or a look that finds a file", async () => {
    // the link's EEXIST answers alone: no look follows it (one that would fail here)
    for (const io of [ioOf({ lstat: fail("EIO") }), ioOf({ link: fail("EXDEV") })]) {
      await inDir(async (dir, from, to) => {
        writeFileSync(to, "theirs");
        expect(await placeAtFree(io, from, to)).toBe("taken");
        expect(names(dir)).toEqual(["from.json", "to.json"]);
        expect(readFileSync(from, "utf8")).toBe("mine");
        expect(readFileSync(to, "utf8")).toBe("theirs");
      });
    }
  });

  it.each(["source", "destination"])(
    "a busy fallback protects a changed %s without reading file contents",
    async (side) => {
      await inDir(async (dir, from, to) => {
        let tries = 0;
        const io = ioOf({
          readFile: fail("EACCES"),
          link: fail("EXDEV"),
          rename: async (a, b) => {
            if (++tries === 1) {
              const other = join(dir, "outside");
              writeFileSync(other, "theirs");
              await REAL_IO.rename(other, side === "source" ? from : to);
              await fail("EBUSY")();
            }
            await REAL_IO.rename(a, b);
          },
        });
        const result = placeAtFree(io, from, to);
        if (side === "source") await expect(result).rejects.toBeInstanceOf(TargetChanged);
        else expect(await result).toBe("taken");
        expect(tries).toBe(1);
        expect(readFileSync(from, "utf8")).toBe(side === "source" ? "theirs" : "mine");
        if (side === "destination") expect(readFileSync(to, "utf8")).toBe("theirs");
        else expect(existsSync(to)).toBe(false);
      });
    },
  );

  it("a look that fails for another cause (EIO) throws and moves nothing (#253)", async () => {
    await inDir(async (dir, from, to) => {
      const rename = vi.fn(REAL_IO.rename);
      const io = ioOf({ link: fail("EXDEV"), lstat: fail("EIO"), rename });
      await expect(placeAtFree(io, from, to)).rejects.toThrow("EIO");
      expect(rename).not.toHaveBeenCalled();
      expect(names(dir)).toEqual(["from.json"]);
    });
  });

  it("when the old name can't be removed, the new one is removed again: never two names", async () => {
    await inDir(async (dir, from, to) => {
      await expect(placeAtFree(REAL_IO, from, to, { unlink: fail("EIO") })).rejects.toThrow("EIO");
      expect(names(dir)).toEqual(["from.json"]);
      expect(readFileSync(from, "utf8")).toBe("mine");
    });
  });
});

describe("parseJsonText", () => {
  it("refuses a file nested far too deep as unreadable, never overflowing (#263)", () => {
    const n = 100_000;
    expect(() => parseJsonText(`{"a": ${"[".repeat(n)}${"]".repeat(n)}}`)).toThrow(
      /^The file is nested too deep \(over 1000 levels\) \(at a\.0\./,
    );
    expect(() => parseJsonText(`{"a": ${"[".repeat(n)}${"]".repeat(n)}}`)).toThrow(SyntaxError);
    expect(parseJsonText('\uFEFF{"a": [[1]]}')).toEqual({ a: [[1]] });
  });
});

describe("jsonFileText", () => {
  it("keeps the original file if even compact JSON is too large, on save and on quit", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-save-limit-"));
    const name = "settings.json";
    const path = join(dir, name);
    try {
      writeFileSync(path, "{}\n");
      // Repeated references give a small in-memory value a large serialized size.
      const block = { text: "x".repeat(MAX_SETTINGS_FILE_BYTES / 1024) };
      const data = Array(1024).fill(block);
      await expect(writeJsonAtomic(dir, name, data, REAL_IO)).rejects.toMatchObject({
        code: "EFBIG",
      });
      expect(writeJsonSync(dir, name, data)).toBe(false);
      expect(readFileSync(path, "utf8")).toBe("{}\n");
      expect(readdirSync(dir)).toEqual([name]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses data nested so deep the file wouldn't read again; anything else as written (#263)", () => {
    const nested = (n: number) => JSON.parse(`{"a": ${"[".repeat(n)}${"]".repeat(n)}}`) as unknown;
    // the file's root is level 1: 999 arrays under it reach level 1000, the most parseJsonText takes
    expect(parseJsonText(jsonFileText(nested(999)))).toEqual(nested(999));
    expect(() => jsonFileText(nested(1000))).toThrow(/^The file would be nested too deep/);
    expect(jsonFileText({ a: 1 })).toBe('{\n  "a": 1\n}\n');
  });
});

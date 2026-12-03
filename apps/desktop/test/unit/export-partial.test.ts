import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { type FileHandle, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  claimPartial,
  EMPTY_PARTIAL_GRACE_MS,
  PARTIAL_TAG,
  partialState,
  pidAlive,
  writeVideo,
} from "../../src/main/export-partial.js";

let dir: string;
let out: string;
let partial: string;
const handles: FileHandle[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-partial-"));
  out = join(dir, "video.mp4");
  partial = `${out}.partial`;
});
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
});

const dead = () => false;
const alive = () => true;
const mark = (pid: number) => `${PARTIAL_TAG}${pid}\n`;
/** The start of an MP4 (also MOV, HEIC, M4A): a box size, then `ftyp`. */
const mp4Head = Buffer.from([0, 0, 0, 0x20, ...Buffer.from("ftypisom"), 0, 0, 2, 0, 1, 2, 3]);
const video = Buffer.concat([mp4Head, Buffer.alloc(1 << 20, 7)]);
/** A video being written by `writeVideo`: the video, then the mark after a newline. */
const writing = (pid: number) => Buffer.concat([video, Buffer.from(`\n${mark(pid)}`)]);

/** Sets `file`'s modified time well past the grace time, as a file a killed export left. */
function makeOld(file: string) {
  const old = new Date(Date.now() - EMPTY_PARTIAL_GRACE_MS - 60_000);
  utimesSync(file, old, old);
}

async function claim(alive_ = dead) {
  const c = await claimPartial(out, { alive: alive_ });
  handles.push(c.handle);
  return c;
}

describe("claimPartial", () => {
  it("with nothing there, creates <out>.partial holding this export's mark", async () => {
    expect((await claim()).path).toBe(partial);
    expect(readFileSync(partial, "utf8")).toBe(mark(process.pid));
  });

  it("removes what a killed export left: its mark alone, a video followed by its mark, or an old empty file", async () => {
    // an empty one is what older versions left; it holds no data
    for (const left of [mark(999_999), writing(999_999), ""]) {
      writeFileSync(partial, left);
      if (left === "") makeOld(partial);
      expect(await partialState(partial, dead)).toBe("stale");
      const c = await claim();
      await c.handle.close();
      expect(readFileSync(partial, "utf8")).toBe(mark(process.pid));
      rmSync(partial);
    }
  });

  it("an empty file only just made is another export's, before its mark is written: kept, and this export stops", async () => {
    // two exports to the same file started at the same instant (issue #90)
    writeFileSync(partial, "");
    expect(await partialState(partial, dead)).toBe("running");
    await expect(claimPartial(out, { alive: dead })).rejects.toThrow(
      `cannot write ${out}: another export to this file is running. Wait for it to finish, or export to another file. If none is running, delete ${partial}.`,
    );
    expect(readFileSync(partial, "utf8")).toBe("");
  });

  it("an empty file counts as left over only once it is older than the grace time", async () => {
    writeFileSync(partial, "");
    const made = statSync(partial).mtimeMs;
    expect(await partialState(partial, dead, () => made + EMPTY_PARTIAL_GRACE_MS - 1)).toBe(
      "running",
    );
    expect(await partialState(partial, dead, () => made + EMPTY_PARTIAL_GRACE_MS + 1)).toBe(
      "stale",
    );
    // a time in the future (a clock set back, a network drive's clock ahead) is not old
    expect(await partialState(partial, dead, () => made - 60_000)).toBe("running");
  });

  it("removes an old empty file", async () => {
    writeFileSync(partial, "");
    makeOld(partial);
    const c = await claim();
    await c.handle.close();
    expect(readFileSync(partial, "utf8")).toBe(mark(process.pid));
  });

  it("a mark from this same process counts as left over", async () => {
    writeFileSync(partial, mark(process.pid));
    expect(await partialState(partial, alive)).toBe("stale");
  });

  it("never removes the file of an export still running, rendering or writing its video", async () => {
    for (const running of [mark(999_999), writing(999_999)]) {
      writeFileSync(partial, running);
      await expect(claimPartial(out, { alive })).rejects.toThrow(
        `cannot write ${out}: another export to this file is running. Wait for it to finish, or export to another file. If none is running, delete ${partial}.`,
      );
      expect(readFileSync(partial)).toEqual(Buffer.from(running));
    }
  });

  it("never touches a user's own file of that name: a video, text", async () => {
    const userFiles = [
      video, // an MP4, MOV or HEIC without our mark
      mp4Head,
      "my notes",
      `${mark(999_999)}and more`, // our mark, but not at the end
      `x${mark(999_999)}`, // not on a line of its own
      Buffer.alloc(3, 1),
    ];
    for (const content of userFiles) {
      writeFileSync(partial, content);
      await expect(claimPartial(out, { alive: dead })).rejects.toThrow(
        `cannot write ${out}: ${partial} already exists and isn't from an export. Move or rename it, then export again.`,
      );
      expect(readFileSync(partial)).toEqual(Buffer.from(content));
    }
  });

  it("never touches a folder, or a file with a second name (hard link)", async () => {
    mkdirSync(partial);
    await expect(claimPartial(out, { alive: dead })).rejects.toThrow("isn't from an export");
    rmSync(partial, { recursive: true });
    const other = join(dir, "elsewhere.bin");
    writeFileSync(other, mark(999_999));
    linkSync(other, partial);
    expect(await partialState(partial, dead)).toBe("foreign");
  });

  // Windows needs developer mode or admin rights to make a symlink
  it.skipIf(process.platform === "win32")(
    "never follows or removes a symlink, even one to a file that looks like ours",
    async () => {
      const target = join(dir, "target.partial");
      writeFileSync(target, mark(999_999));
      symlinkSync(target, partial);
      await expect(claimPartial(out, { alive: dead })).rejects.toThrow("isn't from an export");
      expect(readFileSync(target, "utf8")).toBe(mark(999_999));
    },
  );
});

describe("claimPartial, two exports judging one leftover at once", () => {
  const runningMsg = () =>
    `cannot write ${out}: another export to this file is running. Wait for it to finish, or export to another file. If none is running, delete ${partial}.`;
  const files = () => readdirSync(dir).sort();

  it("never removes the file another export made after this one judged the old one left over", async () => {
    // A and B both judged the killed export's file "stale"; A removed it and made its own first
    for (const aFile of [mark(4242), ""]) {
      writeFileSync(partial, mark(999_999));
      await expect(
        claimPartial(out, {
          alive: dead,
          beforeTakeAside: async () => {
            rmSync(partial);
            writeFileSync(partial, aFile, { flag: "wx" });
          },
        }),
      ).rejects.toThrow(runningMsg());
      expect(readFileSync(partial, "utf8")).toBe(aFile);
      expect(files()).toEqual(["video.mp4.partial"]);
      rmSync(partial);
    }
  });

  it("leaves no stray file when a third export took the name before the moved file could go back", async () => {
    writeFileSync(partial, mark(999_999));
    await expect(
      claimPartial(out, {
        alive: dead,
        rename: async (from, to) => {
          rmSync(partial);
          writeFileSync(partial, mark(4242), { flag: "wx" }); // A's file, moved aside below
          await rename(from, to);
          writeFileSync(partial, mark(4343), { flag: "wx" }); // C's file
        },
      }),
    ).rejects.toThrow(runningMsg());
    expect(readFileSync(partial, "utf8")).toBe(mark(4343));
    expect(files()).toEqual(["video.mp4.partial"]);
  });

  it("goes on when the other export removed the leftover and has not made its own yet", async () => {
    writeFileSync(partial, mark(999_999));
    const c = await claimPartial(out, {
      alive: dead,
      beforeTakeAside: async () => rmSync(partial),
    });
    handles.push(c.handle);
    expect(readFileSync(partial, "utf8")).toBe(mark(process.pid));
    expect(files()).toEqual(["video.mp4.partial"]);
  });

  it("stops as running when the other export made its file between the removal and the create", async () => {
    writeFileSync(partial, mark(999_999));
    let made = false;
    await expect(
      claimPartial(out, {
        alive: dead,
        rename: async (from, to) => {
          await rename(from, to);
          if (!made) {
            made = true;
            writeFileSync(partial, mark(4242), { flag: "wx" });
          }
        },
      }),
    ).rejects.toThrow(runningMsg());
    expect(readFileSync(partial, "utf8")).toBe(mark(4242));
  });

  it("stops as running when the leftover can't be moved (Windows: another process has it open)", async () => {
    writeFileSync(partial, mark(999_999));
    for (const code of ["EBUSY", "EPERM", "EACCES"]) {
      await expect(
        claimPartial(out, {
          alive: dead,
          rename: async () => {
            throw Object.assign(new Error(code), { code });
          },
        }),
      ).rejects.toThrow(runningMsg());
      expect(readFileSync(partial, "utf8")).toBe(mark(999_999));
    }
  });
});

describe("writeVideo", () => {
  it("leaves exactly the video, and the file stays marked as ours until the video is complete", async () => {
    const { handle } = await claim();
    // what another export would see at each step: never a file it may take for a user's
    const seen: string[] = [];
    const spy = new Proxy(handle, {
      get(t, k) {
        const v = Reflect.get(t, k) as unknown;
        if (typeof v !== "function") return v;
        return async (...a: unknown[]) => {
          const r = await (v as (...x: unknown[]) => Promise<unknown>).apply(t, a);
          if (k !== "sync") seen.push(`${String(k)}:${await partialState(partial, alive)}`);
          return r;
        };
      },
    });
    await writeVideo(spy, video);
    expect(seen).toEqual(["write:stale", "write:stale", "truncate:foreign"]);
    await handle.close();
    expect(readFileSync(partial)).toEqual(video);
  });

  it("writes through the handle, not the name: a link put in its place gets nothing", async () => {
    const { handle } = await claim();
    rmSync(partial);
    const target = join(dir, "target.bin");
    writeFileSync(target, "keep");
    if (process.platform !== "win32") symlinkSync(target, partial);
    await writeVideo(handle, video);
    expect(readFileSync(target, "utf8")).toBe("keep");
  });
});

describe("pidAlive", () => {
  it("is true for this process and false for a pid that can't exist", () => {
    expect(pidAlive(process.pid)).toBe(true);
    expect(pidAlive(2_147_483_646)).toBe(false);
  });
});

import {
  existsSync,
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
import { rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileNamed } from "@kinetic/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ClaimedPartial,
  claimPartial,
  EMPTY_PARTIAL_GRACE_MS,
  PARTIAL_TAG,
  partialState,
  pidAlive,
  writeVideoChunk,
} from "../../src/main/export-partial.js";
import { OTHER_PID } from "./helpers/other-pid.js";

let dir: string;
let out: string;
let partial: string;
const claims: ClaimedPartial[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-partial-"));
  out = join(dir, "video.mp4");
  partial = `${out}.partial`;
});
afterEach(async () => {
  for (const c of claims.splice(0)) await c.discard();
  rmSync(dir, { recursive: true, force: true });
});

const dead = () => false;
const alive = () => true;
const mark = (pid: number) => `${PARTIAL_TAG}${pid}\n`;
/** The start of an MP4 (also MOV, HEIC, M4A): a box size, then `ftyp`. */
const mp4Head = Buffer.from([0, 0, 0, 0x20, ...Buffer.from("ftypisom"), 0, 0, 2, 0, 1, 2, 3]);
const video = Buffer.concat([mp4Head, Buffer.alloc(1 << 20, 7)]);
/** A video being written by `writeVideoChunk`: the video, then the mark after a newline. */
const writing = (pid: number) => Buffer.concat([video, Buffer.from(`\n${mark(pid)}`)]);

/** Sets `file`'s modified time well past the grace time, as a file a killed export left. */
function makeOld(file: string) {
  // whole seconds, so a copy given the same time matches it to the nanosecond
  const old = Math.floor((Date.now() - EMPTY_PARTIAL_GRACE_MS - 60_000) / 1000);
  utimesSync(file, old, old);
}

/** Every pid is running except the killed export's, 999_999. */
const onlyLeftoverDead = (pid: number) => pid !== 999_999;
const files = () => readdirSync(dir).sort();
const runningMsg = () =>
  `cannot write ${fileNamed(out)}: another export to this file is running. Wait for it to finish, or export to another file. If none is running, delete ${fileNamed(partial)}.`;

/**
 * A rename as on FAT and exFAT drives under Windows: the file id comes from the directory entry,
 * so the moved file gets another id (and here a new created time), keeping size and modified time.
 */
async function fatRename(from: string, to: string) {
  const st = statSync(from);
  const data = readFileSync(from);
  await rename(from, to);
  rmSync(to);
  writeFileSync(to, data);
  utimesSync(to, st.atime, st.mtime);
}

async function claim(alive_ = dead) {
  const c = await claimPartial(out, { alive: alive_ });
  claims.push(c);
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
      await c.discard();
      expect(files()).toEqual([]);
    }
  });

  it("an empty file only just made is another export's, before its mark is written: kept, and this export stops", async () => {
    // two exports to the same file started at the same instant (issue #90)
    writeFileSync(partial, "");
    expect(await partialState(partial, dead)).toBe("running");
    await expect(claimPartial(out, { alive: dead })).rejects.toThrow(runningMsg());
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
      await expect(claimPartial(out, { alive })).rejects.toThrow(runningMsg());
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
        `cannot write ${fileNamed(out)}: ${fileNamed(partial)} already exists and isn't from an export. Move or rename it, then export again.`,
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

describe("claimPartial, a long output name (#257)", () => {
  /** The longest name an export may write to: room for `.partial` and a moved-aside copy's suffix. */
  const longest = (ext: string) => `${"a".repeat(255 - 38 - ext.length)}${ext}`;

  it("refuses a name with no room for <out>.partial and its moved-aside copy, writing nothing", async () => {
    for (const name of [`${"a".repeat(214)}.mp4`, `${"汉".repeat(80)}.mp4`]) {
      const o = join(dir, name);
      await expect(claimPartial(o, { alive: dead })).rejects.toThrow(
        `cannot write ${fileNamed(o)}: the name is too long. The export needs room for longer temporary names beside it, so the name may take at most 217 bytes. Choose a shorter name.`,
      );
      expect(files()).toEqual([]);
    }
  });

  it("the longest name it takes exports, and a leftover beside it is still cleared", async () => {
    out = join(dir, longest(".mp4"));
    partial = `${out}.partial`;
    writeFileSync(partial, mark(999_999)); // a killed export's: moved aside, then removed
    const c = await claim();
    await writeVideoChunk(c.handle, 0, video, 0);
    await c.finish(out);
    expect(readFileSync(out)).toEqual(video);
    expect(files()).toEqual([longest(".mp4")]);
  });
});

describe("claimPartial, two exports judging one leftover at once", () => {
  it("never removes the file another export made after this one judged the old one left over", async () => {
    // A and B both judged the killed export's file "stale"; A removed it and made its own first
    for (const aFile of [mark(OTHER_PID), ""]) {
      writeFileSync(partial, mark(999_999));
      await expect(
        claimPartial(out, {
          alive: onlyLeftoverDead,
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
          writeFileSync(partial, mark(OTHER_PID), { flag: "wx" }); // A's file, moved aside below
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
    claims.push(c);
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
            writeFileSync(partial, mark(OTHER_PID), { flag: "wx" });
          }
        },
      }),
    ).rejects.toThrow(runningMsg());
    expect(readFileSync(partial, "utf8")).toBe(mark(OTHER_PID));
  });

  it("stops as running when the leftover can't be moved (Windows: another process has it open)", async () => {
    writeFileSync(partial, mark(999_999));
    for (const code of ["EBUSY", "EPERM", "EACCES"]) {
      await expect(
        claimPartial(out, {
          alive: dead,
          platform: "win32",
          rename: async () => {
            throw Object.assign(new Error(code), { code });
          },
        }),
      ).rejects.toThrow(runningMsg());
      expect(readFileSync(partial, "utf8")).toBe(mark(999_999));
    }
  });
});

describe("claimPartial, drives where a rename changes the file id (FAT, exFAT on Windows)", () => {
  it("still removes what a killed export left: judged again by what it holds", async () => {
    for (const left of [mark(999_999), ""]) {
      writeFileSync(partial, left);
      makeOld(partial);
      const c = await claimPartial(out, { alive: onlyLeftoverDead, rename: fatRename });
      claims.push(c);
      expect(readFileSync(partial, "utf8")).toBe(mark(process.pid));
      expect(files()).toEqual(["video.mp4.partial"]);
      await c.discard();
    }
  });

  it("puts back another export's file of the same size and time: it holds a running export's mark", async () => {
    writeFileSync(partial, mark(999_999));
    makeOld(partial);
    await expect(
      claimPartial(out, {
        alive: onlyLeftoverDead,
        beforeTakeAside: async () => {
          const st = statSync(partial);
          rmSync(partial);
          writeFileSync(partial, mark(424_242), { flag: "wx" }); // same length as the leftover
          utimesSync(partial, st.atime, st.mtime);
        },
        rename: fatRename,
      }),
    ).rejects.toThrow(runningMsg());
    expect(readFileSync(partial, "utf8")).toBe(mark(424_242));
    expect(files()).toEqual(["video.mp4.partial"]);
  });

  it("our own file is still removed on a failed export", async () => {
    const c = await claimPartial(out, { alive: dead, rename: fatRename });
    await c.discard();
    expect(files()).toEqual([]);
  });

  it("our own file is still removed when the rename to <out> fails (<out> open in a player)", async () => {
    const c = await claimPartial(out, {
      alive: dead,
      rename: async (from, to) => {
        if (to === out) throw Object.assign(new Error("EPERM"), { code: "EPERM" });
        await fatRename(from, to);
      },
    });
    await writeVideoChunk(c.handle, 0, video, 0);
    await expect(c.finish(out)).rejects.toMatchObject({ code: "EPERM" });
    await c.discard();
    expect(files()).toEqual([]);
  });

  it("our own file is still removed when finish fails after the mark was cut off", async () => {
    const c = await claimPartial(out, {
      alive: dead,
      rename: fatRename,
      beforeRename: async () => {
        throw Object.assign(new Error("EIO"), { code: "EIO" });
      },
    });
    await writeVideoChunk(c.handle, 0, video, 0);
    await expect(c.finish(out)).rejects.toMatchObject({ code: "EIO" });
    await c.discard();
    expect(files()).toEqual([]);
  });

  it("a rename that reports failure but happened (a network drive) never gets the mark appended to <out>", async () => {
    const c = await claimPartial(out, {
      alive: dead,
      rename: async (from, to) => {
        await rename(from, to);
        if (to === out) throw Object.assign(new Error("EIO"), { code: "EIO" });
      },
    });
    await writeVideoChunk(c.handle, 0, video, 0);
    await expect(c.finish(out)).rejects.toMatchObject({ code: "EIO" });
    await c.discard();
    expect(readFileSync(out)).toEqual(video);
    expect(files()).toEqual(["video.mp4"]);
  });

  it("our own file is still removed when the export fails after the video was written", async () => {
    const c = await claimPartial(out, { alive: dead, rename: fatRename });
    await writeVideoChunk(c.handle, 0, video, 0);
    await c.discard();
    expect(files()).toEqual([]);
  });
});

describe("claimPartial, the moved-aside file", () => {
  it("is put back by renaming where the drive has no hard links", async () => {
    writeFileSync(partial, mark(999_999));
    await expect(
      claimPartial(out, {
        alive: onlyLeftoverDead,
        beforeTakeAside: async () => {
          rmSync(partial);
          writeFileSync(partial, mark(OTHER_PID), { flag: "wx" });
        },
        link: async () => {
          throw Object.assign(new Error("EPERM"), { code: "EPERM" });
        },
      }),
    ).rejects.toThrow(runningMsg());
    expect(readFileSync(partial, "utf8")).toBe(mark(OTHER_PID));
    expect(files()).toEqual(["video.mp4.partial"]);
  });

  it("a delete that fails does not stop the export", async () => {
    writeFileSync(partial, mark(999_999));
    const c = await claimPartial(out, {
      alive: dead,
      rm: async () => {
        throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      },
    });
    claims.push(c);
    expect(readFileSync(partial, "utf8")).toBe(mark(process.pid));
  });

  it("old moved-aside files are removed when their export's process is gone, kept while it runs", async () => {
    const goneAside = `${partial}.999999-0011223344ff.stale`;
    const liveAside = `${partial}.4242-0011223344ff.stale`;
    writeFileSync(goneAside, mark(999_999));
    writeFileSync(liveAside, mark(OTHER_PID));
    const c = await claimPartial(out, { alive: onlyLeftoverDead });
    claims.push(c);
    expect(files()).toEqual(["video.mp4.partial", "video.mp4.partial.4242-0011223344ff.stale"]);
  });

  it("on Linux a rename refused for lack of rights is an error, not another export running", async () => {
    writeFileSync(partial, mark(999_999));
    for (const code of ["EPERM", "EACCES"]) {
      await expect(
        claimPartial(out, {
          alive: dead,
          platform: "linux",
          rename: async () => {
            throw Object.assign(new Error(code), { code });
          },
        }),
      ).rejects.toMatchObject({ code });
    }
  });

  it("the first export in this process holds the name from its check on, before its file exists", async () => {
    writeFileSync(partial, mark(999_999));
    let second: Promise<unknown> = Promise.resolve();
    const first = await claimPartial(out, {
      alive: dead,
      beforeTakeAside: async () => {
        second = claimPartial(out, { alive: dead }).then((c) => {
          claims.push(c);
          return c;
        });
        await second.catch(() => {});
      },
    });
    claims.push(first);
    await expect(second).rejects.toThrow(runningMsg());
    expect(readFileSync(partial, "utf8")).toBe(mark(process.pid));
    expect(files()).toEqual(["video.mp4.partial"]);
  });

  it("an export that can't start lets the next one in this process have the name", async () => {
    writeFileSync(partial, "my notes");
    await expect(claimPartial(out, { alive: dead })).rejects.toThrow("isn't from an export");
    rmSync(partial);
    await claim();
    expect(readFileSync(partial, "utf8")).toBe(mark(process.pid));
  });

  it("a second export in this same process to the same file is refused as running", async () => {
    const c = await claim();
    await expect(claimPartial(out, { alive: dead })).rejects.toThrow(runningMsg());
    expect(readFileSync(partial, "utf8")).toBe(mark(process.pid));
    await c.discard();
    const again = await claim();
    await again.discard();
  });
});

describe("finishing or discarding the claimed file", () => {
  /** The user deleted our .partial and another export made its own at that name. */
  function replaceWithOthers() {
    rmSync(partial);
    writeFileSync(partial, mark(OTHER_PID), { flag: "wx" });
  }

  it("finish writes <out> from our file and leaves nothing else", async () => {
    const c = await claim();
    await writeVideoChunk(c.handle, 0, video, 0);
    await c.finish(out);
    expect(readFileSync(out)).toEqual(video);
    expect(files()).toEqual(["video.mp4"]);
  });

  it("says whether the file was touched after sampling, and saves the video either way", async () => {
    for (const touch of ["never", "while sampling", "during approval"]) {
      rmSync(out, { force: true });
      const c: ClaimedPartial = await claimPartial(out, {
        beforeRename: async () => {
          if (touch === "during approval") await c.handle.utimes(1, 1);
          return "new";
        },
      });
      claims.push(c);
      await writeVideoChunk(c.handle, 0, video, 0);
      const sample = vi.fn(async () => {
        if (touch === "while sampling") await c.handle.utimes(1, 1);
      });
      expect(await c.finish(out, undefined, undefined, sample), touch).toBe(touch === "never");
      expect(sample).toHaveBeenCalledWith(video.length);
      expect(readFileSync(out)).toEqual(video);
      expect(files()).toEqual(["video.mp4"]);
    }
  });

  it("still refuses a file put in place of ours while sampling", async () => {
    const c = await claim();
    await writeVideoChunk(c.handle, 0, video, 0);
    await expect(
      c.finish(out, undefined, undefined, async () => replaceWithOthers()),
    ).rejects.toThrow("removed or replaced");
    expect(existsSync(out)).toBe(false);
  });

  it("discard removes our file and leaves nothing else", async () => {
    const c = await claim();
    await c.discard();
    expect(files()).toEqual([]);
  });

  it("a failed export never removes another export's file put in our file's place", async () => {
    const c = await claim();
    replaceWithOthers();
    await c.discard();
    expect(readFileSync(partial, "utf8")).toBe(mark(OTHER_PID));
    expect(files()).toEqual(["video.mp4.partial"]);
  });

  it("a finished export never saves another export's file as <out>", async () => {
    const c = await claim();
    await writeVideoChunk(c.handle, 0, video, 0);
    replaceWithOthers();
    await expect(c.finish(out)).rejects.toThrow(
      `cannot write ${fileNamed(out)}: ${fileNamed(partial)} was removed or replaced by another file during the export, so the video was not saved. Export again.`,
    );
    await c.discard();
    expect(readFileSync(partial, "utf8")).toBe(mark(OTHER_PID));
    expect(files()).toEqual(["video.mp4.partial"]);
  });

  it("flushes the video with its mark on before asking for final approval", async () => {
    const events: string[] = [];
    const c = await claimPartial(out, {
      beforeRename: async () => {
        events.push("approve");
        return "replace";
      },
    });
    claims.push(c);
    await writeVideoChunk(c.handle, 0, video, 0);
    const sync = c.handle.sync.bind(c.handle);
    c.handle.sync = async () => {
      events.push(await partialState(partial, dead));
      await sync();
    };
    await c.finish(out);
    expect(events).toEqual(["stale", "approve", "foreign"]);
  });

  it("checks the name again after flushing the removal of the mark", async () => {
    const c = await claim();
    await writeVideoChunk(c.handle, 0, video, 0);
    const sync = c.handle.sync.bind(c.handle);
    c.handle.sync = async () => {
      await sync();
      if ((await c.handle.stat()).size === video.length) replaceWithOthers();
    };
    await expect(c.finish(out)).rejects.toThrow("was removed or replaced");
    await c.discard();
    expect(readFileSync(partial, "utf8")).toBe(mark(OTHER_PID));
    expect(existsSync(out)).toBe(false);
  });

  it("checks the name again after the video check", async () => {
    const c = await claim();
    await writeVideoChunk(c.handle, 0, video, 0);
    await expect(c.finish(out, undefined, async () => replaceWithOthers())).rejects.toThrow(
      "was removed or replaced",
    );
    await c.discard();
    expect(readFileSync(partial, "utf8")).toBe(mark(OTHER_PID));
    expect(existsSync(out)).toBe(false);
  });

  it("finish says so plainly when our file was removed", async () => {
    const c = await claim();
    await writeVideoChunk(c.handle, 0, video, 0);
    rmSync(partial);
    await expect(c.finish(out)).rejects.toThrow("was removed or replaced by another file");
    await c.discard();
    expect(files()).toEqual([]);
  });
});

describe("finish with a look right before the video gets its name", () => {
  const claimWith = async (o: Parameters<typeof claimPartial>[1]) => {
    const c = await claimPartial(out, { alive: dead, ...o });
    claims.push(c);
    await writeVideoChunk(c.handle, 0, video, 0);
    return c;
  };
  const noLinks = () => Promise.reject(Object.assign(new Error("no links"), { code: "ENOTSUP" }));

  it("the file stays marked meanwhile, so a kill then blocks no later export", async () => {
    let state = "";
    const c = await claimWith({
      beforeRename: async () => {
        state = await partialState(partial, dead);
        return "new";
      },
    });
    await c.finish(out);
    expect(state).toBe("stale");
    expect(readFileSync(out)).toEqual(video);
    expect(files()).toEqual(["video.mp4"]);
  });

  it("notices our file replaced meanwhile", async () => {
    const c = await claimWith({
      beforeRename: async () => {
        rmSync(partial);
        writeFileSync(partial, mark(4242));
        return "new";
      },
    });
    await expect(c.finish(out)).rejects.toThrow("was removed or replaced by another file");
    expect(existsSync(out)).toBe(false);
  });

  it.each([
    ["with hard links", {}],
    ["without", { link: noLinks }],
  ])("a new video never replaces a file made since, %s", async (_, o) => {
    const c = await claimWith({ ...o, beforeRename: async () => "new" });
    writeFileSync(out, "the user's");
    await expect(c.finish(out)).rejects.toMatchObject({ code: "EEXIST" });
    await c.discard();
    expect(readFileSync(out, "utf8")).toBe("the user's");
    expect(files()).toEqual(["video.mp4"]);
  });

  it("a new video is saved where the drive has no hard links", async () => {
    const c = await claimWith({ link: noLinks, beforeRename: async () => "new" });
    await c.finish(out);
    expect(readFileSync(out)).toEqual(video);
    expect(files()).toEqual(["video.mp4"]);
  });

  // Windows says ENOENT of a name inside a file, as of any free name, and then refuses the rename
  it.skipIf(process.platform === "win32")(
    "a look that fails says nothing of the name: refused, not renamed over it",
    async () => {
      const renamed: string[] = [];
      const c = await claimWith({
        link: noLinks,
        rename: async (from, to) => {
          renamed.push(to);
          await rename(from, to);
        },
        beforeRename: async () => "new",
      });
      // the look at a name inside a file fails with ENOTDIR
      writeFileSync(join(dir, "file"), "");
      await expect(c.finish(join(dir, "file", "video.mp4"))).rejects.toMatchObject({
        code: "ENOTDIR",
        syscall: "lstat",
      });
      expect(renamed).toEqual([]);
    },
  );

  it("a link that reports failure but happened (a network drive) is the video, unmarked", async () => {
    const c = await claimWith({
      link: async (from, to) => {
        linkSync(from, to);
        if (to === out) throw Object.assign(new Error("lost"), { code: "EIO" });
      },
      beforeRename: async () => "new",
    });
    await c.finish(out);
    expect(readFileSync(out)).toEqual(video);
    expect(files()).toEqual(["video.mp4"]);
  });

  it("a rename that reports failure but gave the video its name leaves it unmarked", async () => {
    const c = await claimWith({
      rename: async (from, to) => {
        if (to !== out) return rename(from, to);
        linkSync(from, to);
        throw Object.assign(new Error("lost"), { code: "EIO" });
      },
      beforeRename: async () => "replace",
    });
    await expect(c.finish(out)).rejects.toMatchObject({ code: "EIO" });
    await c.discard();
    expect(readFileSync(out)).toEqual(video);
    expect(files()).toEqual(["video.mp4"]);
  });

  it("what a kill between the two names leaves goes with the next export, the video stays", async () => {
    writeFileSync(out, video);
    linkSync(out, partial);
    const c = await claim();
    expect(readFileSync(out)).toEqual(video);
    await c.discard();
    expect(files()).toEqual(["video.mp4"]);
  });

  it("replaces the video when the look says so", async () => {
    writeFileSync(out, "the one before");
    const c = await claimWith({ beforeRename: async () => "replace" });
    await c.finish(out);
    expect(readFileSync(out)).toEqual(video);
  });
});

describe("writeVideoChunk", () => {
  it("keeps the recovery mark after the furthest byte across header rewrites", async () => {
    const c = await claim();
    const first = await writeVideoChunk(c.handle, 128, video.subarray(128), 0);
    expect(first).toBe(video.length);
    const end = await writeVideoChunk(c.handle, 0, video.subarray(0, 128), first);
    expect(end).toBe(first);
    expect(readFileSync(partial)).toEqual(writing(process.pid));
    await c.finish(out);
    expect(readFileSync(out)).toEqual(video);
  });

  it("finishes short writes, but stops if the drive stops accepting bytes", async () => {
    const c = await claim();
    const spy = new Proxy(c.handle, {
      get(t, k) {
        if (k !== "write") return Reflect.get(t, k);
        return (b: Uint8Array, start: number, len: number, p: number) =>
          t.write(b, start, Math.min(13, len), p);
      },
    });
    await writeVideoChunk(spy, 0, mp4Head, 0);
    expect(readFileSync(partial).subarray(0, mp4Head.length)).toEqual(mp4Head);
    const stopped = { write: async () => ({ bytesWritten: 0 }) } as unknown as typeof c.handle;
    await expect(writeVideoChunk(stopped, 0, video, 0)).rejects.toThrow();
  });

  it("checks the exact length after final approval with the recovery mark still on", async () => {
    const c = await claimPartial(out, {
      beforeRename: async () => {
        await writeVideoChunk(c.handle, video.length, Uint8Array.of(0), video.length);
        return "replace";
      },
    });
    claims.push(c);
    await writeVideoChunk(c.handle, 0, video, 0);
    await expect(
      c.finish(out, undefined, async (length) => {
        expect(length).toBe(video.length + 1);
        expect(await partialState(partial, alive)).toBe("stale");
        throw new Error("unexpected sample");
      }),
    ).rejects.toThrow("unexpected sample");
    expect(existsSync(out)).toBe(false);
  });

  it("allows cancellation during final approval without replacing a file", async () => {
    writeFileSync(out, "keep");
    const controller = new AbortController();
    const c = await claimPartial(out, {
      beforeRename: async () => {
        controller.abort();
        return "replace";
      },
    });
    claims.push(c);
    await writeVideoChunk(c.handle, 0, video, 0);
    await expect(c.finish(out, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(readFileSync(out, "utf8")).toBe("keep");
    await c.discard();
    expect(existsSync(partial)).toBe(false);
  });

  it("leaves the video followed by our mark, so the file stays recognisably ours until finish", async () => {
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
    await writeVideoChunk(spy, 0, video, 0);
    expect(seen).toEqual(["write:stale", "write:stale"]);
    expect(readFileSync(partial)).toEqual(writing(process.pid));
  });

  it("writes through the handle, not the name: a link put in its place gets nothing", async () => {
    const { handle } = await claim();
    rmSync(partial);
    const target = join(dir, "target.bin");
    writeFileSync(target, "keep");
    if (process.platform !== "win32") symlinkSync(target, partial);
    await writeVideoChunk(handle, 0, video, 0);
    expect(readFileSync(target, "utf8")).toBe("keep");
  });
});

describe("pidAlive", () => {
  it("is true for this process and false for a pid that can't exist", () => {
    expect(pidAlive(process.pid)).toBe(true);
    expect(pidAlive(2_147_483_646)).toBe(false);
  });
});

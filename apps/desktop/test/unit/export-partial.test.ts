import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  claimPartial,
  PARTIAL_TAG,
  partialState,
  pidAlive,
} from "../../src/main/export-partial.js";

let dir: string;
let out: string;
let partial: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-partial-"));
  out = join(dir, "video.mp4");
  partial = `${out}.partial`;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const dead = () => false;
const alive = () => true;
const placeholder = (pid: number) => `${PARTIAL_TAG}${pid}\n`;
/** The start of an MP4 as the encoder writes it: a box size, then `ftyp`. */
const mp4Head = Buffer.from([0, 0, 0, 0x20, ...Buffer.from("ftypisom"), 0, 0, 2, 0, 1, 2, 3]);

describe("claimPartial", () => {
  it("with nothing there, creates <out>.partial holding this export's placeholder", async () => {
    expect(await claimPartial(out)).toBe(partial);
    expect(readFileSync(partial, "utf8")).toBe(placeholder(process.pid));
  });

  it("removes what a killed export left: its placeholder, a half-written MP4, or an empty file", async () => {
    for (const left of [
      placeholder(999_999),
      mp4Head,
      Buffer.concat([mp4Head, Buffer.alloc(1 << 20)]),
      "",
    ]) {
      writeFileSync(partial, left);
      expect(await partialState(partial, dead)).toBe("stale");
      await claimPartial(out, dead);
      expect(readFileSync(partial, "utf8")).toBe(placeholder(process.pid));
      rmSync(partial);
    }
  });

  it("a placeholder from this same process counts as left over", async () => {
    writeFileSync(partial, placeholder(process.pid));
    expect(await partialState(partial, alive)).toBe("stale");
  });

  it("refuses while another export to the same file is running, and leaves its file alone", async () => {
    writeFileSync(partial, placeholder(999_999));
    await expect(claimPartial(out, alive)).rejects.toThrow(
      `cannot write ${out}: another export to this file is running. Wait for it to finish, or export to another file. If none is running, delete ${partial}.`,
    );
    expect(readFileSync(partial, "utf8")).toBe(placeholder(999_999));
  });

  it("never touches a user's own file of that name", async () => {
    const userFiles = [
      "my notes",
      `${placeholder(999_999)}and more`, // our first line, but more after it
      `x${placeholder(999_999)}`,
      Buffer.from("ftyp at the wrong place"),
      Buffer.alloc(3, 1),
    ];
    for (const content of userFiles) {
      writeFileSync(partial, content);
      await expect(claimPartial(out, dead)).rejects.toThrow(
        `cannot write ${out}: ${partial} already exists and wasn't made by a Kinetic export, so it was left alone. Move or rename it, then export again.`,
      );
      expect(readFileSync(partial)).toEqual(Buffer.from(content));
    }
  });

  it("never touches a folder, or a file with a second name (hard link)", async () => {
    mkdirSync(partial);
    await expect(claimPartial(out, dead)).rejects.toThrow("wasn't made by a Kinetic export");
    rmSync(partial, { recursive: true });
    const other = join(dir, "elsewhere.bin");
    writeFileSync(other, "");
    linkSync(other, partial);
    expect(await partialState(partial, dead)).toBe("foreign");
  });

  // Windows needs developer mode or admin rights to make a symlink
  it.skipIf(process.platform === "win32")(
    "never follows or removes a symlink, even one to a file that looks like ours",
    async () => {
      const target = join(dir, "target.partial");
      writeFileSync(target, placeholder(999_999));
      symlinkSync(target, partial);
      await expect(claimPartial(out, dead)).rejects.toThrow("wasn't made by a Kinetic export");
      expect(readFileSync(target, "utf8")).toBe(placeholder(999_999));
    },
  );
});

describe("pidAlive", () => {
  it("is true for this process and false for a pid that can't exist", () => {
    expect(pidAlive(process.pid)).toBe(true);
    expect(pidAlive(2_147_483_646)).toBe(false);
  });
});

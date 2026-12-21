/**
 * The verified download (#27) against a local stand-in for GitHub: the approved addresses are
 * answered by a server on this computer, so real connections break off, stall and run over.
 * Nothing here contacts GitHub.
 */
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { type FileHandle, writeFile } from "node:fs/promises";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { CheckResult, UpdateNotice } from "../../src/shared/update-notice.js";

/** The error the next write of a download ends with, the free space (undefined: can't be read),
    what happens between the partial file's creation and `open`'s answer, how the system fails to
    mark a file (undefined: it marks it), and what happens before a file gets its name. */
const disk = vi.hoisted(() => ({
  error: undefined as string | undefined,
  free: undefined as number | undefined,
  made: () => {},
  mark: undefined as "refused" | "forgotten" | "hung" | undefined,
  naming: (_from: string) => {},
}));
/** The system's part of the mark: really done, unless a test says how it fails. */
const marking = vi.hoisted(() => async (real: () => Promise<unknown>, nothing: unknown) => {
  if (disk.mark === "refused") throw Object.assign(new Error("refused"), { code: "EPERM" });
  return disk.mark ? nothing : real();
});
vi.mock("node:child_process", async (original) => {
  const cp = await original<typeof import("node:child_process")>();
  const { promisify } = await import("node:util");
  const run = promisify(cp.execFile);
  const execFile = Object.assign(() => {}, {
    [promisify.custom]: (...args: Parameters<typeof run>) => {
      if (disk.mark !== "hung") return marking(() => run(...args), { stdout: "", stderr: "" });
      // a helper that hangs, its time limit (0: none) a hundred times shorter
      const timeout = (args[2]?.timeout ?? 0) / 100;
      return run(process.execPath, ["-e", "setTimeout(() => {}, 9000)"], { ...args[2], timeout });
    },
  });
  return { ...cp, execFile };
});
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    statfs: async () => {
      if (disk.free === undefined) throw new Error("no answer");
      return { blocks: 1e9, bavail: disk.free / 1000, bsize: 1000 };
    },
    writeFile: vi.fn((...args: Parameters<typeof fs.writeFile>) =>
      marking(() => fs.writeFile(...args), undefined),
    ),
    readFile: (...args: Parameters<typeof fs.readFile>) => marking(() => fs.readFile(...args), ""),
    link: (...args: Parameters<typeof fs.link>) => {
      disk.naming(String(args[0]));
      return fs.link(...args);
    },
    open: async (...args: Parameters<typeof fs.open>): Promise<FileHandle> => {
      const file = await fs.open(...args);
      disk.made();
      const { error } = disk;
      if (error)
        file.writeFile = async () => {
          throw Object.assign(new Error(error), { code: error });
        };
      return file;
    },
  };
});

const { createUpdateDownload } = await import("../../src/main/update-download.js");

const NAME = "Kinetic-0.60.0-mac-arm64.dmg";
const GITHUB = `https://github.com/cascadingdynamo/kinetic/releases/download/v0.60.0/${NAME}`;
const CDN = `https://release-assets.githubusercontent.com/github-production-release-asset/1478635567/00000000-0000-0000-0000-000000000000?rscd=attachment%3B%20filename%3D${NAME}&sig=private`;
const BYTES = Buffer.alloc(400_000, "kinetic");
const verified = {
  kind: "verified",
  tag: "v0.60.0",
  commit: "a".repeat(40),
  name: NAME,
  bytes: BYTES.length,
  sha256: hash("sha256", BYTES),
  platform: "darwin",
  arch: "arm64",
  url: GITHUB,
} satisfies CheckResult;
const offer: UpdateNotice = { version: "0.60.0", bytes: BYTES.length };
const newer: UpdateNotice = { version: "0.61.0", bytes: 7 };

let server: Server;
let serve: RequestListener;
let location: string;
let asked: string[];
beforeAll(async () => {
  server = createServer((req, res) => serve(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

/** GitHub's redirect, then the stand-in's own answer. */
const request: typeof fetch = async (url, init) => {
  asked.push(String(url));
  if (url === GITHUB) return new Response(null, { status: 302, headers: { Location: location } });
  if (url !== CDN) throw new Error("asked an address nobody approved");
  return fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, init);
};

let folder: string;
let answer: CheckResult;
let notices: (UpdateNotice | undefined)[];
const show = vi.fn((_path: string) => {});

type Change = { stallMs?: number; check?: () => Promise<CheckResult>; folder?: () => string };
function start(change: Change = {}) {
  const made = createUpdateDownload({
    check: async () => answer,
    folder: () => folder,
    show,
    publish: (n) => notices.push(n),
    request,
    ...change,
  });
  made.offer(offer);
  return made;
}
const last = () => notices.at(-1);
const ended = async (kind: "done" | "failed") => {
  await vi.waitFor(() => expect(last()?.download?.kind).toBe(kind), { timeout: 5000 });
  return last()?.download;
};
/** Half the file is sent, and the connection held open. */
const half: RequestListener = (_req, res) => {
  res.writeHead(200, { "Content-Length": BYTES.length });
  res.write(BYTES.subarray(0, BYTES.length / 2));
};
const halfWay = () =>
  vi.waitFor(() => {
    expect(last()?.download).toMatchObject({ kind: "running" });
    expect(last()?.download).not.toMatchObject({ percent: 0 });
  });

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "kinetic-update-download-"));
  serve = (_req, res) => res.end(BYTES);
  location = CDN;
  answer = verified;
  asked = [];
  notices = [];
  disk.error = undefined;
  disk.free = 1e12;
  disk.made = () => {};
  disk.mark = undefined;
  disk.naming = () => {};
  show.mockClear();
});
const { platform } = process;
const onPlatform = (value: NodeJS.Platform) =>
  Object.defineProperty(process, "platform", { value });
afterEach(() => {
  onPlatform(platform);
  rmSync(folder, { recursive: true, force: true });
});

/** The system's own "downloaded from the internet" mark on a file, read without Kinetic's code. */
function markOf(path: string): string | undefined {
  try {
    if (platform === "win32") return readFileSync(`${path}:Zone.Identifier`, "utf8");
    if (platform === "darwin")
      return execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", path], {
        encoding: "utf8",
        stdio: "pipe",
      }).trim();
  } catch {
    // no mark
  }
  return undefined;
}

it("marks the file as downloaded from the internet before it gets its name", async () => {
  const marks: (string | undefined)[] = [];
  disk.naming = (from) => marks.push(markOf(from));
  await start().start();
  await ended("done");
  marks.push(markOf(join(folder, NAME)));
  const mark = {
    darwin: expect.stringMatching(/^0081;[0-9a-f]{8};Kinetic;$/),
    win32: `[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=${GITHUB}\r\n`,
  }[platform as string];
  // Linux has no such mark
  expect(marks).toEqual([mark, mark]);
  expect(readdirSync(folder)).toEqual([NAME]);
});

it.each([
  ["darwin", "refused"],
  ["darwin", "forgotten"],
  ["darwin", "hung"],
  ["win32", "refused"],
  ["win32", "forgotten"],
] as const)("delivers no file without the mark (%s, %s)", async (system, how) => {
  onPlatform(system);
  disk.mark = how;
  await start().start();
  expect(await ended("failed")).toEqual({ kind: "failed", problem: "unmarked" });
  expect(readdirSync(folder)).toEqual([]);
  expect(show).not.toHaveBeenCalled();
});

it("flushes the Windows mark to disk", async () => {
  onPlatform("win32");
  disk.mark = "forgotten";
  await start().start();
  await ended("failed");
  expect(writeFile).toHaveBeenLastCalledWith(
    expect.stringMatching(/:Zone\.Identifier$/),
    expect.any(String),
    expect.objectContaining({ flush: true }),
  );
});

it("leaves a matching file of the user's as it is, without a mark", async () => {
  writeFileSync(join(folder, NAME), BYTES);
  await start().start();
  await ended("done");
  expect(asked).toEqual([]);
  expect(markOf(join(folder, NAME))).toBeUndefined();
});

it("fetches nothing until the user chooses, then the proof's file, and shows it", async () => {
  const download = start();
  expect(asked).toEqual([]);
  expect(await download.start()).toBeUndefined();
  expect(await ended("done")).toEqual({ kind: "done" });
  expect(asked).toEqual([GITHUB, CDN]);
  expect(readdirSync(folder)).toEqual([NAME]);
  expect(readFileSync(join(folder, NAME)).equals(BYTES)).toBe(true);
  expect(show.mock.calls).toEqual([[join(folder, NAME)]]);
  const percents = notices.flatMap((n) =>
    n?.download?.kind === "running" ? [n.download.percent] : [],
  );
  expect(percents).toEqual([...percents].sort((a, b) => a - b));
  expect(percents.at(-1)).toBe(100);
  // again, on request
  await download.show();
  expect(show).toHaveBeenCalledTimes(2);
});

it.each<[string, RequestListener, string]>([
  ["a wrong hash", (_q, res) => res.end(Buffer.alloc(BYTES.length, "x")), "altered"],
  ["a shorter file", (_q, res) => res.end(BYTES.subarray(1)), "altered"],
  ["a longer file", (_q, res) => res.end(Buffer.concat([BYTES, BYTES])), "altered"],
  [
    "a longer file of no stated length",
    (_q, res) => {
      res.write(BYTES);
      res.end(BYTES);
    },
    "altered",
  ],
  [
    "a connection that breaks off",
    (_q, res) => {
      res.writeHead(200, { "Content-Length": BYTES.length });
      res.write(BYTES.subarray(0, 1000), () => res.destroy());
    },
    "connection",
  ],
  ["a second redirect", (_q, res) => res.writeHead(302, { Location: CDN }).end(), "connection"],
  ["a missing file", (_q, res) => res.writeHead(404).end(), "connection"],
])("leaves nothing after %s, and can be tried again", async (_name, listener, problem) => {
  const good = serve;
  serve = listener;
  const download = start();
  await download.start();
  expect(await ended("failed")).toEqual({ kind: "failed", problem });
  expect(readdirSync(folder)).toEqual([]);
  expect(show).not.toHaveBeenCalled();
  serve = good;
  await download.start();
  await ended("done");
  expect(readdirSync(folder)).toEqual([NAME]);
});

it("follows no redirect to another host", async () => {
  location = CDN.replace("release-assets.githubusercontent.com", "example.org");
  await start().start();
  expect(await ended("failed")).toEqual({ kind: "failed", problem: "connection" });
  expect(asked).toEqual([GITHUB]);
});

it("gives up on a connection that goes quiet", async () => {
  serve = half;
  await start({ stallMs: 100 }).start();
  expect(await ended("failed")).toEqual({ kind: "failed", problem: "connection" });
  expect(readdirSync(folder)).toEqual([]);
});

it.each([
  ["ENOSPC", { problem: "space", free: BYTES.length }],
  ["EACCES", { problem: "folder" }],
])("says why the file couldn't be written (%s)", async (code, why) => {
  disk.error = code;
  await start().start();
  expect(await ended("failed")).toEqual({ kind: "failed", ...why });
  expect(readdirSync(folder)).toEqual([]);
});

it("fetches nothing when the disk would be left with too little room for saves", async () => {
  const needed = BYTES.length + 500e6;
  disk.free = needed - 1000;
  const download = start();
  await download.start();
  expect(await ended("failed")).toEqual({ kind: "failed", problem: "space", free: 1000 });
  expect(asked).toEqual([]);
  expect(readdirSync(folder)).toEqual([]);
  disk.free = needed;
  await download.start();
  await ended("done");
});

it("goes on when the free space can't be read", async () => {
  disk.free = undefined;
  await start().start();
  await ended("done");
});

it("says so when the system names no Downloads folder", async () => {
  const download = start({
    folder: () => {
      throw new Error("Failed to get 'downloads' path");
    },
  });
  await download.start();
  expect(await ended("failed")).toEqual({ kind: "failed", problem: "folder" });
});

it("counts the quiet time only once the file is open: the system may ask the user first", async () => {
  const timers = vi.spyOn(globalThis, "setTimeout");
  const stallTimers = () => timers.mock.calls.filter(([, ms]) => ms === 54_321).length;
  let before: number | undefined;
  disk.made = () => {
    before = stallTimers();
  };
  await start({ stallMs: 54_321 }).start();
  await ended("done");
  expect([before, stallTimers()]).toEqual([0, 1]);
  timers.mockRestore();
});

it("Cancel offers the release again and leaves nothing", async () => {
  serve = half;
  const download = start();
  await download.start();
  await halfWay();
  expect(readdirSync(folder)).toEqual([expect.stringMatching(/\.dmg\.[0-9a-f]{8}\.part$/)]);
  download.cancel();
  expect(last()).toEqual(offer);
  expect(readdirSync(folder)).toEqual([]);
  expect(last()).toEqual(offer);
});

it("Cancel during the check downloads nothing", async () => {
  let checked: (r: CheckResult) => void = () => {};
  const download = start({ check: () => new Promise((done) => (checked = done)) });
  const started = download.start();
  expect(last()?.download).toEqual({ kind: "running", percent: 0 });
  download.cancel();
  checked(verified);
  expect(await started).toBeUndefined();
  expect(last()).toEqual(offer);
  expect(asked).toEqual([]);
});

it("quitting removes the partial file before it returns", async () => {
  serve = half;
  const download = start();
  await download.start();
  await halfWay();
  const told = notices.length;
  download.stop();
  expect(readdirSync(folder)).toEqual([]);
  await new Promise((done) => setTimeout(done, 50));
  expect(readdirSync(folder)).toEqual([]);
  expect(notices).toHaveLength(told);
});

it("quitting while the partial file is being made removes it too", async () => {
  const download = start();
  let left: string[] | undefined;
  disk.made = () => {
    expect(readdirSync(folder)).toHaveLength(1);
    download.stop();
    left = readdirSync(folder);
  };
  await download.start();
  await vi.waitFor(() => expect(left).toEqual([]));
});

it("never touches a file of the user's that has the name, and reuses its own", async () => {
  writeFileSync(join(folder, NAME), "mine");
  // a link is not the file, whatever it leads to
  writeFileSync(join(folder, "elsewhere"), BYTES);
  const second = join(folder, "Kinetic-0.60.0-mac-arm64 (1).dmg");
  if (process.platform === "win32") writeFileSync(second, "mine too");
  else symlinkSync(join(folder, "elsewhere"), second);
  await start().start();
  await ended("done");
  const made = join(folder, "Kinetic-0.60.0-mac-arm64 (2).dmg");
  expect(readFileSync(join(folder, NAME), "utf8")).toBe("mine");
  expect(readFileSync(made).equals(BYTES)).toBe(true);
  expect(show).toHaveBeenLastCalledWith(made);

  asked = [];
  notices = [];
  await start().start();
  await ended("done");
  expect(asked).toEqual([]);
  expect(show).toHaveBeenLastCalledWith(made);
  expect(readdirSync(folder)).toHaveLength(4);
});

it("takes another name when one appears during the download", async () => {
  serve = (_q, res) => {
    mkdirSync(join(folder, NAME));
    res.end(BYTES);
  };
  await start().start();
  await ended("done");
  expect(show).toHaveBeenLastCalledWith(join(folder, "Kinetic-0.60.0-mac-arm64 (1).dmg"));
});

it("finishes the chosen release when a newer one appears, then offers that one", async () => {
  let finish = () => {};
  serve = (_q, res) => {
    res.write(BYTES.subarray(0, 200_000));
    finish = () => res.end(BYTES.subarray(200_000));
  };
  const download = start();
  await download.start();
  await halfWay();
  download.offer(newer);
  expect(last()?.version).toBe("0.60.0");
  finish();
  await vi.waitFor(() => expect(last()).toEqual(newer));
  expect(show.mock.calls).toEqual([[join(folder, NAME)]]);
  expect(readdirSync(folder)).toEqual([NAME]);
});

it("downloads nothing when the new check fails or finds another release", async () => {
  const download = start();
  answer = { kind: "unavailable" };
  expect(await download.start()).toEqual(answer);
  expect(last()).toEqual(offer);
  answer = { ...verified, tag: "v0.61.0" };
  expect(await download.start()).toEqual(answer);
  expect(asked).toEqual([]);
  expect(existsSync(join(folder, NAME))).toBe(false);
});

it("a download goes on when a check finds nothing newer, and says how it ended", async () => {
  let breakOff = () => {};
  serve = (req, res) => {
    half(req, res);
    breakOff = () => res.destroy();
  };
  const download = start();
  await download.start();
  await halfWay();
  download.offer(undefined);
  expect(last()?.download?.kind).toBe("running");
  breakOff();
  await ended("failed");
  download.offer(undefined);
  expect(last()).toBeUndefined();
});

it("a check that finds the release again clears a failure, never a finished download", async () => {
  disk.error = "EACCES";
  const download = start();
  await download.start();
  await ended("failed");
  download.offer(offer);
  expect(last()).toEqual(offer);
  disk.error = undefined;
  await download.start();
  await ended("done");
  download.offer(offer);
  expect(last()?.download).toEqual({ kind: "done" });
});

it("offers the download again when the file is gone", async () => {
  const download = start();
  await download.start();
  await ended("done");
  rmSync(join(folder, NAME));
  await download.show();
  expect(show).toHaveBeenCalledOnce();
  expect(last()).toEqual(offer);
});

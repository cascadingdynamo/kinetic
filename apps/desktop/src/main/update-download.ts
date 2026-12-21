/**
 * The verified download of a newer release (#27), started only by the user. Main alone decides the
 * file: the one the proof it has just verified names for this install. It gets its name in the
 * Downloads folder once its length and SHA-256 match that proof and it carries the system's
 * "downloaded from the internet" mark. Nothing here opens or runs it.
 */
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, rmSync } from "node:fs";
import { lstat, mkdir, open, readFile, rm, statfs, writeFile } from "node:fs/promises";
import { join, parse } from "node:path";
import { promisify } from "node:util";
import type { CheckResult, UpdateNotice, UpdateProblem } from "../shared/update-notice.js";
import { placeAtFree, REAL_IO } from "./atomic-file.js";
import { UpdateTooLarge, updateSource } from "./update-fetch.js";

type Verified = Extract<CheckResult, { kind: "verified" }>;

/** No bytes for this long: the connection is gone. */
const STALL_MS = 30_000;
/** The longest a whole download takes. */
const DOWNLOAD_MS = 60 * 60 * 1000;
/** Names tried when files of the user's have the package's name: "x.dmg", "x (1).dmg", ... */
const NAMES = 100;

/** Free space a download leaves, so that projects and settings can still be saved. */
const RESERVE = 500e6;

/** The bytes aren't those of the verified proof. */
class Altered extends Error {}

/** The system's mark couldn't be set on the file. */
class Unmarked extends Error {}

export interface UpdateDownloadOptions {
  /** A new check: what is downloaded is verified at that moment. */
  check(): Promise<CheckResult>;
  /** The user's Downloads folder, asked for when a download starts; throws when there is none. */
  folder(): string;
  /** Shows a file, selected, in the file manager. */
  show(path: string): void;
  publish(notice: UpdateNotice | undefined): void;
  /** Tests: answers in place of the network. */
  request?: typeof fetch;
  /** Tests: a shorter `STALL_MS`. */
  stallMs?: number;
}

interface Job {
  notice: UpdateNotice;
  cancel: AbortController;
  /** The unfinished file, while there is one. */
  part?: string | undefined;
  /** The verified file. */
  file?: string;
}

function problemOf(error: unknown): UpdateProblem {
  if (error instanceof Altered || error instanceof UpdateTooLarge) return "altered";
  if (error instanceof Unmarked) return "unmarked";
  // only file errors keep their code: update-fetch.ts gives network errors none
  const { code } = error as NodeJS.ErrnoException;
  if (code === undefined) return "connection";
  return code === "ENOSPC" || code === "EDQUOT" ? "space" : "folder";
}

const fileError = (code: string) => Object.assign(new Error(code), { code });

/** The bytes to free before this many fit beside the reserve; 0 too when the system doesn't say. */
async function shortBy(folder: string, bytes: number): Promise<number> {
  const disk = await statfs(folder).catch(() => undefined);
  if (!disk?.blocks) return 0;
  return Math.max(0, bytes + RESERVE - disk.bavail * disk.bsize);
}

async function matches(path: string, { bytes, sha256 }: Verified, signal: AbortSignal) {
  const there = await lstat(path);
  if (!there.isFile() || there.size !== bytes) return false;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
  return hash.digest("hex") === sha256;
}

/**
 * Gives a file the mark a browser gives a download, so that Gatekeeper and SmartScreen still do
 * their own check of it when the user opens it; throws unless the mark can be read back. The mark
 * belongs to the file, not its name. Linux has no such check, so nothing is added there.
 */
async function markDownloaded(path: string, url: string, signal: AbortSignal): Promise<void> {
  try {
    if (process.platform === "darwin") {
      const xattr = (...args: string[]) =>
        promisify(execFile)("/usr/bin/xattr", [...args, path], { signal, timeout: 10_000 });
      const name = "com.apple.quarantine";
      // flags (hex; 1: a download, 80: as browsers set it), time, program, no event id
      const time = Math.floor(Date.now() / 1000).toString(16);
      await xattr("-w", name, `0081;${time};Kinetic;`);
      // the flag alone: macOS may write the rest its own way
      if (!(Number.parseInt((await xattr("-p", name)).stdout, 16) & 1)) throw new Unmarked();
    } else if (process.platform === "win32") {
      // MS-FSCC, "Zone.Identifier Stream Name": zone 3 is the internet
      const stream = `${path}:Zone.Identifier`;
      const mark = `[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=${url}\r\n`;
      await writeFile(stream, mark, { signal, flush: true });
      if ((await readFile(stream, "utf8")) !== mark) throw new Unmarked();
    }
  } catch (cause) {
    throw new Unmarked("no mark", { cause });
  }
}

/** One per editor. */
export function createUpdateDownload(o: UpdateDownloadOptions) {
  let offer: UpdateNotice | undefined;
  let job: Job | undefined;

  const running = () => job?.notice.download?.kind === "running";
  const publish = () => o.publish(job?.notice ?? offer);
  /** Only the current job is told about: a cancelled one ends in silence. */
  function tell(mine: Job, download: NonNullable<UpdateNotice["download"]>) {
    if (job !== mine) return;
    mine.notice = { ...mine.notice, download };
    publish();
  }

  /** Downloads into a partial file and gives it its name once it is verified; or finds it there. */
  async function save(mine: Job, found: Verified, folder: string): Promise<string> {
    const { signal } = mine.cancel;
    const { name, ext } = parse(found.name);
    const names = Array.from({ length: NAMES }, (_, n) =>
      join(folder, n === 0 ? found.name : `${name} (${n})${ext}`),
    );
    await mkdir(folder, { recursive: true });
    for (const path of names) {
      const there = await lstat(path).catch(() => undefined);
      if (!there) break;
      // one that can't be read is the user's own business: another name is taken
      if (await matches(path, found, signal).catch(() => false)) return path;
      signal.throwIfAborted();
    }

    if (await shortBy(folder, found.bytes)) throw fileError("ENOSPC");

    const stalled = new AbortController();
    let stall: NodeJS.Timeout | undefined;
    const source = updateSource(
      AbortSignal.any([signal, stalled.signal, AbortSignal.timeout(DOWNLOAD_MS)]),
      o.request,
    );
    async function* counted() {
      let received = 0;
      let percent = 0;
      for await (const chunk of source.package(found)) {
        stall?.refresh();
        yield chunk;
        received += chunk.byteLength;
        const now = Math.floor((100 * received) / found.bytes);
        if (now !== percent) tell(mine, { kind: "running", percent: now });
        percent = now;
      }
    }
    // shortcut: a crash leaves this file behind, named as unfinished; clean up at start if it matters
    const part = join(folder, `${found.name}.${randomBytes(4).toString("hex")}.part`);
    try {
      signal.throwIfAborted();
      // known before it exists, so a quit while it is being made removes it too
      mine.part = part;
      const file = await open(part, "wx").catch((error) => {
        mine.part = undefined; // not made, or not ours
        throw error;
      });
      try {
        // only now: the system may have asked the user about the folder
        stall = setTimeout(() => stalled.abort(), o.stallMs ?? STALL_MS).unref();
        await file.writeFile(counted());
        await file.sync();
      } finally {
        await file.close();
      }
      if (!(await matches(part, found, signal))) throw new Altered();
      signal.throwIfAborted();
      await markDownloaded(part, found.url, signal);
      for (const path of names) {
        signal.throwIfAborted();
        if ((await placeAtFree(REAL_IO, part, path)) === "placed") return path;
      }
      throw fileError("EEXIST");
    } finally {
      clearTimeout(stall);
      if (mine.part) await rm(part, { force: true }).catch(() => {});
    }
  }

  async function run(mine: Job, found: Verified) {
    let folder = "";
    try {
      try {
        folder = o.folder();
      } catch {
        throw fileError("ENOENT");
      }
      mine.file = await save(mine, found, folder);
      if (job !== mine) return;
      tell(mine, { kind: "done" });
      o.show(mine.file);
      // a newer release was verified meanwhile: this file stays, and that one is offered
      if (offer && offer.version !== mine.notice.version) {
        job = undefined;
        publish();
      }
    } catch (error) {
      const problem = problemOf(error);
      if (problem !== "space") return tell(mine, { kind: "failed", problem });
      // the partial file is gone by now; a disk quota doesn't say how much is missing
      const free = (await shortBy(folder, found.bytes)) || found.bytes;
      tell(mine, { kind: "failed", problem, free });
    }
  }

  /** Ends the job, and its partial file at once: a quit waits for nothing. */
  function drop() {
    const mine = job;
    job = undefined;
    mine?.cancel.abort();
    if (!mine?.part) return;
    try {
      rmSync(mine.part, { force: true });
    } catch {
      // its name says it is unfinished
    }
  }

  return {
    /** What the last check found. A running download goes on: its release was verified. A failure
        is over: the release can be had again. */
    offer(notice: UpdateNotice | undefined) {
      offer = notice;
      const failed = job?.notice.download?.kind === "failed";
      if (failed || (!running() && job?.notice.version !== notice?.version)) job = undefined;
      publish();
    },
    /** The user chose Download. Answers the check when it is why nothing is downloaded: it failed,
        or found another release than the one the user saw. */
    async start(): Promise<CheckResult | undefined> {
      const wanted = job?.notice ?? offer;
      if (!wanted || running()) return;
      const { version, bytes } = wanted;
      const mine: Job = {
        notice: { version, bytes, download: { kind: "running", percent: 0 } },
        cancel: new AbortController(),
      };
      job = mine;
      publish();
      const found = await o.check();
      if (job !== mine) return;
      if (found.kind === "verified" && found.tag === `v${version}`) {
        void run(mine, found);
        return;
      }
      job = undefined;
      publish();
      return found;
    },
    cancel() {
      if (!running()) return;
      drop();
      publish();
    },
    /** Shows the verified file again; offers the download again when it is gone. */
    async show() {
      const mine = job;
      if (!mine?.file) return;
      if (await lstat(mine.file).catch(() => undefined)) return o.show(mine.file);
      if (job !== mine) return;
      job = undefined;
      publish();
    },
    /** The app quits. */
    stop: drop,
  };
}

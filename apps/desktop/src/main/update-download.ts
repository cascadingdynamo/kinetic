/**
 * The verified download of a newer release (#27), started only by the user. Main alone decides the
 * file: the one the proof it has just verified names for this install. It gets its name in the
 * Downloads folder once its length and SHA-256 match that proof. Nothing here opens or runs it.
 */
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, rmSync } from "node:fs";
import { lstat, mkdir, open, rm } from "node:fs/promises";
import { join, parse } from "node:path";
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

/** The bytes aren't those of the verified proof. */
class Altered extends Error {}

export interface UpdateDownloadOptions {
  /** A new check: what is downloaded is verified at that moment. */
  check(): Promise<CheckResult>;
  /** The user's Downloads folder. */
  folder: string;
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
  part?: string;
  /** The verified file. */
  file?: string;
}

function problemOf(error: unknown): UpdateProblem {
  if (error instanceof Altered || error instanceof UpdateTooLarge) return "altered";
  // only file errors keep their code: update-fetch.ts gives network errors none
  const { code } = error as NodeJS.ErrnoException;
  if (code === undefined) return "connection";
  return code === "ENOSPC" || code === "EDQUOT" ? "space" : "folder";
}

async function matches(path: string, { bytes, sha256 }: Verified, signal: AbortSignal) {
  const there = await lstat(path);
  if (!there.isFile() || there.size !== bytes) return false;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
  return hash.digest("hex") === sha256;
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
  async function save(mine: Job, found: Verified): Promise<string> {
    const { signal } = mine.cancel;
    const { name, ext } = parse(found.name);
    const names = Array.from({ length: NAMES }, (_, n) =>
      join(o.folder, n === 0 ? found.name : `${name} (${n})${ext}`),
    );
    await mkdir(o.folder, { recursive: true });
    for (const path of names) {
      const there = await lstat(path).catch(() => undefined);
      if (!there) break;
      // one that can't be read is the user's own business: another name is taken
      if (await matches(path, found, signal).catch(() => false)) return path;
      signal.throwIfAborted();
    }

    const stalled = new AbortController();
    const stall = setTimeout(() => stalled.abort(), o.stallMs ?? STALL_MS).unref();
    const source = updateSource(
      AbortSignal.any([signal, stalled.signal, AbortSignal.timeout(DOWNLOAD_MS)]),
      o.request,
    );
    async function* counted() {
      let received = 0;
      let percent = 0;
      for await (const chunk of source.package(found)) {
        stall.refresh();
        yield chunk;
        received += chunk.byteLength;
        const now = Math.floor((100 * received) / found.bytes);
        if (now !== percent) tell(mine, { kind: "running", percent: now });
        percent = now;
      }
    }
    // shortcut: a crash leaves this file behind, named as unfinished; clean up at start if it matters
    const part = join(o.folder, `${found.name}.${randomBytes(4).toString("hex")}.part`);
    try {
      signal.throwIfAborted();
      const file = await open(part, "wx");
      mine.part = part;
      try {
        await file.writeFile(counted());
        await file.sync();
      } finally {
        await file.close();
      }
      if (!(await matches(part, found, signal))) throw new Altered();
      for (const path of names) {
        signal.throwIfAborted();
        if ((await placeAtFree(REAL_IO, part, path)) === "placed") return path;
      }
      throw Object.assign(new Error("Every name is taken"), { code: "EEXIST" });
    } finally {
      clearTimeout(stall);
      if (mine.part) await rm(part, { force: true }).catch(() => {});
    }
  }

  async function run(mine: Job, found: Verified) {
    try {
      mine.file = await save(mine, found);
      if (job !== mine) return;
      tell(mine, { kind: "done" });
      o.show(mine.file);
      // a newer release was verified meanwhile: this file stays, and that one is offered
      if (offer && offer.version !== mine.notice.version) {
        job = undefined;
        publish();
      }
    } catch (error) {
      tell(mine, { kind: "failed", problem: problemOf(error) });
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
    /** What the last check found. A running download goes on: its release was verified. */
    offer(notice: UpdateNotice | undefined) {
      offer = notice;
      if (!running() && job?.notice.version !== notice?.version) job = undefined;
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

/**
 * How much memory the app's processes use on a Mac, looked at a few times a second from outside
 * the app, and the guard that ends the app before the computer runs short.
 *
 * The figure is the physical footprint, as Activity Monitor's Memory column shows it: memory a
 * process has written to, also when the system has compressed or swapped it since, and the
 * graphics memory billed to it. It leaves out what the system can drop and read again: program
 * code and mapped or cached files. Resident size (`ps`, Electron's `getAppMetrics`) isn't used: it
 * counts shared pages in every process and misses compressed ones.
 *
 * Memory that two processes share can still count in both their figures. So the total isn't their
 * sum but `footprint`'s own total over all of them, which counts shared memory once.
 *
 * A look takes a moment, so a short peak between two can be missed. The system keeps each
 * process's highest figure since its start: when that rose during a phase, it is the phase's peak.
 * The total has no such record, so its peak is the highest one seen and can be too low.
 *
 * The preview's worker is a thread of the page and can't be told apart from it.
 */
import { execFile } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export const KINDS = ["main", "page", "renderHost", "gpu", "other"] as const;
export type Kind = (typeof KINDS)[number];
/** MB (2^20 bytes) per kind of process, and all together with shared memory counted once. */
export type Memory = Record<Kind | "total", number>;

interface Process {
  pid: number;
  kind: Kind;
}
interface Used extends Process {
  mb: number;
  /** The most since the process started. */
  mostMb: number;
}
export interface Look {
  processes: Used[];
  totalMb: number;
}
/** With when it ended (`Date.now()`). */
export interface TimedLook extends Look {
  at: number;
}

/**
 * The processes under `root` that run `program`, and all that those started, from
 * `ps -axo pid=,ppid=,command=`. `page`: the pid of the app's page; another page belongs to a
 * render host.
 */
export function appProcesses(ps: string, root: number, program: string, page?: number): Process[] {
  const all = [...ps.matchAll(/^\s*(\d+)\s+(\d+)\s+(.*)$/gm)].map((m) => ({
    pid: Number(m[1]),
    parent: Number(m[2]),
    command: m[3] ?? "",
  }));
  const found: Process[] = all
    .filter((p) => p.parent === root && p.command.startsWith(program))
    .map((p) => ({ pid: p.pid, kind: "main" }));
  // grows while it is gone through: children of children
  for (const { pid } of found)
    for (const p of all) {
      if (p.parent !== pid) continue;
      const type = /--type=([\w-]+)/.exec(p.command)?.[1];
      const renderer = p.pid === page ? "page" : "renderHost";
      const kind = type === "gpu-process" ? "gpu" : type === "renderer" ? renderer : "other";
      found.push({ pid: p.pid, kind });
    }
  return found;
}

/** What `footprint --json` says about `processes`; one that has just ended isn't in it. */
export function readFootprint(json: string, processes: readonly Process[]): Look {
  const mb = (bytes: number) => bytes / 2 ** 20;
  const said = JSON.parse(json) as {
    processes: { pid: number; footprint: number; auxiliary?: Record<string, number> }[];
    "total footprint"?: number;
  };
  const used = said.processes.flatMap((p) => {
    const kind = processes.find((x) => x.pid === p.pid)?.kind;
    const most = p.auxiliary?.phys_footprint_peak ?? p.footprint;
    return kind ? [{ pid: p.pid, kind, mb: mb(p.footprint), mostMb: mb(most) }] : [];
  });
  const sum = used.reduce((n, p) => n + p.mb, 0);
  // the total is given only for more than one process
  const total = said["total footprint"];
  return { processes: used, totalMb: total === undefined ? sum : mb(total) };
}

/**
 * The computer's memory from `vm_stat`. `availableMb`: free, or given up at once without swapping
 * (cached files, and what programs marked as such). Some of those files are in use, so it is an
 * upper figure.
 */
export function readVmStat(text: string): { availableMb: number; swappedOutMb: number } {
  const page = Number(/page size of (\d+) bytes/.exec(text)?.[1]);
  const mb = (name: string) => {
    const pages = Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(text)?.[1]);
    if (!Number.isFinite(pages * page)) throw new Error(`vm_stat gives no "${name}"`);
    return (pages * page) / 2 ** 20;
  };
  return {
    availableMb: mb("Pages free") + mb("Pages purgeable") + mb("File-backed pages"),
    swappedOutMb: mb("Swapouts"),
  };
}
export const computerMemory = async () => readVmStat((await run("vm_stat")).stdout);

const ofKind = (look: Look, kind: Kind) => look.processes.filter((p) => p.kind === kind);
export function memoryOf(look: Look): Memory {
  const sums = KINDS.map((k) => [k, ofKind(look, k).reduce((n, p) => n + p.mb, 0)]);
  return { ...Object.fromEntries(sums), total: look.totalMb };
}

/** The most used from the first look on. Each process's own most, so a kind with several (only
    "other" as a rule) can come out too high. */
export function peakOf(looks: readonly Look[]): Memory {
  const before = new Map(looks[0]?.processes.map((p) => [p.pid, p.mostMb]));
  const most = new Map<number, { kind: Kind; mb: number }>();
  for (const p of looks.flatMap((l) => l.processes)) {
    // it ended during that look; the others have its figure, and without others there is none
    if (!Number.isFinite(p.mb) && most.has(p.pid)) continue;
    const record = p.mostMb > (before.get(p.pid) ?? 0) ? p.mostMb : 0;
    most.set(p.pid, { kind: p.kind, mb: Math.max(most.get(p.pid)?.mb ?? 0, p.mb, record) });
  }
  const sums = KINDS.map((k) => [
    k,
    [...most.values()].reduce((n, p) => (p.kind === k ? n + p.mb : n), 0),
  ]);
  const totals = looks.map((l) => l.totalMb).filter(Number.isFinite);
  return { ...Object.fromEntries(sums), total: Math.max(0, ...totals) };
}

/** The pause between two looks, unless a watch asks for another. */
const PAUSE_MS = 200;
/** Memory the computer may swap out during one watch: other programs swap a little all the time. */
const MAX_SWAPPED_MB = 512;

export interface WatchOptions {
  /** The program whose processes are watched: only ones this process has started. */
  program: string;
  /** The guard ends them when the computer has less than this. */
  minFreeMb: number;
  /** A folder for `footprint`'s answer. */
  dir: string;
  pauseMs?: number;
}

export class MemoryWatch {
  readonly looks: TimedLook[] = [];
  /** Why the guard ended the app, once it has. */
  stopped: string | undefined;
  /** The pid of the app's page, once it has one. */
  page: number | undefined;
  private ended = false;
  private wake: (() => void)[] = [];
  private failure: Error | undefined;
  private readonly loop: Promise<void>;

  constructor(private readonly o: WatchOptions) {
    this.loop = this.watch().catch((e: Error) => {
      this.failure = e;
      this.tell();
    });
  }

  /** Resolves with the last of `n` more looks; fails when the guard has ended the app. */
  async more(n: number): Promise<Look> {
    const until = this.looks.length + n;
    for (;;) {
      if (this.stopped) throw new Error(this.stopped);
      if (this.failure) throw this.failure;
      const last = this.looks.at(-1);
      if (last && this.looks.length >= until) return last;
      await new Promise<void>((r) => this.wake.push(r));
    }
  }

  /** Ends the watched app at once, and with it all it has started. */
  async kill(): Promise<void> {
    for (const p of await this.processes())
      try {
        process.kill(p.pid, "SIGKILL");
      } catch {
        // it has ended by itself
      }
  }

  async end(): Promise<void> {
    this.ended = true;
    await this.loop;
  }

  private tell() {
    for (const f of this.wake.splice(0)) f();
  }

  private async processes(): Promise<Process[]> {
    const { stdout } = await run("ps", ["-axwwo", "pid=,ppid=,command="], { maxBuffer: 2 ** 26 });
    return appProcesses(stdout, process.pid, this.o.program, this.page);
  }

  private async look(): Promise<Look> {
    const processes = await this.processes();
    if (processes.length === 0) return { processes: [], totalMb: 0 };
    const file = join(this.o.dir, "footprint.json");
    const pids = processes.flatMap((p) => ["-p", String(p.pid)]);
    try {
      await run("footprint", [...pids, "--json", file], { maxBuffer: 2 ** 26 });
      return readFootprint(await readFile(file, "utf8"), processes);
    } catch (e) {
      // all of them have ended since
      if ((await this.processes()).length === 0) return { processes: [], totalMb: 0 };
      throw e;
    } finally {
      await rm(file, { force: true });
    }
  }

  private async watch(): Promise<void> {
    const { swappedOutMb: before } = await computerMemory();
    let misses = 0;
    while (!this.ended) {
      const now = await computerMemory();
      const swapped = now.swappedOutMb - before;
      const low = now.availableMb < this.o.minFreeMb;
      if (!this.stopped && (low || swapped > MAX_SWAPPED_MB)) {
        this.stopped = low
          ? `the computer had ${Math.round(now.availableMb)} MB of memory left`
          : `the computer swapped out ${Math.round(swapped)} MB`;
        await this.kill();
      }
      try {
        this.looks.push({ ...(await this.look()), at: Date.now() });
        misses = 0;
      } catch (e) {
        // a process that ends during a look can spoil it; five in a row are no accident
        if (++misses === 5) throw e;
      }
      this.tell();
      await new Promise((r) => setTimeout(r, this.o.pauseMs ?? PAUSE_MS));
    }
  }
}

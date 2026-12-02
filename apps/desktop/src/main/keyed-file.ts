/**
 * A settings file keyed by setting id: `settings.json` (user scope) or `machine.json` (machine
 * scope) in the user data folder, `{ "version": 2, "values": { "<id>": value } }`. Values are
 * stored as they are: each is checked by the registry when read (`resolveValue`), so a bad value
 * costs only itself and stays in the file until that setting changes. Unknown ids, unknown top-level
 * fields and a newer `version` are kept on every write. Writes are atomic (temp file, then rename)
 * and run one at a time. Loading never throws (ADR 0009).
 */
import * as fsp from "node:fs/promises";
import { join } from "node:path";

/**
 * The file writes the stores and the migration make, so a test can fail any write step: `writeFile`
 * (each temp file and the v1 copy) and `rename` (each atomic replace). Reads go to `node:fs`.
 */
export interface SettingsIo {
  rename(from: string, to: string): Promise<void>;
  writeFile(path: string, data: string | Uint8Array): Promise<void>;
}

const REAL_IO: SettingsIo = {
  rename: (from, to) => fsp.rename(from, to),
  writeFile: (path, data) => fsp.writeFile(path, data),
};

/** `io` with the real operation for each one a test left out. */
export function ioOf(io: Partial<SettingsIo> = {}): SettingsIo {
  return { ...REAL_IO, ...io };
}

export const RESET_NOTICE = "Settings were unreadable and were reset";

/** The notice for a file that can't be read at all (no permission, a folder in its place). */
export function unreadableNotice(e: unknown): string {
  return `Settings couldn't be read (${reasonOf(e)}). Using defaults for this session.`;
}

/** A short, plain reason for a failed read ("permission denied"), for a notice. */
export function reasonOf(e: unknown): string {
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  if (code === "EACCES" || code === "EPERM") return "permission denied";
  if (code === "EISDIR") return "it is a folder";
  if (code === "ENOTDIR") return "its folder can't be used";
  return code ? `error ${code}` : "unknown error";
}

/** What reading one JSON file gave: its parsed content, or why there is none. */
export type JsonRead<T> =
  /** Parsed. */
  | { kind: "ok"; value: T }
  /** No file yet. */
  | { kind: "missing" }
  /** Couldn't be read: use defaults in memory, never write the file. */
  | { kind: "unreadable"; notice: string }
  /** Broken and set aside as `<name>.bad` (or, if that failed, left alone and never written). */
  | { kind: "reset"; notice: string; memoryOnly: boolean };

/**
 * Reads `<dir>/<name>` and parses it with `parse` (undefined = broken). A broken file is copied to
 * `<name>.bad` and removed; if that fails, it is left alone and the caller must not write it.
 */
export async function readJsonFile<T>(
  dir: string,
  name: string,
  parse: (json: unknown) => T | undefined,
): Promise<JsonRead<T>> {
  const file = join(dir, name);
  let text: string;
  try {
    await fsp.mkdir(dir, { recursive: true });
    text = await fsp.readFile(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { kind: "missing" };
    return { kind: "unreadable", notice: unreadableNotice(e) };
  }
  let value: T | undefined;
  try {
    value = parse(JSON.parse(text));
  } catch {
    // corrupt JSON: handled below
  }
  if (value !== undefined) return { kind: "ok", value };
  try {
    await fsp.writeFile(`${file}.bad`, text);
    await fsp.rm(file, { force: true });
  } catch {
    return { kind: "reset", notice: RESET_NOTICE, memoryOnly: true };
  }
  return { kind: "reset", notice: RESET_NOTICE, memoryOnly: false };
}

/** Writes `data` as JSON to `<dir>/<name>` atomically: a temp file, then a rename over the old one. */
export async function writeJsonAtomic(
  dir: string,
  name: string,
  data: unknown,
  io: SettingsIo,
): Promise<void> {
  const file = join(dir, name);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    await io.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`);
    await io.rename(tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true });
    throw e;
  }
}

/** One write at a time, each after the last, and the first failure reported once. */
export class WriteQueue {
  private queue: Promise<unknown> = Promise.resolve();
  private failed = false;
  /** Called the first time a save fails (once per session), so the user can be told once. */
  onSaveFailed: ((e: unknown) => void) | undefined;

  run(job: () => Promise<void>): Promise<void> {
    const run = this.queue.then(async () => {
      try {
        await job();
      } catch (e) {
        if (!this.failed) {
          this.failed = true;
          try {
            this.onSaveFailed?.(e);
          } catch {
            // telling the user must not change the result
          }
        }
        throw e;
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A keyed file's content: its version (2 or newer), its values, and any other top-level field. */
interface KeyedContent {
  version: number;
  values: Record<string, unknown>;
  rest: Record<string, unknown>;
}

/** A keyed file read as JSON: version 2 or newer, and a `values` object. Anything else is broken. */
export function parseKeyed(json: unknown): KeyedContent | undefined {
  if (!isRecord(json)) return undefined;
  const { version, values, ...rest } = json;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 2) return undefined;
  if (!isRecord(values)) return undefined;
  return { version, values: { ...values }, rest };
}

export type KeyedFileName = "settings.json" | "machine.json";

export class KeyedFile {
  private readonly writes = new WriteQueue();

  private constructor(
    private readonly dir: string,
    private readonly name: KeyedFileName,
    private content: KeyedContent,
    private readonly io: SettingsIo,
    /** True when the file couldn't be read or set aside: changes stay in memory, never written. */
    private readonly memoryOnly: boolean,
  ) {}

  /** Never throws. A broken file is kept as `<name>.bad`, with a notice; see `readJsonFile`. */
  static async load(
    dir: string,
    name: KeyedFileName,
    ioPart: Partial<SettingsIo> = {},
  ): Promise<{ file: KeyedFile; notice?: string }> {
    const io = ioOf(ioPart);
    const read = await readJsonFile(dir, name, parseKeyed);
    const empty = (): KeyedContent => ({ version: 2, values: {}, rest: {} });
    switch (read.kind) {
      case "ok":
        return { file: new KeyedFile(dir, name, read.value, io, false) };
      case "missing":
        return { file: new KeyedFile(dir, name, empty(), io, false) };
      case "unreadable":
        return { file: new KeyedFile(dir, name, empty(), io, true), notice: read.notice };
      case "reset":
        return {
          file: new KeyedFile(dir, name, empty(), io, read.memoryOnly),
          notice: read.notice,
        };
    }
  }

  /** In memory only, never written: for a session whose files couldn't be updated. */
  static inMemory(dir: string, name: KeyedFileName, values: Record<string, unknown>): KeyedFile {
    return new KeyedFile(dir, name, { version: 2, values: { ...values }, rest: {} }, REAL_IO, true);
  }

  set onSaveFailed(cb: ((e: unknown) => void) | undefined) {
    this.writes.onSaveFailed = cb;
  }

  get onSaveFailed(): ((e: unknown) => void) | undefined {
    return this.writes.onSaveFailed;
  }

  /** The stored values, as they are in the file (unchecked: read them through `resolveValue`). */
  values(): Readonly<Record<string, unknown>> {
    return this.content.values;
  }

  set(id: string, value: unknown): Promise<void> {
    return this.setMany({ [id]: value });
  }

  remove(id: string): Promise<void> {
    return this.setMany({}, [id]);
  }

  /** Sets `patch` and removes `removed` in one write. Rejects, changing nothing, if the write fails. */
  setMany(patch: Record<string, unknown>, removed: string[] = []): Promise<void> {
    return this.writes.run(async () => {
      const values = { ...this.content.values, ...patch };
      for (const id of removed) delete values[id];
      const next = { ...this.content, values };
      if (!this.memoryOnly) {
        await writeJsonAtomic(
          this.dir,
          this.name,
          { version: next.version, values: next.values, ...next.rest },
          this.io,
        );
      }
      this.content = next;
    });
  }
}

/**
 * The user's settings as a process other than the app reads them, for the agent access gate
 * (shared/agent-access.ts). It only looks: the app's own loader (`SettingsStores.load`) repairs a
 * broken file, falls back on its backup and upgrades an old one, and a gate must do none of that.
 * What the app would fall back from is a `problem` here, so the gate fails closed.
 */

import { join } from "node:path";
import { dotted, type Sentence, say } from "@kinetic/engine";
import { chooseAgain, type StoredSettings } from "../shared/agent-access.js";
import { type FileIo, REAL_IO } from "./atomic-file.js";
import {
  type KeyedContent,
  parseJsonText,
  parseKeyed,
  passes,
  readWithRetry,
  reasonOf,
} from "./keyed-file.js";
import {
  APPLIED_FIELD,
  applyPending,
  besideStale,
  isStale,
  PENDING_SUFFIX,
  parsePending,
  stampOf,
} from "./pending-file.js";
import { planMigration, readV1 } from "./settings-migrate.js";

/** A file that is there and can't be used; its message is the `problem`. `busy`: only for now. */
class Unusable extends Error {
  constructor(
    readonly said: Sentence,
    readonly busy = false,
  ) {
    super(said);
  }
}

/** `<dir>/<name>` parsed, or undefined when there is no such file. */
async function readIfThere<T>(
  dir: string,
  name: string,
  parse: (bytes: Buffer) => T | undefined | Promise<T | undefined>,
  io: FileIo,
): Promise<T | undefined> {
  let bytes: Buffer;
  try {
    bytes = await readWithRetry(io, join(dir, name));
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    if (code === "ENOENT") return undefined;
    throw new Unusable(say`${dotted(name)} can't be read (${reasonOf(e)})`, passes(code));
  }
  let value: T | undefined;
  try {
    value = await parse(bytes);
  } catch {
    // not JSON: below
  }
  if (value === undefined) throw new Unusable(say`${dotted(name)} is damaged`);
  return value;
}

/** The values of `<dir>/settings.json` as the app would use them, or why they can't be told. */
export async function storedUserSettings(
  dir: string,
  io: FileIo = REAL_IO,
): Promise<StoredSettings> {
  /** What the app's upgrade from 0.7 or older gives, worked out and never written. */
  const upgraded = async (v1?: unknown) =>
    (await planMigration(dir, v1, { write: false, io })).user;
  try {
    // Changes the app made while another program held the file: it applies them once it is free.
    // Read before the file: the app puts them in the file first and removes them after, so one of
    // the two reads always has them.
    const pending = await readIfThere(
      dir,
      `settings.json${PENDING_SUFFIX}`,
      (bytes) => parsePending(parseJsonText(bytes)),
      io,
    );
    const found = await readIfThere(
      dir,
      "settings.json",
      async (bytes) => {
        const keyed = parseKeyed(parseJsonText(bytes));
        if (keyed) return keyed;
        const old = await readV1(dir, io);
        return old && upgraded(old.v1);
      },
      io,
    );
    const content: KeyedContent = found ?? (await upgraded());
    // neither: a first start, unless a repair began after the first read (it marks `.pending`, then
    // moves the file); the same order again, so its end isn't missed either
    if (
      !pending &&
      !found &&
      ((await stampOf(join(dir, `settings.json${PENDING_SUFFIX}`), io)) ||
        (await stampOf(join(dir, "settings.json"), io)))
    )
      return storedUserSettings(dir, io);
    if (!pending || pending.id === content.rest[APPLIED_FIELD]) return { values: content.values };
    const stale = await isStale(pending, join(dir, "settings.json"), io);
    // gone since: the app is done with them, and the file it wrote before that may be newer than
    // the one read here
    const gone = await io.stat(join(dir, `settings.json${PENDING_SUFFIX}`)).then(
      () => false,
      (e: NodeJS.ErrnoException) => e.code === "ENOENT",
    );
    if (gone) return storedUserSettings(dir, io);
    if (stale) return { values: besideStale(content.values, pending, chooseAgain) };
    const under = pending.lost ? chooseAgain(content.values) : content.values;
    return { values: applyPending(under, pending.changes) };
  } catch (e) {
    if (!(e instanceof Unusable)) return { problem: say`settings.json: ${reasonOf(e)}` };
    return { problem: e.said, ...(e.busy ? { busy: true } : {}) };
  }
}

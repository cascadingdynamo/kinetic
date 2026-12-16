/**
 * The user's settings as a process other than the app reads them, for the agent access gate
 * (shared/agent-access.ts). It only looks: the app's own loader (`SettingsStores.load`) repairs a
 * broken file, falls back on its backup and upgrades an old one, and a gate must do none of that.
 * What the app would fall back from is a `problem` here, so the gate fails closed.
 */
import { join } from "node:path";
import { chooseAgain, type StoredSettings } from "../shared/agent-access.js";
import { type FileIo, REAL_IO } from "./atomic-file.js";
import {
  type KeyedContent,
  parseJsonText,
  parseKeyed,
  readWithRetry,
  reasonOf,
} from "./keyed-file.js";
import {
  APPLIED_FIELD,
  applyPending,
  isStale,
  PENDING_SUFFIX,
  parsePending,
} from "./pending-file.js";
import { planMigration, readV1 } from "./settings-migrate.js";

/** A file that is there and can't be used; its message is the `problem`. */
class Unusable extends Error {}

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
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Unusable(`${name} can't be read (${reasonOf(e)})`);
  }
  let value: T | undefined;
  try {
    value = await parse(bytes);
  } catch {
    // not JSON: below
  }
  if (value === undefined) throw new Unusable(`${name} is damaged`);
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
    const content: KeyedContent =
      (await readIfThere(
        dir,
        "settings.json",
        async (bytes) => {
          const keyed = parseKeyed(parseJsonText(bytes));
          if (keyed) return keyed;
          const old = await readV1(dir, io);
          return old && upgraded(old.v1);
        },
        io,
      )) ?? (await upgraded());
    // changes the app made while another program held the file: it applies them at its next start
    const pending = await readIfThere(
      dir,
      `settings.json${PENDING_SUFFIX}`,
      (bytes) => parsePending(parseJsonText(bytes)),
      io,
    );
    const waits =
      pending !== undefined &&
      pending.id !== content.rest[APPLIED_FIELD] &&
      !(await isStale(pending, join(dir, "settings.json"), io));
    if (!waits) return { values: content.values };
    const under = pending.lost ? chooseAgain(content.values) : content.values;
    return { values: applyPending(under, pending.changes) };
  } catch (e) {
    return { problem: e instanceof Unusable ? e.message : `settings.json: ${reasonOf(e)}` };
  }
}

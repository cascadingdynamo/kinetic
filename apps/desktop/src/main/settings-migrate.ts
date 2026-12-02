/**
 * The one-time v1 → v2 migration of `settings.json` (ADR 0009): the v1 file's keys go to their new
 * homes, and nothing is lost.
 *
 * | v1 key | new home |
 * |---|---|
 * | `uiScale` | user `kinetic.appearance.uiScale` |
 * | `userPresets` | user `kinetic.layout.presets` |
 * | `editorCommand` | machine `kinetic.editing.editorCommand` |
 * | `window`, `recent`, `lastProject`, `layout`, `dismissedCompactHint`, `safeZonesShowOptional` | state, same name |
 * | any other key | user, under its own name (kept, unused) |
 *
 * Values are copied as they are: a bad one is found when read, and costs only itself. Write order:
 * `settings.v1.json` (a byte copy), `machine.json`, `state.json`, then `settings.json` last, by
 * an atomic rename. Until that rename the old file is still v1, so a crash migrates again from
 * scratch, with the same result.
 */
import * as fsp from "node:fs/promises";
import { join } from "node:path";
import { SettingsV1Schema } from "../shared/settings-schema.js";
import { ioOf, parseKeyed, type SettingsIo, writeJsonAtomic } from "./keyed-file.js";

// Maps, not objects: a v1 key named like an Object member ("constructor") must not match.
const TO_USER = new Map([
  ["uiScale", "kinetic.appearance.uiScale"],
  ["userPresets", "kinetic.layout.presets"],
]);
const TO_MACHINE = new Map([["editorCommand", "kinetic.editing.editorCommand"]]);
const TO_STATE = new Set([
  "window",
  "recent",
  "lastProject",
  "layout",
  "dismissedCompactHint",
  "safeZonesShowOptional",
]);

/** Sets an own property, even one named `__proto__`, as JSON.parse would. */
function put(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

export interface MigratedV1 {
  user: Record<string, unknown>;
  machine: Record<string, unknown>;
  state: Record<string, unknown>;
}

/** Splits a v1 file's content into its new homes (pure). Only keys present are moved. */
export function migrateV1(v1: unknown): MigratedV1 {
  const out: MigratedV1 = { user: {}, machine: {}, state: {} };
  if (typeof v1 !== "object" || v1 === null || Array.isArray(v1)) return out;
  for (const [key, value] of Object.entries(v1)) {
    if (key === "version") continue;
    const user = TO_USER.get(key);
    const machine = TO_MACHINE.get(key);
    if (user !== undefined) put(out.user, user, value);
    else if (machine !== undefined) put(out.machine, machine, value);
    else if (TO_STATE.has(key)) put(out.state, key, value);
    else put(out.user, key, value);
  }
  return out;
}

/** The v1 content of `settings.json`, if it is a readable v1 file; anything else isn't ours to migrate. */
export async function readV1(dir: string): Promise<{ bytes: Buffer; v1: unknown } | undefined> {
  let bytes: Buffer;
  try {
    bytes = await fsp.readFile(join(dir, "settings.json"));
  } catch {
    // missing or unreadable: the settings loader handles it
    return undefined;
  }
  let json: unknown;
  try {
    json = JSON.parse(bytes.toString("utf8"));
  } catch {
    return undefined; // corrupt: the settings loader sets it aside
  }
  if (!SettingsV1Schema.safeParse(json).success) return undefined;
  // no version but a `values` object: a half-written v2 file, not v1
  const r = json as Record<string, unknown>;
  if (r.version === undefined && Object.hasOwn(r, "values")) return undefined;
  return { bytes, v1: json };
}

/** A keyed file already there (from a crashed earlier run, say): its content, to merge into. */
async function existingKeyed(dir: string, name: string) {
  try {
    return parseKeyed(JSON.parse(await fsp.readFile(join(dir, name), "utf8")));
  } catch {
    return undefined;
  }
}

async function existingState(dir: string): Promise<Record<string, unknown>> {
  try {
    const json: unknown = JSON.parse(await fsp.readFile(join(dir, "state.json"), "utf8"));
    return typeof json === "object" && json !== null && !Array.isArray(json)
      ? (json as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Migrates `<dir>/settings.json` if it is a v1 file. Throws if a write fails; the v1 file is then
 * still in place, and the next start tries again.
 */
export async function runMigrationIfNeeded(
  dir: string,
  ioPart: Partial<SettingsIo> = {},
): Promise<"none" | "migrated"> {
  const io = ioOf(ioPart);
  const found = await readV1(dir);
  if (found === undefined) return "none";
  const { user, machine, state } = migrateV1(found.v1);
  await io.writeFile(join(dir, "settings.v1.json"), found.bytes);
  const oldMachine = await existingKeyed(dir, "machine.json");
  await writeJsonAtomic(
    dir,
    "machine.json",
    {
      version: oldMachine?.version ?? 2,
      values: { ...oldMachine?.values, ...machine },
      ...oldMachine?.rest,
    },
    io,
  );
  const oldState = await existingState(dir);
  await writeJsonAtomic(
    dir,
    "state.json",
    { ...oldState, version: oldState.version ?? 1, ...state },
    io,
  );
  await writeJsonAtomic(dir, "settings.json", { version: 2, values: user }, io);
  return "migrated";
}

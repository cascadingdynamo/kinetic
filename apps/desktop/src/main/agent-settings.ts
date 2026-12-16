/**
 * Settings for agents (#104): list, read, set and reset, as `kinetic settings` does and the MCP
 * server's `list_settings` and `set_setting` will. No argv and no stdout here. Everything comes from
 * the settings registry, so a new setting needs no change here.
 *
 * Who calls can't be told from an agent, so each setting's own level (`agentAccessOf`) always
 * decides and nothing turns it off: `allowed` is read and written; `ask` is read, and a write is
 * refused so that the user is asked; `blocked` is neither read nor written, only named. A write of a
 * project setting changes project.json, so Agent Edits (shared/agent-access.ts) must allow it too.
 *
 * A value is checked by the setting's own schema and scope (`checkScopedWrite`) and stored where
 * the app stores it, safe beside a running app: settings.json and machine.json through `KeyedFile`,
 * a project's prefs.json through `ProjectLocalPrefs` (both read the file again under the write lock
 * before they write), and a project setting as a `setProjectPref` operation through `applyCalls`,
 * as `kinetic apply`: snapshot, agent name, one undoable entry in History. Nothing here repairs or
 * moves a file: one that can't be used, or that the app has yet to bring up to date, is refused.
 */
import { join } from "node:path";
import { closest, createOperationContext, parseProjectText, type Refusal } from "@kinetic/project";
import { z } from "zod";
import { agentAccess } from "../shared/agent-access.js";
import { CORE_SECTIONS } from "../shared/settings/core.js";
import { agentAccessOf, resolveValue, schemaOf } from "../shared/settings/define.js";
import type { AgentAccess, AnySettingDef, Scope } from "../shared/settings/types.js";
import { en } from "../shared/strings/index.js";
import { storedUserSettings } from "./agent-access.js";
import { type ApplyResult, applyCalls } from "./cli-apply.js";
import { type FileIo, ioOf, KeyedFile, reasonOf } from "./keyed-file.js";
import { PENDING_SUFFIX } from "./pending-file.js";
import { LocalPrefsError, ProjectLocalPrefs } from "./project-local.js";
import { prefsOf } from "./project-session.js";
import { checkScopedWrite } from "./settings.js";
import { migrationWaits } from "./settings-migrate.js";
import { WriteLocked } from "./write-lock.js";

export interface AgentSettingsOptions {
  /** The app's user data folder: settings.json and machine.json. */
  userDataDir: string;
  /** Kinetic's settings as this build declares them (`coreSettings`). */
  settings: readonly AnySettingDef[];
  /** The project folder, for project and project-local settings. */
  projectDir?: string;
  /** Who writes, shown in History for a project setting (default `kinetic apply`'s). */
  agent?: string;
  io?: Partial<FileIo>;
}

/** The shared `Refusal`, always with what to do about it. */
export interface SettingsRefusal extends Refusal {
  fix: string;
  /** The system's error code when the disk refused the write. */
  errno?: string;
}
export type Refused = { ok: false; refusal: SettingsRefusal };

/** One setting as an agent sees it. A setting without a `value` says why in `noValue`. */
export interface SettingEntry {
  id: string;
  title: string;
  /** Its section in the Settings dialog, by title. */
  section: string;
  scope: Scope;
  access: AgentAccess;
  description?: string;
  /** When a change takes effect. */
  applies?: "live" | "restart";
  /** What a value may be, from the setting's schema. */
  accepts?: unknown;
  default?: unknown;
  /** The value in use. */
  value?: unknown;
  /** Whether a value is stored (else the default is in use). */
  stored?: boolean;
  /** The stored value can't be used, so the default is. */
  bad?: true;
  noValue?: "blocked" | "needsProject" | "unreadable";
}

export type SettingWritten = {
  ok: true;
  setting: SettingEntry;
  /** False when a reset found nothing stored, or a project already had the value. */
  written: boolean;
  /** True when the change waits for a restart of Kinetic. */
  restart: boolean;
  /** When the change shows, if not at once. */
  note?: string;
  /** A project setting's write, as `kinetic apply` reports it (its snapshot included). */
  change?: Extract<ApplyResult, { ok: true }>;
};

/** A refusal found while the write lock is held: carries it out of the write. */
class SettingsRefusedError extends Error {
  constructor(readonly refusal: SettingsRefusal) {
    super(refusal.message);
    this.name = "SettingsRefusedError";
  }
}

/** English words of a strings key (agents read English); any other text as it is. */
const english = (key: string): string =>
  Object.hasOwn(en, key) ? en[key as keyof typeof en].text : key;

const refuse = (refusal: SettingsRefusal): Refused => ({ ok: false, refusal });

const sectionOf = (def: AnySettingDef) => CORE_SECTIONS.find((s) => s.id === def.section);

function acceptsOf(def: AnySettingDef): unknown {
  const { kind } = def;
  switch (kind.type) {
    case "enum":
      return { type: "enum", values: kind.options.map((o) => o.value) };
    case "number":
      return { ...kind, ...(kind.unit === "%" ? { unit: "fraction (1 is 100%)" } : {}) };
    case "json": {
      const { $schema: _, ...schema } = z.toJSONSchema(schemaOf(def), { unrepresentable: "any" });
      return schema;
    }
    default:
      return { ...kind };
  }
}

/** The ids nearest to `id`, nearest first, by their last part: what a wrong id usually has nearly
    right. */
function nearIds(id: string, settings: readonly AnySettingDef[]): string[] {
  const last = (s: string) => s.slice(s.lastIndexOf(".") + 1);
  // cut: the text asked may be of any length
  const near = closest([...new Set(settings.map((d) => last(d.id)))], last(id).slice(0, 100));
  return [...near].flatMap((n) => settings.map((d) => d.id).filter((i) => last(i) === n));
}

function find(id: string, o: AgentSettingsOptions): { def: AnySettingDef } | Refused {
  const def = o.settings.find((d) => d.id === id);
  if (def) return { def };
  return refuse({
    code: "setting.unknown",
    message: `There is no setting "${id.slice(0, 100)}". Use one of the ids in \`accepted\`, or list them all.`,
    field: "id",
    accepted: nearIds(id, o.settings),
    fix: "List the settings to see every id, then use one of them.",
  });
}

const isBlocked = (def: AnySettingDef) => agentAccessOf(def) === "blocked";

function blocked(def: AnySettingDef): Refused {
  return refuse({
    code: "setting.blocked",
    message: `${def.id} ("${english(def.title)}") is closed to agents: it can't be read or changed here.`,
    field: "id",
    fix: "Leave it alone. Only the user reads and changes it, in Kinetic.",
  });
}

function askFirst(def: AnySettingDef): Refused {
  const title = english(def.title);
  const section = sectionOf(def);
  const where = section
    ? `${section.tab === "project" ? "Project" : "App"} tab, ${english(section.title)}`
    : def.section;
  // a json setting has no row in the dialog
  const how =
    def.kind.type === "json"
      ? `they change "${title}" in Kinetic itself (it has no row in Settings)`
      : `they change "${title}" in Settings (${where})`;
  return refuse({
    code: "setting.askFirst",
    message: `Only the user changes ${def.id} ("${title}"): an agent may read it, not write it.`,
    field: "id",
    fix: `Ask the user. If they agree, ${how}.`,
  });
}

/** A scope's stored values and how to write one (undefined removes it; answers whether the file
    was written), or why they can't be used. */
interface Store {
  values: Readonly<Record<string, unknown>>;
  write(
    id: string,
    value: unknown,
  ): Promise<Pick<SettingWritten, "written" | "note" | "change"> | Refused>;
}

async function openAppFile(
  name: "settings.json" | "machine.json",
  o: AgentSettingsOptions,
): Promise<Store | Refused> {
  const { userDataDir: dir } = o;
  const io = ioOf(o.io);
  /** Why the file must wait for the app, or null. */
  const waits = async (): Promise<SettingsRefusal | null> =>
    (await migrationWaits(dir, io))
      ? {
          code: "setting.fileNotReady",
          message: `${name} waits for Kinetic to bring the settings of an older version up to date.`,
          fix: "Start Kinetic once, then try again.",
        }
      : null;
  const early = await waits();
  if (early) return refuse(early);
  // only reads: a broken file stays where it is for the app, which has its backup
  const { file, read } = await KeyedFile.load(dir, name, io, {
    createDir: false,
    setAside: false,
    beforeWrite: async () => {
      const late = await waits();
      if (late) throw new SettingsRefusedError(late);
      const pending = await io.lstat(join(dir, name + PENDING_SUFFIX)).catch(() => null);
      // the app's changes from while the file was held go on top of it at its next start: a write
      // now would be lost under them, or set them aside
      if (pending)
        throw new SettingsRefusedError({
          code: "setting.busy",
          message: `Kinetic has changes waiting to be saved to ${name}.`,
          fix: "Try again in a minute. If they still wait, quit Kinetic and start it again.",
        });
    },
  });
  if (read !== "ok" && read !== "missing")
    return refuse({
      code: "setting.fileUnusable",
      message: `${name} in ${dir} can't be read.`,
      fix: "Start Kinetic: it repairs the file from its backup. Then try again.",
    });
  return {
    values: file.values(),
    async write(id, value) {
      await io.mkdir(dir, true);
      if (value !== undefined) {
        await file.set(id, value);
        return { written: true };
      }
      const written = await file.update((values) => {
        const had = Object.hasOwn(values, id);
        return { removed: had ? [id] : [], result: had };
      });
      return { written };
    },
  };
}

/** The project folder's project.json, or the refusal when it isn't there or can't be read. */
async function projectText(dir: string, io: FileIo): Promise<{ text: string } | Refused> {
  try {
    return { text: (await io.readFile(join(dir, "project.json"))).toString("utf8") };
  } catch (e) {
    return refuse({
      code: "setting.notAProject",
      message: `${dir} has no project.json that can be read (${reasonOf(e)}).`,
      field: "project",
      fix: "Give the project folder: the one that holds project.json.",
    });
  }
}

async function openProjectLocal(dir: string, o: AgentSettingsOptions): Promise<Store | Refused> {
  const { prefs, notice } = await ProjectLocalPrefs.load(dir, o.io);
  if (notice)
    return refuse({
      code: "setting.fileUnusable",
      message: `.kinetic/prefs.json in ${dir} is damaged or can't be read.`,
      fix: "Fix the file, or move it aside to start from the defaults, then try again.",
    });
  return {
    values: prefs.values(),
    async write(id, value) {
      if (value === undefined && !Object.hasOwn(prefs.values(), id)) return { written: false };
      await prefs.set(id, value);
      return {
        written: true,
        note: "If the project is open in Kinetic, it shows once the project is opened again.",
      };
    },
  };
}

function openProject(dir: string, text: string, o: AgentSettingsOptions): Store | Refused {
  const parsed = parseProjectText(text);
  const values = "json" in parsed ? prefsOf(parsed.json) : undefined;
  if (values === undefined)
    return refuse({
      code: "setting.fileUnusable",
      message: `project.json in ${dir} can't be read as a project.`,
      fix: `Run \`kinetic validate ${dir}\` to see what is wrong, fix it, then try again.`,
    });
  return {
    values,
    async write(id, value) {
      const payload = value === undefined ? { id } : { id, value };
      const r = await applyCalls(
        dir,
        [{ type: "setProjectPref", payload }],
        createOperationContext(),
        o.io,
        undefined,
        o.agent === undefined ? {} : { agent: o.agent },
      );
      if (r.ok) return { written: r.written, change: r };
      const { code, message, field, errno, fix } = r.refusal;
      return refuse({
        code,
        message,
        ...(field === undefined ? {} : { field }),
        ...(errno === undefined ? {} : { errno }),
        fix: fix ?? "Correct what the message names, then try again.",
      });
    },
  };
}

/** Where `def`'s value is kept, opened. */
async function open(def: AnySettingDef, o: AgentSettingsOptions): Promise<Store | Refused> {
  if (def.scope === "user") return openAppFile("settings.json", o);
  if (def.scope === "machine") return openAppFile("machine.json", o);
  if (o.projectDir === undefined)
    return refuse({
      code: "setting.needsProject",
      message: `${def.id} is kept per project: it needs the project folder.`,
      field: "project",
      fix: "Give the project folder (`--project <dir>` on the command line).",
    });
  const read = await projectText(o.projectDir, ioOf(o.io));
  if ("refusal" in read) return read;
  return def.scope === "project"
    ? openProject(o.projectDir, read.text, o)
    : openProjectLocal(o.projectDir, o);
}

/** `def` with its value from `values`; a blocked setting is only named, whatever is given. */
function entryOf(
  def: AnySettingDef,
  from: { values: Readonly<Record<string, unknown>> } | { noValue: SettingEntry["noValue"] },
): SettingEntry {
  const named = {
    id: def.id,
    title: english(def.title),
    section: english(sectionOf(def)?.title ?? def.section),
    scope: def.scope,
    access: agentAccessOf(def),
  };
  if (isBlocked(def)) return { ...named, noValue: "blocked" };
  const about = {
    ...named,
    ...(def.description ? { description: english(def.description) } : {}),
    applies: def.applies ?? "live",
    accepts: acceptsOf(def),
    default: def.default,
  };
  if (!("values" in from)) return { ...about, noValue: from.noValue ?? "unreadable" };
  const stored = Object.hasOwn(from.values, def.id);
  const { value, bad } = resolveValue(def, from.values[def.id], stored);
  return { ...about, value, stored, ...(bad ? { bad } : {}) };
}

/** Every setting with its value. One whose value can't be given says why (`noValue`); `problems`
    has the refusal of each file that can't be read. */
export async function listSettings(
  o: AgentSettingsOptions,
): Promise<{ ok: true; settings: SettingEntry[]; unreadable: SettingsRefusal[] }> {
  const stores = new Map<Scope, Store | Refused>();
  const settings: SettingEntry[] = [];
  for (const def of o.settings) {
    if (isBlocked(def)) {
      settings.push(entryOf(def, { noValue: "blocked" }));
      continue;
    }
    const store = stores.get(def.scope) ?? (await open(def, o));
    stores.set(def.scope, store);
    if ("values" in store) settings.push(entryOf(def, store));
    else
      settings.push(
        entryOf(def, {
          noValue: store.refusal.code === "setting.needsProject" ? "needsProject" : "unreadable",
        }),
      );
  }
  const unreadable = [...stores.values()].flatMap((s) =>
    "refusal" in s && s.refusal.code !== "setting.needsProject" ? [s.refusal] : [],
  );
  return { ok: true, settings, unreadable };
}

export async function getSetting(
  id: string,
  o: AgentSettingsOptions,
): Promise<{ ok: true; setting: SettingEntry } | Refused> {
  const found = find(id, o);
  if ("refusal" in found) return found;
  if (isBlocked(found.def)) return blocked(found.def);
  const store = await open(found.def, o);
  return "refusal" in store ? store : { ok: true, setting: entryOf(found.def, store) };
}

/** Why `value` can't be stored for `def`, or null: the registry's own checks. */
function badValue(def: AnySettingDef, value: unknown, o: AgentSettingsOptions): Refused | null {
  try {
    checkScopedWrite(def.scope, def.id, { value }, o.settings);
    return null;
  } catch (e) {
    return refuse({
      code: "setting.badValue",
      message: `${def.id} can't have that value: ${english((e as Error).message)}.`,
      field: "value",
      accepted: acceptsOf(def),
      fix: "Give a value that fits `accepted`.",
    });
  }
}

/** Why the disk or another Kinetic refused a write; anything else is a bug and is thrown. */
function writeRefusal(def: AnySettingDef, e: unknown): Refused {
  if (e instanceof SettingsRefusedError) return refuse(e.refusal);
  const cause = e instanceof LocalPrefsError ? (e.cause ?? e) : e;
  if (cause instanceof WriteLocked)
    return refuse({
      code: "setting.busy",
      message: `Another Kinetic is writing the file that holds ${def.id}. Nothing was written.`,
      fix: "Try again once it has finished.",
    });
  const errno = (cause as NodeJS.ErrnoException | undefined)?.code;
  if (errno === undefined && !(e instanceof LocalPrefsError)) throw e;
  const reason = errno === undefined ? String(cause) : reasonOf(cause);
  return refuse({
    code: "setting.writeFailed",
    message: `${def.id} wasn't saved: ${reason}.`,
    ...(errno === undefined ? {} : { errno }),
    fix: "Fix what the system reported, then try again.",
  });
}

/** `change` null: a reset. A missing value (undefined) is refused as a bad one, never a reset. */
async function write(
  id: string,
  change: { value: unknown } | null,
  o: AgentSettingsOptions,
): Promise<SettingWritten | Refused> {
  const found = find(id, o);
  if ("refusal" in found) return found;
  const { def } = found;
  const access = agentAccessOf(def);
  if (access === "blocked") return blocked(def);
  if (access !== "allowed") return askFirst(def);
  // a project setting is kept in project.json: writing it is an edit of the project
  if (def.scope === "project") {
    const editing = agentAccess("editing", await storedUserSettings(o.userDataDir, ioOf(o.io)));
    if (editing.access !== "allowed") return refuse(editing.refusal);
  }
  const bad = change && badValue(def, change.value, o);
  if (bad) return bad;
  const store = await open(def, o);
  if ("refusal" in store) return store;
  let done: Awaited<ReturnType<Store["write"]>>;
  try {
    done = await store.write(id, change?.value);
  } catch (e) {
    return writeRefusal(def, e);
  }
  if ("refusal" in done) return done;
  const restart = done.written && def.applies === "restart";
  return {
    ok: true,
    setting: entryOf(def, { values: change ? { [id]: change.value } : {} }),
    ...(restart ? { note: "It takes effect once Kinetic is restarted." } : {}),
    ...done,
    restart,
  };
}

/** Stores `value` for setting `id`. */
export const setSetting = (
  id: string,
  value: unknown,
  o: AgentSettingsOptions,
): Promise<SettingWritten | Refused> => write(id, { value }, o);

/** Removes the stored value of setting `id`, so its default applies. */
export const resetSetting = (
  id: string,
  o: AgentSettingsOptions,
): Promise<SettingWritten | Refused> => write(id, null, o);

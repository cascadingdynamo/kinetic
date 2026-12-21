/**
 * Settings for agents (#104): list, read, set and reset, as `kinetic settings` and the MCP server's
 * `list_settings` and `set_setting` do. No argv and no stdout here. Everything comes from
 * the settings registry, so a new setting needs no change here.
 *
 * Who calls can't be told from an agent, so each setting's own level (`agentAccessOf`) always
 * decides: `allowed` is read and written; `ask` is read, and a write is refused unless it comes with
 * the MCP server's approval of exactly this change (`checkSetting` says what to ask about); `blocked`
 * is neither read nor written, only named, whatever comes with it. A write of a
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
import { isDeepStrictEqual } from "node:util";
import { dotted, quoted, say } from "@kinetic/engine";
import { closest, createOperationContext, parseProjectText } from "@kinetic/project";
import { z } from "zod";
import { agentAccess } from "../shared/agent-access.js";
import { agentAccessOf, resolveValue, schemaOf } from "../shared/settings/define.js";
import type { AgentAccess, AnySettingDef, Scope } from "../shared/settings/types.js";
import { storedUserSettings } from "./agent-access.js";
import { SETTING_NOT_IN_DRAFT, workModeOf } from "./agent-work-mode.js";
import { type ApplyResult, applyCalls, type SeenCheck } from "./cli-apply.js";
import { type FileIo, ioOf, KeyedFile, reasonOf } from "./keyed-file.js";
import type { Approval } from "./mcp/approval.js";
import { PENDING_SUFFIX } from "./pending-file.js";
import { LocalPrefsError, ProjectLocalPrefs } from "./project-local.js";
import { prefsOf } from "./project-session.js";
import {
  blocked,
  english,
  writeRefusal as levelRefusal,
  type SettingsRefusal,
  sectionOf,
} from "./setting-levels.js";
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
  /** Ends a write that hasn't started: it rejects with the signal's reason. */
  signal?: AbortSignal;
  /** One more no, asked right before the write too, for a project setting under the write lock. */
  allowed?: () => Promise<SettingsRefusal | null>;
  /** One Allow Once: makes Ask First a yes for the one change it was about, once. It opens nothing
      that is Blocked. */
  approval?: Approval;
  /** The question the approval answers: the yes is for these words, and what they say of now. */
  says?: string;
  /** For a project setting, as `applyCalls` takes them: the request the write belongs to in
      History, and the check that it replaces nothing the agent hasn't seen. */
  request?: string;
  seen?: SeenCheck;
}

/** A value to store, or null to remove the stored one. */
export type SettingChange = { value: unknown } | null;

export type { SettingsRefusal };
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

export interface ValueBefore {
  value: unknown;
  stored: boolean;
}

export type SettingWritten = {
  ok: true;
  setting: SettingEntry;
  /** False when a reset found nothing stored, or a project already had the value. */
  written: boolean;
  /** True when the change waits for a restart of Kinetic. */
  restart: boolean;
  /** The value that was in use right before, and whether it was stored (else it is the default). */
  before: ValueBefore;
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

const refuse = (refusal: SettingsRefusal): Refused => ({ ok: false, refusal });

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
    message: say`There is no setting ${quoted(id.slice(0, 100))}. Use one of the ids in \`accepted\`, or list them all.`,
    field: "id",
    accepted: nearIds(id, o.settings),
    fix: say`List the settings to see every id, then use one of them.`,
  });
}

const isBlocked = (def: AnySettingDef) => agentAccessOf(def) === "blocked";

type Values = Readonly<Record<string, unknown>>;

/** A scope's stored values and how to write one (undefined removes it; answers whether the file
    was written), or why they can't be used. */
interface Store {
  values: Values;
  /** `before`: the stored values right before the write, as read under the write lock. */
  write(
    id: string,
    value: unknown,
    may: () => Promise<SettingsRefusal | null>,
    /** Why the values found under the write lock are not to be written over, or null. */
    keeps: (found: Values) => SettingsRefusal | null,
  ): Promise<(Pick<SettingWritten, "written" | "note" | "change"> & { before: Values }) | Refused>;
  /** Why a write now would be refused, as far as that can be told without one. */
  refuses?(id: string, value: unknown): Promise<SettingsRefusal | null>;
}

type Intent = "read" | "write";

async function openAppFile(
  name: "settings.json" | "machine.json",
  o: AgentSettingsOptions,
  intent: Intent,
): Promise<Store | Refused> {
  const { userDataDir: dir } = o;
  const io = ioOf(o.io);
  /** Why the file must wait for the app, or null. */
  const waits = async (): Promise<SettingsRefusal | null> =>
    (await migrationWaits(dir, io))
      ? {
          code: "setting.fileNotReady",
          message: say`${name} waits for Kinetic to bring the settings of an older version up to date.`,
          fix: say`Start Kinetic once, then try again.`,
        }
      : null;
  const early = await waits();
  if (early) return refuse(early);
  /** Until the app handles pending changes, a read could be stale and a write could be lost. */
  const pends = async (): Promise<SettingsRefusal | null> => {
    try {
      await io.lstat(join(dir, name + PENDING_SUFFIX));
    } catch (e) {
      if ((e as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return null;
      return {
        code: "setting.busy",
        message: say`Kinetic can't check whether ${name} has changes waiting to be saved.`,
        fix: say`Try again in a minute. If this continues, ask the user to check access to the settings folder.`,
      };
    }
    return {
      code: "setting.busy",
      message: say`Kinetic has changes waiting to be saved to ${name}.`,
      fix: say`Try again in a minute. If they still wait, quit Kinetic and start it again.`,
    };
  };
  // The app may apply and remove a pending file during the read, or create one.
  const pending = intent === "read" ? await pends() : null;
  // only reads: a broken file stays where it is for the app, which has its backup
  const { file, read } = await KeyedFile.load(dir, name, io, {
    createDir: false,
    setAside: false,
    beforeWrite: async () => {
      const late = (await waits()) ?? (await pends());
      if (late) throw new SettingsRefusedError(late);
    },
  });
  if (read !== "ok" && read !== "missing")
    return refuse({
      code: "setting.fileUnusable",
      message: say`${name} can't be read.`,
      fix: say`Start Kinetic: it repairs the file from its backup. Then try again.`,
    });
  if (intent === "read") {
    const busy = pending ?? (await pends());
    if (busy) return refuse(busy);
  }
  return {
    values: file.values(),
    refuses: pends,
    async write(id, value, _, keeps) {
      await io.mkdir(dir, true);
      return file.update((before) => {
        const no = keeps(before);
        if (no) throw new SettingsRefusedError(no);
        if (value !== undefined)
          return { patch: { [id]: value }, result: { written: true, before } };
        const written = Object.hasOwn(before, id);
        return { removed: written ? [id] : [], result: { written, before } };
      });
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
      message: say`The project folder has no project.json that can be read (${reasonOf(e)}).`,
      field: "project",
      fix: say`Give the project folder: the one that holds project.json.`,
    });
  }
}

async function openProjectLocal(dir: string, o: AgentSettingsOptions): Promise<Store | Refused> {
  const { prefs, notice } = await ProjectLocalPrefs.load(dir, o.io);
  if (notice)
    return refuse({
      code: "setting.prefsUnusable",
      message: say`The project's .kinetic/prefs.json is damaged or can't be read.`,
      fix: say`Fix the file, or move it aside to start from the defaults, then try again.`,
    });
  return {
    values: prefs.values(),
    async write(id, value, _, keeps) {
      const before = await prefs.set(id, value, (now) => {
        const no = keeps(now);
        if (no) throw new SettingsRefusedError(no);
      });
      if (value === undefined && !Object.hasOwn(before, id)) return { written: false, before };
      return {
        written: true,
        before,
        note: "If the project is open in Kinetic, it shows once the project is opened again.",
      };
    },
  };
}

function openProject(dir: string, text: string, o: AgentSettingsOptions): Store | Refused {
  const valuesIn = (bytes: string): Values | undefined => {
    const parsed = parseProjectText(bytes);
    return "json" in parsed ? prefsOf(parsed.json) : undefined;
  };
  const values = valuesIn(text);
  if (values === undefined)
    return refuse({
      code: "setting.projectUnusable",
      message: say`project.json can't be read as a project.`,
      fix: say`Run \`kinetic validate ${quoted(dir)}\` to see what is wrong, fix it, then try again.`,
    });
  const run = async (
    id: string,
    value: unknown,
    more: Pick<NonNullable<Parameters<typeof applyCalls>[5]>, "dryRun" | "allowed">,
  ): Promise<Extract<ApplyResult, { ok: true }> | Refused> => {
    const payload = value === undefined ? { id } : { id, value };
    const r = await applyCalls(
      dir,
      [{ type: "setProjectPref", payload }],
      createOperationContext(),
      o.io,
      o.signal,
      {
        ...(o.agent === undefined ? {} : { agent: o.agent }),
        ...(o.request === undefined ? {} : { request: o.request }),
        ...(o.seen === undefined ? {} : { seen: o.seen }),
        ...more,
      },
    );
    if (r.ok) return r;
    const { index: _, type: __, at: ___, fix, ...refusal } = r.refusal;
    return refuse({
      ...refusal,
      fix: fix ?? say`Correct what the message names, then try again.`,
    });
  };
  return {
    values,
    async write(id, value, may, keeps) {
      let before: Values = values;
      const allowed = async (bytes: Buffer) => {
        before = valuesIn(bytes.toString("utf8")) ?? {};
        return keeps(before) ?? may();
      };
      const r = await run(id, value, { allowed });
      return "refusal" in r ? r : { written: r.written, change: r, before };
    },
    async refuses(id, value) {
      const r = await run(id, value, { dryRun: true });
      return "refusal" in r ? r.refusal : null;
    },
  };
}

/** Where `def`'s value is kept, opened. */
async function open(
  def: AnySettingDef,
  o: AgentSettingsOptions,
  intent: Intent,
): Promise<Store | Refused> {
  if (def.scope === "user") return openAppFile("settings.json", o, intent);
  if (def.scope === "machine") return openAppFile("machine.json", o, intent);
  if (o.projectDir === undefined)
    return refuse({
      code: "setting.needsProject",
      message: say`${dotted(def.id)} is kept per project: it needs the project folder.`,
      field: "project",
      fix: say`Give the project folder (\`--project <dir>\` on the command line).`,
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
  from: { values: Values } | { noValue: SettingEntry["noValue"] },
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
  return { ...about, ...valueIn(def, from.values) };
}

/** The value of `def` in use when `values` are stored. */
function valueIn(def: AnySettingDef, values: Values): ValueBefore & { bad?: true } {
  const stored = Object.hasOwn(values, def.id);
  const { value, bad } = resolveValue(def, values[def.id], stored);
  return { value, stored, ...(bad ? { bad } : {}) };
}

/** Every setting with its value. One whose value can't be given says why (`noValue`); `unreadable`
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
    const store = stores.get(def.scope) ?? (await open(def, o, "read"));
    stores.set(def.scope, store);
    if ("values" in store) settings.push(entryOf(def, store));
    else
      settings.push(
        entryOf(def, {
          noValue: store.refusal.code === "setting.needsProject" ? "needsProject" : "unreadable",
        }),
      );
  }
  const refusals = [...stores.values()].flatMap((s) =>
    "refusal" in s && s.refusal.code !== "setting.needsProject" ? [s.refusal] : [],
  );
  // a project without its project.json is refused for both of its scopes
  const unreadable = [...new Map(refusals.map((r) => [r.message, r])).values()];
  return { ok: true, settings, unreadable };
}

export async function getSetting(
  id: string,
  o: AgentSettingsOptions,
): Promise<{ ok: true; setting: SettingEntry } | Refused> {
  const found = find(id, o);
  if ("refusal" in found) return found;
  if (isBlocked(found.def)) return refuse(blocked(found.def));
  const store = await open(found.def, o, "read");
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
      message: say`${dotted(def.id)} can't have that value: ${quoted(english((e as Error).message))}.`,
      field: "value",
      accepted: acceptsOf(def),
      fix: say`Give a value that fits \`accepted\`.`,
    });
  }
}

/** A stored value that can't be shown would be lost unseen. */
const storedUnusable = (def: AnySettingDef): SettingsRefusal => ({
  code: "setting.storedUnusable",
  message: say`The value stored for ${dotted(def.id)} can't be used, so its default is in use. Only the user changes it, in Kinetic: a change here would lose what is stored.`,
  field: "id",
  fix: say`Ask the user to change or reset it in Kinetic.`,
});

/** Why the disk or another Kinetic refused a write; anything else is a bug and is thrown. */
function writeRefusal(def: AnySettingDef, e: unknown): Refused {
  const cause = e instanceof LocalPrefsError ? (e.cause ?? e) : e;
  if (cause instanceof SettingsRefusedError) return refuse(cause.refusal);
  if (cause instanceof WriteLocked)
    return refuse({
      code: "setting.busy",
      message: say`Another Kinetic is writing the file that holds ${dotted(def.id)}. Nothing was written.`,
      fix: say`Try again once it has finished.`,
    });
  const errno = (cause as NodeJS.ErrnoException | undefined)?.code;
  if (errno === undefined && !(e instanceof LocalPrefsError)) throw e;
  const reason = errno === undefined ? quoted(String(cause)) : reasonOf(cause);
  return refuse({
    code: "setting.writeFailed",
    message: say`${dotted(def.id)} wasn't saved: ${reason}.`,
    ...(errno === undefined ? {} : { errno }),
    fix: say`Fix what the system reported, then try again.`,
  });
}

/** What stands in the way of changing `def` now: a refusal no one can lift here, or else one that
    an approval lifts. */
async function levels(
  def: AnySettingDef,
  o: AgentSettingsOptions,
): Promise<{ no?: SettingsRefusal; asks?: SettingsRefusal }> {
  const own = levelRefusal(def);
  if (own && isBlocked(def)) return { no: own };
  // a project setting is kept in project.json: writing it is an edit of the project
  if (def.scope === "project") {
    const stored = await storedUserSettings(o.userDataDir, ioOf(o.io));
    const editing = agentAccess("editing", stored);
    if (editing.access === "blocked") return { no: editing.refusal };
    // a request on a Prepare Draft default is a draft, which holds no setting (#401)
    const mode = workModeOf({ stored });
    if ("code" in mode) return { no: mode };
    if (mode.mode === "draft") return { no: SETTING_NOT_IN_DRAFT };
    if (editing.access === "ask") return { asks: own ?? editing.refusal };
  }
  return own ? { asks: own } : {};
}

/** What an approval is for: this very change of the value there is now, in this project when it is
    one's setting. */
const exactOf = (
  def: AnySettingDef,
  change: SettingChange,
  { value, stored }: ValueBefore,
  o: AgentSettingsOptions,
) => ({
  setting: def.id,
  change,
  was: { value, stored },
  ...(def.scope === "project" || def.scope === "project-local" ? { project: o.projectDir } : {}),
  ...(o.says === undefined ? {} : { says: o.says }),
});

/** The setting `id` and where it is kept, once nothing but a question stands in the way of
    `change`. A missing value (undefined) is refused as a bad one, never a reset. */
async function ready(
  id: string,
  change: SettingChange,
  o: AgentSettingsOptions,
  canAsk: boolean,
): Promise<
  { def: AnySettingDef; store: Store; was: ValueBefore; asks?: SettingsRefusal } | Refused
> {
  const found = find(id, o);
  if ("refusal" in found) return found;
  const { def } = found;
  const { no, asks } = await levels(def, o);
  const refusal = no ?? (canAsk ? undefined : asks);
  if (refusal) return refuse(refusal);
  const bad = change && badValue(def, change.value, o);
  if (bad) return bad;
  const store = await open(def, o, "write");
  if ("refusal" in store) return store;
  const was = valueIn(def, store.values);
  if (was.bad) return refuse(storedUnusable(def));
  const { value, stored } = was;
  return { def, store, was: { value, stored }, ...(asks ? { asks } : {}) };
}

/**
 * Whether `change` may be made, writing nothing: a refusal no yes would lift, or else what has to
 * be asked first (`asks`), if anything. `was` is the value there is now. `exact` is what its
 * approval must be for, with the question as `says` when the write is given one; `refusal` is the
 * answer where nobody can be asked.
 */
export async function checkSetting(
  id: string,
  change: SettingChange,
  o: AgentSettingsOptions,
): Promise<
  | {
      ok: true;
      def: AnySettingDef;
      was: ValueBefore;
      asks?: { refusal: SettingsRefusal; exact: object };
    }
  | Refused
> {
  const r = await ready(id, change, o, true);
  if ("refusal" in r) return r;
  const { def, store, was, asks: refusal } = r;
  const now = { ok: true, def, was } as const;
  if (!refusal) return now;
  const no = await store.refuses?.(id, change?.value);
  if (no) return refuse(no);
  return { ...now, asks: { refusal, exact: exactOf(def, change, was, o) } };
}

async function write(
  id: string,
  change: SettingChange,
  o: AgentSettingsOptions,
): Promise<SettingWritten | Refused> {
  const r = await ready(id, change, o, o.approval !== undefined);
  if ("refusal" in r) return r;
  const { def, store, was, asks } = r;
  // the yes was about the value there was: another one, stored while the write waited, stays
  const keeps = (found: Values) => {
    o.signal?.throwIfAborted();
    const { bad, ...now } = valueIn(def, found);
    if (bad) return storedUnusable(def);
    return o.approval && asks && !isDeepStrictEqual(now, was) ? asks : null;
  };
  // the approval has one use, and a write may ask again: for each of its tries
  let approved = false;
  const may = async () => {
    const { no = await o.allowed?.(), asks } = await levels(def, o);
    o.signal?.throwIfAborted();
    if (no || !asks) return no ?? null;
    approved ||= o.approval?.use(exactOf(def, change, was, o)) === true;
    return approved ? null : asks;
  };
  const no = await may();
  if (no) return refuse(no);
  let done: Awaited<ReturnType<Store["write"]>>;
  try {
    done = await store.write(id, change?.value, may, keeps);
  } catch (e) {
    if (o.signal?.aborted) throw e;
    return writeRefusal(def, e);
  }
  if ("refusal" in done) return done;
  const restart = done.written && def.applies === "restart";
  const { value, stored } = valueIn(def, done.before);
  return {
    ok: true,
    setting: entryOf(def, { values: change ? { [id]: change.value } : {} }),
    ...(restart ? { note: "It takes effect once Kinetic is restarted." } : {}),
    ...done,
    before: { value, stored },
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

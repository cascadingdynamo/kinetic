/**
 * Value homes: the one way a command asks for a value (Go to frame first). Two layers:
 *
 * - A **value type** says what a value is and how it is typed: parse, format and the kit field's
 *   options (`frame` now; later number, text, colour). Types are shared: many kinds use `frame`.
 * - A **value kind** says what a value means (`playhead`, `inPoint`, `clipStart`), which type it
 *   is, its one **home** (the panel whose field commands edit in place) and its **scope**: `app`
 *   (where you are looking, such as the playhead) or `project` (project and element values).
 *
 * Where a request is answered (`requestValue`, the palette-asks design's resolution steps):
 * 1. a command run from the palette (`runVia`) asking for an app value: the palette asks, even
 *    with its home on screen (the eyes are on the palette);
 * 2. its home's panel on screen: the home field edits it in place;
 * 3. an app value: the palette opens in its ask stage (replacing its list if it is open);
 * 4. a project value whose home is off screen: nothing; a command that `asks` for it is
 *    unavailable then (dimmed with "Needs the {panel} panel on screen", its key does nothing).
 *
 * This depends only on how the command was run and whether the home's panel is on screen, never
 * on focus or click history, and nothing ever opens, reveals or re-tabs a panel.
 * Design: docs/superpowers/specs/2026-12-03-value-homes-design.md and
 * docs/superpowers/specs/2026-12-04-palette-asks-design.md.
 *
 * Ownership: a built-in kind has a bare id (`playhead`) and a built-in panel as home, and is
 * defined only through `defineBuiltInValueKind` (core code). Any other kind is `<owner>.<name>`
 * with a home panel id starting `<owner>.`. Panel ownership is read from the id prefix alone:
 * `own()` in `apps/desktop/src/ui/extension-api/host.ts` makes every extension panel id start
 * with its owner. None of this is on the extension API yet; when it is, the API must inject
 * `owner` itself (never take it from the caller), and check that a host's panel belongs to the
 * caller. Likewise a type defined from the API must get an `<owner>.` id.
 *
 * Following the value: the open ask re-reads `current()` whenever the app store changes,
 * which only works for kinds whose value lives in that store (every kind today). When kinds can
 * come from the extension API, `ValueKind` must gain `subscribe` and the ask must follow the
 * value through it instead of the store.
 */
import { useMemo } from "react";
import {
  type AskRequest,
  getOverlay,
  getPaletteListPlace,
  getPaletteStage,
  openPaletteAsk,
  type PaletteStage,
  paletteAsks,
  setOverlay,
  usePaletteStage,
} from "../commands/overlays.js";
import { needsPanelReason, runVia, setAskCheck } from "../commands/registry.js";
import { reportListener } from "../listeners.js";
import type { InlineNumberProps } from "../look/kit/InlineNumber.js";
import type { Text } from "../look/kit/text.js";
import { isOnScreen } from "../panels/on-screen.js";

/** Who defines Kinetic's own kinds. */
export const BUILT_IN_OWNER = "kinetic";

/** How a number value is edited: the kit's `InlineNumber` options, and the words it shows when
    the typed text is not a value. */
export type NumberValueField = Pick<InlineNumberProps, "min" | "max" | "chars"> & {
  error: InlineNumberProps["error"];
};

/** How a value of type T is edited: its bounds and error words (numbers: the options of a home's
    `InlineNumber`). The home and the palette's ask both take them from the type, so both read,
    bound and refuse alike. */
export type ValueField<T> = T extends number ? NumberValueField : never;

/** What a value is and how it is typed; shared by every kind of that type. */
export interface ValueType<T> {
  id: string;
  /** Read when the field opens: bounds may follow the project (the last frame). */
  field(): ValueField<T>;
  format(v: T): string;
  /** What the field takes, in a few words, under the palette's ask field ("Type a frame, a time
      like 0:02.10, or seconds like 2s"); the error takes its place on bad input. */
  hint(): Text<"description">;
  /** Its range, said quietly at the ask field's end ("of 449"); none for an open range. */
  range?(): Text<"label">;
  /** Reads typed text. Not a value: `{ ok: false }`, and the field shows its `error`. */
  parse(text: string): { ok: true; value: T } | { ok: false };
}

/**
 * Whose value it is: `app` (app state, such as where you are looking: the playhead) is asked in the
 * palette when its home is off screen; `project` (project and element values) only in its home.
 * (Settings use the word scope for user/machine/project-local; that is another module's.)
 */
export type ValueScope = "app" | "project";
const SCOPES: readonly string[] = ["app", "project"] satisfies ValueScope[];

/** What a value means: its type, its one home, its scope, and its value now. */
export interface ValueKind<T> {
  id: string;
  owner: string;
  /** The panel id of its home: the one field commands edit in place. */
  home: string;
  /** The id of its value type. */
  type: string;
  /** Required, so every kind decides on purpose (`ValueScope`). */
  scope: ValueScope;
  /** The value now; null when there is none to edit (no project open). */
  current(): T | null;
}

/** What a command asks for: its own title and what to do with the value. The home and the ask
    both get it, so either applies the same way and announces "<title>, editing". */
export interface ValueRequestInit<T> {
  title: Text<"menu" | "title">;
  apply(v: T): void;
}

/** A mounted home field that can open its edit mode in place for a request. */
export interface ValueHost<T> {
  /** The panel it sits in: must be its kind's home. */
  panelId: string;
  open(req: ValueRequestInit<T>): void;
}

/** The value the palette's ask stage is asking for, for the field that asks. */
export interface ValueRequest<T = unknown> extends ValueRequestInit<T> {
  kind: ValueKind<T>;
  type: ValueType<T>;
}

// biome-ignore lint/suspicious/noExplicitAny: kinds and types of every value type share one map
type Any = any;
const types = new Map<string, ValueType<Any>>();
const kinds = new Map<string, ValueKind<Any>>();
/** Hosts by kind id, oldest first: the newest mounted one answers. */
const hosts = new Map<string, ValueHost<Any>[]>();

const isBuiltInId = (id: string) => !id.includes(".");

/**
 * The parse an `InlineNumber` (or any kit field) takes: the value, or undefined when the type
 * does not read the text (the field then shows the type's `field().error`). The home and the
 * palette's ask both use this one adapter.
 */
export function fieldParse<T>(type: ValueType<T>): (text: string) => T | undefined {
  return (text) => {
    const r = type.parse(text);
    return r.ok ? r.value : undefined;
  };
}

/**
 * Defines a value type; returns a function that removes it, and with it every kind of that type
 * (their hosts and an open ask for them too). Core code (see the file comment).
 */
export function defineValueType<T>(type: ValueType<T>): () => void {
  if (types.has(type.id)) throw new Error(`Value type "${type.id}" is already defined`);
  types.set(type.id, type);
  return () => {
    if (types.get(type.id) !== type) return;
    types.delete(type.id);
    for (const kind of [...kinds.values()]) if (kind.type === type.id) removeKind(kind);
  };
}

/** Removes `kind` (if it is still the one defined), its hosts and an open ask for it. */
function removeKind(kind: ValueKind<Any>): void {
  if (kinds.get(kind.id) !== kind) return;
  kinds.delete(kind.id);
  hosts.delete(kind.id);
  for (const { windowKey, stage } of paletteAsks())
    if (stage.ask.values.some((v) => v.kindId === kind.id)) setOverlay(null, { in: windowKey });
}

function add(kind: ValueKind<Any>): () => void {
  if (!SCOPES.includes(kind.scope as string))
    throw new Error(`Value kind "${kind.id}" needs a scope: "app" or "project"`);
  if (kinds.has(kind.id)) throw new Error(`Value kind "${kind.id}" is already defined`);
  if (!types.has(kind.type))
    throw new Error(`Value kind "${kind.id}": no value type "${kind.type}"`);
  kinds.set(kind.id, kind);
  return () => removeKind(kind);
}

/**
 * Defines an extension's (or any non-built-in) kind of value: `id` and `home` both start with
 * `<owner>.`. Returns a function that removes it (with its hosts, and an open ask for it). A bare id
 * is a built-in's: refused here.
 */
export function defineValueKind<T>(kind: ValueKind<T>): () => void {
  const { id, owner, home } = kind;
  if (isBuiltInId(id))
    throw new Error(`Value kind "${id}" has a built-in id: use "${owner}.<name>"`);
  if (owner === "" || !id.startsWith(`${owner}.`))
    throw new Error(`Value kind "${id}" must start with "${owner}."`);
  if (!home.startsWith(`${owner}.`))
    throw new Error(`Value kind "${id}": its home "${home}" must be a panel of "${owner}"`);
  return add(kind);
}

/** Defines one of Kinetic's own kinds: a bare id and a built-in panel as home. Core code only. */
export function defineBuiltInValueKind<T>(kind: ValueKind<T>): () => void {
  const { id, owner, home } = kind;
  if (!isBuiltInId(id) || owner !== BUILT_IN_OWNER)
    throw new Error(`Value kind "${id}" is not a built-in id (bare, owner "${BUILT_IN_OWNER}")`);
  if (!isBuiltInId(home))
    throw new Error(`Value kind "${id}": its home "${home}" must be a built-in panel`);
  return add(kind);
}

/**
 * The home field of `kindId` registers while it is mounted; returns a function that removes it.
 * The newest host answers (a remount registers before the old one's cleanup ran); a removed host
 * is never called again.
 */
export function registerValueHost<T>(kindId: string, host: ValueHost<T>): () => void {
  const kind = kinds.get(kindId);
  if (!kind) throw new Error(`No value kind "${kindId}"`);
  if (host.panelId !== kind.home)
    throw new Error(
      `A host for "${kindId}" must sit in its home "${kind.home}", not "${host.panelId}"`,
    );
  const entry: ValueHost<T> = { panelId: host.panelId, open: (req) => host.open(req) };
  hosts.set(kindId, [...(hosts.get(kindId) ?? []), entry]);
  return () => {
    const list = hosts.get(kindId);
    if (!list?.includes(entry)) return;
    const rest = list.filter((h) => h !== entry);
    if (rest.length > 0) hosts.set(kindId, rest);
    else hosts.delete(kindId);
  };
}

/** Whether the home of `kind` answers now: its newest host, when its panel is on screen. */
function homeOnScreen<T>(kind: ValueKind<T>): ValueHost<T> | undefined {
  const host = hosts.get(kind.id)?.at(-1) as ValueHost<T> | undefined;
  return host && isOnScreen(host.panelId) ? host : undefined;
}

/**
 * Asks for a value of `kindId` for a command (resolution steps 1-4, see the top):
 * - "home": its home field is on screen and opened in place with `req` (an open overlay, the
 *   palette's list say, closes first: the eyes go to the home);
 * - "ask": the palette asks for it in its ask stage, replacing the overlay that was open (its
 *   list too: never a second sheet). Back returns to the palette's list only when one of its rows
 *   ran the command (`runFromPaletteList`);
 * - "none": nothing opened: there is no value to edit now (no project), its type is gone, or it
 *   is a project value whose home is off screen (or whose host failed to open), or an open
 *   question holds the overlay that is open (nothing opens behind or in place of it).
 * The on-screen state is read at most once. A request while the palette asks replaces that ask.
 */
export function requestValue<T>(kindId: string, req: ValueRequestInit<T>): "home" | "ask" | "none" {
  const kind = kinds.get(kindId) as ValueKind<T> | undefined;
  if (!kind) throw new Error(`No value kind "${kindId}"`);
  // Removing a type removes its kinds, so this only guards against a type gone some other way.
  if (!types.has(kind.type) || currentOf(kind) === null) return "none";
  const fromPalette = runVia() === "palette";
  const host = fromPalette && kind.scope === "app" ? undefined : homeOnScreen(kind);
  if (host) {
    try {
      // Closed first: the overlay store's update renders before the host's own state change, so
      // the modal sheet is gone when the home field takes the keyboard (pinned by app-values'
      // "an agent's request while the palette lists, Preview on screen").
      if (getOverlay() !== null) setOverlay(null);
      // an open question held its overlay: the home never opens behind that modal
      if (getOverlay() !== null) return "none";
      host.open(req);
      return "home";
    } catch (e) {
      reportListener(host.open, `open of the "${kindId}" home`, e);
    }
  }
  if (kind.scope !== "app") return "none";
  const ask: AskRequest = {
    title: req.title,
    values: [{ kindId, apply: (v) => req.apply(v as T) }],
    at: 0,
  };
  return openPaletteAsk(ask, fromPalette ? getPaletteListPlace() : null) ? "ask" : "none";
}

/**
 * The ask check (`setAskCheck` in the command registry): a command that asks for a project value
 * can run only while that value's home is on screen; it says which panel it needs. An app value
 * can always be asked for (the palette asks). An unknown kind passes: the command's own
 * `requestValue` then reports it.
 */
function askable(kindId: string): Text<"description"> | boolean {
  const kind = kinds.get(kindId);
  if (!kind || kind.scope === "app") return true;
  if (homeOnScreen(kind)) return true;
  return needsPanelReason(kind.home) ?? false;
}
// installed when value homes load (the command registry imports nothing from here)
setAskCheck(askable);

/** The kind's value now; null when there is none, or when its `current` throws (reported once). */
export function currentOf<T>(kind: ValueKind<T>): T | null {
  try {
    return kind.current();
  } catch (e) {
    reportListener(kind.current, `current of value kind "${kind.id}"`, e);
    return null;
  }
}

/** The value the palette asks for in `st`, with its kind and type; null in the list stage. */
function resolve(st: PaletteStage): ValueRequest | null {
  if (st.stage !== "ask") return null;
  const value = st.ask.values[st.ask.at];
  const kind = value ? kinds.get(value.kindId) : undefined;
  const type = kind ? types.get(kind.type) : undefined;
  return value && kind && type ? { kind, type, title: st.ask.title, apply: value.apply } : null;
}

/** Whether `req` is still what the palette of the window `windowKey` asks for (a newer request
    replaces it, closing ends it). */
export function isOpenRequest(req: ValueRequest, windowKey?: string): boolean {
  const now = resolve(getPaletteStage(windowKey));
  return now !== null && now.kind.id === req.kind.id && now.apply === req.apply;
}

/**
 * Whether the palette is in its ask stage with nothing it can ask for (its value's kind or type
 * gone, or never defined): the palette closes such an ask rather than show an empty sheet.
 */
export function isDeadAsk(windowKey?: string): boolean {
  const st = getPaletteStage(windowKey);
  return st.stage === "ask" && resolve(st) === null;
}

/** What the palette asks for while it asks, else null. */
export function getValueRequest(): ValueRequest | null {
  return resolve(getPaletteStage());
}

/** What the palette of the window `windowKey` asks for while it asks, else null: the asking
    field renders from this. */
export function useValueRequest(windowKey: string): ValueRequest | null {
  const st = usePaletteStage(windowKey);
  return useMemo(() => resolve(st), [st]);
}

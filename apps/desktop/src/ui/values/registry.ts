/**
 * Value homes: the one way a command asks for a value (Go to frame first). Two layers:
 *
 * - A **value type** says what a value is and how it is typed: parse, format and the kit field's
 *   options (`frame` now; later number, text, colour). Types are shared: many kinds use `frame`.
 * - A **value kind** says what a value means (`playhead`, `inPoint`, `clipStart`), which type it
 *   is, and its one **home**: the panel whose field commands edit in place. While that panel is
 *   not on screen the quick value box asks instead (the palette's place, the same field).
 *
 * Which of the two answers depends only on whether the home's panel is on screen, never on focus
 * or click history, and nothing ever opens, reveals or re-tabs a panel.
 * Design: docs/superpowers/specs/2026-12-03-value-homes-design.md.
 *
 * Ownership: a built-in kind has a bare id (`playhead`) and a built-in panel as home, and is
 * defined only through `defineBuiltInValueKind` (core code). Any other kind is `<owner>.<name>`
 * with a home panel id starting `<owner>.`. Panel ownership is read from the id prefix alone:
 * `own()` in `apps/desktop/src/ui/extension-api/host.ts` makes every extension panel id start
 * with its owner. None of this is on the extension API yet; when it is, the API must inject
 * `owner` itself (never take it from the caller), and check that a host's panel belongs to the
 * caller. Likewise a type defined from the API must get an `<owner>.` id.
 *
 * Following the value: the open quick box re-reads `current()` whenever the app store changes,
 * which only works for kinds whose value lives in that store (every kind today). When kinds can
 * come from the extension API, `ValueKind` must gain `subscribe` and the box must follow the
 * value through it instead of the store.
 */
import { useMemo } from "react";
import { getValueBox, openValueBox, setOverlay, useValueBox } from "../commands/overlays.js";
import { reportListener } from "../listeners.js";
import type { InlineNumberProps } from "../look/kit/InlineNumber.js";
import type { Text } from "../look/kit/text.js";
import { isOnScreen } from "../panels/on-screen.js";

/** Who defines Kinetic's own kinds. */
export const BUILT_IN_OWNER = "kinetic";

/** How a number value is edited: the kit's `InlineNumber` options, and the words it shows when
    the typed text is not a value. */
export type NumberValueField = Pick<InlineNumberProps, "min" | "max" | "digits"> & {
  error: InlineNumberProps["error"];
};

/** How a value of type T is edited: its bounds and error words (numbers: the options of a home's
    `InlineNumber`). The home and the quick box both take them from the type, so both read,
    bound and refuse alike. */
export type ValueField<T> = T extends number ? NumberValueField : never;

/** What a value is and how it is typed; shared by every kind of that type. */
export interface ValueType<T> {
  id: string;
  /** Read when the field opens: bounds may follow the project (the last frame). */
  field(): ValueField<T>;
  format(v: T): string;
  /** What the field takes, in a few words, under the quick box's field ("Type a frame, a time
      like 0:02.10, or seconds like 2s"); the error takes its place on bad input. */
  hint(): Text<"description">;
  /** Its range, said quietly at the quick box field's end ("of 449"); none for an open range. */
  range?(): Text<"label">;
  /** Reads typed text. Not a value: `{ ok: false }`, and the field shows its `error`. */
  parse(text: string): { ok: true; value: T } | { ok: false };
}

/** What a value means: its type, its one home, and its value now. */
export interface ValueKind<T> {
  id: string;
  owner: string;
  /** The panel id of its home: the one field commands edit in place. */
  home: string;
  /** The id of its value type. */
  type: string;
  /** The value now; null when there is none to edit (no project open). */
  current(): T | null;
}

/** What a command asks for: its own title and what to do with the value. The home and the box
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

/** The open quick box's request, for the box. */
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
 * quick box both use this one adapter.
 */
export function fieldParse<T>(type: ValueType<T>): (text: string) => T | undefined {
  return (text) => {
    const r = type.parse(text);
    return r.ok ? r.value : undefined;
  };
}

/**
 * Defines a value type; returns a function that removes it, and with it every kind of that type
 * (their hosts and their open box too). Core code (see the file comment).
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

/** Removes `kind` (if it is still the one defined), its hosts and its open box. */
function removeKind(kind: ValueKind<Any>): void {
  if (kinds.get(kind.id) !== kind) return;
  kinds.delete(kind.id);
  hosts.delete(kind.id);
  if (getValueBox()?.kindId === kind.id) setOverlay(null);
}

function add(kind: ValueKind<Any>): () => void {
  if (kinds.has(kind.id)) throw new Error(`Value kind "${kind.id}" is already defined`);
  if (!types.has(kind.type))
    throw new Error(`Value kind "${kind.id}": no value type "${kind.type}"`);
  kinds.set(kind.id, kind);
  return () => removeKind(kind);
}

/**
 * Defines an extension's (or any non-built-in) kind of value: `id` and `home` both start with
 * `<owner>.`. Returns a function that removes it (with its hosts, and its box if open). A bare id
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

/**
 * Asks for a value of `kindId` for a command:
 * - "home": its home field is on screen and opened in place with `req`;
 * - "box": the quick value box opened with `req` (no home on screen, or its host failed to open);
 * - "none": there is no value to edit now (no project), or its type is gone; nothing opened.
 * The on-screen state is read once. A request while the box is open replaces that box's request.
 */
export function requestValue<T>(kindId: string, req: ValueRequestInit<T>): "home" | "box" | "none" {
  const kind = kinds.get(kindId) as ValueKind<T> | undefined;
  if (!kind) throw new Error(`No value kind "${kindId}"`);
  // Removing a type removes its kinds, so this only guards against a type gone some other way.
  if (!types.has(kind.type) || currentOf(kind) === null) return "none";
  const host = hosts.get(kindId)?.at(-1) as ValueHost<T> | undefined;
  if (host && isOnScreen(host.panelId)) {
    try {
      host.open(req);
      return "home";
    } catch (e) {
      reportListener(host.open, `open of the "${kindId}" home`, e);
    }
  }
  openValueBox({ kindId, title: req.title, apply: (v) => req.apply(v as T) });
  return "box";
}

/** The kind's value now; null when there is none, or when its `current` throws (reported once). */
export function currentOf<T>(kind: ValueKind<T>): T | null {
  try {
    return kind.current();
  } catch (e) {
    reportListener(kind.current, `current of value kind "${kind.id}"`, e);
    return null;
  }
}

function resolve(box: ReturnType<typeof getValueBox>): ValueRequest | null {
  const kind = box ? kinds.get(box.kindId) : undefined;
  const type = kind ? types.get(kind.type) : undefined;
  return box && kind && type ? { kind, type, title: box.title, apply: box.apply } : null;
}

/** Whether `req` is still the open box's request (a newer one replaces it, closing ends it). */
export function isOpenRequest(req: ValueRequest): boolean {
  const box = getValueBox();
  return box !== null && box.kindId === req.kind.id && box.apply === req.apply;
}

/** The quick box's request while it is open, else null. */
export function getValueRequest(): ValueRequest | null {
  return resolve(getValueBox());
}

/** The quick box's request while it is open, else null: the box renders from this. */
export function useValueRequest(): ValueRequest | null {
  const box = useValueBox();
  return useMemo(() => resolve(box), [box]);
}

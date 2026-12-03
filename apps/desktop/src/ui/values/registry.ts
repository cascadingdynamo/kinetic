/**
 * Value homes: the one way a command asks for a value (G's frame first). Each kind of value names
 * one home, a panel whose field the command edits in place; while that panel is not on screen the
 * quick value box asks instead (the palette's place, the same field). Which one depends only on
 * whether the home's panel is on screen, never on focus or click history, and nothing ever opens,
 * reveals or re-tabs a panel. Design: docs/superpowers/specs/2026-12-03-value-homes-design.md.
 *
 * Ownership: a built-in kind has a bare id (`frame`) and a built-in panel as home, and is defined
 * only through `defineBuiltInValueKind` (core code; the extension API never offers it). Any other
 * kind is `<owner>.<name>`, with a home panel of the same owner (`<owner>.…`).
 */
import { useMemo } from "react";
import { getValueBox, openValueBox, useValueBox } from "../commands/overlays.js";
import { isOnScreen } from "../layout/on-screen.js";
import { reportListener } from "../listeners.js";
import type { Text } from "../look/kit/text.js";

/** Who defines Kinetic's own kinds. */
export const BUILT_IN_OWNER = "kinetic";

/** How a number value is edited: the kit's `InlineNumber` options. */
export interface NumberValueField {
  min?: number;
  max?: number;
  step?: number;
  /** Figures after the point; 0 (the default) for whole numbers. */
  decimals?: number;
  /** Shown after the number. */
  unit?: Text<"label">;
}

/** The kit field that edits a value of type T (numbers: `InlineNumber`). The home and the quick
    box both take it from the kind, so both edit alike. */
export type ValueField<T> = T extends number ? NumberValueField : never;

/** Why typed text is not a value: what is wrong, and what to type (the field's error). */
export interface ValueError {
  what: Text<"errorWhat">;
  fix: Text<"errorFix">;
}

/** A kind of value a command can ask for. It owns parsing, formatting and the field's options, so
    the home and the quick box behave the same. */
export interface ValueKind<T> {
  id: string;
  owner: string;
  /** The panel id of its home: the one field commands edit in place. */
  home: string;
  field: () => ValueField<T>;
  format(v: T): string;
  parse(text: string): { ok: true; value: T } | { ok: false; error: ValueError };
  /** The value now; null when there is none to edit (no project open). */
  current(): T | null;
}

/** A mounted home field that can open its edit mode in place. */
export interface ValueHost {
  /** The panel it sits in: must be its kind's home. */
  panelId: string;
  open(): void;
}

/** What a command asks for: its own title (the box's title) and what to do with the value. */
export interface ValueRequestInit<T> {
  title: Text<"menu" | "title">;
  apply(v: T): void;
}

/** The open quick box's request, for the box. */
export interface ValueRequest<T = unknown> {
  kind: ValueKind<T>;
  title: Text<"menu" | "title">;
  apply(v: T): void;
}

// biome-ignore lint/suspicious/noExplicitAny: kinds of every value type live in one map
type AnyKind = ValueKind<any>;
const kinds = new Map<string, AnyKind>();
/** Hosts by kind id, oldest first: the newest mounted one answers. */
const hosts = new Map<string, ValueHost[]>();

const isBuiltInId = (id: string) => !id.includes(".");

function add(kind: AnyKind): () => void {
  if (kinds.has(kind.id)) throw new Error(`Value kind "${kind.id}" is already defined`);
  kinds.set(kind.id, kind);
  return () => {
    if (kinds.get(kind.id) === kind) kinds.delete(kind.id);
  };
}

/**
 * Defines an extension's (or any non-built-in) kind of value: `id` and `home` both start with
 * `<owner>.`. Returns a function that removes it. A bare id is a built-in's: refused here.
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
export function registerValueHost(kindId: string, host: ValueHost): () => void {
  const kind = kinds.get(kindId);
  if (!kind) throw new Error(`No value kind "${kindId}"`);
  if (host.panelId !== kind.home)
    throw new Error(
      `A host for "${kindId}" must sit in its home "${kind.home}", not "${host.panelId}"`,
    );
  const entry: ValueHost = { panelId: host.panelId, open: () => host.open() };
  hosts.set(kindId, [...(hosts.get(kindId) ?? []), entry]);
  return () => {
    const list = (hosts.get(kindId) ?? []).filter((h) => h !== entry);
    if (list.length > 0) hosts.set(kindId, list);
    else hosts.delete(kindId);
  };
}

/**
 * Asks for a value of `kindId` for a command:
 * - "home": its home field is on screen and opened in place;
 * - "box": the quick value box opened (no home on screen, or its host failed to open);
 * - "none": there is no value to edit now (no project); nothing opened.
 * The on-screen state is read once. A request while the box is open replaces that box's request.
 */
export function requestValue<T>(kindId: string, req: ValueRequestInit<T>): "home" | "box" | "none" {
  const kind = kinds.get(kindId) as ValueKind<T> | undefined;
  if (!kind) throw new Error(`No value kind "${kindId}"`);
  if (currentOf(kind) === null) return "none";
  const host = hosts.get(kindId)?.at(-1);
  if (host && isOnScreen(host.panelId)) {
    try {
      host.open();
      return "home";
    } catch (e) {
      reportListener(host.open, `open of the "${kindId}" home`, e);
    }
  }
  openValueBox({ kindId, title: req.title, apply: (v) => req.apply(v as T) });
  return "box";
}

function currentOf<T>(kind: ValueKind<T>): T | null {
  try {
    return kind.current();
  } catch (e) {
    reportListener(kind.current, `current of value kind "${kind.id}"`, e);
    return null;
  }
}

function resolve(box: ReturnType<typeof getValueBox>): ValueRequest | null {
  const kind = box ? kinds.get(box.kindId) : undefined;
  return box && kind ? { kind, title: box.title, apply: box.apply } : null;
}

/** The quick box's request while it is open, else null (for the box). */
export function getValueRequest(): ValueRequest | null {
  return resolve(getValueBox());
}

/** The quick box's request while it is open, else null: the box renders from this. */
export function useValueRequest(): ValueRequest | null {
  const box = useValueBox();
  return useMemo(() => resolve(box), [box]);
}

import { BUILTIN_MODIFIERS, type ModifierRegistry, type PropDef } from "@kinetic/engine";

/**
 * What an operation may know besides the document (spec §4.1).
 *
 * `components`: the props each component declares, from the last successful compile (the render
 * host publishes it to main; the CLI gets it from its render worker); null when there is none,
 * such as when the components failed to compile. An operation that needs a component's props
 * refuses with a plain reason without it; every other operation still works.
 *
 * `modifiers`: the modifier types this version knows, by type, with their props. Operations look
 * a modifier's props up here, never in the engine's built-in list directly, so a registry that
 * gains types (plugins) needs no change in the operations. Main passes the built-ins.
 *
 * `newId`: a fresh id with the given prefix (`c` clip, `t` track, `k` keyframe, `m` modifier,
 * `a` asset, `mk` marker). The ids are random, not checked against a document: operations take them through
 * `freshId`, which skips any the document already holds.
 */
export interface OperationContext {
  components: ReadonlyMap<string, { props: Record<string, PropDef> }> | null;
  modifiers: ModifierRegistry;
  newId(prefix: IdPrefix): string;
  /**
   * How much a clip change's result check validates: the clips it touched (the default, so an
   * edit's cost follows the change, not the project), or the whole document. Both give the same
   * answers (the equivalence test runs random edits through each); "document" is for that test.
   */
  checkScope?: "touched" | "document";
}

export type IdPrefix = "c" | "t" | "k" | "m" | "a" | "mk";

const webCrypto = (
  globalThis as unknown as {
    crypto: { getRandomValues<T extends Uint32Array>(array: T): T };
  }
).crypto;

/** `<prefix>_` and 8 base-36 characters (about 2.8e12 possible ids), like the v2 upgrade's keys. */
function randomId(prefix: IdPrefix): string {
  const words = webCrypto.getRandomValues(new Uint32Array(8));
  let s = `${prefix}_`;
  for (const w of words) s += (w % 36).toString(36);
  return s;
}

/**
 * The context main and the CLI run operations with: random ids, the component table if any, and
 * the modifier registry (the built-ins unless given).
 */
export function createOperationContext(
  components: OperationContext["components"] = null,
  modifiers: ModifierRegistry = BUILTIN_MODIFIERS,
): OperationContext {
  return { components, modifiers, newId: randomId };
}

/** An id from `ctx.newId` that is not in `taken`; it is added to `taken`. */
export function freshId(ctx: OperationContext, prefix: IdPrefix, taken: Set<string>): string {
  for (let i = 0; i < 1000; i++) {
    const id = ctx.newId(prefix);
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
  throw new Error("couldn't find a free id");
}

/**
 * `ctx` with the ids it makes listed (`ids`, in the order made): the page runs a change on its own
 * copy of the document with it and sends the ids along, so main's run (`seededContext`) makes the
 * same clip, key or modifier ids and the page shows what main writes.
 */
export function recordingContext(ctx: OperationContext): { ctx: OperationContext; ids: string[] } {
  const ids: string[] = [];
  return {
    ids,
    ctx: {
      ...ctx,
      newId(prefix) {
        const id = ctx.newId(prefix);
        ids.push(id);
        return id;
      },
    },
  };
}

/** The form of an id `createOperationContext` makes (`<prefix>_` then base-36 characters). */
const MADE_ID = /^(mk|[ctkma])_[0-9a-z]{1,32}$/;

/**
 * `ctx` that gives the ids in `ids` first, per kind and in order, then random ones again. An id
 * not of the form operations make is never given. Each is still taken through `freshId`, so one
 * the document already holds is skipped.
 */
export function seededContext(ctx: OperationContext, ids: readonly string[]): OperationContext {
  const queues = new Map<string, string[]>();
  for (const id of ids) {
    const kind = MADE_ID.exec(id)?.[1];
    if (kind === undefined) continue;
    const q = queues.get(kind) ?? [];
    q.push(id);
    queues.set(kind, q);
  }
  return {
    ...ctx,
    newId(prefix) {
      return queues.get(prefix)?.shift() ?? ctx.newId(prefix);
    },
  };
}

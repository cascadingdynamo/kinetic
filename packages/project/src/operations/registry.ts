import { setProjectPref } from "./set-project-pref.js";
import type { Operation } from "./types.js";

/** Every kind of edit, by type. The built-in ones are here from the start. */
const operations = new Map<string, Operation<unknown>>([
  [setProjectPref.type, setProjectPref as Operation<unknown>],
]);

/** Adds a kind of edit. Throws if its type is taken. */
export function registerOperation<P>(op: Operation<P>): void {
  if (operations.has(op.type)) throw new Error(`An operation "${op.type}" is already registered`);
  operations.set(op.type, op as Operation<unknown>);
}

export function getOperation(type: string): Operation<unknown> | undefined {
  return operations.get(type);
}

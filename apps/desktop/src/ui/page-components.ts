/**
 * The open project's component table on the page (spec §4.1): the props each component declares,
 * rebuilt from the Preview worker's description (`shared/component-table.ts`), or null before it
 * arrives or when the components didn't build. One copy, read by the page's run of each change
 * (`history.ts`), the Inspector's words (`prop-words.ts`) and its content sections (the extension
 * API's `project.clipSections`).
 *
 * Which definition a component name has is the operations' rule (`registryOf` in the project
 * package): a built-in wins a name both have, since main checks project.json against the built-ins
 * alone. So a built-in's name never waits for the worker.
 */
import type { ComponentTable } from "../shared/component-table.js";
import { notifyAll } from "./listeners.js";

let table: ComponentTable | null = null;
let files: ReadonlyMap<string, string> | undefined;
const listeners = new Set<() => void>();

/** Sets the table (null: none, or the components didn't build); tells subscribers on a change. */
export function setPageComponents(
  next: ComponentTable | null,
  entries?: ReadonlyMap<string, string>,
): void {
  if (next === table && files === entries) return;
  files = entries;
  table = next;
  notifyAll(listeners, "page components");
}

export function pageComponents(): ComponentTable | null {
  return table;
}

/** Includes files the worker loaded even if another component failed. */
export function pageComponentFiles(): ReadonlyMap<string, string> | undefined {
  return files;
}

export function subscribePageComponents(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

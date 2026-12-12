/**
 * The component table the app's operations run with (spec §4.1, `OperationContext.components`).
 * In the app, components compile in the page's Preview worker, not in main: after each load the
 * page publishes that worker's description of them (`project:components`), and main rebuilds the
 * table from it (`componentTable`). Null until the open project's first publish, after a publish
 * that says the components didn't build, and from every open or close on: an operation that
 * needs a project component's props then refuses with a plain reason. In a partial build the
 * Code tools and Live Checks can still locate the entries that did load.
 */

import { type ComponentTable, componentFiles, publishedTable } from "../shared/component-table.js";

export class PageComponentTable {
  private dir: string | undefined;
  private table: ComponentTable | null = null;
  private files: ReadonlyMap<string, string> = new Map();

  /** A project opened at `dir` (undefined: none is open): no table until its page publishes. */
  open(dir: string | undefined): void {
    this.dir = dir;
    this.table = null;
    this.files = new Map();
  }

  /**
   * The page's Preview loaded the project at `dir`: `components` is its worker's description,
   * null when they didn't build. A publish for another folder is ignored; one that can't be read
   * leaves no table.
   */
  publish(dir: unknown, components: unknown, complete = true): void {
    if (this.dir === undefined || dir !== this.dir) return;
    this.files = componentFiles(components);
    this.table = publishedTable(components, complete);
  }

  get(): ComponentTable | null {
    return this.table;
  }

  /** A broken sibling does not stop a loaded component being opened for repair. */
  file(component: string): string | undefined {
    return this.files.get(component);
  }
}

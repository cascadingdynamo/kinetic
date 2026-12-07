/**
 * The component table the app's operations run with (spec §4.1, `OperationContext.components`).
 * In the app, components compile in the page's Preview worker, not in main: after each load the
 * page publishes that worker's description of them (`project:components`), and main rebuilds the
 * table from it (`componentTable`). Null until the open project's first publish, after a publish
 * that says the components didn't build, and from every open or close on: an operation that
 * needs a project component's props then refuses with a plain reason. A write takes the table as
 * it arrives (`project:applyBatch`), the one the page ran it with, since the page sets its own copy
 * just before it publishes and its messages reach main in order (review r3 R-m3: no jump).
 */

import { type ComponentTable, componentTable } from "../shared/component-table.js";
import type { ComponentInfo } from "../worker/describe-components.js";

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export class PageComponentTable {
  private dir: string | undefined;
  private table: ComponentTable | null = null;

  /** A project opened at `dir` (undefined: none is open): no table until its page publishes. */
  open(dir: string | undefined): void {
    this.dir = dir;
    this.table = null;
  }

  /**
   * The page's Preview loaded the project at `dir`: `components` is its worker's description,
   * null when they didn't build. A publish for another folder is ignored; one that can't be read
   * leaves no table.
   */
  publish(dir: unknown, components: unknown): void {
    if (this.dir === undefined || dir !== this.dir) return;
    this.table = isObj(components)
      ? componentTable(components as Record<string, ComponentInfo>)
      : null;
  }

  get(): ComponentTable | null {
    return this.table;
  }
}

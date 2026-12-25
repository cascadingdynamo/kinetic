/**
 * The component table operations run with in main and on the page (spec §4.1,
 * `OperationContext.components`; the page runs each change on its own copy first, `ui/history.ts`):
 * the props each component declares, rebuilt as engine `PropDef`s (with their value schemas) from
 * the plain data the render worker sends after loading a project (`describeComponents`). That
 * data comes from component code, so anything this can't read leaves the component out, as if it
 * weren't declared, rather than guessing.
 */
import { BUILTIN_COMPONENTS, isUnitWord, type PropDef, type PropMeta, p } from "@kinetic/engine";
import type { OperationContext, Problem } from "@kinetic/project";
import {
  type ComponentInfo,
  componentsBuilt,
  type PropInfo,
} from "../worker/describe-components.js";
import { codeFileRefusal, isComponentEntry } from "./code-files.js";

export type ComponentTable = NonNullable<OperationContext["components"]>;

/** Whether the project has a component of its own by this name (it wins over a built-in's, #254). */
export const isProjectComponent = (components: ComponentTable | null, name: string): boolean =>
  components?.has(name) === true && components.get(name) !== BUILTIN_COMPONENTS.get(name);

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);
const ASSET_KINDS = ["image", "font", "audio"] as const;

/** Drops the keys whose value is undefined (the builders' options are exact). */
function defined<T extends object>(o: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

function propDef(i: PropInfo, depth: number): PropDef | undefined {
  if (!isObj(i) || depth > 8) return undefined;
  const animatable = i.animatable === true;
  let d: PropDef | undefined;
  switch (i.kind) {
    case "text":
      d = p.text(
        defined({ multiline: typeof i.multiline === "boolean" ? i.multiline : undefined }),
      );
      break;
    case "number":
    case "int":
      d = p[i.kind](defined({ min: num(i.min), max: num(i.max), step: num(i.step), animatable }));
      break;
    case "color":
      d = p.color({ animatable });
      break;
    case "boolean":
      d = p.boolean();
      break;
    case "select": {
      const o = i.options;
      if (!Array.isArray(o) || o.length === 0 || !o.every((x) => typeof x === "string"))
        return undefined;
      d = p.select({ options: o, animatable });
      break;
    }
    case "asset": {
      const kind = ASSET_KINDS.find((k) => k === i.assetKind);
      if (!kind) return undefined;
      d = p.asset({ kind, animatable });
      break;
    }
    case "list": {
      const item = i.item && propDef(i.item, depth + 1);
      if (!item) return undefined;
      d = p.list(item);
      break;
    }
    case "object": {
      if (!isObj(i.shape)) return undefined;
      const shape: Record<string, PropDef> = {};
      for (const [k, sub] of Object.entries(i.shape)) {
        const s = propDef(sub, depth + 1);
        if (!s) return undefined;
        shape[k] = s;
      }
      d = p.object(shape);
      break;
    }
    default:
      return undefined;
  }
  return { ...d, animatable, default: i.default, meta: { ...d.meta, ...words(i, d.kind) } };
}

const text = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v : undefined;

/**
 * The prop's words in the form the engine accepts (non-empty text, a listed unit on a number);
 * others are left out.
 */
function words(i: PropInfo, kind: PropDef["kind"]): PropMeta {
  const numeric = kind === "number" || kind === "int";
  return defined({
    title: text(i.title),
    description: text(i.description),
    unit: numeric && isUnitWord(i.unit) ? i.unit : undefined,
  });
}

const tables = new WeakMap<object, ComponentTable>();

/** The table from the worker's description; components it can't read are left out. One description
    has one table: whoever keeps something made from a table sees by its identity that it holds. */
export function componentTable(info: Record<string, ComponentInfo>): ComponentTable {
  if (!isObj(info)) return new Map();
  const table = tables.get(info) ?? buildTable(info);
  tables.set(info, table);
  return table;
}

function buildTable(info: Record<string, ComponentInfo>): ComponentTable {
  const out = new Map<string, { props: Record<string, PropDef> }>();
  for (const [name, c] of Object.entries(info)) {
    if (!isObj(c) || !isObj(c.props)) continue;
    // a built-in keeps the engine's own definition: validation knows its assets by identity and
    // the Inspector translates only its words
    const builtin = c.source === "builtin" ? BUILTIN_COMPONENTS.get(name) : undefined;
    if (builtin) {
      out.set(name, builtin);
      continue;
    }
    const props: Record<string, PropDef> = {};
    let ok = true;
    for (const [k, i] of Object.entries(c.props)) {
      const d = propDef(i, 0);
      if (!d) {
        ok = false;
        break;
      }
      props[k] = d;
    }
    if (ok) out.set(name, { props });
  }
  return out;
}

const filesOf = new WeakMap<object, ReadonlyMap<string, string>>();

/** Loaded entry files are still useful when an edit cannot reconstruct a prop definition. One
    description has one map of them, as it has one table. */
export function componentFiles(info: unknown): ReadonlyMap<string, string> {
  if (!isObj(info)) return new Map();
  const files = filesOf.get(info) ?? listFiles(info);
  filesOf.set(info, files);
  return files;
}

function listFiles(info: object): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const [name, c] of Object.entries(info)) {
    if (!isObj(c) || c.source !== "project") continue;
    const file = c.file;
    if (typeof file === "string" && isComponentEntry(file) && !codeFileRefusal(file))
      out.set(name, file);
  }
  return out;
}

/**
 * The table to publish after a load: null when the components didn't compile (an operation that
 * needs a component's props then refuses with a plain reason), else the table.
 */
export function tableAfterLoad(
  problems: readonly Problem[],
  info: Record<string, ComponentInfo>,
): ComponentTable | null {
  return publishedTable(info, componentsBuilt(problems));
}

/** The same edit permissions for main, the page and the CLI. */
export function publishedTable(info: unknown, complete: boolean): ComponentTable | null {
  return complete && isObj(info) ? componentTable(info as Record<string, ComponentInfo>) : null;
}

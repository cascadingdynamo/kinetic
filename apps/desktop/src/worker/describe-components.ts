/**
 * Plain-data description of each component's props (for `inspect`). Runs in the render worker,
 * where project components exist; the result crosses threads, so it holds only cloneable data.
 */
import {
  BUILTIN_COMPONENTS,
  type ComponentRegistry,
  joined,
  jsonOf,
  named,
  type PropDef,
  type Sentence,
  say,
} from "@kinetic/engine";
import type { Problem } from "@kinetic/project";

/**
 * Whether a load's description may be used for the operations' component table (spec §4.1): not
 * after any component build error, even for the components that did build (conservative). The
 * render host (CLI) and the page's Preview (app) both decide with this.
 */
export function componentsBuilt(problems: readonly Problem[]): boolean {
  return !problems.some((x) => x.severity === "error" && x.code === "component-build");
}

export interface PropInfo {
  kind: string;
  /** The prop's words (engine `PropMeta`): label, tooltip sentence, unit word. */
  title?: string;
  description?: string;
  unit?: string;
  default: unknown;
  animatable: boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  multiline?: boolean;
  assetKind?: string;
  item?: PropInfo;
  shape?: Record<string, PropInfo>;
}

export interface ComponentInfo {
  source: "builtin" | "project";
  file?: string;
  props: Record<string, PropInfo>;
}

/** JSON round trip: component code is untrusted, a default may be a function or a cycle. */
function plain(v: unknown): unknown {
  try {
    const s = JSON.stringify(v);
    return s === undefined ? null : (JSON.parse(s) as unknown);
  } catch {
    return null;
  }
}

function describeProp(d: PropDef, depth = 0): PropInfo {
  const m = (d.meta ?? {}) as Record<string, unknown>;
  const out: PropInfo = {
    kind: String(d.kind),
    default: plain(d.default),
    animatable: d.animatable === true,
  };
  for (const k of ["title", "description", "unit"] as const) {
    if (typeof m[k] === "string") out[k] = m[k] as string;
  }
  for (const k of ["min", "max", "step"] as const) {
    if (typeof m[k] === "number") out[k] = m[k] as number;
  }
  if (Array.isArray(m.options)) out.options = m.options.map(String);
  if (typeof m.multiline === "boolean") out.multiline = m.multiline;
  if (typeof m.assetKind === "string") out.assetKind = m.assetKind;
  if (depth < 8 && d.item) out.item = describeProp(d.item, depth + 1);
  if (depth < 8 && d.shape) out.shape = describeProps(d.shape, depth + 1);
  return out;
}

function describeProps(props: Record<string, PropDef>, depth = 0): Record<string, PropInfo> {
  const out: Record<string, PropInfo> = {};
  for (const [name, def] of Object.entries(props)) out[name] = describeProp(def, depth);
  return out;
}

export function describeComponents(
  registry: ComponentRegistry,
  files?: ReadonlyMap<string, string>,
): Record<string, ComponentInfo> {
  const out: Record<string, ComponentInfo> = {};
  for (const [name, def] of registry) {
    const builtin = BUILTIN_COMPONENTS.get(name) === def;
    const file = !builtin && files?.get(name);
    out[name] = {
      source: builtin ? "builtin" : "project",
      ...(file ? { file } : {}),
      props: describeProps(def.props),
    };
  }
  return out;
}

/**
 * One prop as `kinetic inspect` prints it in text mode: kind (with its unit), default, limits and
 * whether it can be keyframed: `radius: number (pixels), default 0, min 0, animatable`.
 */
export function propInfoLine(prop: string, d: PropInfo): Sentence {
  const limits = [
    d.min !== undefined ? say`min ${d.min}` : null,
    d.max !== undefined ? say`max ${d.max}` : null,
    d.options ? say`options ${joined(d.options.map(named), "|")}` : null,
    d.assetKind ? say`${named(d.assetKind)} asset` : null,
  ].filter((l) => l !== null);
  const kind = say`${named(d.kind)}${d.item ? say` of ${named(d.item.kind)}` : ""}${d.unit ? say` (${named(d.unit)})` : ""}`;
  return say`${named(prop)}: ${kind}, default ${jsonOf(d.default)}${limits.length ? say`, ${joined(limits, ", ")}` : ""}${d.animatable ? ", animatable" : ""}`;
}

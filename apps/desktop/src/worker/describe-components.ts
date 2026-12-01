/**
 * Plain-data description of each component's props (for `inspect`). Runs in the render worker,
 * where project components exist; the result crosses threads, so it holds only cloneable data.
 */
import { BUILTIN_COMPONENTS, type ComponentRegistry, type PropDef } from "@video-app/engine";

export interface PropInfo {
  kind: string;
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
  props: Record<string, PropInfo>;
}

/** JSON round trip: component code is untrusted, a default may be a function or a cycle. */
function plain(v: unknown): unknown {
  try {
    const s = JSON.stringify(v);
    return s === undefined ? null : JSON.parse(s);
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

export function describeComponents(registry: ComponentRegistry): Record<string, ComponentInfo> {
  const out: Record<string, ComponentInfo> = {};
  for (const [name, def] of registry) {
    out[name] = {
      source: BUILTIN_COMPONENTS.get(name) === def ? "builtin" : "project",
      props: describeProps(def.props),
    };
  }
  return out;
}

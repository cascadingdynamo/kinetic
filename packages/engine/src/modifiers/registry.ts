import { Blur } from "./blur.js";
import type { ModifierDef, ModifierRegistry } from "./define.js";
import { Shadow } from "./shadow.js";

/** The modifiers this version knows, by type. Adding one: a file here, and a row below. */
// biome-ignore lint/suspicious/noExplicitAny: registry holds modifiers of heterogeneous prop types
export const BUILTIN_MODIFIERS: ModifierRegistry = new Map<string, ModifierDef<any>>([
  [Blur.type, Blur],
  [Shadow.type, Shadow],
]);

// biome-ignore lint/suspicious/noExplicitAny: callers read the props by their own PropDefs
export function getModifier(type: string): ModifierDef<any> | undefined {
  return BUILTIN_MODIFIERS.get(type);
}

/** Every known modifier type, sorted. */
export function modifierTypes(): string[] {
  return [...BUILTIN_MODIFIERS.keys()].sort();
}

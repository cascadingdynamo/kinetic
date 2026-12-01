import type { ComponentDef, ComponentRegistry } from "../component.js";
import { Caption } from "./caption.js";
import { Gradient } from "./gradient.js";
import { Image } from "./image.js";
import { Rect } from "./rect.js";
import { Text } from "./text.js";

// biome-ignore lint/suspicious/noExplicitAny: registry holds components of heterogeneous prop types
export const BUILTIN_COMPONENTS: ComponentRegistry = new Map<string, ComponentDef<any>>([
  [Rect.name, Rect],
  [Text.name, Text],
  [Image.name, Image],
  [Gradient.name, Gradient],
  [Caption.name, Caption],
]);

// Easing choices for the example's components: every named easing, plus "smoothOut", a long
// ease-out (fast start, gentle landing). Props store the name; curve() turns it into what
// h.ease() takes.
import { EASING_NAMES } from "kinetic";

export const EASINGS: string[] = [...EASING_NAMES, "smoothOut"];

type Curve = string | { cubicBezier: [number, number, number, number] };

export function curve(name: string): Curve {
  return name === "smoothOut" ? { cubicBezier: [0.16, 1, 0.3, 1] } : name;
}

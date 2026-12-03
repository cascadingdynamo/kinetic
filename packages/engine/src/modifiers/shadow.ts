import { formatColor, parseColor } from "../color.js";
import { p } from "../props.js";
import { defineModifier } from "./define.js";

/**
 * A drop shadow under everything the clip draws. Blur and offset are in frame pixels (canvas
 * shadows ignore the clip's scale and rotation).
 */
export const Shadow = defineModifier<{
  color: string;
  blur: number;
  x: number;
  y: number;
  opacity: number;
}>({
  type: "Shadow",
  props: {
    color: p.color({ default: "#000000" }),
    blur: p.number({ min: 0, max: 200, default: 24 }),
    x: p.number({ default: 0 }),
    y: p.number({ default: 8 }),
    opacity: p.number({ min: 0, max: 1, default: 0.6 }),
  },
  apply(ctx, props, drawClip) {
    const c = parseColor(props.color) ?? [0, 0, 0, 255];
    ctx.shadowColor = formatColor([c[0], c[1], c[2], Math.round(c[3] * props.opacity)]);
    ctx.shadowBlur = props.blur;
    ctx.shadowOffsetX = props.x;
    ctx.shadowOffsetY = props.y;
    drawClip();
  },
});

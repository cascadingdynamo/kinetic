import { p } from "../props.js";
import { defineModifier } from "./define.js";

/** Blurs everything the clip draws. The radius is in frame pixels. */
export const Blur = defineModifier<{ radius: number }>({
  type: "Blur",
  props: {
    radius: p.number({ min: 0, max: 200, default: 4 }),
  },
  apply(ctx, props, drawClip) {
    if (props.radius > 0) {
      // Added to any filter already set, so it composes with an outer filter.
      const prev = ctx.filter;
      const own = `blur(${props.radius}px)`;
      ctx.filter = prev && prev !== "none" ? `${prev} ${own}` : own;
    }
    drawClip();
  },
});

import { p } from "../props.js";
import { defineModifier } from "./define.js";

/** Blurs the whole clip. The radius is in frame pixels. */
export const Blur = defineModifier<{ radius: number }>({
  type: "Blur",
  props: {
    radius: p.number({ min: 0, max: 200, default: 4 }),
  },
  // A blur(r) filter reaches about 2.75 × r in Chromium (measured).
  margin: (props) => Math.ceil(3 * props.radius),
  apply(dst, src, props) {
    if (props.radius > 0) dst.filter = `blur(${props.radius}px)`;
    dst.drawImage(src, 0, 0);
  },
});

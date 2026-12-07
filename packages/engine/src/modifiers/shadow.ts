import { formatColor, parseColor } from "../color.js";
import { p } from "../props.js";
import { defineModifier } from "./define.js";

/**
 * A drop shadow of the whole clip (everything it draws, as one shape). Blur and offset are in
 * frame pixels: they do not turn or scale with the clip's transform.
 */
export const Shadow = defineModifier<{
  color: string;
  blur: number;
  x: number;
  y: number;
  opacity: number;
}>({
  type: "Shadow",
  summary: "Adds a drop shadow behind everything the clip draws.",
  props: {
    color: p.color({
      default: "#000000",
      title: "Color",
      description: "Opacity multiplies its alpha: a 50% color at 50% Opacity draws at 25%.",
    }),
    blur: p.number({
      min: 0,
      max: 200,
      default: 24,
      unit: "pixels",
      title: "Blur",
      description: "How soft the shadow's edge is; 0 is sharp.",
    }),
    x: p.number({
      default: 0,
      unit: "pixels",
      title: "Offset X",
      description: "How far right the shadow falls; negative moves it left.",
    }),
    y: p.number({
      default: 8,
      unit: "pixels",
      title: "Offset Y",
      description: "How far down the shadow falls; negative moves it up.",
    }),
    opacity: p.number({
      min: 0,
      max: 1,
      default: 0.6,
      unit: "fraction 0–1",
      title: "Opacity",
      description: "How strong the shadow is: 0% is invisible, 100% is solid.",
    }),
  },
  // Chromium's shadow blur reaches about 1.45 × shadowBlur (measured), plus the offset.
  margin: (props) => Math.ceil(1.5 * props.blur) + Math.max(Math.abs(props.x), Math.abs(props.y)),
  apply(dst, src, props) {
    const c = parseColor(props.color) ?? [0, 0, 0, 255];
    dst.shadowColor = formatColor([c[0], c[1], c[2], Math.round(c[3] * props.opacity)]);
    dst.shadowBlur = props.blur;
    dst.shadowOffsetX = props.x;
    dst.shadowOffsetY = props.y;
    dst.drawImage(src, 0, 0);
  },
});

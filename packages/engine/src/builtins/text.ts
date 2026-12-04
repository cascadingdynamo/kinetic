import { defineComponent } from "../component.js";
import { p } from "../props.js";

/** Greedy word wrap using the given measurement (a 2D context will do). maxWidth <= 0 disables wrapping. */
export function wrapLines(
  ctx: { measureText(text: string): { width: number } },
  text: string,
  maxWidth: number,
): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    if (maxWidth <= 0) {
      out.push(para);
      continue;
    }
    let line = "";
    for (const word of para.split(" ")) {
      const trial = line === "" ? word : `${line} ${word}`;
      if (line !== "" && ctx.measureText(trial).width > maxWidth) {
        out.push(line);
        line = word;
      } else {
        line = trial;
      }
    }
    out.push(line);
  }
  return out;
}

export const Text = defineComponent<{
  text: string;
  font: string;
  size: number;
  color: string;
  align: "left" | "center" | "right";
  maxWidth: number;
  lineHeight: number;
}>({
  name: "Text",
  props: {
    text: p.text({ default: "Text", multiline: true }),
    font: p.asset({ kind: "font" }),
    size: p.number({ min: 1, default: 64 }),
    color: p.color({ default: "#ffffff" }),
    align: p.select({ options: ["left", "center", "right"], default: "center" }),
    maxWidth: p.number({ min: 0, default: 0 }),
    lineHeight: p.number({ min: 0.5, default: 1.2 }),
  },
  // The line boxes: widest line × (lines × line height), placed as draw places them.
  bounds(props, env) {
    const style = { font: `${props.size}px "${env.font(props.font)}"` };
    const measure = { measureText: (t: string) => env.measureText(t, style) };
    const lines = wrapLines(measure, props.text, props.maxWidth);
    const width = Math.max(0, ...lines.map((l) => measure.measureText(l).width));
    const step = props.size * props.lineHeight;
    const cx = env.width / 2;
    const half = props.maxWidth / 2;
    const anchor = props.align === "left" ? cx - half : props.align === "right" ? cx + half : cx;
    const x =
      props.align === "left"
        ? anchor
        : props.align === "right"
          ? anchor - width
          : anchor - width / 2;
    return { x, y: env.height / 2 - (lines.length * step) / 2, width, height: lines.length * step };
  },
  draw(ctx, props, time, h) {
    const family = h.font(props.font);
    ctx.font = `${props.size}px "${family}"`;
    ctx.fillStyle = props.color;
    ctx.textAlign = props.align;
    ctx.textBaseline = "middle";
    const lines = wrapLines(ctx, props.text, props.maxWidth);
    const cx = time.width / 2;
    const cy = time.height / 2;
    const half = props.maxWidth / 2;
    const x = props.align === "left" ? cx - half : props.align === "right" ? cx + half : cx;
    const step = props.size * props.lineHeight;
    const top = cy - ((lines.length - 1) * step) / 2;
    lines.forEach((line, i) => {
      ctx.fillText(line, x, top + i * step);
    });
  },
});

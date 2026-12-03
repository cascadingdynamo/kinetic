import { defineComponent } from "../component.js";
import { p } from "../props.js";

export const Caption = defineComponent<{
  text: string;
  font: string;
  size: number;
  color: string;
  boxColor: string;
  padding: number;
  y: number;
}>({
  name: "Caption",
  props: {
    text: p.text({ default: "Caption" }),
    font: p.asset({ kind: "font" }),
    size: p.number({ min: 1, default: 48 }),
    color: p.color({ default: "#ffffff" }),
    boxColor: p.color({ default: "#000000cc" }),
    padding: p.number({ min: 0, default: 16 }),
    // Vertical offset of the caption's center from the canvas center.
    y: p.number({ default: 0 }),
  },
  bounds(props, env) {
    const style = { font: `${props.size}px "${env.font(props.font)}"` };
    const w = env.measureText(props.text, style).width + props.padding * 2;
    const bh = props.size + props.padding * 2;
    return {
      x: env.width / 2 - w / 2,
      y: env.height / 2 + props.y - bh / 2,
      width: w,
      height: bh,
    };
  },
  draw(ctx, props, time, h) {
    const family = h.font(props.font);
    ctx.font = `${props.size}px "${family}"`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const cx = time.width / 2;
    const cy = time.height / 2 + props.y;
    const w = ctx.measureText(props.text).width + props.padding * 2;
    const bh = props.size + props.padding * 2;
    ctx.fillStyle = props.boxColor;
    ctx.beginPath();
    ctx.roundRect(cx - w / 2, cy - bh / 2, w, bh, props.padding / 2);
    ctx.fill();
    ctx.fillStyle = props.color;
    ctx.fillText(props.text, cx, cy);
  },
});

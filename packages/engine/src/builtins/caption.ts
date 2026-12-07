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
    text: p.text({
      default: "Caption",
      title: "Text",
      description: "The words shown, on one line.",
    }),
    font: p.asset({
      kind: "font",
      title: "Font",
      description: "The font the words are set in, from the project's assets.",
    }),
    size: p.number({
      min: 1,
      default: 48,
      unit: "pixels",
      title: "Size",
      description: "How tall the letters are.",
    }),
    color: p.color({
      default: "#ffffff",
      title: "Text Color",
      description: "The words are drawn over the Box Color.",
    }),
    boxColor: p.color({
      default: "#000000cc",
      title: "Box Color",
      description: "The color of the box behind the words.",
    }),
    padding: p.number({
      min: 0,
      default: 16,
      unit: "pixels",
      title: "Padding",
      description: "The space between the words and the edge of the box.",
    }),
    y: p.number({
      default: 0,
      unit: "pixels",
      title: "Offset Y",
      description: "How far below the frame's center the caption sits; negative moves it up.",
    }),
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

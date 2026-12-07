import { defineComponent } from "../component.js";
import { p } from "../props.js";

export const Rect = defineComponent<{ w: number; h: number; fill: string; radius: number }>({
  name: "Rect",
  props: {
    w: p.number({
      min: 0,
      default: 400,
      unit: "pixels",
      title: "Width",
      description: "The rectangle grows from the frame's center, as much left as right.",
    }),
    h: p.number({
      min: 0,
      default: 400,
      unit: "pixels",
      title: "Height",
      description: "The rectangle grows from the frame's center, as much up as down.",
    }),
    fill: p.color({
      default: "#ffffff",
      title: "Fill",
      description: "The color inside the rectangle.",
    }),
    radius: p.number({
      min: 0,
      default: 0,
      unit: "pixels",
      title: "Corner Radius",
      description: "How round the corners are; 0 keeps them square.",
    }),
  },
  bounds: (props, env) => ({
    x: env.width / 2 - props.w / 2,
    y: env.height / 2 - props.h / 2,
    width: props.w,
    height: props.h,
  }),
  draw(ctx, props, time) {
    ctx.fillStyle = props.fill;
    ctx.beginPath();
    ctx.roundRect(
      time.width / 2 - props.w / 2,
      time.height / 2 - props.h / 2,
      props.w,
      props.h,
      props.radius,
    );
    ctx.fill();
  },
});

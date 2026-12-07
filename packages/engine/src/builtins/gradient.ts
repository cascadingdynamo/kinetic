import { defineComponent } from "../component.js";
import { p } from "../props.js";

export const Gradient = defineComponent<{ from: string; to: string; angle: number }>({
  name: "Gradient",
  props: {
    from: p.color({
      default: "#000000",
      title: "Start Color",
      description: "The color at the edge the Angle points away from.",
    }),
    to: p.color({
      default: "#ffffff",
      title: "End Color",
      description: "The color at the edge the Angle points toward.",
    }),
    // CSS convention: 0 = toward the top, 90 = toward the right, 180 = toward the bottom.
    angle: p.number({
      default: 180,
      unit: "degrees",
      title: "Angle",
      description: "Which way the gradient runs: 0 is up, 90 is right, 180 is down.",
    }),
  },
  bounds: (_props, env) => ({ x: 0, y: 0, width: env.width, height: env.height }),
  draw(ctx, props, time) {
    const { width, height } = time;
    const a = (props.angle * Math.PI) / 180;
    const dx = Math.sin(a);
    const dy = -Math.cos(a);
    const half = (Math.abs(width * dx) + Math.abs(height * dy)) / 2;
    const cx = width / 2;
    const cy = height / 2;
    const g = ctx.createLinearGradient(
      cx - dx * half,
      cy - dy * half,
      cx + dx * half,
      cy + dy * half,
    );
    g.addColorStop(0, props.from);
    g.addColorStop(1, props.to);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  },
});

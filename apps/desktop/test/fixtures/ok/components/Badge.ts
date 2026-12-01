import { defineComponent, p } from "video-app";
import { circlePath } from "./lib/util";

export default defineComponent<{ size: number; color: string }>({
  name: "Badge",
  props: {
    size: p.number({ min: 1, default: 300 }),
    color: p.color({ default: "#ff5577" }),
  },
  draw(ctx, props, time) {
    ctx.fillStyle = props.color;
    circlePath(ctx, time.width / 2, time.height / 2, (props.size / 2) * (0.5 + 0.5 * time.progress));
    ctx.fill();
  },
});

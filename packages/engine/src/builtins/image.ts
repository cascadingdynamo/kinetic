import { defineComponent } from "../component.js";
import { p } from "../props.js";

export const Image = defineComponent<{
  asset: string;
  w: number;
  h: number;
  fit: "cover" | "contain" | "stretch";
}>({
  name: "Image",
  props: {
    asset: p.asset({
      kind: "image",
      title: "Image",
      description: "The picture shown, from the project's assets.",
    }),
    w: p.number({
      min: 0,
      default: 400,
      unit: "pixels",
      title: "Width",
      description: "How wide the box the picture fills is.",
    }),
    h: p.number({
      min: 0,
      default: 400,
      unit: "pixels",
      title: "Height",
      description: "How tall the box the picture fills is.",
    }),
    fit: p.select({
      options: ["cover", "contain", "stretch"],
      default: "cover",
      title: "Fit",
      description: "Cover fills the box and crops, contain shows it all, stretch distorts.",
    }),
  },
  // The w × h box (with "contain" the picture may fill less of it).
  bounds: (props, env) => ({
    x: env.width / 2 - props.w / 2,
    y: env.height / 2 - props.h / 2,
    width: props.w,
    height: props.h,
  }),
  draw(ctx, props, time, h) {
    const img = h.image(props.asset);
    if (img.width <= 0 || img.height <= 0 || props.w <= 0 || props.h <= 0) return;
    const cx = time.width / 2;
    const cy = time.height / 2;
    const { w, h: ph } = props;
    if (props.fit === "stretch") {
      ctx.drawImage(img, cx - w / 2, cy - ph / 2, w, ph);
    } else if (props.fit === "contain") {
      const s = Math.min(w / img.width, ph / img.height);
      const dw = img.width * s;
      const dh = img.height * s;
      ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
    } else {
      const s = Math.max(w / img.width, ph / img.height);
      const sw = w / s;
      const sh = ph / s;
      ctx.drawImage(
        img,
        (img.width - sw) / 2,
        (img.height - sh) / 2,
        sw,
        sh,
        cx - w / 2,
        cy - ph / 2,
        w,
        ph,
      );
    }
  },
});

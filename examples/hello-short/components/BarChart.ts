// BarChart: a ranked horizontal bar chart revealed as a countdown. Rows appear one after another
// (by default from the last row up to the first), each bar growing over barGrowFrames while its
// value counts up. The item with the highest value is drawn in the highlight color.
// Layout is fixed for a 1080-wide vertical video; position the whole chart with the clip's
// transform. All timing is in clip frames.
import { defineComponent, p } from "kinetic";
import { curve, EASINGS } from "./lib/easing";

const LEFT = 96; // left edge of the rank numbers
const BAR_X = 196; // left edge of labels and bars
const RIGHT = 984; // right edge of the bar tracks
const VALUE_W = 150; // room kept right of the longest bar for its value
const TOP = 440; // chart heading baseline
const ROWS_TOP = 540;
const ROW_H = 172;
const BAR_H = 56;
const HEADING_FADE_FRAMES = 12;
const RULE_GAP = 28; // from the heading's baseline down to the line under it
const BAR_TOP = 70; // from a row's top to its bar
const RANK_DROP = 23; // the rank's baseline below the bar's middle
const LABEL_TOP = 46; // a label's baseline below its row's top
const LABEL_RISE = 14;
const BAR_DELAY = 4; // frames from a row's label to its bar starting to grow
const BAR_FADE = 4; // a bar is fully opaque from a quarter of its growth
const VALUE_FADE = 3; // and its value from a third
const GLOW_SETTLE_FRAMES = 20;
const GLOW_BLUR = 28;
const GLOW_BREATHE = 10; // how far the blur swings each way
const GLOW_BREATHE_SPEED = 9; // frames per radian of the swing
const VALUE_GAP = 22; // from a bar's end to its value
const VALUE_DROP = 16; // the value's baseline below the bar's middle

interface Item {
  label: string;
  value: number;
}

export default defineComponent<{
  title: string;
  items: Item[];
  unit: string;
  font: string;
  textColor: string;
  mutedColor: string;
  barColor: string;
  highlightColor: string;
  trackColor: string;
  delayFrames: number;
  staggerFrames: number;
  barGrowFrames: number;
  growEasing: string;
  revealFrames: number;
  revealEasing: string;
  revealOrder: "bottom-up" | "top-down";
}>({
  name: "BarChart",
  props: {
    title: p.text({ default: "" }),
    items: p.list(p.object({ label: p.text(), value: p.number({ min: 0 }) }), {
      default: [
        { label: "First", value: 3 },
        { label: "Second", value: 2 },
        { label: "Third", value: 1 },
      ],
    }),
    // Appended to each value, e.g. "h" for 212h.
    unit: p.text({ default: "" }),
    font: p.asset({ kind: "font" }),
    textColor: p.color({ default: "#f5f2eb" }),
    mutedColor: p.color({ default: "#a9a3c9" }),
    barColor: p.color({ default: "#6d5bd0" }),
    highlightColor: p.color({ default: "#ff5a36" }),
    trackColor: p.color({ default: "#ffffff10" }),
    // Clip frames before the first row appears.
    delayFrames: p.int({ unit: "frames", min: 0, default: 15, animatable: false }),
    // Frames between one row's start and the next.
    staggerFrames: p.int({ unit: "frames", min: 0, default: 36, animatable: false }),
    // Frames a bar takes to grow to its full length.
    barGrowFrames: p.int({ unit: "frames", min: 1, default: 30, animatable: false }),
    // How a bar grows; smoothOut is a long ease-out (fast start, gentle landing).
    growEasing: p.select({ options: EASINGS, default: "smoothOut" }),
    // How a row's rank and label fade in when the row starts.
    revealFrames: p.int({ unit: "frames", min: 1, default: 10, animatable: false }),
    revealEasing: p.select({ options: EASINGS, default: "easeOutCubic" }),
    revealOrder: p.select({ options: ["bottom-up", "top-down"], default: "bottom-up" }),
  },
  draw(ctx, props, time, h) {
    const f = time.clipFrame;
    const family = h.font(props.font);
    const items = props.items;
    const max = Math.max(1, ...items.map((it) => it.value));
    const best = items.findIndex((it) => it.value === max);
    const maxBar = RIGHT - BAR_X - VALUE_W;
    const grow = curve(props.growEasing);

    ctx.textBaseline = "alphabetic";

    if (props.title !== "") {
      const t = h.ease("easeOutCubic", f / HEADING_FADE_FRAMES);
      ctx.save();
      ctx.globalAlpha *= t;
      ctx.font = `36px "${family}"`;
      ctx.letterSpacing = "10px";
      ctx.fillStyle = props.mutedColor;
      ctx.textAlign = "left";
      ctx.fillText(props.title, LEFT, TOP);
      ctx.fillStyle = props.trackColor;
      ctx.fillRect(LEFT, TOP + RULE_GAP, (RIGHT - LEFT) * t, 2);
      ctx.restore();
    }

    items.forEach((item, i) => {
      const order = props.revealOrder === "bottom-up" ? items.length - 1 - i : i;
      const start = props.delayFrames + order * props.staggerFrames;
      const top = ROWS_TOP + i * ROW_H;
      const barY = top + BAR_TOP;
      const highlight = i === best;

      // Empty track, visible from the start so the viewer sees how many rows are coming.
      ctx.fillStyle = props.trackColor;
      ctx.beginPath();
      ctx.roundRect(BAR_X, barY, RIGHT - BAR_X, BAR_H, BAR_H / 2);
      ctx.fill();

      // Rank number: dim until its row is revealed.
      const reveal = h.ease(curve(props.revealEasing), (f - start) / props.revealFrames);
      ctx.font = `64px "${family}"`;
      ctx.letterSpacing = "0px";
      ctx.textAlign = "left";
      ctx.fillStyle = highlight && reveal > 0 ? props.highlightColor : props.mutedColor;
      ctx.save();
      ctx.globalAlpha *= 0.25 + 0.75 * reveal;
      ctx.fillText(String(i + 1), LEFT, barY + BAR_H / 2 + RANK_DROP);
      ctx.restore();
      if (reveal <= 0) return;

      // Label rises in above the bar.
      ctx.save();
      ctx.globalAlpha *= reveal;
      ctx.font = `48px "${family}"`;
      ctx.letterSpacing = "-0.5px";
      ctx.fillStyle = props.textColor;
      ctx.fillText(item.label, BAR_X, top + LABEL_TOP + LABEL_RISE * (1 - reveal));
      ctx.restore();

      // Bar grows (starting a few frames after the label) and its value counts up.
      const g = h.ease(grow, (f - start - BAR_DELAY) / props.barGrowFrames);
      if (g <= 0) return;
      const w = Math.max(BAR_H, (item.value / max) * maxBar * g);
      ctx.save();
      if (highlight) {
        // A soft, slowly breathing glow on the winning bar once it is fully grown.
        const settled = h.ease(
          "easeOutCubic",
          (f - start - BAR_DELAY - props.barGrowFrames) / GLOW_SETTLE_FRAMES,
        );
        ctx.shadowColor = props.highlightColor;
        ctx.shadowBlur = settled * (GLOW_BLUR + GLOW_BREATHE * Math.sin(f / GLOW_BREATHE_SPEED));
      }
      ctx.globalAlpha *= Math.min(1, g * BAR_FADE);
      ctx.fillStyle = highlight ? props.highlightColor : props.barColor;
      ctx.beginPath();
      ctx.roundRect(BAR_X, barY, w, BAR_H, BAR_H / 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.globalAlpha *= Math.min(1, g * VALUE_FADE);
      ctx.font = `44px "${family}"`;
      ctx.fillStyle = highlight ? props.textColor : props.mutedColor;
      ctx.fillText(
        `${Math.round(item.value * g)}${props.unit}`,
        BAR_X + w + VALUE_GAP,
        barY + BAR_H / 2 + VALUE_DROP,
      );
      ctx.restore();
    });
  },
});

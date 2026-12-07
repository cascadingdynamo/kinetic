// TitleSlam: a big title that slams in, a highlighted subtitle wiped in behind it, a small kicker
// line above, and an exit that lifts everything away at the end of the clip.
// All timing is in clip frames (time.clipFrame), so the clip can be moved without edits.
// Every phase timing and easing is a prop: change the motion in project.json, not here.
import { defineComponent, p } from "kinetic";
import { curve, EASINGS } from "./lib/easing";

export default defineComponent<{
  kicker: string;
  title: string;
  subtitle: string;
  font: string;
  color: string;
  accent: string;
  ink: string;
  slamFrames: number;
  slamScale: number;
  slamEasing: string;
  shakeFrames: number;
  wipeStartFrame: number;
  wipeFrames: number;
  wipeEasing: string;
  kickerStartFrame: number;
  kickerFrames: number;
  kickerEasing: string;
  exitFrames: number;
  exitEasing: string;
}>({
  name: "TitleSlam",
  props: {
    kicker: p.text({ default: "" }),
    title: p.text({ default: "TOP 5" }),
    subtitle: p.text({ default: "" }),
    font: p.asset({ kind: "font" }),
    color: p.color({ default: "#f5f2eb" }),
    // Fill of the subtitle's highlight box and of the glow behind the title.
    accent: p.color({ default: "#ff5a36" }),
    // Subtitle text color (drawn on the accent box).
    ink: p.color({ default: "#140e2b" }),
    // The title shrinks from slamScale to 1 and lands at clip frame slamFrames.
    slamFrames: p.int({ unit: "frames", min: 1, default: 8, animatable: false }),
    slamScale: p.number({ min: 1, default: 1.8, animatable: false }),
    // easeInQuad accelerates into the "impact".
    slamEasing: p.select({ options: EASINGS, default: "easeInQuad" }),
    // Frames of camera shake after the impact.
    shakeFrames: p.int({ unit: "frames", min: 1, default: 12, animatable: false }),
    // The subtitle's highlight box wipes in from wipeStartFrame over wipeFrames.
    wipeStartFrame: p.int({ unit: "frames", min: 0, default: 12, animatable: false }),
    wipeFrames: p.int({ unit: "frames", min: 1, default: 14, animatable: false }),
    wipeEasing: p.select({ options: EASINGS, default: "smoothOut" }),
    // The kicker fades and rises in from kickerStartFrame over kickerFrames.
    kickerStartFrame: p.int({ unit: "frames", min: 0, default: 20, animatable: false }),
    kickerFrames: p.int({ unit: "frames", min: 1, default: 12, animatable: false }),
    kickerEasing: p.select({ options: EASINGS, default: "easeOutCubic" }),
    // Length and easing of the exit at the end of the clip.
    exitFrames: p.int({ unit: "frames", min: 1, default: 14, animatable: false }),
    exitEasing: p.select({ options: EASINGS, default: "easeInCubic" }),
  },
  // The text once it has landed (bounds have no time, so the slam and exit are not in it): the
  // title's line, plus the subtitle box and kicker when set. The glow is decoration and stays
  // out. Lines span the font's ascent and descent, not the ink, so the box keeps its height
  // while the text is typed. Keep in step with the layout in draw.
  bounds(props, env) {
    const family = env.font(props.font);
    const cx = env.width / 2;
    const cy = env.height * 0.45;
    const boxes: { x: number; y: number; width: number; height: number }[] = [];
    const line = (text: string, font: string, letterSpacing: string, x: number, y: number) => {
      const m = env.measureText(text, { font, letterSpacing, textAlign: "center" });
      boxes.push({
        x: x - m.actualBoundingBoxLeft,
        y: y - m.fontBoundingBoxAscent,
        width: m.actualBoundingBoxLeft + m.actualBoundingBoxRight,
        height: m.fontBoundingBoxAscent + m.fontBoundingBoxDescent,
      });
    };
    line(props.title, `330px "${family}"`, "-10px", cx, cy);
    if (props.subtitle !== "") {
      const style = { font: `96px "${family}"`, letterSpacing: "6px" };
      const boxW = env.measureText(props.subtitle, style).width + 72;
      boxes.push({ x: cx - boxW / 2, y: cy + 60, width: boxW, height: 136 });
    }
    if (props.kicker !== "") line(props.kicker, `40px "${family}"`, "12px", cx + 6, cy - 300);
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    const right = Math.max(...boxes.map((b) => b.x + b.width));
    const bottom = Math.max(...boxes.map((b) => b.y + b.height));
    return { x, y, width: right - x, height: bottom - y };
  },
  draw(ctx, props, time, h) {
    const f = time.clipFrame;
    const family = h.font(props.font);
    const cx = time.width / 2;
    const cy = time.height * 0.45;

    // Exit: lift and fade during the last exitFrames frames.
    const exitT = h.ease(
      curve(props.exitEasing),
      (f - (time.clipDuration - props.exitFrames)) / props.exitFrames,
    );
    ctx.globalAlpha *= 1 - exitT;
    ctx.translate(0, -140 * exitT);

    // Camera shake after the impact, decaying; time.random keeps it the same on every render.
    const since = f - props.slamFrames;
    if (since >= 0 && since < props.shakeFrames) {
      const amp = 18 * (1 - since / props.shakeFrames) ** 2;
      ctx.translate((time.random(since) * 2 - 1) * amp, (time.random(since + 100) * 2 - 1) * amp);
    }

    // Glow behind the title: flares at the impact, then settles.
    const flare = since < 0 ? 0 : Math.exp(-since / 6);
    const glowAlpha = 0.22 * h.ease("easeOutCubic", f / props.slamFrames) + 0.45 * flare;
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, 620);
    glow.addColorStop(0, props.accent);
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.save();
    ctx.globalAlpha *= glowAlpha;
    ctx.fillStyle = glow;
    ctx.fillRect(0, cy - 700, time.width, 1400);
    ctx.restore();

    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";

    // Title: shrinks into place (slamEasing), then a small squash.
    const tIn = Math.min(1, f / props.slamFrames);
    const squash = since >= 0 ? 1 - 0.05 * Math.sin(Math.min(1, since / 6) * Math.PI) : 1;
    const scale =
      (props.slamScale - (props.slamScale - 1) * h.ease(curve(props.slamEasing), tIn)) * squash;
    ctx.save();
    ctx.globalAlpha *= 0.35 + 0.65 * h.ease("easeOutQuad", f / 4);
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.font = `330px "${family}"`;
    ctx.letterSpacing = "-10px";
    ctx.fillStyle = props.color;
    ctx.fillText(props.title, 0, 0);
    ctx.restore();

    // Subtitle on a highlight box that wipes in from the left; the text is clipped to the box.
    if (props.subtitle !== "") {
      ctx.save();
      ctx.font = `96px "${family}"`;
      ctx.letterSpacing = "6px";
      const textW = ctx.measureText(props.subtitle).width;
      const boxW = textW + 72;
      const boxH = 136;
      const boxX = cx - boxW / 2;
      const boxY = cy + 60;
      const wipe = h.ease(curve(props.wipeEasing), (f - props.wipeStartFrame) / props.wipeFrames);
      ctx.beginPath();
      ctx.rect(boxX, boxY, boxW * wipe, boxH);
      ctx.clip();
      ctx.fillStyle = props.accent;
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.fillStyle = props.ink;
      ctx.textBaseline = "middle";
      // letterSpacing adds space after the last letter too; shift left by half of it to center.
      ctx.fillText(props.subtitle, cx + 3, boxY + boxH / 2 + 4);
      ctx.restore();
    }

    // Kicker: small, spaced-out line above the title, fading and rising in.
    if (props.kicker !== "") {
      const k = h.ease(
        curve(props.kickerEasing),
        (f - props.kickerStartFrame) / props.kickerFrames,
      );
      ctx.save();
      ctx.globalAlpha *= k;
      ctx.font = `40px "${family}"`;
      ctx.letterSpacing = "12px";
      ctx.fillStyle = props.color;
      ctx.globalAlpha *= 0.7;
      ctx.fillText(props.kicker, cx + 6, cy - 300 + 16 * (1 - k));
      ctx.restore();
    }
  },
});

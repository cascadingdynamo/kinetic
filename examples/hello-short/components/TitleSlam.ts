// TitleSlam: a big title that slams in, a highlighted subtitle wiped in behind it, a small kicker
// line above, and an exit that lifts everything away at the end of the clip.
// All timing is in clip frames (time.clipFrame), so the clip can be moved without edits.
// Every phase timing and easing is a prop: change the motion in project.json, not here.
import { defineComponent, p } from "kinetic";
import { curve, EASINGS } from "./lib/easing";

// Layout and motion fixed by design, shared by draw and bounds (sizes in pixels of a 1080-wide
// frame; a clip's transform scales the whole title). Values a clip should change are props.
const CENTER_Y = 0.45; // the title's baseline, as a share of the frame height
const TITLE_FONT = 330;
const SUBTITLE_FONT = 96;
const KICKER_FONT = 40;
const EXIT_LIFT = 140; // how far everything rises while it fades out
const SHAKE = 18; // the camera shake's first swing
const FLARE_FRAMES = 6; // how fast the glow's flare and the title's squash settle
const GLOW_BASE = 0.22; // the glow's opacity once it has settled
const GLOW_FLARE = 0.45; // the opacity the flare adds at the impact
const GLOW_RADIUS = 620;
const GLOW_HALF_HEIGHT = 700;
const SQUASH = 0.05;
const FADE_IN_FROM = 0.35; // the title's opacity on its first frame
const FADE_IN_FRAMES = 4;
const BOX_PAD = 72; // the subtitle box's width past its text
const BOX_HEIGHT = 136;
const BOX_GAP = 60; // from the title's baseline to the subtitle box
const SUBTITLE_SPACING = 6; // letterSpacing of the subtitle, and half of it to center its text
const SUBTITLE_NUDGE = 4; // the subtitle's optical drop from the box's middle
const KICKER_SPACING = 12;
const KICKER_ABOVE = 300; // from the title's baseline up to the kicker's
const KICKER_RISE = 16;
const KICKER_OPACITY = 0.7;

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
    const cy = env.height * CENTER_Y;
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
    line(props.title, `${TITLE_FONT}px "${family}"`, "-10px", cx, cy);
    if (props.subtitle !== "") {
      const style = {
        font: `${SUBTITLE_FONT}px "${family}"`,
        letterSpacing: `${SUBTITLE_SPACING}px`,
      };
      const boxW = env.measureText(props.subtitle, style).width + BOX_PAD;
      boxes.push({ x: cx - boxW / 2, y: cy + BOX_GAP, width: boxW, height: BOX_HEIGHT });
    }
    if (props.kicker !== "") {
      const style = `${KICKER_FONT}px "${family}"`;
      line(props.kicker, style, `${KICKER_SPACING}px`, cx + KICKER_SPACING / 2, cy - KICKER_ABOVE);
    }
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
    const cy = time.height * CENTER_Y;

    // Exit: lift and fade during the last exitFrames frames.
    const exitT = h.ease(
      curve(props.exitEasing),
      (f - (time.clipDuration - props.exitFrames)) / props.exitFrames,
    );
    ctx.globalAlpha *= 1 - exitT;
    ctx.translate(0, -EXIT_LIFT * exitT);

    // Camera shake after the impact, decaying; time.random keeps it the same on every render.
    const since = f - props.slamFrames;
    if (since >= 0 && since < props.shakeFrames) {
      const amp = SHAKE * (1 - since / props.shakeFrames) ** 2;
      ctx.translate((time.random(since) * 2 - 1) * amp, (time.random(since + 100) * 2 - 1) * amp);
    }

    // Glow behind the title: flares at the impact, then settles.
    const flare = since < 0 ? 0 : Math.exp(-since / FLARE_FRAMES);
    const glowAlpha = GLOW_BASE * h.ease("easeOutCubic", f / props.slamFrames) + GLOW_FLARE * flare;
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, GLOW_RADIUS);
    glow.addColorStop(0, props.accent);
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.save();
    ctx.globalAlpha *= glowAlpha;
    ctx.fillStyle = glow;
    ctx.fillRect(0, cy - GLOW_HALF_HEIGHT, time.width, GLOW_HALF_HEIGHT * 2);
    ctx.restore();

    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";

    // Title: shrinks into place (slamEasing), then a small squash.
    const tIn = Math.min(1, f / props.slamFrames);
    const squash =
      since >= 0 ? 1 - SQUASH * Math.sin(Math.min(1, since / FLARE_FRAMES) * Math.PI) : 1;
    const scale =
      (props.slamScale - (props.slamScale - 1) * h.ease(curve(props.slamEasing), tIn)) * squash;
    ctx.save();
    ctx.globalAlpha *=
      FADE_IN_FROM + (1 - FADE_IN_FROM) * h.ease("easeOutQuad", f / FADE_IN_FRAMES);
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.font = `${TITLE_FONT}px "${family}"`;
    ctx.letterSpacing = "-10px";
    ctx.fillStyle = props.color;
    ctx.fillText(props.title, 0, 0);
    ctx.restore();

    // Subtitle on a highlight box that wipes in from the left; the text is clipped to the box.
    if (props.subtitle !== "") {
      ctx.save();
      ctx.font = `${SUBTITLE_FONT}px "${family}"`;
      ctx.letterSpacing = `${SUBTITLE_SPACING}px`;
      const textW = ctx.measureText(props.subtitle).width;
      const boxW = textW + BOX_PAD;
      const boxH = BOX_HEIGHT;
      const boxX = cx - boxW / 2;
      const boxY = cy + BOX_GAP;
      const wipe = h.ease(curve(props.wipeEasing), (f - props.wipeStartFrame) / props.wipeFrames);
      ctx.beginPath();
      ctx.rect(boxX, boxY, boxW * wipe, boxH);
      ctx.clip();
      ctx.fillStyle = props.accent;
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.fillStyle = props.ink;
      ctx.textBaseline = "middle";
      // letterSpacing adds space after the last letter too; shift left by half of it to center.
      ctx.fillText(props.subtitle, cx + SUBTITLE_SPACING / 2, boxY + boxH / 2 + SUBTITLE_NUDGE);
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
      ctx.font = `${KICKER_FONT}px "${family}"`;
      ctx.letterSpacing = `${KICKER_SPACING}px`;
      ctx.fillStyle = props.color;
      ctx.globalAlpha *= KICKER_OPACITY;
      ctx.fillText(
        props.kicker,
        cx + KICKER_SPACING / 2,
        cy - KICKER_ABOVE + KICKER_RISE * (1 - k),
      );
      ctx.restore();
    }
  },
});

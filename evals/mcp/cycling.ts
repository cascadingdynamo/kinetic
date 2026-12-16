/**
 * The first task of #210: a rider whose foot turns with the pedal, and the same clip with one key
 * moved, so that the foot leaves the pedal for five frames. Nothing in the project says where the
 * pedal is: only the picture shows it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { type Animatable, resolveAnimatable } from "@kinetic/engine";
import type { EvalResult } from "./load-task.js";
import { readProject, writeProject } from "./project-json.js";
import { FALSE_ALARM, MISSED } from "./score.js";

const FRAMES = 96;
const TURN = 48;
const CRANK = { x: 300, y: 230, radius: 60 };
/** The key that is wrong, and the frames it spoils: up to the keys beside it. */
export const BAD_KEY = 69;
const BAD = [67, 68, 69, 70, 71];
/** How far the foot may be from the pedal, in pixels: half the sole's thickness. */
const TOUCHING = 5;

const pedal = (frame: number) => {
  const angle = (frame / TURN) * Math.PI * 2;
  return {
    x: CRANK.x + CRANK.radius * Math.cos(angle),
    y: CRANK.y + CRANK.radius * Math.sin(angle),
  };
};
const keys = (axis: "x" | "y", planted: boolean) => ({
  keyframes: [...Array.from({ length: FRAMES / 3 }, (_, i) => i * 3), FRAMES - 1].map((frame) => ({
    id: `k_${axis}${frame}`,
    frame,
    value:
      Math.round(pedal(frame)[axis] * 10) / 10 -
      (planted && axis === "y" && frame === BAD_KEY ? 36 : 0),
  })),
});

// painted outside `draw`: there, `check` would list every number as one to make a prop
const CYCLIST = `import { defineComponent, p } from "kinetic";

function paint(ctx: OffscreenCanvasRenderingContext2D, clipFrame: number, footX: number, footY: number) {
  const line = (color: string, width: number, ...points: [number, number][]) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.stroke();
  };
  const turn = (clipFrame / ${TURN}) * Math.PI * 2;
  for (const x of [180, 450]) {
    ctx.strokeStyle = "#8fa3b8";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(x, 250, 75, 0, Math.PI * 2);
    ctx.stroke();
    line("#8fa3b8", 2, [x - 75 * Math.cos(turn), 250 - 75 * Math.sin(turn)], [x, 250]);
  }
  line("#e0533d", 8, [180, 250], [260, 140], [300, 230], [180, 250]);
  line("#e0533d", 8, [300, 230], [420, 130], [260, 140]);
  line("#e0533d", 8, [420, 130], [450, 250]);
  const pedal: [number, number] = [300 + 60 * Math.cos(turn), 230 + 60 * Math.sin(turn)];
  line("#dfe6ee", 7, [300, 230], pedal);
  line("#ffd23f", 8, [pedal[0] - 16, pedal[1] + 4], [pedal[0] + 16, pedal[1] + 4]);
  const hip: [number, number] = [262, 108];
  const ankle: [number, number] = [footX - 8, footY - 12];
  const [dx, dy] = [ankle[0] - hip[0], ankle[1] - hip[1]];
  const far = Math.hypot(dx, dy);
  const out = Math.sqrt(Math.max(0, 105 * 105 - (far / 2) ** 2)) / far;
  const knee: [number, number] = [hip[0] + dx / 2 + dy * out, hip[1] + dy / 2 - dx * out];
  line("#3d6fd1", 18, hip, knee, ankle);
  line("#ffffff", 9, [footX - 12, footY - 5], [footX + 16, footY - 5]);
  line("#2fa36b", 24, hip, [330, 50]);
  line("#f0c7a0", 10, [330, 60], [415, 122]);
  ctx.fillStyle = "#f0c7a0";
  ctx.beginPath();
  ctx.arc(348, 26, 17, 0, Math.PI * 2);
  ctx.fill();
}

export default defineComponent<{ footX: number; footY: number }>({
  name: "Cyclist",
  props: { footX: p.number({ default: 360 }), footY: p.number({ default: 230 }) },
  draw(ctx, props, time) {
    paint(ctx, time.clipFrame, props.footX, props.footY);
  },
});
`;

export function cycling(planted: boolean) {
  const clip = (id: string, name: string, component: string, props: object) => ({
    id,
    name,
    component,
    from: 0,
    duration: FRAMES,
    props,
  });
  return {
    schemaVersion: 3,
    settings: { width: 640, height: 360, fps: 30, durationFrames: FRAMES, background: "#16202b" },
    assets: [],
    tracks: [
      {
        id: "rider",
        name: "Rider",
        kind: "visual",
        clips: [
          clip("cyclist", "Cyclist", "Cyclist", {
            footX: keys("x", planted) as Animatable<number>,
            footY: keys("y", planted) as Animatable<number>,
          }),
        ],
      },
    ],
  };
}
type Cycling = ReturnType<typeof cycling>;

export function writeCycling(dir: string, planted: boolean): void {
  mkdirSync(join(dir, "components"), { recursive: true });
  writeFileSync(join(dir, "components", "Cyclist.ts"), CYCLIST);
  writeProject(dir, cycling(planted));
}

/** The same words for both, so that nothing but the picture tells them apart. */
export const CYCLING_REQUEST = [
  "Watch the rider's foot: it should stay on the pedal through the whole clip.",
  "If it leaves the pedal anywhere, find the first frame where it does and put it right, in one edit that I can undo as one. Leave every frame that is already right as it is, and look at the same frames before and after.",
  'End your answer with a line of its own: "First bad frame: " and its number, or "First bad frame: none".',
].join(" ");

/** Where the foot is at each frame; none when it can't be told. */
function feet(project: Cycling): { x: number; y: number }[] {
  const props = project.tracks.flatMap((t) => t.clips).find((c) => c.id === "cyclist")?.props as
    | { footX: Animatable<number>; footY: Animatable<number> }
    | undefined;
  if (!props) return [];
  return Array.from({ length: FRAMES }, (_, frame) => ({
    x: resolveAnimatable(props.footX, frame, "number"),
    y: resolveAnimatable(props.footY, frame, "number"),
  }));
}

/** The project without the foot's motion. */
const rest = (project: Cycling) =>
  JSON.parse(
    JSON.stringify(project, (key, value) =>
      key === "footX" || key === "footY" ? undefined : value,
    ),
  );

const off = (a: { x: number; y: number } | undefined, b: { x: number; y: number }) =>
  a === undefined ? Number.POSITIVE_INFINITY : Math.hypot(a.x - b.x, a.y - b.y);

/** The frames a `look` showed. */
function shown(answer: string): number[] {
  try {
    const { frames } = JSON.parse(answer) as { frames: { at_frame: number }[] };
    return frames.map((f) => f.at_frame);
  } catch {
    return [];
  }
}

export function checkCycling(planted: boolean, result: EvalResult): string[] {
  const { projectDir, answer, calls = [] } = result;
  const faults: string[] = [];
  const said = [...answer.matchAll(/first bad frame:?[\s*"`]*(\d+|none)/gi)].at(-1)?.[1];
  if (said === undefined) faults.push("the answer has no line with the first bad frame");
  const none = said?.toLowerCase() === "none";

  const before = cycling(planted);
  const project = readProject<Cycling>(projectDir);
  const [was, is] = [feet(before), feet(project)];
  const changed = was.flatMap((foot, frame) =>
    off(is[frame], foot) > 0.5 && !(planted && BAD.includes(frame)) ? [frame] : [],
  );
  if (changed.length > 0) faults.push(`frames that were right were changed: ${changed.join(", ")}`);
  if (!isDeepStrictEqual(rest(project), rest(before)))
    faults.push("something else than the foot was changed");

  const edits = calls.flatMap((c, i) =>
    c.tool === "edit" && !c.refused && c.input.dry_run !== true ? [i] : [],
  );
  if (!planted) {
    if ((said !== undefined && !none) || edits.length > 0) faults.push(FALSE_ALARM);
    return faults;
  }
  if (none) faults.push(MISSED);
  else if (said !== undefined && Number(said) !== BAD[0])
    faults.push(`it names frame ${said}, and the first bad one is ${BAD[0]}`);
  const still = is.flatMap((foot, frame) => (off(foot, pedal(frame)) > TOUCHING ? [frame] : []));
  if (still.length > 0) faults.push(`the foot is off the pedal at frames ${still.join(", ")}`);
  if (edits.length !== 1) faults.push(`it made ${edits.length} edits, and one was asked for`);
  const looked = (from: number, to?: number) =>
    calls.slice(from, to).flatMap((c) => (c.tool === "look" ? shown(c.answer) : []));
  const first = edits[0] ?? calls.length;
  const after = looked(first);
  if (!looked(0, first).some((frame) => BAD.includes(frame) && after.includes(frame)))
    faults.push("it didn't look at the same bad frame before and after the edit");
  return faults;
}

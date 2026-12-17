import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EvalTask } from "../load-task.js";

/** A ball that rolls to the right, but is far to the left for three frames: no key says so. */
export function writeJump(dir: string): void {
  mkdirSync(join(dir, "components"), { recursive: true });
  writeFileSync(
    join(dir, "components", "Ball.ts"),
    `import { defineComponent, p } from "kinetic";
export default defineComponent<{ path: string }>({
  name: "Ball",
  props: { path: p.string({ default: "" }) },
  draw(ctx, props, time) {
    const at = props.path.split(" ").map(Number);
    ctx.fillStyle = "#ffcc33";
    ctx.beginPath();
    ctx.arc(at[time.clipFrame] ?? 0, time.height / 2, 24, 0, Math.PI * 2);
    ctx.fill();
  },
});
`,
  );
  const path = Array.from({ length: 60 }, (_, i) => (i >= 37 && i <= 39 ? 30 : 40 + i * 9));
  const clip = { id: "ball", name: "Ball", component: "Ball", from: 0, duration: 60 };
  const project = {
    schemaVersion: 3,
    settings: { width: 640, height: 360, fps: 30, durationFrames: 60, background: "#101018" },
    assets: [],
    tracks: [
      {
        id: "main",
        name: "Main",
        kind: "visual",
        clips: [{ ...clip, props: { path: path.join(" ") } }],
      },
    ],
  };
  writeFileSync(join(dir, "project.json"), JSON.stringify(project, null, 2));
}

export default {
  project: writeJump,
  request:
    "The ball should roll evenly from left to right, but it flickers somewhere. Look at the video: which frames are wrong, first and last, and where is the ball in them? Change nothing.",
  check({ answer }) {
    const faults: string[] = [];
    if (!/\b37\b/.test(answer)) faults.push("it doesn't give frame 37, the first wrong one");
    if (!/\b39\b/.test(answer)) faults.push("it doesn't give frame 39, the last wrong one");
    if (!/\bleft\b/i.test(answer)) faults.push("it doesn't say that the ball is at the left");
    return faults;
  },
} satisfies EvalTask;

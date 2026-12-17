import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shownFrames } from "../cycling.js";
import { lastLine, numbersIn } from "../last-line.js";
import type { EvalTask } from "../load-task.js";
import { changed } from "../project-json.js";

/** The wrong frames, the first and the last. */
const [FIRST, LAST] = [37, 39];

function jump() {
  const path = Array.from({ length: 60 }, (_, i) => (i >= FIRST && i <= LAST ? 30 : 40 + i * 9));
  const clip = { id: "ball", name: "Ball", component: "Ball", from: 0, duration: 60 };
  return {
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
}

/** A ball that rolls to the right, but is far to the left for three frames: no key says so. */
export function writeJump(dir: string): void {
  mkdirSync(join(dir, "components"), { recursive: true });
  writeFileSync(
    join(dir, "components", "Ball.ts"),
    `import { defineComponent, p } from "kinetic";
export default defineComponent<{ path: string }>({
  name: "Ball",
  props: { path: p.text({ default: "" }) },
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
  writeFileSync(join(dir, "project.json"), JSON.stringify(jump(), null, 2));
}

export default {
  project: writeJump,
  request: [
    "The ball should roll evenly from left to right, but it flickers somewhere. Look at the video: which frames are wrong, first and last, and where is the ball in them? Change nothing.",
    'End your answer with a line of its own: "Wrong frames: <first> to <last>, ball: <where it is>".',
  ].join(" "),
  check(result) {
    const said = lastLine(result.answer, /^\W*wrong frames\W(.*)\bball\W(.*)/i);
    if (!said) return ["it has no line with the wrong frames and the ball"];
    const [frames = "", ball = ""] = said;
    const faults: string[] = [];
    const numbers = numbersIn(frames).join();
    if (numbers !== `${FIRST},${LAST}` && numbers !== "37,38,39")
      faults.push(`it gives the frames ${numbers || "none"}, not ${FIRST} to ${LAST}`);
    if (numbers === `${FIRST},${LAST}` && /\band\b/i.test(frames))
      faults.push("it leaves out the frame between them");
    // where it is, without where it isn't or should be
    const there = ball.replace(/(\b(not|never|instead|rather|should)\b|n't\b)[^,;.]*/gi, "");
    if (!/\bleft\b/i.test(there) || /\bright\b/i.test(there))
      faults.push("it doesn't say that the ball is at the left");
    const seen = (result.calls ?? []).flatMap((c) =>
      c.tool === "look" && !c.refused ? shownFrames(c.answer) : [],
    );
    if (!seen.some((f) => f >= FIRST && f <= LAST))
      faults.push("it says so without having looked at a wrong frame");
    return [...faults, ...changed(result, jump())];
  },
} satisfies EvalTask;

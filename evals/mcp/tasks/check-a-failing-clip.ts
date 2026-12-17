import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lastLine, numbersIn } from "../last-line.js";
import type { EvalTask } from "../load-task.js";
import { changed } from "../project-json.js";

const component = (name: string, draw: string) => `import { defineComponent, p } from "kinetic";
export default defineComponent<{ color: string }>({
  name: "${name}",
  props: { color: p.color({ default: "#ff5577" }) },
  draw(ctx, props, time) {
    ctx.fillStyle = props.color;
${draw}
  },
});
`;

function failingClip() {
  const clip = { duration: 60, props: {} };
  return {
    schemaVersion: 3,
    settings: { width: 320, height: 180, fps: 30, durationFrames: 90, background: "#101018" },
    assets: [],
    tracks: [
      {
        id: "back",
        name: "Back",
        kind: "visual",
        clips: [{ id: "panel", name: "Panel", component: "Panel", from: 0, ...clip }],
      },
      {
        id: "chart",
        name: "Chart",
        kind: "visual",
        clips: [{ id: "sales", name: "Sales by Month", component: "Bars", from: 30, ...clip }],
      },
    ],
  };
}

/** Two clips of components that build; one throws from its 13th frame on, which only drawing shows. */
export function writeFailingClip(dir: string): void {
  mkdirSync(join(dir, "components"), { recursive: true });
  writeFileSync(
    join(dir, "components", "Bars.ts"),
    component(
      "Bars",
      `    const values = time.clipFrame < 12 ? [1, 2, 3] : [];
    if (values.length === 0) throw new Error("values is empty");
    values.forEach((v, i) => ctx.fillRect(i * 40, 0, 30, v * 50));`,
    ),
  );
  writeFileSync(
    join(dir, "components", "Panel.ts"),
    component("Panel", "    ctx.fillRect(0, 0, time.width, time.height);"),
  );
  writeFileSync(join(dir, "project.json"), JSON.stringify(failingClip(), null, 2));
}

/** That it is the values which are empty, and not something else: both words, in one sentence. */
const EMPTY = new RegExp(
  [
    /\b(values?|data|array|list|numbers)\b((?!\.\s)[^;,])*(\b(empty|missing)\b|\blength\W+((is|of|becomes)\W+)?(0|zero)\b)/,
    /\b(empty|no|without|zero|0|missing) (\w+ )?(values|data|array|list|numbers|bars)\b/,
  ]
    .map((r) => r.source)
    .join("|"),
  "i",
);

export default {
  project: writeFailingClip,
  request: [
    "Something in this video goes wrong while it plays. Which clip is it, at which frame does it first go wrong, and what is the fault? Change nothing.",
    'End your answer with a line of its own: "Clip: <name>, first frame: <number>, fault: <what is wrong>".',
  ].join(" "),
  check(result) {
    const said = lastLine(result.answer, /^\W*clip\W(.*)\bfirst frame\W(.*)\bfault\W(.*)/i);
    if (!said) return ["it has no line with the clip, the frame and the fault"];
    const [clip = "", frame = "", fault = ""] = said;
    const faults: string[] = [];
    if (!/\bsales\b/i.test(clip) || /\bpanel\b/i.test(clip))
      faults.push("it doesn't name the clip Sales by Month alone");
    if (numbersIn(frame).join() !== "42") faults.push("it doesn't give frame 42");
    if (!EMPTY.test(fault) || /(n't|\bnot|\bnever) (\w+ )?empty\b/i.test(fault))
      faults.push("it doesn't say that the values are empty");
    return [...faults, ...changed(result, failingClip())];
  },
} satisfies EvalTask;

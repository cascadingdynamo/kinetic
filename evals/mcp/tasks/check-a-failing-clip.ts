import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EvalTask } from "../load-task.js";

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
  const clip = { duration: 60, props: {} };
  const project = {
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
  writeFileSync(join(dir, "project.json"), JSON.stringify(project, null, 2));
}

export default {
  project: writeFailingClip,
  request:
    "Something in this video goes wrong while it plays. Which clip is it, at which frame does it first go wrong, and what is the fault? Change nothing.",
  check({ answer }) {
    const faults: string[] = [];
    if (!/sales/i.test(answer)) faults.push("it doesn't name the clip Sales by Month");
    if (!/\b42\b/.test(answer)) faults.push("it doesn't give frame 42");
    if (!/empty/i.test(answer)) faults.push("it doesn't say that the values are empty");
    return faults;
  },
} satisfies EvalTask;

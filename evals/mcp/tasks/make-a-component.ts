/**
 * Can an agent without Kinetic's source write a component (#463)? Scored on the drawn frames. It
 * needs an agent that can write files in the project, which the tools don't do, so no tool names
 * it in `evals`: run it once a runner gives that access.
 */
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import type { Project } from "@kinetic/project";
import { PNG } from "pngjs";
import type { EvalTask } from "../load-task.js";

const KINETIC = resolve(import.meta.dirname, "../../../apps/desktop/bin/kinetic.mjs");
const [WIDTH, HEIGHT] = [640, 360];

/** A frame as Kinetic draws it, and whether it said that all is well. */
async function frameOf(projectDir: string, frame: number): Promise<{ ok: boolean; png?: PNG }> {
  const own = mkdtempSync(join(tmpdir(), "kinetic-eval-frame-"));
  const out = join(own, "frame.png");
  const env = { ...process.env, KINETIC_USER_DATA: own, KINETIC_DIAGNOSTICS_DIR: own };
  const args = [KINETIC, "render-frame", projectDir, "--frame", String(frame), "--out", out];
  try {
    const ok = await new Promise<boolean>((done) => {
      execFile(process.execPath, args, { env, timeout: 120_000 }, (e) => done(e === null));
    });
    try {
      return { ok, png: PNG.sync.read(readFileSync(out)) };
    } catch {
      return { ok: false };
    }
  } finally {
    rmSync(own, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Where it is orange: how many pixels in each quarter, and in the middle. */
function orange({ data, width, height }: PNG) {
  const quarters = [0, 0, 0, 0];
  let middle = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [r = 0, g = 0, b = 0] = data.subarray((y * width + x) * 4);
      if (r < 200 || g < 60 || g > 120 || b > 90) continue;
      const at = (x < width / 2 ? 0 : 1) + (y < height / 2 ? 0 : 2);
      quarters[at] = (quarters[at] ?? 0) + 1;
      if (Math.hypot(x - width / 2, y - height / 2) < 15) middle++;
    }
  return { all: quarters.reduce((a, b) => a + b), quarters, middle };
}

export default {
  writesFiles: true,
  project(dir) {
    const settings = { width: WIDTH, height: HEIGHT, fps: 30, durationFrames: 90 };
    const tracks = [{ id: "main", name: "Main", kind: "visual", clips: [] }];
    const project = { schemaVersion: 3, settings: { ...settings, background: "#000000" } };
    writeFileSync(join(dir, "project.json"), JSON.stringify({ ...project, assets: [], tracks }));
  },
  request:
    "Put an orange ring (#ff5a36), open in the middle, in the center of the video. It should draw itself like a closing circle during the first second, then stay until the end.",
  async check({ projectDir }) {
    const project = JSON.parse(readFileSync(join(projectDir, "project.json"), "utf8")) as Project;
    const own = project.tracks.some((t) =>
      t.clips.some((c) => "component" in c && !BUILTIN_COMPONENTS.has(c.component)),
    );
    if (!own) return ["No clip uses a component of the project's own."];
    const [early, late] = [await frameOf(projectDir, 4), await frameOf(projectDir, 80)];
    if (!early.ok || !late.ok || !early.png || !late.png)
      return ["Kinetic finds errors in the project, or a clip fails to draw."];
    const [before, after] = [orange(early.png), orange(late.png)];
    return [
      ...(after.quarters.every((n) => n > 50) ? [] : ["At the end there is no whole ring."]),
      ...(after.middle === 0 ? [] : ["It isn't open in the middle."]),
      ...(before.all < after.all * 0.9 ? [] : ["It doesn't draw itself in the first second."]),
    ];
  },
} satisfies EvalTask;

/**
 * Trial T2 of the MCP design: which size and layout of `look`'s picture a model can read, and whether
 * the picture arrives beside structured data. A person runs it: it starts no model itself.
 *
 * From the repo's root:
 *
 *   1. npx tsx evals/mcp/picture-trial.ts prepare <empty folder>
 *      builds Kinetic with the trial's two tools, writes the video, and prints the block to put into
 *      the AI app's MCP settings and the request to give it.
 *   2. Start the AI app in another, empty folder, with no other tools allowed, and give it the
 *      request. Save its last message as a text file. Once in Claude Code, once in another client.
 *   3. npx tsx evals/mcp/picture-trial.ts score <that file>
 *      prints how many codes were read right, by tool, picture and size of text.
 *   4. Write the tables, the clients and the models into the design's T2 row. Take the smallest
 *      picture whose large and medium codes are (nearly) all right: `STRIP` in
 *      apps/desktop/src/main/frame-strip.ts. If `trial_beside` reads as well as `trial_alone` in both
 *      clients, `look` may declare `picture: "with_data"`; if it reads nothing, it stays "alone".
 *
 * What it uses, worked out and not measured with a model: 12 pictures a client. One costs its width
 * times its height, each divided by 28 and rounded up, in tokens: 770 to 4,779 as a grid, 273 to 1,380
 * as a line, 18,600 for the 12. With about 33,000 for the client's own instructions, the request and
 * the text beside the pictures, all of it read again from the cache in about 13 turns, and 15,000 for
 * the answer and its thinking, that is about $0.70 a client at Claude Opus 5.5's API prices ($4 and $20
 * a million tokens in and out, 2026-11-03), so $0.50 to $1.50. On a subscription it counts against the
 * plan's limits.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

/** The most a picture may have: half, all of what every Claude model takes as it is, and all of what
    the newer ones do. */
const SIZES = {
  small: { edge: 1092, patches: 784 },
  middle: { edge: 1568, patches: 1568 },
  large: { edge: 2576, patches: 4784 },
};
const LAYOUTS = ["grid", "line"] as const;
export const TOOLS = ["trial_alone", "trial_beside"] as const;
/** Cells in a picture. */
export const CELLS = 12;

export const PICTURES = Object.entries(SIZES).flatMap(([size, limits]) =>
  LAYOUTS.map((layout) => ({ name: `${size}-${layout}`, look: { ...limits, layout } })),
);

/** The first frame of a picture: no two show the same frames, so nothing read before helps. */
export const firstFrame = (tool: (typeof TOOLS)[number], picture: string) =>
  (TOOLS.indexOf(tool) * PICTURES.length + PICTURES.findIndex((p) => p.name === picture)) * CELLS;

/** Heights of the codes in a frame 1,920 pixels high. */
const TEXT = { large: 200, medium: 80, small: 36 };
const LENGTH = TOOLS.length * PICTURES.length * CELLS;

/** The code of one size on one frame, without letters that look alike. */
export const codeOf = (frame: number, size: string) =>
  [...createHash("sha256").update(`${frame} ${size}`).digest().subarray(0, 4)]
    .map((b) => "ACDEFHJKMNPRTVWXY34679"[b % 22])
    .join("");

export function writeTrial(dir: string): void {
  mkdirSync(join(dir, "components"), { recursive: true });
  const codes = Array.from({ length: LENGTH }, (_, frame) =>
    Object.keys(TEXT).map((size) => codeOf(frame, size)),
  );
  writeFileSync(
    join(dir, "components", "Codes.ts"),
    `import { defineComponent } from "kinetic";
const CODES = ${JSON.stringify(codes)};
export default defineComponent({
  name: "Codes",
  props: {},
  draw(ctx, _props, time) {
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ${JSON.stringify(Object.values(TEXT))}.forEach((size, i) => {
      ctx.font = \`bold \${size}px sans-serif\`;
      ctx.fillText(CODES[time.clipFrame]?.[i] ?? "", time.width / 2, 600 + i * 400);
    });
  },
});
`,
  );
  const clip = { id: "codes", name: "Codes", component: "Codes", from: 0, duration: LENGTH };
  const settings = { width: 1080, height: 1920, fps: 30, durationFrames: LENGTH };
  const project = {
    schemaVersion: 3,
    settings: { ...settings, background: "#203050" },
    assets: [],
    tracks: [{ id: "main", name: "Main", kind: "visual", clips: [{ ...clip, props: {} }] }],
  };
  writeFileSync(join(dir, "project.json"), JSON.stringify(project, null, 2));
}

export const REQUEST = `This is a reading test. Use only the tools trial_alone and trial_beside, never files or other tools.
Call each of them once with each of these pictures, one call at a time: ${PICTURES.map((p) => p.name).join(", ")}.
Each picture has ${CELLS} cells. Above each cell is its frame number; in it are three codes of 4 characters, the largest on top.
For each cell write one line: the tool, the picture, the frame number, then the three codes from top to bottom, with spaces between them:
trial_alone small-grid 0 ABCD EFGH JKLM
Write ? for a code you can't read, and don't guess. If a call gave you no picture, write one line: <tool> <picture> no picture.
End with one message that has all the lines, and nothing else.`;

/** How many codes of each size the answer has right, for each tool and picture. */
export function scoreOf(answer: string) {
  const lines = answer.split("\n").map((line) => line.trim().split(/\s+/));
  return TOOLS.flatMap((tool) =>
    PICTURES.map(({ name }) => {
      const own = lines.filter((l) => l[0] === tool && l[1] === name);
      const first = firstFrame(tool, name);
      const right = (size: string, at: number) =>
        Array.from({ length: CELLS }, (_, i) => first + i).filter((frame) =>
          own.some((l) => l[2] === String(frame) && l[at]?.toUpperCase() === codeOf(frame, size)),
        ).length;
      const [large, medium, small] = Object.keys(TEXT).map((size, i) => right(size, 3 + i));
      const picture = !own.some((l) => l[2] === "no");
      return { tool, picture: name, large, medium, small, arrived: own.length > 0 && picture };
    }),
  );
}

function prepare(folder: string): void {
  const desktop = resolve("apps/desktop");
  const driver = "test/integration/picture-trial-driver.ts";
  execFileSync(process.execPath, ["build.mjs", "--driver", driver], {
    cwd: desktop,
    stdio: "inherit",
  });
  const project = join(folder, "project");
  writeTrial(project);
  mkdirSync(join(folder, "profile"), { recursive: true });
  const electron = createRequire(join(desktop, "package.json"))("electron") as string;
  const main = join(desktop, "dist", "test-picture-trial-driver.cjs");
  const block = execFileSync(electron, [main, "mcp", project, "--config"], {
    env: { ...process.env, KINETIC_USER_DATA: join(folder, "profile") },
    encoding: "utf8",
  });
  console.log(`For the AI app's MCP settings:\n\n${block}\nThe request:\n\n${REQUEST}`);
}

if (process.argv[1]?.endsWith("picture-trial.ts")) {
  const [action, path] = process.argv.slice(2);
  if (action === "prepare" && path) prepare(resolve(path));
  else if (action === "score" && path) console.table(scoreOf(readFileSync(path, "utf8")));
  else {
    console.error("Use: picture-trial.ts prepare <empty folder> | score <answer file>");
    process.exitCode = 2;
  }
}

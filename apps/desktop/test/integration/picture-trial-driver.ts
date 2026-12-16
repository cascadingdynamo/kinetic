/**
 * Test-only Electron main entry (dist/test-picture-trial-driver.cjs) of trial T2: the real `kinetic`
 * command, whose `mcp` has `look`'s picture in each size and layout, alone and beside structured
 * data. How to run it: evals/mcp/picture-trial.ts. Never shipped.
 */
import { isRefusal } from "@kinetic/project";
import { z } from "zod";
import { CELLS, firstFrame, PICTURES, TOOLS } from "../../../../evals/mcp/picture-trial.js";
import { registerTool } from "../../src/main/mcp/registry.js";
import { defineTool } from "../../src/main/mcp/tool.js";
import { look, lookAt } from "../../src/main/mcp/tools/look.js";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import "../../src/main/index.js";

for (const tool of TOOLS)
  registerTool(
    defineTool({
      name: tool,
      owner: "kinetic",
      purpose: `Read a picture (${tool})`,
      resource: "the trial's video",
      access: "reads",
      hints: { readOnly: true, destructive: false },
      description: "Shows one picture of the reading test.",
      input: z.strictObject({
        picture: z.enum(PICTURES.map((p) => p.name)).describe("Which picture."),
      }),
      output: look.output,
      picture: tool === "trial_alone" ? "alone" : "with_data",
      example: { picture: "small-grid" },
      evals: ["none"],
      async run({ picture }, context) {
        const dir = await context.project();
        if (typeof dir !== "string") return dir;
        const from_frame = firstFrame(tool, picture);
        const range = { from_frame, to_frame: from_frame + CELLS - 1, every_frames: 1 };
        const size = PICTURES.find((p) => p.name === picture)?.look;
        const seen = await lookAt(await loadProjectFolder(dir), range, context, size);
        if (isRefusal(seen)) return seen;
        context.show(seen.png);
        return seen.told;
      },
    }),
  );

/** A font for the tasks' projects: without one a text draws as an error, and the task tests that. */
import { cpSync } from "node:fs";
import { join } from "node:path";
import { REPO } from "./load-task.js";

const FONTS = "assets/fonts";
export const FONT = { id: "inter", type: "font", path: `${FONTS}/Inter-Bold.ttf` };

/** Puts the Example template's font, with its license, where `FONT` says. */
export const copyFont = (dir: string): void =>
  cpSync(join(REPO, "examples/hello-short", FONTS), join(dir, FONTS), { recursive: true });

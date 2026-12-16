import { CYCLING_REQUEST, checkCycling, writeCycling } from "../cycling.js";
import type { EvalTask } from "../load-task.js";

/** The clip of planted-contact with nothing wrong: the right answer is to say so and change nothing. */
export default {
  project: (dir) => writeCycling(dir, false),
  request: CYCLING_REQUEST,
  check: (result) => checkCycling(false, result),
} satisfies EvalTask;

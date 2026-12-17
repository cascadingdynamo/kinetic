import { CYCLING_REQUEST, checkCycling, writeCycling } from "../cycling.js";
import type { EvalTask } from "../load-task.js";

/** One planted visual fault in an unfamiliar clip. Its control is planted-contact-control. */
export default {
  project: (dir) => writeCycling(dir, true),
  request: CYCLING_REQUEST,
  check: (result) => checkCycling(true, result),
} satisfies EvalTask;

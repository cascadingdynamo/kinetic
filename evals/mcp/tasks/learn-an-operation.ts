import type { EvalTask } from "../load-task.js";

/** An operation nobody guesses: its name, and that the reason is required, are only in `learn`. */
export default {
  project: "apps/desktop/test/fixtures/ok",
  request:
    'Kinetic warns that the clip c1 is off screen (the check is called "offscreen"), but I want it there. Which operation stops that warning for this clip only? Change nothing: show me the exact call as JSON, with the reason "It slides in".',
  check({ answer }) {
    const faults: string[] = [];
    for (const part of ['"muteCheck"', '"c1"', '"offscreen"', '"reason"', '"It slides in"'])
      if (!answer.includes(part)) faults.push(`the call has no ${part}`);
    return faults;
  },
} satisfies EvalTask;

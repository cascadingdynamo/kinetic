import { expect, it } from "vitest";
import { exportSoundProblems, soundProblems } from "../../src/shared/sound-words.js";

const assets = [{ id: "voice", path: "audio/voice.wav" }];

it("reports lost read permission as a Preview error", () => {
  const failures = new Map([["token", { problem: "denied" } as const]]);
  expect(soundProblems(assets, { voice: "token" }, failures, [])).toMatchObject([
    {
      severity: "error",
      code: "unreadable-asset-file",
      asset: "voice",
      message: expect.stringMatching(/voice\.wav.*permission denied/i),
    },
  ]);
});

it.each(["export", "measure"] as const)("says how to restore access and %s again", (job) => {
  const [problem] = exportSoundProblems(assets, new Map([["voice", "denied"]]), 30, job);
  expect(problem?.message).toMatch(/voice\.wav.*permission denied.*read/i);
  expect(problem?.message).toContain(`${job} again`);
  expect(problem?.message).not.toMatch(/replace/i);
});

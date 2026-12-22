/** What a try of the sound says when its encoder is too slow. Apart from encoder-check.test.ts, as
    it stands in for the sound's encoder and not for the picture's. */
import { AudioSampleSource } from "mediabunny";
import { expect, it, vi } from "vitest";
import { checkEncoder } from "../../src/host/encoder-check.js";

vi.mock("../../src/host/encoder.js", async (original) => ({
  ...(await original<object>()),
  soundSource: () => ({
    source: new AudioSampleSource({ codec: "aac", bitrate: 1 }),
    seen: { delay: 0, packets: 0 },
    add: () => new Promise(() => {}),
  }),
}));

it("takes a sound encoder that doesn't answer in time for no answer, not for a no", async () => {
  const video = { width: 16, height: 16, fps: 30, total: 1 };
  const answer = await checkEncoder(video, new AbortController().signal, 20, 48_000);
  expect(answer.sound).toBe("unclear");
  expect(answer.errors.at(-1)).toMatch(/^sound: /);
});

/** What the export asks of the machine's encoder. Real frames: integration/export-stream.test.ts. */
import type { VideoEncodingConfig } from "mediabunny";
import { expect, it, vi } from "vitest";
import { WebCodecsMp4Encoder } from "../../src/host/encoder.js";

const asked = vi.hoisted(() => [] as unknown[]);
vi.mock("mediabunny", async (original) => {
  const real = await original<typeof import("mediabunny")>();
  return {
    ...real,
    VideoSampleSource: class extends real.VideoSampleSource {
      constructor(config: VideoEncodingConfig) {
        super(config);
        asked.push(config);
      }
    },
  };
});

it("differs only in the graphics hardware when it encodes in software", async () => {
  const video = { width: 1080, height: 1920, fps: 30, total: 3 };
  for (const software of [undefined, false, true])
    await new WebCodecsMp4Encoder(async () => {}).start(
      video,
      software === undefined ? {} : { software },
    );
  const [plain, same, soft] = asked;
  expect(plain).toMatchObject({ codec: "avc" });
  expect(plain).not.toHaveProperty("hardwareAcceleration");
  expect(same).toEqual(plain);
  expect(soft).toEqual({ ...(plain as object), hardwareAcceleration: "prefer-software" });
});

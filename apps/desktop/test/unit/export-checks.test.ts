/** Room for an export and its words (#442). When they are asked: render-failures.test.ts. */
import { truncateSync, writeFileSync } from "node:fs";
import { rm, statfs } from "node:fs/promises";
import { dirname, join } from "node:path";
import { QUALITY_HIGH } from "mediabunny";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  checkSpace,
  checkWarnings,
  estimatedBytes,
  noEncoder,
} from "../../src/main/export-checks.js";
import { PARTIAL_TAG } from "../../src/main/export-partial.js";
import { freeBytes } from "../../src/main/free-space.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

vi.mock("node:fs/promises", async (original) => ({
  ...(await original<typeof import("node:fs/promises")>()),
  statfs: vi.fn(),
}));
const disk = (bavail: number, bsize = 1000, blocks = 1e9) =>
  vi.mocked(statfs).mockResolvedValue({ bavail, bsize, blocks } as never);

const video = { width: 1080, height: 1920, fps: 30, total: 1800 };
let out: string;
beforeEach(() => {
  out = join(realTempDir("kinetic-export-checks-"), "a.mp4");
});
afterEach(() => rm(dirname(out), { recursive: true, force: true }));

it("estimates as Mediabunny's own bitrate does", () => {
  const its = QUALITY_HIGH as unknown as {
    _toVideoBitrate(codec: string, width: number, height: number): number;
  };
  for (const [width, height, megabytes] of [
    [1080, 1920, 46],
    [1280, 720, 21],
    [3840, 2160, 171],
  ] as const) {
    const bytes = estimatedBytes({ ...video, width, height });
    expect(Math.round(bytes / 1e6)).toBe(megabytes);
    // it rounds up to a whole kilobit
    expect(Math.abs((bytes * 8) / 60 - its._toVideoBitrate("avc", width, height))).toBeLessThan(
      1001,
    );
  }
  expect(estimatedBytes({ ...video, total: 180 })).toBeCloseTo(estimatedBytes(video) / 10, -1);
});

it("refuses under the reserve, warns under the estimate, asking the target's own drive", async () => {
  disk(499_999);
  await expect(checkSpace(out, video)).rejects.toMatchObject({
    refusal: { code: "export.noSpace", field: "out_file" },
  });
  expect(statfs).toHaveBeenLastCalledWith(dirname(out));
  disk(500_000);
  const space = await checkSpace(out, video);
  expect(space).toEqual({ free: 500e6, estimate: estimatedBytes(video) });
  expect(space && checkWarnings({ space })).toEqual([
    expect.stringMatching(/500 MB free.*about 45 MB/),
  ]);
  disk(600_000);
  expect(await checkSpace(out, video)).toBeUndefined();
});

it("counts the leftover the export removes first, never the video it replaces", async () => {
  disk(499_000);
  writeFileSync(out, Buffer.alloc(3e6));
  await expect(checkSpace(out, video)).rejects.toThrow("499 MB");
  // a user's file of that name is not removed, so it is no room
  writeFileSync(`${out}.partial`, Buffer.alloc(3e6, 1));
  await expect(checkSpace(out, video)).rejects.toThrow("499 MB");
  // no process has that id
  writeFileSync(`${out}.partial`, `${"x".repeat(3e6)}\n${PARTIAL_TAG}4294967295\n`);
  expect(await checkSpace(out, video)).toMatchObject({ free: expect.any(Number) });
  truncateSync(`${out}.partial`, 0);
});

it("takes no answer, or one that makes no sense, for unknown", async () => {
  for (const [bavail, bsize, blocks] of [
    [0, 1000, 0],
    [0, 0, 1e9],
    [-1, 1000, 1e9],
    [Number.NaN, 1000, 1e9],
    [Number.POSITIVE_INFINITY, 1000, 1e9],
  ] as const) {
    disk(bavail, bsize, blocks);
    expect(await freeBytes("/x")).toBeUndefined();
    expect(await checkSpace(out, video)).toBeUndefined();
  }
  vi.mocked(statfs).mockRejectedValue(new Error("ENOSYS"));
  expect(await checkSpace(out, video)).toBeUndefined();
  disk(0);
  expect(await freeBytes("/x")).toBe(0);
});

it("says that an odd size is the project's, not the computer's", () => {
  expect(noEncoder({ ...video, width: 1081 }).refusal.message).toContain("1081 × 1920");
  const both = noEncoder({ ...video, width: 1081, height: 1921 }).refusal;
  expect(both.fix).toBe("Make the project's width and height even numbers. Then export again.");
  expect(noEncoder(video).refusal.message).toContain("1080 × 1920 px at 30 fps");
});

/** `look`: which frames it shows, and what it says beside the picture. Drawing is stubbed; the
    picture itself: test/integration/mcp-look.test.ts. */
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Bounds, ClipError } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_ANSWER } from "../../src/main/mcp/budgets.js";
import { settingsReader } from "../../src/main/mcp/powers.js";
import { type CallContext, runTool } from "../../src/main/mcp/run-tool.js";
import { look } from "../../src/main/mcp/tools/look.js";
import type { StripPicture } from "../../src/worker/protocol.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let project: string;
const PNG = new Uint8Array([1, 2, 3]);
const frameOf = (_: unknown, _frame: number, _signal?: AbortSignal) =>
  Promise.resolve({
    png: new Uint8Array(),
    problems: [] as Problem[],
    clipErrors: [] as ClipError[],
    bounds: {} as Record<string, Bounds | null>,
  });
const host = {
  inspect: vi.fn(),
  renderFrame: vi.fn(frameOf),
  checkFrames: vi.fn(),
  strip: vi.fn(async (_: unknown, _strip: StripPicture, _signal?: AbortSignal) => PNG),
  componentTable: () => null,
};
beforeEach(() => {
  project = realTempDir("kinetic-look-");
  cpSync(fileURLToPath(new URL("../fixtures/ok", import.meta.url)), project, { recursive: true });
  host.renderFrame.mockReset().mockImplementation(frameOf);
  host.strip.mockClear();
});
afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

interface Clip {
  id: string;
  [key: string]: unknown;
}
/** Gives the project `length` frames and these clips, each on a track of its own. */
function write(length: number, clips: Clip[], settings: object = {}) {
  const file = join(project, "project.json");
  const json = JSON.parse(readFileSync(file, "utf8"));
  json.schemaVersion = 3;
  Object.assign(json.settings, { durationFrames: length, ...settings });
  json.tracks = clips.map((c) => ({
    id: `t-${c.id}`,
    name: c.id,
    kind: "visual",
    clips: [{ component: "Badge", from: 0, duration: length, props: {}, ...c }],
  }));
  writeFileSync(file, JSON.stringify(json));
}

const call = (input: object = {}, signal = new AbortController().signal) =>
  runTool(look, input, {
    project: async () => project,
    isOutside: async () => false,
    // a picture shows no value as it is in project.json, so a look never counts as having seen one
    reads: () => {
      throw new Error("look opened the record of what was seen");
    },
    settings: settingsReader({ userDataDir: "/none", settings: [] }),
    agent: "agent:test",
    signal,
    renderer: async () => host,
    gate: () => Promise.reject(new Error("it only reads")),
    powers: () => ({}) as never,
    report: (e) => {
      throw e;
    },
  } satisfies CallContext);
type Answer = Awaited<ReturnType<typeof call>>;
const textOf = (a: Answer) => a.content.map((c) => ("text" in c ? c.text : "")).join("");
interface Told {
  frames: { at_frame: number; seconds: number }[];
  note: string;
  next_from_frame?: number;
  not_drawn_frames?: number[];
  frozen_clips?: object[];
  clip_errors: object[];
  outside_safe_zone?: object[];
  clips: object[];
  left_out?: number;
}
async function told(input?: object): Promise<Told> {
  const answer = await call(input);
  expect(answer.isError, textOf(answer)).toBeUndefined();
  const answered = JSON.parse(textOf(answer)) as Told;
  // what it names is what was drawn and what is in the picture, in that order
  const frames = answered.frames.map((f) => f.at_frame);
  expect(host.renderFrame.mock.calls.map((c) => c[1])).toEqual(frames);
  const cells = host.strip.mock.calls.at(-1)?.[1].cells ?? [];
  expect(cells.map((c) => Number(/^Frame (\d+) /.exec(c.label)?.[1]))).toEqual(frames);
  host.renderFrame.mockClear();
  return answered;
}
const framesOf = async (input?: object) => (await told(input)).frames.map((f) => f.at_frame);
async function refused(input: object) {
  const answer = await call(input);
  expect(answer.isError).toBe(true);
  expect(answer.content.every((c) => c.type === "text")).toBe(true);
  expect(host.strip).not.toHaveBeenCalled();
  return textOf(answer);
}

it("gives the picture, then the text, and no structured data", async () => {
  const answer = await call({ frames: [3] });
  expect(answer.content).toEqual([
    { type: "image", data: Buffer.from(PNG).toString("base64"), mimeType: "image/png" },
    { type: "text", text: expect.stringContaining('"at_frame":3') },
  ]);
  expect(answer).not.toHaveProperty("structuredContent");
});

describe("which frames", () => {
  it("spreads up to 16 over the whole video, its first and last among them", async () => {
    write(100, [{ id: "c1" }]);
    const all = await framesOf();
    expect(all).toHaveLength(16);
    expect([all[0], all[15]]).toEqual([0, 99]);
    expect(new Set(all).size).toBe(16);
    write(5, [{ id: "c1" }]);
    expect(await framesOf()).toEqual([0, 1, 2, 3, 4]);
    write(1, [{ id: "c1" }]);
    expect(await framesOf()).toEqual([0]);
  });

  it("gives each frame of a range, and where to go on", async () => {
    write(100, [{ id: "c1" }]);
    const first = await told({ from_frame: 10, to_frame: 40, every_frames: 1 });
    expect(first.frames.map((f) => f.at_frame)).toEqual(
      Array.from({ length: 16 }, (_, i) => 10 + i),
    );
    expect(first.next_from_frame).toBe(26);
    expect(first.note).toContain("`from_frame` 26");
    const second = await told({ from_frame: 26, to_frame: 40, every_frames: 1 });
    expect(second.frames).toHaveLength(15);
    expect(second.next_from_frame).toBeUndefined();
    expect(await framesOf({ from_frame: 10, to_frame: 20, every_frames: 4 })).toEqual([10, 14, 18]);
    const full = await told({ from_frame: 10, to_frame: 25, every_frames: 1 });
    expect(full.frames).toHaveLength(16);
    expect(full.next_from_frame).toBeUndefined();
  });

  it("gives the listed ones, each once, with their times", async () => {
    write(400, [{ id: "c1" }]);
    expect((await told({ frames: [324, 9, 324] })).frames).toEqual([
      { at_frame: 324, seconds: 10.8 },
      { at_frame: 9, seconds: 0.3 },
    ]);
    expect(host.strip.mock.calls[0]?.[1].cells[0]?.label).toBe("Frame 324  0:10.8");
  });

  it('gives the frame before, at and after each cut and key for "changes"', async () => {
    write(60, [
      { id: "a", duration: 20 },
      { id: "b", from: 20, duration: 40 },
    ]);
    expect(await framesOf({ at: "changes" })).toEqual([19, 20, 21]);
    write(60, [{ id: "a", transform: { x: { keyframes: [{ id: "k", frame: 59, value: 1 }] } } }]);
    // there is none after the last
    expect(await framesOf({ at: "changes", from_frame: 30 })).toEqual([58, 59]);
  });

  it("never splits a change between two pictures", async () => {
    write(
      100,
      Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, from: 10 * (i + 1), duration: 100 })),
    );
    const first = await told({ at: "changes" });
    expect(first.frames).toHaveLength(15);
    expect(first.next_from_frame).toBe(60);
    expect(await framesOf({ at: "changes", from_frame: 60 })).toEqual([
      59, 60, 61, 69, 70, 71, 79, 80, 81,
    ]);
    // 11 and 12 share two frames: 4 + 4 × 3 fit exactly
    const starts = [11, 12, 20, 30, 40, 50];
    write(
      100,
      starts.map((from) => ({ id: `c${from}`, from, duration: 100 })),
    );
    const full = await told({ at: "changes" });
    expect(full.frames).toHaveLength(16);
    expect(full.next_from_frame).toBeUndefined();
  });

  it("refuses what names no frames, and draws nothing", async () => {
    for (const [code, input] of [
      ["look.oneWay", { frames: [1], to_frame: 5 }],
      ["look.oneWay", { at: "changes", every_frames: 2 }],
      ["look.badFrame", { frames: [1, 30] }],
      ["look.badRange", { from_frame: 9, to_frame: 3 }],
      ["look.badRange", { from_frame: 30 }],
      ["look.noChanges", { at: "changes" }],
      ["look.badCrop", { crop: { x: 1000, y: 0, width: 81, height: 10 } }],
      ["look.badCrop", { crop: { x: 0, y: 1900, width: 10, height: 21 } }],
      ["arguments.badValue", { frames: Array.from({ length: 17 }, (_, i) => i) }],
    ] as const)
      expect(await refused(input), JSON.stringify(input)).toContain(`Refused (${code})`);
    // the range is check's, its advice isn't
    expect(await refused({ from_frame: 30 })).toMatch(/Fix: .*the whole video/);
    expect(host.renderFrame).not.toHaveBeenCalled();
  });
});

it("says which text is too small to read, and nothing where the frame is as large as it is", async () => {
  // 7 pixels in the picture, at 17.6%
  write(100, [{ id: "c1" }]);
  expect((await told()).note).toMatch(
    /font size under about 40 in the video.*fewer frames, or crop/,
  );
  // one 1080 × 1920 frame, 73.1%: 9.6
  expect((await told({ frames: [0] })).note).toContain("font size under about 10 ");
  const crop = { x: 0, y: 0, width: 300, height: 300 };
  expect((await told({ frames: [0], crop })).note).not.toContain("too small");
});

it("says how large the frames are shown", async () => {
  write(100, [{ id: "c1" }]);
  const said = async (input?: object) => /shown at (.*?)\./.exec((await told(input)).note)?.[1];
  // 190 × 337 pixels of 1080 × 1920
  expect(await said()).toBe("18% of full size");
  expect(await said({ frames: [0] })).toBe("73% of full size");
  const crop = { x: 0, y: 0, width: 300, height: 300 };
  expect(await said({ frames: [0], crop })).toBe("100% of full size");
});

it("shows the same part of each frame with a crop, and says so", async () => {
  const crop = { x: 400, y: 200, width: 640, height: 640 };
  expect((await told({ frames: [0, 1], crop })).note).toContain("cropped");
  expect(host.strip.mock.calls[0]?.[1].crop).toEqual(crop);
  await told({ frames: [0] });
  expect(host.strip.mock.calls[1]?.[1].crop).toEqual({ x: 0, y: 0, width: 1080, height: 1920 });
});

describe("what fails", () => {
  const failure = {
    clipId: "c1",
    component: "Badge",
    kind: "draw-threw",
    message: "no size",
  } as const;

  it("names a clip that fails on one frame only, beside the picture", async () => {
    write(30, [{ id: "c1", name: "Badge A" }]);
    host.renderFrame.mockImplementation(async (p, frame) => ({
      ...(await frameOf(p, frame)),
      clipErrors: frame === 7 ? [{ ...failure, frame }] : [],
    }));
    const answer = await told({ from_frame: 5, to_frame: 9, every_frames: 1 });
    expect(answer.clip_errors).toEqual([
      {
        severity: "error",
        code: "draw-threw",
        message: "no size",
        clip: { id: "c1", name: "Badge A" },
        at_frame: 7,
        failed_frames: 1,
        fix: expect.any(String),
      },
    ]);
    expect(answer.note).toContain("clip_errors");
  });

  it("gives the error and no picture when the project can't be drawn", async () => {
    const problems = [
      { severity: "error", code: "asset-missing", message: "No picture.", path: [] },
      { severity: "error", code: "component-build", message: "No such thing.", path: [] },
    ];
    host.renderFrame.mockRejectedValueOnce(
      Object.assign(new Error("x"), { name: "RenderBlockedError", problems }),
    );
    expect(await refused({})).toMatch(/look\.cantDraw.*No such thing\./);
    write(30, [{ id: "c1", duration: "long" }]);
    expect(await refused({})).toMatch(/look\.cantDraw.*tracks\.0\.clips\.0\.duration/);
    writeFileSync(join(project, "project.json"), "{");
    expect(await refused({})).toContain("look.cantDraw");
  });

  it("gives the error and no picture when a later frame can't be drawn", async () => {
    const gone = new Error("the window is gone");
    host.renderFrame.mockImplementationOnce(frameOf).mockRejectedValueOnce(gone);
    await expect(call({})).rejects.toThrow("the window is gone");
  });

  describe("in time", () => {
    /** A frame the host stopped when the time was over, after these clips froze in it. The clock
        itself: test/integration/mcp-look.test.ts. */
    const freezing =
      (...stopped: string[]): typeof frameOf =>
      async () => {
        throw Object.assign(new DOMException("stopped", "AbortError"), { stopped });
      };
    beforeEach(() => write(30, [{ id: "c1", name: "Badge A" }]));

    it("ends inside a frame, and names the missing frames and the clips that froze", async () => {
      host.renderFrame.mockImplementationOnce(frameOf).mockImplementationOnce(freezing("c1"));
      const answer = JSON.parse(textOf(await call({ frames: [1, 2, 3, 4] }))) as Told;
      expect(answer.frames.map((f) => f.at_frame)).toEqual([1]);
      expect(host.strip.mock.calls[0]?.[1].cells).toHaveLength(1);
      expect(host.renderFrame).toHaveBeenCalledTimes(2);
      expect(answer.not_drawn_frames).toEqual([2, 3, 4]);
      expect(answer.frozen_clips).toEqual([{ id: "c1", name: "Badge A" }]);
      expect(answer.note).toMatch(/2, 3, 4.*"Badge A" \(c1\)/);
      expect(answer.note).not.toContain("Every clip could be drawn");
    });

    it("gives no picture when the first frame isn't ready, and says why", async () => {
      host.renderFrame.mockImplementationOnce(freezing("c1"));
      expect(await refused({})).toMatch(/look\.stalled.*"Badge A" \(c1\)/);
      host.renderFrame.mockImplementationOnce(freezing());
      expect(await refused({})).toMatch(/look\.stalled.*[Ll]oading the components/);
    });
  });

  it("stops when the call is stopped", async () => {
    const stop = new AbortController();
    host.renderFrame.mockImplementationOnce((p, frame) => {
      stop.abort();
      return frameOf(p, frame);
    });
    expect(textOf(await call({}, stop.signal))).toContain("call.stopped");
    expect(host.renderFrame).toHaveBeenCalledOnce();
    expect(host.strip).not.toHaveBeenCalled();

    const late = new AbortController();
    const aborted: (boolean | undefined)[] = [];
    host.strip.mockImplementationOnce(async (_p, _strip, signal) => {
      late.abort();
      aborted.push(signal?.aborted);
      return PNG;
    });
    await call({}, late.signal);
    expect(aborted).toEqual([true]);
  });

  it("tells of the project's errors and warnings, the first error first, and not of muted ones", async () => {
    const said = (severity: Problem["severity"], message: string, more = {}) =>
      ({ severity, code: "component-build", message, path: [], ...more }) as Problem;
    const give = (problems: Problem[]) =>
      host.renderFrame.mockImplementation(async (p, f) => ({ ...(await frameOf(p, f)), problems }));
    give([
      said("warning", "Odd."),
      said("error", "Failed to load: at load"),
      said("suggestion", "Try."),
    ]);
    expect((await told({ frames: [0] })).note).toContain(
      "The project has 2 errors or warnings, first: Failed to load: at load. Use `check` for all.",
    );
    give([said("suggestion", "Try."), said("warning", "Odd.", { muted: { reason: "fine" } })]);
    expect((await told({ frames: [0] })).note).not.toContain("The project has");
  });
});

describe("where the clips are", () => {
  const box = { x: 400, y: 1800, width: 200, height: 100 };
  beforeEach(() => {
    write(30, [{ id: "low", name: "Subtitle" }, { id: "quiet" }]);
    host.renderFrame.mockImplementation(async (p, frame) => ({
      ...(await frameOf(p, frame)),
      bounds: { low: frame === 2 ? { ...box, y: 900 } : box },
    }));
  });

  it("gives each clip's box and the frames it is there", async () => {
    expect((await told({ frames: [1, 2, 3] })).clips).toEqual([
      {
        clip: { id: "low", name: "Subtitle" },
        boxes: [
          { at_frames: [1, 3], ...box },
          { at_frames: [2], ...box, y: 900 },
        ],
      },
      { clip: { id: "quiet", name: "quiet" }, boxes: [] },
    ]);
  });

  it("notes a clip outside the safe zone, never as a fault", async () => {
    const answer = await told({ frames: [1, 2], safe_zone: "reels" });
    expect(answer.outside_safe_zone).toEqual([
      { clip: { id: "low", name: "Subtitle" }, at_frames: [1], covered_by: expect.any(Array) },
    ]);
    expect(answer.clip_errors).toEqual([]);
    expect(await told({ frames: [1] })).not.toHaveProperty("outside_safe_zone");
  });

  it("refuses a safe zone on a video it isn't made for", async () => {
    write(30, [{ id: "low" }], { width: 1920, height: 1080 });
    expect(await refused({ safe_zone: "reels" })).toContain("look.zoneNotForSize");
  });

  it("fits the budget with many clips that move, and says how many it left out", async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `clip-${i}`);
    write(
      30,
      ids.map((id) => ({ id, name: `A long name for ${id}` })),
    );
    host.renderFrame.mockImplementation(async (p, frame) => ({
      ...(await frameOf(p, frame)),
      bounds: Object.fromEntries(ids.map((id) => [id, { ...box, x: frame }])),
    }));
    const answer = await told();
    expect(JSON.stringify(answer).length).toBeLessThanOrEqual(MAX_ANSWER.concise);
    expect(answer.left_out).toBe(120 - answer.clips.length);
  });
});

it("says when the components' code changed", async () => {
  const codeOf = async () =>
    (JSON.parse(textOf(await call({ frames: [0] }))) as { component_code: string }).component_code;
  const before = await codeOf();
  expect(before).toMatch(/^[0-9a-f]{8}$/);
  expect(await codeOf()).toBe(before);
  const file = join(project, "components", "Badge.ts");
  writeFileSync(file, readFileSync(file, "utf8").replace("0.5 + 0.5", "0.4 + 0.6"));
  expect(await codeOf()).not.toBe(before);
});

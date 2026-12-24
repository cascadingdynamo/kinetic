/** `look`: which frames it shows, and what it says beside the picture. Drawing is stubbed; the
    picture itself: test/integration/mcp-look.test.ts. */

import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Bounds, type ClipError, joined, type Sentence, say } from "@kinetic/engine";
import { isRefusal, type Problem } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Box } from "../../src/main/frame-strip.js";
import { MAX_ANSWER } from "../../src/main/mcp/budgets.js";
import { settingsReader } from "../../src/main/mcp/powers.js";
import { type CallContext, runTool } from "../../src/main/mcp/run-tool.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import { look } from "../../src/main/mcp/tools/look.js";
import type { LoadedProject } from "../../src/main/project-folder.js";
import { revisionOf } from "../../src/main/revision-of.js";
import type { StripPicture } from "../../src/worker/protocol.js";
import { sharedTempDir } from "../helpers/shared-temp-dir.js";
import { McpAgent } from "./helpers/mcp-agent.js";

const freshDir = sharedTempDir("kinetic-look-");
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
const renderer = vi.fn(async () => host);
beforeEach(() => {
  project = freshDir();
  seen = new SeenProjects();
  draft = null;
  cpSync(fileURLToPath(new URL("../fixtures/ok", import.meta.url)), project, { recursive: true });
  host.renderFrame.mockReset().mockImplementation(frameOf);
  host.strip.mockClear();
  renderer.mockClear();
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

let seen: SeenProjects;
/** The draft of the request a look names. */
let draft: Buffer | null = null;
/** The id of a find that shows the whole project as it is now. */
async function readId(of = seen): Promise<string> {
  const bytes = readFileSync(join(project, "project.json"));
  const read = await of.of(project).snapshot(undefined, async () => ({ bytes }));
  if (isRefusal(read) || !read.chain) throw new Error("no project");
  return (await of.of(project).found(read.chain, bytes, [[]]))[0] as string;
}

const call = (input: object = {}, signal = new AbortController().signal) =>
  runTool(look, input, {
    project: async () => project,
    isOutside: async () => false,
    // a picture shows no value as it is in project.json, so a look never counts as having seen one
    reads: (dir) => {
      if (!("before" in input)) throw new Error("look opened the record of what was seen");
      return seen.of(dir);
    },
    view: async () => ({
      draft: draft && {
        key: { agent: "test", id: "r1" },
        revision: "v1",
        bytes: draft,
        projectChanged: false,
      },
    }),
    settings: settingsReader({ userDataDir: "/none", settings: [] }),
    agent: "agent:test",
    signal,
    renderer,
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
    message: say`no size`,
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
        message: say`no size`,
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
      { severity: "error", code: "asset-missing", message: say`No picture.`, path: [] },
      { severity: "error", code: "component-build", message: say`No such thing.`, path: [] },
    ];
    host.renderFrame.mockRejectedValueOnce(
      Object.assign(new Error("x"), { name: "RenderBlockedError", problems }),
    );
    expect(await refused({})).toMatch(/look\.cantDraw[\s\S]*\n- "No such thing\./);
    write(30, [{ id: "c1", duration: "long" }]);
    expect(await refused({})).toMatch(/look\.cantDraw[\s\S]*\n- "tracks\.0\.clips\.0\.duration/);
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
      expect(answer.note).toMatch(/2, 3, 4.*"Badge A" \("c1"\)/);
      expect(answer.note).not.toContain("Every clip could be drawn");
    });

    it("gives no picture when the first frame isn't ready, and says why", async () => {
      host.renderFrame.mockImplementationOnce(freezing("c1"));
      expect(await refused({})).toMatch(/look\.stalled.*"Badge A" \("c1"\)/);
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
    const said = (severity: Problem["severity"], message: Sentence, more = {}) =>
      ({ severity, code: "component-build", message, path: [], ...more }) as Problem;
    const give = (problems: Problem[]) =>
      host.renderFrame.mockImplementation(async (p, f) => ({ ...(await frameOf(p, f)), problems }));
    give([
      said("warning", say`Odd.`),
      said("error", say`Failed to load: at load`),
      said("suggestion", say`Try.`),
    ]);
    expect((await told({ frames: [0] })).note).toContain(
      'The project has 2 errors or warnings, first: "Failed to load: at load". Use `check` for all.',
    );
    give([
      said("suggestion", say`Try.`),
      said("warning", say`Odd.`, { muted: { reason: "fine" } }),
    ]);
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

/** What each frame was drawn from: its number, and the project given. */
const drawnFrom = () =>
  host.renderFrame.mock.calls.map(([p, frame]) => {
    const { json, componentCode, componentFiles } = p as LoadedProject;
    return { frame, json: json as ProjectJson, componentCode, componentFiles };
  });
interface ProjectJson {
  tracks: { clips: { id: string; enabled?: boolean; transform?: object }[] }[];
}
const onDisk = () => readFileSync(join(project, "project.json"));
const labels = () => host.strip.mock.calls.at(-1)?.[1].cells.map((c) => c.label);
interface Compared extends Told {
  before: { clip_errors: object[]; clips: object[]; outside_safe_zone?: object[] };
}
async function answered(input: object): Promise<Compared> {
  const answer = await call(input);
  expect(answer.isError, textOf(answer)).toBeUndefined();
  return JSON.parse(textOf(answer)) as Compared;
}

describe("before and after", () => {
  const at = (x: number) => ({ id: "c1", name: "Badge A", transform: { x } });

  it("draws the project as that read id saw it beside the one now, and says what isn't as it was", async () => {
    write(30, [at(1)]);
    const before = await readId();
    write(30, [at(2)]);
    // an edit keeps the one before it too: it is the find's that counts
    await readId();
    const badge = join(project, "components", "Badge.ts");
    writeFileSync(badge, readFileSync(badge, "utf8").replace("0.5 + 0.5", "0.4 + 0.6"));
    const answer = await answered({ before, frames: [3, 7] });

    const drawn = drawnFrom();
    const x = (d: (typeof drawn)[number]) => d.json.tracks[0]?.clips[0]?.transform;
    expect(drawn.map((d) => [d.frame, x(d)])).toEqual([
      [3, { x: 1 }],
      [7, { x: 1 }],
      [3, { x: 2 }],
      [7, { x: 2 }],
    ]);
    // Both sides draw with today's bundle and the files the host accepts from that build.
    expect(new Set(drawn.map((d) => d.componentCode)).size).toBe(1);
    expect(drawn[0]?.componentCode).toContain("0.4 + 0.6");
    for (const d of drawn) expect(d.componentFiles).toEqual(["components/Badge.ts"]);
    expect(labels()).toEqual([
      "Before 3  0:00.1",
      "After 3  0:00.1",
      "Before 7  0:00.2",
      "After 7  0:00.2",
    ]);
    expect(answer.frames.map((f) => f.at_frame)).toEqual([3, 7]);
    expect(answer.note).toContain("Component code and assets are today's on both sides");
    expect(answer.note).toContain("by anyone");
  });

  it("builds the components once, so a save in between can't make the sides differ", async () => {
    write(30, [at(1)]);
    const before = await readId();
    const badge = join(project, "components", "Badge.ts");
    const code = readFileSync(badge, "utf8");
    host.renderFrame.mockImplementation((p, frame) => {
      writeFileSync(badge, code.replace("0.5 + 0.5", `0.5 + 0.${frame}`));
      return frameOf(p, frame);
    });
    await answered({ before, frames: [3, 7] });
    expect(new Set(drawnFrom().map((d) => d.componentCode)).size).toBe(1);
  });

  it("gives what failed and where the clips are for each side", async () => {
    write(30, [at(1)]);
    const before = await readId();
    write(30, [at(2)]);
    const box = { x: 1, y: 2, width: 3, height: 4 };
    host.renderFrame.mockImplementation(async (p, frame) => {
      const old = JSON.stringify((p as LoadedProject).json).includes('"x":1');
      const error = {
        clipId: "c1",
        component: "Badge",
        kind: "draw-threw",
        message: say`no`,
        frame,
      };
      return {
        ...(await frameOf(p, frame)),
        clipErrors: old ? [error as ClipError] : [],
        bounds: old ? {} : { c1: box },
      };
    });
    const answer = await answered({ before, frames: [3] });
    expect(answer.clip_errors).toEqual([]);
    expect(answer.before.clip_errors).toMatchObject([{ code: "draw-threw", at_frame: 3 }]);
    expect(answer.clips).toMatchObject([{ boxes: [{ at_frames: [3] }] }]);
    expect(answer.before.clips).toMatchObject([{ boxes: [] }]);
    expect(answer.note).not.toContain("Every clip could be drawn");
  });

  it("points to what failed on the side that has it", async () => {
    write(30, [at(1)]);
    const before = await readId();
    write(30, [at(2)]);
    const failing = (sides: string[]) =>
      host.renderFrame.mockImplementation(async (p, frame) => {
        const json = JSON.stringify((p as LoadedProject).json);
        const error = {
          clipId: "c1",
          component: "Badge",
          kind: "draw-threw",
          message: say`no`,
          frame,
        };
        const fails = sides.some((x) => json.includes(`"x":${x}`));
        return { ...(await frameOf(p, frame)), clipErrors: fails ? [error as ClipError] : [] };
      });
    failing(["1"]);
    expect((await answered({ before, frames: [3] })).note).toContain("see `before.clip_errors`.");
    failing(["2"]);
    expect((await answered({ before, frames: [3] })).note).toContain("see `clip_errors`.");
    failing(["1", "2"]);
    expect((await answered({ before, frames: [3] })).note).toContain(
      "see `clip_errors` and `before.clip_errors`.",
    );
  });

  it("says what is wrong with Before alone: its picture may not be what the video showed", async () => {
    write(30, [at(1)]);
    const before = await readId();
    write(30, [at(2)]);
    const wrong = (message: Sentence): Problem => ({
      severity: "warning",
      code: "schema",
      path: ["tracks"],
      message,
    });
    const both = wrong(say`on both sides`);
    const problemsOf = (old: Problem[]) =>
      host.renderFrame.mockImplementation(async (p, frame) => ({
        ...(await frameOf(p, frame)),
        problems: JSON.stringify((p as LoadedProject).json).includes('"x":1') ? old : [both],
      }));
    problemsOf([both, wrong(say`size must be at most 100`)]);
    const { note } = await answered({ before, frames: [3] });
    expect(note).toMatch(
      /Before has an error or warning that After doesn't have.*size must be at most 100/,
    );
    expect(note).toMatch(/The project has an error or warning, first: "on both sides/);
    problemsOf([both]);
    expect((await answered({ before, frames: [3] })).note).not.toContain("Before has");
    // what changed in the code can show on both sides, so nothing says that it doesn't
    expect(note).not.toContain("doesn't show");
  });

  it("tells a clip's problems apart by the clip, wherever it is on its track", async () => {
    const wrong = (clipId: string, clip: number): Problem => ({
      severity: "warning",
      code: "invalid-prop",
      path: ["tracks", 0, "clips", clip, "props", "size"],
      message: say`size must be at most 100`,
      clipId,
    });
    write(30, [at(1)]);
    const before = await readId();
    write(30, [at(2)]);
    const noteFor = async (old: Problem[], now: Problem[]) => {
      host.renderFrame.mockImplementation(async (p, frame) => ({
        ...(await frameOf(p, frame)),
        problems: JSON.stringify((p as LoadedProject).json).includes('"x":1') ? old : now,
      }));
      return (await answered({ before, frames: [3] })).note;
    };
    // another clip has the same fault at that place now
    expect(await noteFor([wrong("a", 0)], [wrong("b", 0)])).toContain("Before has an error");
    // the same clip, with one added in front of it
    expect(await noteFor([wrong("a", 0)], [wrong("a", 1)])).not.toContain("Before has");
  });

  describe("tells a problem apart by the id of what has it, not by its number", () => {
    /** What is said when the project was `old` and is `now`, with the one fault at `path` in each. */
    const noteFor = async (
      old: { doc: object; path: Problem["path"] },
      now: { doc: object; path: Problem["path"] },
      clipId?: string,
    ) => {
      const file = join(project, "project.json");
      const save = (doc: object, name: string) => {
        write(30, [{ ...at(1), name }]);
        const json = JSON.parse(readFileSync(file, "utf8"));
        const { clip, ...rest } = doc as { clip?: object };
        Object.assign(json, rest);
        Object.assign(json.tracks[0].clips[0], clip);
        writeFileSync(file, JSON.stringify(json));
      };
      save(old.doc, "Then");
      const before = await readId();
      save(now.doc, "Now");
      host.renderFrame.mockImplementation(async (p, frame) => {
        const { path } = JSON.stringify((p as LoadedProject).json).includes('"Then"') ? old : now;
        const problem = {
          severity: "warning",
          code: "invalid-prop",
          message: say`the fault`,
        } as const;
        return {
          ...(await frameOf(p, frame)),
          problems: [{ ...problem, path, ...(clipId ? { clipId } : {}) }],
        };
      });
      return (await answered({ before, frames: [3] })).note;
    };
    const modifiers = (...ids: string[]) => ({
      clip: { modifiers: ids.map((id) => ({ id, type: "Blur", props: {} })) },
    });
    const blur = (n: number) => ["tracks", 0, "clips", 0, "modifiers", n, "props", "radius"];
    const keys = (...ids: string[]) => ({
      clip: {
        props: { size: { keyframes: ids.map((id, i) => ({ id, frame: i, value: 9 })) } },
      },
    });
    const key = (n: number) => ["tracks", 0, "clips", 0, "props", "size", "keyframes", n, "value"];
    const assets = (...ids: string[]) => ({
      assets: ids.map((id) => ({ id, type: "image", path: `${id}.png` })),
    });
    const asset = (n: number) => ["assets", n, "path"];

    it.each([
      ["modifier", modifiers, blur, "c1"],
      ["key", keys, key, "c1"],
      ["asset", assets, asset, undefined],
    ] as const)("a %s", async (_, having, pathOf, clipId) => {
      const old = { doc: having("a"), path: pathOf(0) };
      // another one in front of it
      const moved = { doc: having("new", "a"), path: pathOf(1) };
      expect(await noteFor(old, moved, clipId)).not.toContain("Before has");
      // another one with the same fault in its place
      const replaced = { doc: having("b"), path: pathOf(0) };
      expect(await noteFor(old, replaced, clipId)).toContain("Before has an error");
    });

    it("by its number where there is no id", async () => {
      const [old, other] = [0, 1].map((n) => ({ doc: {}, path: ["nowhere", n] }));
      if (!old || !other) throw new Error("no paths");
      expect(await noteFor(old, old)).not.toContain("Before has");
      expect(await noteFor(old, other)).toContain("Before has an error");
    });
  });

  it("names a component that doesn't build", async () => {
    write(30, [at(1)]);
    const before = await readId();
    writeFileSync(join(project, "components", "Badge.ts"), "export default {");
    host.renderFrame.mockImplementation(async (p) => {
      const { problems } = p as LoadedProject;
      throw Object.assign(new Error("blocked"), { name: "RenderBlockedError", problems });
    });
    const alone = await refused({ frames: [3] });
    expect(alone).toMatch(/look\.cantDraw[\s\S]*\n- "\\"Expected identifier/);
    expect(await refused({ before, frames: [3] })).toBe(alone);
  });

  it("says which side has a frame that only one has", async () => {
    write(60, [{ id: "c1" }]);
    const before = await readId();
    write(90, [{ id: "c1" }]);
    for (const asked of [{ frames: [3, 70] }, { from_frame: 70 }, { to_frame: 89 }]) {
      const text = await refused({ before, ...asked });
      expect(text, JSON.stringify(asked)).toMatch(/Only After has frame (70|89).*0 to 59/);
      expect(text).toContain("without `before`");
    }
    const after = await readId();
    write(60, [{ id: "c1" }]);
    expect(await refused({ before: after, frames: [70] })).toContain("Only Before has frame 70");
    expect(await refused({ before: after, frames: [95] })).toContain("There is no frame 95");
    // the one that neither has, not one that only Before has
    expect(await refused({ before: after, frames: [70, 95] })).toContain("There is no frame 95");
  });

  it("says that two sides take twice the time when it runs out before After", async () => {
    write(30, [at(1)]);
    const before = await readId();
    const stopping = (...stopped: string[]) => {
      const error = Object.assign(new DOMException("stopped", "AbortError"), { stopped });
      host.renderFrame.mockImplementationOnce(() => Promise.reject(error));
    };
    const one = () => host.renderFrame.mockImplementationOnce(frameOf);
    one();
    stopping();
    const many = await refused({ before, frames: [3, 7] });
    expect(many).toContain("look.stalled");
    expect(many).toMatch(/Give fewer frames/);
    expect(many).not.toContain("frame 3 wasn't ready");
    one();
    stopping();
    const single = await refused({ before, frames: [3] });
    expect(single).not.toContain("fewer frames");
    expect(single).toContain("without `before`");
    // a clip that froze is what to correct
    one();
    stopping("c1");
    expect(await refused({ before, frames: [3, 7] })).toContain('"Badge A" ("c1")');
  });

  it("flags changed files even with identical project.json and never advances the read (#417)", async () => {
    write(30, [at(1)]);
    const agent = new McpAgent(project);
    seen = agent.seen;
    const asset = join(project, "private.png");
    writeFileSync(asset, "first");
    agent.save((d) => {
      d.assets = [{ id: "art", type: "image", path: "private.png" }];
    });
    const before = await agent.find();
    const badge = join(project, "components", "Badge.ts");
    writeFileSync(badge, readFileSync(badge, "utf8").replace("0.5 + 0.5", "0.4 + 0.6"));
    writeFileSync(asset, "other size");
    for (const frame of [1, 2]) {
      const { note } = await answered({ before, frames: [frame] });
      expect(note).toContain("project.json is the same");
      expect(note).toMatch(/Component code changed.*[Aa]sset.*changed/);
      expect(note).not.toMatch(/private\.png|[0-9a-f]{64}/);
    }
    const fresh = await agent.find({ read_id: before });
    expect((await answered({ before: fresh, frames: [1] })).note).not.toContain(
      "Component code changed",
    );
    rmSync(asset);
    expect((await answered({ before: fresh, frames: [1] })).note).toContain(
      "compare all asset files",
    );
  });

  it("says so when nothing changed: two equal pictures are no proof of an edit", async () => {
    write(30, [at(1)]);
    const before = await readId();
    expect((await answered({ before, frames: [3] })).note).toContain("project.json is the same");
  });

  it("shows at most 8 frames, and only ones that both have", async () => {
    write(90, [{ id: "c1" }]);
    const before = await readId();
    write(60, [{ id: "c1" }]);
    const answer = await answered({ before });
    expect(answer.frames).toHaveLength(8);
    expect(answer.frames.at(-1)?.at_frame).toBe(59);
    expect(answer.note).toMatch(/90 frames.*60 now/);
    host.strip.mockClear();
    expect(await refused({ before, frames: [70] })).toContain("look.badFrame");
    const nine = Array.from({ length: 9 }, (_, i) => i);
    expect(await refused({ before, frames: nine })).toContain("look.tooMany");
  });

  it('shows the cuts and keys of both for "changes"', async () => {
    write(60, [{ id: "a", duration: 20 }]);
    const before = await readId();
    write(60, [{ id: "a", duration: 40 }]);
    const answer = await answered({ before, at: "changes" });
    expect(answer.frames.map((f) => f.at_frame)).toEqual([19, 20, 21, 39, 40, 41]);
  });

  it("leaves out a frame that only one side was drawn for", async () => {
    write(30, [at(1)]);
    const before = await readId();
    const stop = async () => {
      throw Object.assign(new DOMException("stopped", "AbortError"), { stopped: [] });
    };
    const ok = () => host.renderFrame.mockImplementationOnce(frameOf);
    ok();
    ok();
    ok();
    host.renderFrame.mockImplementationOnce(stop);
    const answer = await answered({ before, frames: [3, 7] });
    expect(answer.frames.map((f) => f.at_frame)).toEqual([3]);
    expect(answer.not_drawn_frames).toEqual([7]);
    expect(labels()).toEqual(["Before 3  0:00.1", "After 3  0:00.1"]);
    // none has both: no picture
    host.strip.mockClear();
    ok();
    host.renderFrame.mockImplementationOnce(stop);
    expect(await refused({ before, frames: [3, 7] })).toContain("look.stalled");
  });

  it("refuses two that aren't alike: another size or speed", async () => {
    write(30, [at(1)]);
    const before = await readId();
    for (const settings of [{ width: 1920 }, { fps: 60 }]) {
      write(30, [at(1)], { width: 1080, fps: 30, ...settings });
      expect(await refused({ before })).toContain("look.notAlike");
    }
    expect(host.renderFrame).not.toHaveBeenCalled();
  });

  it("refuses an id whose project is gone, changed or unknown, and draws nothing", async () => {
    write(30, [at(1)]);
    const before = await readId();
    const rev = revisionOf(onDisk());
    const kept = join(project, ".kinetic", "revisions", `${rev}.json`);
    write(30, [at(2)]);
    // of another server: it may have seen a later one than the id names
    const older = await readId(new SeenProjects());
    for (const id of [older, `rd_${rev}_${"a".repeat(16)}`, "nonsense", ""])
      expect(await refused({ before: id }), id).toContain("look.beforeGone");
    writeFileSync(kept, onDisk());
    expect(await refused({ before })).toContain("look.beforeGone");
    rmSync(kept);
    expect(await refused({ before })).toContain("look.beforeGone");
    expect(host.renderFrame).not.toHaveBeenCalled();
  });
});

describe("following a clip", () => {
  const moving = (bounds: (frame: number) => Bounds | null) =>
    host.renderFrame.mockImplementation(async (p, frame) => ({
      ...(await frameOf(p, frame)),
      bounds: { c1: bounds(frame) },
    }));

  it("keeps it in each cell, all of one size, with the whole frame in the corner", async () => {
    write(30, [{ id: "c1", name: "Badge A" }, { id: "c2" }]);
    moving((frame) => ({ x: frame * 30, y: 900, width: 200, height: 100 }));
    const answer = await answered({ follow_clip: "c1", frames: [0, 10, 25] });
    const cells = host.strip.mock.calls[0]?.[1].cells ?? [];
    expect(cells).toHaveLength(3);
    for (const [i, cell] of cells.entries()) {
      const [crop, x] = [cell.crop as Box, (answer.frames[i]?.at_frame ?? 0) * 30];
      expect(crop.x <= x && crop.x + crop.width >= x + 200, `${i}`).toBe(true);
      expect(crop.y <= 900 && crop.y + crop.height >= 1000, `${i}`).toBe(true);
      expect([crop.width, crop.height]).toEqual([300, 480]);
      expect(cell.inset).toBeDefined();
    }
    expect(answer.note).toMatch(/follows "Badge A".*whole frame.*corner/);
    expect(answer.note).toContain("`boxes`");
  });

  it("shows only frames it is on, and says which it left out", async () => {
    write(90, [{ id: "c1", from: 30, duration: 20 }, { id: "c2" }]);
    moving(() => ({ x: 0, y: 0, width: 20, height: 20 }));
    const spread = await answered({ follow_clip: "c1" });
    expect(spread.frames[0]?.at_frame).toBe(30);
    expect(spread.frames.at(-1)?.at_frame).toBe(49);
    const some = await answered({ follow_clip: "c1", frames: [29, 30] });
    expect(some.frames.map((f) => f.at_frame)).toEqual([30]);
    expect(some.note).toMatch(/isn't on screen.*29/);
    host.strip.mockClear();
    for (const range of [{ from_frame: 60 }, { to_frame: 20 }, { from_frame: 60, at: "changes" }]) {
      const text = await refused({ follow_clip: "c1", ...range });
      expect(text, JSON.stringify(range)).toMatch(/look\.notThere.*from 30 to 49/);
    }
  });

  it("says that a clip starts after the video's end, and gives no range that can't be", async () => {
    write(90, [{ id: "c1", from: 95, duration: 20 }, { id: "c2" }]);
    for (const input of [{}, { frames: [10] }]) {
      const text = await refused({ follow_clip: "c1", ...input });
      expect(text).toMatch(/look\.notThere.*starts after the video's last frame/);
      expect(text).not.toContain("from 95 to 89");
    }
  });

  it("puts the whole frame where the clip isn't, and nowhere when it is all there is", async () => {
    write(30, [{ id: "c1", name: "Badge A" }]);
    const { width, height } = JSON.parse(onDisk().toString()).settings;
    moving(() => ({ x: width - 100, y: height - 100, width: 100, height: 100 }));
    await answered({ follow_clip: "c1", frames: [0] });
    const [cell] = host.strip.mock.calls[0]?.[1].cells ?? [];
    expect(cell?.inset).toMatchObject({ x: cell?.x, y: cell?.y });
    moving(() => ({ x: 0, y: 0, width, height }));
    const { note } = await answered({ follow_clip: "c1", frames: [0] });
    expect(host.strip.mock.calls[1]?.[1].cells[0]).not.toHaveProperty("inset");
    expect(note).not.toContain("corner");
  });

  it("says where the clip is outside the frame, so not in the view", async () => {
    write(30, [{ id: "c1", name: "Badge A" }]);
    moving((frame) => ({ x: frame < 10 ? -500 : 100, y: 0, width: 200, height: 100 }));
    const some = await answered({ follow_clip: "c1", frames: [0, 10] });
    expect(some.note).toMatch(/follows "Badge A".*outside the frame.*on: 0\./);
    const none = await answered({ follow_clip: "c1", frames: [0, 5] });
    expect(none.note).not.toContain("follows");
    expect(none.note).toContain('"Badge A" is outside the frame');
  });

  it("refuses what it can't follow", async () => {
    write(30, [{ id: "c1", duration: 10 }, { id: "off", enabled: false }, { id: "c2" }]);
    moving((frame) => (frame === 5 ? null : { x: 0, y: 0, width: 20, height: 20 }));
    const crop = { x: 0, y: 0, width: 10, height: 10 };
    const before = await readId();
    for (const [code, more] of [
      ["look.cantFollow", { frames: [4, 5] }],
      ["look.notThere", { frames: [10] }],
      ["look.notThere", { follow_clip: "off" }],
      ["look.notThere", { hide_clips: ["c1"] }],
      ["look.noClip", { follow_clip: "nope" }],
      ["look.oneCrop", { crop }],
      ["look.oneCrop", { before }],
    ] as const)
      expect(await refused({ follow_clip: "c1", ...more }), JSON.stringify(more)).toContain(
        `Refused (${code})`,
      );
  });
});

describe("showing and hiding clips", () => {
  const shown = () =>
    drawnFrom()[0]
      ?.json.tracks.flatMap((t) => t.clips)
      .filter((c) => c.enabled !== false)
      .map((c) => c.id);
  beforeEach(() => write(30, [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d", enabled: false }]));

  it("draws only the chosen ones, or all but them, and leaves project.json as it is", async () => {
    const bytes = onDisk();
    const only = await answered({ only_clips: ["b", "a"], frames: [0] });
    expect(shown()).toEqual(["a", "b"]);
    expect(only.note).toMatch(/Only .*isn't the whole video/);
    expect(only.clips).toHaveLength(2);
    host.renderFrame.mockClear();
    const rest = await answered({ hide_clips: ["b"], frames: [0] });
    expect(shown()).toEqual(["a", "c"]);
    expect(rest.note).toMatch(/Without .*isn't the whole video/);
    expect(onDisk().equals(bytes)).toBe(true);
  });

  it("never shows what the project hides, and says so", async () => {
    const answer = await answered({ only_clips: ["a", "d"], frames: [0] });
    expect(shown()).toEqual(["a"]);
    expect(answer.note).toMatch(/hidden in the project.*"d"/);
  });

  it("leaves the same clips out on both sides, and says which weren't there", async () => {
    const before = await readId();
    write(30, [{ id: "a" }, { id: "new" }, { id: "c" }]);
    const answer = await answered({ before, only_clips: ["a", "new", "b"], frames: [0] });
    const enabled = drawnFrom().map((d) =>
      d.json.tracks.flatMap((t) => t.clips.filter((c) => c.enabled !== false).map((c) => c.id)),
    );
    expect(enabled).toEqual([
      ["a", "b"],
      ["a", "new"],
    ]);
    expect(answer.note).toMatch(/Not there before: "new"/);
    expect(answer.note).toMatch(/Not there now: "b"/);
  });

  it("refuses clips that aren't there, and both lists at once", async () => {
    expect(await refused({ only_clips: ["a", "nope"] })).toContain("look.noClip");
    expect(await refused({ only_clips: ["a"], hide_clips: ["b"] })).toContain("look.oneList");
    expect(await refused({ hide_clips: [] })).toContain("arguments.badValue");
  });
});

describe('"motion": what changes in the picture', () => {
  type OnChecked = (f: number, e: ClipError[], cost?: undefined, moved?: Box | null) => void;
  type Range = { first: number; last: number; until: number; motion?: true };
  const top: Box = { x: 0, y: 0, width: 60, height: 30 };
  const corner: Box = { x: 900, y: 1800, width: 180, height: 120 };
  /** A render window that says which part of each frame changed: `changes[f]`, none where it has
      none; `upTo`: the last frame there was time for. */
  const moving = (changes: Record<number, Box>, upTo = Number.POSITIVE_INFINITY) =>
    host.checkFrames.mockImplementation(
      async (_p: LoadedProject, range: Range, onChecked: OnChecked) => {
        for (let f = range.first; f <= Math.min(range.last, upTo); f++)
          onChecked(f, [], undefined, f === range.first ? undefined : (changes[f] ?? null));
      },
    );
  beforeEach(() => {
    host.checkFrames.mockReset();
  });

  it("shows where the picture starts and stops changing, where no clip or key does", async () => {
    write(60, [{ id: "a" }]);
    moving({ 20: top, 21: corner, 40: top });
    const seen = (await told({ at: "motion" })) as Told & { moving: object[] };
    expect(seen.frames.map((f) => f.at_frame)).toEqual([19, 20, 21, 22, 23, 39, 40, 41, 42]);
    expect(seen.moving).toEqual([
      { from_frame: 20, to_frame: 21, x: 0, y: 0, width: 1080, height: 1920 },
      { from_frame: 40, to_frame: 40, ...top },
    ]);
    expect(seen.note).toContain("`moving`");
    const [, range] = host.checkFrames.mock.calls[0] as [unknown, Range];
    expect(range).toMatchObject({ first: 0, last: 59, motion: true });
  });

  it("compares the range's first frame with the one before it", async () => {
    write(60, [{ id: "a" }]);
    moving({ 40: top });
    expect(await framesOf({ at: "motion", from_frame: 40 })).toEqual([39, 40, 41, 42]);
    expect(host.checkFrames.mock.calls[0]?.[1]).toMatchObject({ first: 38, last: 59 });
  });

  it("looks inside the chosen clips alone", async () => {
    write(60, [{ id: "a" }, { id: "b" }]);
    moving({ 10: top });
    await told({ at: "motion", only_clips: ["a"] });
    const [loaded] = host.checkFrames.mock.calls[0] as [LoadedProject];
    const clips = (loaded.json as { tracks: { clips: Clip[] }[] }).tracks.flatMap((t) => t.clips);
    expect(clips.map((c) => [c.id, c.enabled])).toEqual([
      ["a", undefined],
      ["b", false],
    ]);
  });

  it("says how far it compared when there was no time for more", async () => {
    write(60, [{ id: "a" }]);
    moving({ 20: top }, 30);
    const seen = await told({ at: "motion" });
    expect(seen.frames.map((f) => f.at_frame)).toEqual([19, 20, 21, 22]);
    expect(seen.next_from_frame).toBe(31);
    expect(seen.note).toContain("0 to 30");
    expect(seen.note).toContain("Go on with `from_frame` 31");
    expect(seen.note).not.toContain("more frames than fit");
  });

  /** A render window with time for `time` frames in each call, the picture changing on `on`. */
  const timed = (on: ReadonlySet<number>, time: number) =>
    host.checkFrames.mockImplementation(
      async (_p: LoadedProject, { first, last }: Range, onChecked: OnChecked) => {
        for (let f = first; f <= Math.min(last, first + time - 1); f++)
          onChecked(f, [], undefined, f === first ? undefined : on.has(f) ? top : null);
      },
    );
  /** Every frame shown from `from` on, following `next_from_frame` to the end. */
  async function followed(from: number): Promise<Set<number>> {
    const shown = new Set<number>();
    for (let next: number | undefined = from; next !== undefined; ) {
      const answer = await call({ at: "motion", from_frame: next });
      if (answer.isError) {
        expect(textOf(answer)).toContain("look.noMotion");
        return shown;
      }
      const page = JSON.parse(textOf(answer)) as Told;
      for (const f of page.frames) shown.add(f.at_frame);
      if (page.next_from_frame !== undefined) expect(page.next_from_frame).toBeGreaterThan(next);
      next = page.next_from_frame;
    }
    return shown;
  }

  describe("shows every start and stop when next_from_frame is followed, however little time there is", () => {
    const length = 60;
    const runs = (...all: [number, number][]) =>
      new Set(all.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)));
    // a fixed sequence that looks random
    let seed = 7;
    const chance = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const random = () => {
      const [on, keeps] = [new Set<number>(), chance()];
      for (let f = 1, now = false; f < length; f++) {
        if (chance() > keeps) now = !now;
        if (now) on.add(f);
      }
      return on;
    };
    const cases = [runs([10, 20], [30, 40], [50, 55]), ...Array.from({ length: 3 }, random)];
    // a test each: every look builds the components, which together takes seconds
    it.each(cases.map((on, i) => [i + 1, on] as const))(
      "sequence %i",
      async (_, on) => {
        write(length, [{ id: "a" }]);
        for (const time of [3, 11, length]) {
          timed(on, time);
          const shown = await followed(0);
          for (let f = 1; f < length; f++)
            if (on.has(f) !== on.has(f - 1))
              expect(shown, `frame ${f} of ${[...on]}, ${time} at a time`).toContain(f);
        }
      },
      30_000,
    );
  });

  it("says that nothing could be compared, and why, instead of the same place to go on", async () => {
    write(60, [{ id: "a" }]);
    for (const time of [0, 1, 2]) {
      timed(new Set([10]), time);
      const text = await refused({ at: "motion", from_frame: 10 });
      expect(text).toContain("Refused (look.stalled)");
      expect(text).toContain("frame 10");
      expect(text).toContain("wasn't ready in time");
    }
    // stopped inside a frame, by a clip that never ended
    host.checkFrames.mockRejectedValue(
      Object.assign(new Error("stopped"), { name: "AbortError", stopped: ["a"] }),
    );
    const froze = await refused({ at: "motion", from_frame: 10 });
    expect(froze).toContain("Refused (look.stalled)");
    expect(froze).toContain('These clips failed: "a"');
  });

  it("goes on where a clip failed before the range, and says so when it failed on its first frame", async () => {
    write(60, [{ id: "a" }]);
    const beganAgainOn = (again: number) =>
      host.checkFrames.mockImplementation(
        async (_p: LoadedProject, { first, last }: Range, onChecked: OnChecked) => {
          for (let f = first; f <= last; f++)
            onChecked(
              f,
              f >= again ? [fails(f, "timed-out")] : [],
              undefined,
              f === first || f === again ? undefined : null,
            );
        },
      );
    beganAgainOn(10);
    const text = await refused({ at: "motion", from_frame: 10 });
    expect(text).toContain("a clip failed there");
    expect(text).toContain('These clips failed: "a"');
    // whether the picture changed on 9 isn't known, so 10 may be a stop: it is shown
    beganAgainOn(9);
    const seen = await told({ at: "motion", from_frame: 10 });
    expect(seen.frames.map((f) => f.at_frame)).toEqual([9, 10, 11]);
    expect(seen.clip_errors).toMatchObject([{ code: "timed-out", at_frame: 9 }]);
    expect(seen.next_from_frame).toBeUndefined();
  });

  const fails = (frame: number, kind: ClipError["kind"] = "draw-threw"): ClipError => ({
    clipId: "a",
    component: "Badge",
    frame,
    kind,
    message: say`It broke`,
  });

  it("names a clip that can't be drawn, and doesn't say that nothing moves", async () => {
    write(60, [{ id: "a" }, { id: "b" }]);
    for (const kind of ["draw-threw", "timed-out"] as const) {
      host.checkFrames.mockImplementation(
        async (_p: LoadedProject, { first, last }: Range, onChecked: OnChecked) => {
          for (let f = first; f <= last; f++)
            onChecked(f, [fails(f, kind)], undefined, f === first ? undefined : null);
        },
      );
      const seen = (await told({ at: "motion", from_frame: 5 })) as Told & { moving: object[] };
      expect(seen.moving).toEqual([]);
      expect(seen.frames.map((f) => f.at_frame)).toEqual([5]);
      expect(seen.clip_errors).toMatchObject([{ code: kind, clip: { id: "a" } }]);
      expect(seen.next_from_frame).toBeUndefined();
      expect(seen.note).toContain("isn't known");
      expect(seen.note).not.toContain("Every clip could be drawn");
    }
  });

  it("names a clip that fails on a frame that isn't shown, beside what moves", async () => {
    write(60, [{ id: "a" }]);
    host.checkFrames.mockImplementation(
      async (_p: LoadedProject, { first, last }: Range, onChecked: OnChecked) => {
        for (let f = first; f <= last; f++)
          onChecked(
            f,
            f === 30 ? [fails(f)] : [],
            undefined,
            f === 10 ? top : f ? null : undefined,
          );
      },
    );
    const seen = await told({ at: "motion" });
    expect(seen.frames.map((f) => f.at_frame)).toEqual([9, 10, 11, 12]);
    expect(seen.clip_errors).toMatchObject([{ clip: { id: "a" }, at_frame: 30 }]);
  });

  it("gives where to go on, not a refusal, when time ran out before anything changed", async () => {
    write(60, [{ id: "a" }]);
    moving({}, 30);
    const seen = (await told({ at: "motion" })) as Told & { moving: object[] };
    expect(seen.moving).toEqual([]);
    expect(seen.frames.map((f) => f.at_frame)).toEqual([30]);
    expect(seen.next_from_frame).toBe(31);
  });

  it("ends what it compared where the render window began again, with nothing to compare", async () => {
    write(60, [{ id: "a" }]);
    host.checkFrames.mockImplementation(
      async (_p: LoadedProject, range: Range, onChecked: OnChecked) => {
        for (let f = range.first; f <= range.last; f++)
          onChecked(
            f,
            f === 25 ? [fails(f, "timed-out")] : [],
            undefined,
            f === range.first || f === 25 ? undefined : top,
          );
      },
    );
    const seen = (await told({ at: "motion", from_frame: 20 })) as Told & { moving: object[] };
    expect(seen.moving).toEqual([{ from_frame: 20, to_frame: 24, ...top }]);
    expect(seen.frames.map((f) => f.at_frame)).toEqual([19, 20, 21]);
    expect(seen.next_from_frame).toBe(25);
    expect(seen.clip_errors).toMatchObject([{ code: "timed-out", at_frame: 25 }]);
    expect(seen.note).not.toContain("wasn't time");
  });

  it("fits the budget when the picture changes on every other frame", async () => {
    write(400, [{ id: "a" }]);
    moving(Object.fromEntries(Array.from({ length: 200 }, (_, i) => [2 * i + 1, corner])));
    const answer = await call({ at: "motion" });
    expect(textOf(answer).length).toBeLessThanOrEqual(MAX_ANSWER.concise);
    expect(JSON.parse(textOf(answer)).left_out).toBeGreaterThan(0);
  });

  it("leaves room for the clips however often the picture changes", async () => {
    write(400, [{ id: "a" }]);
    moving(Object.fromEntries(Array.from({ length: 102 }, (_, i) => [2 * i + 1, corner])));
    const seen = (await told({ at: "motion" })) as Told & { moving: { from_frame: number }[] };
    expect(seen.clips).toHaveLength(1);
    // those in the picture first
    expect(seen.moving.slice(0, 3).map((m) => m.from_frame)).toEqual([1, 3, 5]);
  });

  it("doesn't say that a clip it never drew is still", async () => {
    write(60, [
      { id: "a" },
      { id: "off", enabled: false },
      { id: "late", from: 40, duration: 10 },
      { id: "never", from: 90, duration: 10 },
    ]);
    const file = join(project, "project.json");
    const json = JSON.parse(readFileSync(file, "utf8"));
    json.tracks.push({ ...json.tracks[0], id: "t-hid", hidden: true });
    json.tracks.at(-1).clips = [{ ...json.tracks[0].clips[0], id: "hid" }];
    writeFileSync(file, JSON.stringify(json));
    moving({});
    const at = { at: "motion", from_frame: 5, to_frame: 20 };
    for (const [id, why] of [
      ["off", 'Also hidden in the project, so not drawn: "off"'],
      ["hid", 'Also hidden in the project, so not drawn: "hid"'],
      ["late", 'Not on screen on the frames compared: "late" (frames 40 to 49)'],
      ["never", 'Not on screen on the frames compared: "never" (after the video\'s last frame)'],
    ] as const) {
      expect((await told({ ...at, only_clips: [id] })).note).toContain(why);
      // beside one that was drawn, too
      expect((await told({ ...at, only_clips: ["a", id] })).note).toContain(why);
    }
    host.strip.mockClear();
    expect(await refused({ ...at, only_clips: ["a"] })).toContain("Refused (look.noMotion)");
    // it goes off screen on 50: on 49 it was drawn
    expect(await refused({ at: "motion", from_frame: 50, only_clips: ["late"] })).toContain(
      "look.noMotion",
    );
  });

  it("keeps room for what moves when many clips fail, and says when runs are left out", async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `clip-${i}`);
    write(
      400,
      ids.map((id) => ({ id })),
    );
    const failing = (on: (f: number) => boolean) =>
      host.checkFrames.mockImplementation(
        async (_p: LoadedProject, { first, last }: Range, onChecked: OnChecked) => {
          const long = joined(Array<Sentence>(60).fill(say`It broke.`), " ");
          for (let f = first; f <= last; f++)
            onChecked(
              f,
              ids.map((clipId) => ({ ...fails(f), clipId, message: long })),
              undefined,
              f === first ? undefined : on(f) ? top : null,
            );
        },
      );
    failing((f) => f === 10 || f === 30);
    const seen = (await told({ at: "motion" })) as Told & { moving: object[] };
    expect(seen.moving).toMatchObject([{ from_frame: 10 }, { from_frame: 30 }]);
    expect(seen.clip_errors.length).toBeGreaterThan(0);
    expect(seen.left_out).toBeGreaterThan(0);
    expect(seen.note).not.toContain("runs");
    failing((f) => f % 2 === 1);
    const answer = await call({ at: "motion" });
    expect(textOf(answer).length).toBeLessThanOrEqual(MAX_ANSWER.concise);
    const many = JSON.parse(textOf(answer)) as Told & { moving: { to_frame: number }[] };
    expect(many.moving.length).toBeGreaterThan(0);
    // none of this page's runs is missing
    expect(many.moving.at(-1)?.to_frame).toBeGreaterThanOrEqual((many.next_from_frame ?? 0) - 2);
    expect(many.note).toContain(`\`moving\` has only the first ${many.moving.length} of 200 runs`);
  });

  it("says when a run goes on past the frames compared, or began before them", async () => {
    write(60, [{ id: "a" }]);
    const on = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [5 + i, top]));
    moving(on, 30);
    const first = await told({ at: "motion" });
    expect(first.next_from_frame).toBe(31);
    expect(first.note).toContain("The run up to frame 30 may go on after it.");
    expect(first.note).not.toContain("began before");
    moving(on);
    const then = await told({ at: "motion", from_frame: 31 });
    expect(then.note).toContain("The run from frame 31 began before it.");
    expect(then.note).not.toContain("may go on after");
    // one that does start or end there is no part of another
    const whole = await told({ at: "motion", from_frame: 5 });
    expect(whole.note).not.toMatch(/began before|may go on after/);
  });

  it("compares once more when a clip first froze on the range's first frame", async () => {
    write(60, [{ id: "a" }]);
    // as the render window does: a clip that froze is left out from then on
    let frozen = false;
    host.checkFrames.mockImplementation(
      async (_p: LoadedProject, { first, last }: Range, onChecked: OnChecked) => {
        for (let f = first; f <= last; f++) {
          const again = !frozen && f >= 20;
          if (again) frozen = true;
          onChecked(
            f,
            frozen ? [fails(f, "timed-out")] : [],
            undefined,
            again || f === first ? undefined : f === 40 ? top : null,
          );
        }
      },
    );
    const seen = await told({ at: "motion", from_frame: 20 });
    expect(host.checkFrames).toHaveBeenCalledTimes(2);
    expect(seen.frames.map((f) => f.at_frame)).toEqual([39, 40, 41, 42]);
    expect(seen.clip_errors).toMatchObject([
      // where it froze, not the frame before, which was drawn whole at first
      { code: "timed-out", clip: { id: "a" }, at_frame: 20 },
    ]);
    // stopped by the time inside that frame: the same call can work next, and the answer says so
    host.strip.mockClear();
    host.checkFrames.mockRejectedValue(
      Object.assign(new Error("stopped"), { name: "AbortError", stopped: ["a"] }),
    );
    expect(await refused({ at: "motion", from_frame: 20 })).toContain("look again");
  });

  it("refuses a range where nothing changes, and with before", async () => {
    write(60, [{ id: "a" }]);
    moving({});
    expect(await refused({ at: "motion" })).toContain("Refused (look.noMotion)");
    const before = await readId();
    host.checkFrames.mockClear();
    expect(await refused({ at: "motion", before })).toContain("Refused (look.motionBefore)");
    expect(await refused({ at: "motion", frames: [1] })).toContain("Refused (look.oneWay)");
    expect(host.checkFrames).not.toHaveBeenCalled();
    expect(host.renderFrame).not.toHaveBeenCalled();
  });

  it("compares the draft of a request, and says so, also when it refuses", async () => {
    write(30, [{ id: "a" }]);
    draft = readFileSync(join(project, "project.json"));
    write(60, [{ id: "a" }]);
    const inDraft = { at: "motion", request_id: "r1" };
    moving({ 20: top });
    const [seen, plain] = [await told(inDraft), await told({ at: "motion" })];
    expect(host.checkFrames.mock.calls.map((c) => (c[1] as Range).last)).toEqual([29, 59]);
    expect(seen.note).toContain("your request's draft");
    expect(plain.note).not.toContain("draft");
    host.strip.mockClear();
    moving({});
    const before = await readId();
    for (const input of [{}, { before }]) {
      expect(await refused({ ...inDraft, ...input })).toContain("your request's draft");
      expect(await refused({ at: "motion", ...input })).not.toContain("draft");
    }
  });

  it("counts what it says of a draft before it fills the answer", async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `clip-${i}`);
    write(
      400,
      ids.map((id) => ({ id })),
    );
    draft = readFileSync(join(project, "project.json"));
    // every length of a fault, so that one fills the answer to its last few characters
    for (let more = 0; more < 60; more++) {
      host.checkFrames.mockImplementation(
        async (_p: LoadedProject, { first, last }: Range, onChecked: OnChecked) => {
          const long = joined(Array<Sentence>(more + 1).fill(say`It broke.`), " ");
          for (let f = first; f <= last; f++)
            onChecked(
              f,
              ids.map((clipId) => ({ ...fails(f), clipId, message: long })),
              undefined,
              f === first ? undefined : f % 2 === 1 ? top : null,
            );
        },
      );
      const answer = await call({ at: "motion", request_id: "r1" });
      expect(textOf(answer).length).toBeLessThanOrEqual(MAX_ANSWER.concise);
    }
  });

  it("can't compare a project that can't be drawn", async () => {
    write(60, [{ id: "a" }]);
    const problems = [{ severity: "error", code: "component-build", message: "Broken.", path: [] }];
    host.checkFrames.mockRejectedValue(
      Object.assign(new Error("blocked"), { name: "RenderBlockedError", problems }),
    );
    expect(await refused({ at: "motion" })).toContain("Refused (look.cantDraw)");
  });
});

it("starts no render window for a request it refuses for its frames", async () => {
  write(60, [{ id: "a" }]);
  const before = await readId();
  for (const input of [
    { frames: [900_000] },
    { from_frame: 9, to_frame: 3 },
    { at: "motion", from_frame: 9, to_frame: 3 },
    { at: "motion", every_frames: 2 },
    { at: "motion", before },
    { at: "changes", from_frame: 1, to_frame: 2 },
  ])
    await refused(input);
  expect(renderer).not.toHaveBeenCalled();
});

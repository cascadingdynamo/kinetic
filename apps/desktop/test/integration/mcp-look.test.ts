/**
 * The picture of `look` (over `kinetic mcp`) and of `kinetic contact-sheet`, drawn for real: each
 * cell is the frame `kinetic render-frame` writes, and a component that hangs stops neither this
 * look nor the next one. Which frames and what is said with them: test/unit/mcp-look.test.ts.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeFailingClip } from "../../../../evals/mcp/tasks/check-a-failing-clip.js";
import { layoutOf } from "../../src/main/frame-strip.js";
import { runCli } from "./electron-harness.js";
import { CROSS_MACHINE, compareFrame, EXACT } from "./golden-compare.js";
import { type Peer, Place } from "./mcp-peer.js";

let place: Place;
beforeEach(() => {
  place = new Place();
});
afterEach(() => place.remove());

const cli = (...args: string[]) =>
  runCli(args, { cwd: place.base, env: { KINETIC_DIAGNOSTICS_DIR: join(place.base, "diag") } });

interface Told {
  frames: { at_frame: number }[];
  not_drawn_frames?: number[];
  frozen_clips?: object[];
  clip_errors: { code: string; clip: { name: string }; at_frame: number }[];
}
async function lookWith(server: Peer, input: object) {
  const { result } = await server.call("look", input);
  const [picture, text] = (result?.content ?? []) as {
    text?: string;
    data?: string;
    type: string;
  }[];
  expect(picture?.type, picture?.text).toBe("image");
  expect(result).not.toHaveProperty("structuredContent");
  const png = Buffer.from(picture?.data ?? "", "base64");
  return { png, told: JSON.parse(text?.text ?? "") as Told };
}
/** The part of `png` at `box`. */
function part(png: PNG, box: { x: number; y: number; width: number; height: number }): PNG {
  const out = new PNG({ width: box.width, height: box.height });
  PNG.bitblt(png, out, box.x, box.y, box.width, box.height, 0, 0);
  return out;
}
/** How many colours a part has: a label is more than its background. */
const colours = (png: PNG) => new Set(new Uint32Array(Uint8Array.from(png.data).buffer)).size;

describe("look and contact-sheet", () => {
  it("show in each cell what render-frame writes, the same picture both ways", async () => {
    // 320 by 180: small enough to be shown at its own size
    writeFailingClip(place.project);
    const frames = [20, 35, 41];
    const server = await place.serve();
    await server.hello();
    const { png, told } = await lookWith(server, { frames });
    expect(told.frames.map((f) => f.at_frame)).toEqual(frames);
    expect(told.clip_errors).toEqual([]);
    const strip = PNG.sync.read(png);
    const { width, height, scale, cells } = layoutOf(3, { width: 320, height: 180 });
    expect(scale).toBe(1);
    expect([strip.width, strip.height]).toEqual([width, height]);
    for (const [i, frame] of frames.entries()) {
      const file = join(place.base, `${frame}.png`);
      await cli("render-frame", place.project, "--frame", String(frame), "--out", file);
      const cell = cells[i] as (typeof cells)[number];
      const rendered = PNG.sync.read(readFileSync(file));
      expect(compareFrame(part(strip, cell), rendered, EXACT).differing, `${frame}`).toBe(0);
      const label = part(strip, { x: cell.x, y: cell.y - 24, width: 100, height: 22 });
      expect(colours(label), `the label of ${frame}`).toBeGreaterThan(1);
    }

    const out = join(place.base, "sheet.png");
    const r = await cli(
      "contact-sheet",
      place.project,
      "--frames",
      "20,35,41",
      "--out",
      out,
      "--json",
    );
    expect(r.code, r.stdout + r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, out, frames: told.frames });
    expect(readFileSync(out).equals(png)).toBe(true);

    // a crop is that part of the frame
    const crop = { x: 10, y: 5, width: 90, height: 60 };
    const cropped = PNG.sync.read((await lookWith(server, { frames: [35], crop })).png);
    const [cell] = layoutOf(1, crop).cells as [(typeof cells)[number]];
    const whole = part(strip, cells[1] as (typeof cells)[number]);
    expect(compareFrame(part(cropped, cell), part(whole, crop), EXACT).differing).toBe(0);
  });

  it("make frames smaller as they always did", async () => {
    const out = join(place.base, "sheet.png");
    const r = await cli(
      "contact-sheet",
      place.project,
      "--from",
      "0",
      "--every",
      "7",
      "--out",
      out,
    );
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const golden = join(dirname(fileURLToPath(import.meta.url)), "..", "golden", "strip.png");
    if (process.env.UPDATE_GOLDEN_COMMITTED) {
      mkdirSync(dirname(golden), { recursive: true });
      writeFileSync(golden, readFileSync(out));
    }
    expect(existsSync(golden), `${golden} is missing`).toBe(true);
    const read = (file: string) => PNG.sync.read(readFileSync(file));
    const [actual, expected] = [read(out), read(golden)];
    expect([actual.width, actual.height]).toEqual([expected.width, expected.height]);
    // one reference for every computer, so the labels are left out: their font is the system's
    for (const cell of layoutOf(5, { width: 1080, height: 1920 }).cells)
      expect(compareFrame(part(actual, cell), part(expected, cell), CROSS_MACHINE).ok).toBe(true);
  });

  it("name a clip that fails on one of the frames, and still show them", async () => {
    writeFailingClip(place.project);
    const out = join(place.base, "sheet.png");
    const r = await cli("contact-sheet", place.project, "--from", "41", "--to", "42", "--out", out);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("sales (Bars) at frame 42: values is empty");
    expect(existsSync(out)).toBe(true);
  });

  it("write nothing for a range or an option that isn't one", async () => {
    const out = join(place.base, "sheet.png");
    const range = await cli(
      "contact-sheet",
      place.project,
      "--from",
      "9",
      "--to",
      "3",
      "--out",
      out,
      "--json",
    );
    expect(range.code).toBe(1);
    expect(JSON.parse(range.stdout)).toMatchObject({
      ok: false,
      refused: { code: "look.badRange" },
    });
    for (const option of [
      ["--from", "x"],
      ["--frames", "1,,2"],
      ["--crop", "1,2,3"],
      ["--safe-zone", "x"],
    ]) {
      const r = await cli("contact-sheet", place.project, ...option, "--out", out);
      expect(r.code, option.join(" ")).toBe(2);
      expect(r.stderr).toContain(option[0]);
    }
    expect(existsSync(out)).toBe(false);
  });

  it("go on after a component hangs, in the same window", async () => {
    const badge = join(place.project, "components", "Badge.ts");
    const code = readFileSync(badge, "utf8");
    writeFileSync(
      badge,
      code.replace("ctx.fillStyle", "while (time.frame === 5) {}\n    ctx.fillStyle"),
    );
    const server = await place.serve();
    await server.hello();
    const hung = (await lookWith(server, { frames: [4, 5, 6] })).told;
    expect(hung.frames.map((f) => f.at_frame)).toEqual([4, 5, 6]);
    expect(hung.clip_errors[0]).toMatchObject({ code: "timed-out", at_frame: 5 });
    writeFileSync(badge, code);
    const { told, png } = await lookWith(server, { frames: [5] });
    expect(told.clip_errors).toEqual([]);
    const out = join(place.base, "sheet.png");
    await cli("contact-sheet", place.project, "--frames", "5", "--out", out);
    expect(readFileSync(out).equals(png)).toBe(true);
    expect((await server.call("windows")).result).toMatchObject({ structuredContent: { open: 1 } });
  });

  /** Gives Badge this `draw`, and the project a clip of it for each colour. */
  const writeClips = (draw: string, colors: string[]) => {
    const badge = join(place.project, "components", "Badge.ts");
    const code = readFileSync(badge, "utf8");
    writeFileSync(badge, code.replace("ctx.fillStyle", `${draw}\n    ctx.fillStyle`));
    const file = join(place.project, "project.json");
    const json = JSON.parse(readFileSync(file, "utf8"));
    const [track] = json.tracks;
    json.tracks = colors.map((color, i) => ({
      ...track,
      id: `t${i}`,
      clips: [{ ...track.clips[0], id: `clip${i}`, props: { size: 300, color } }],
    }));
    writeFileSync(file, JSON.stringify(json));
  };

  it("draw a frozen clip again once its props are corrected, and not before", async () => {
    const freeze = 'while (props.color === "#ff0000") {}';
    writeClips(freeze, ["#ff0000"]);
    const server = await place.serve();
    await server.hello();
    const failed = async () => (await lookWith(server, { frames: [5] })).told.clip_errors;
    expect(await failed()).toMatchObject([{ code: "timed-out" }]);
    // the picture in between didn't make it forget
    expect(await failed()).toMatchObject([{ message: expect.stringContaining("disabled") }]);
    const file = join(place.project, "project.json");
    writeFileSync(file, readFileSync(file, "utf8").replace("#ff0000", "#00ff00"));
    expect(await failed()).toEqual([]);
  });

  it("name a component that never finishes loading", async () => {
    const badge = join(place.project, "components", "Badge.ts");
    writeFileSync(badge, `${readFileSync(badge, "utf8")}\nfor (;;) {}\n`);
    const out = join(place.base, "sheet.png");
    const r = await cli("contact-sheet", place.project, "--out", out, "--json");
    expect(r.code).toBe(1);
    expect(JSON.parse(r.stdout).refused).toMatchObject({
      code: "look.cantDraw",
      message: expect.stringContaining("components/Badge.ts"),
    });
    expect(existsSync(out)).toBe(false);
  });

  it("answer in time while clip after clip freezes, and go on past them", async () => {
    // frame 0 is fine; on frame 1 twelve clips take the watchdog 3 s each: with time it would be there
    writeClips("while (time.frame > 0) {}", Array(12).fill("#ff0000"));
    const server = await place.serve();
    await server.hello();
    const first = (await lookWith(server, { frames: [0, 1] })).told;
    expect(first.frames.map((f) => f.at_frame)).toEqual([0]);
    expect(first.not_drawn_frames).toEqual([1]);
    expect(first.frozen_clips?.length).toBeGreaterThan(5);
    const second = (await lookWith(server, { frames: [1] })).told;
    expect(second.frames.map((f) => f.at_frame)).toEqual([1]);
    expect(second.clip_errors).toHaveLength(12);
  });
});

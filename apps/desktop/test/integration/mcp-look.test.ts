/**
 * The picture of `look` (over `kinetic mcp`) and of `kinetic contact-sheet`, drawn for real: each
 * cell is the frame `kinetic render-frame` writes, and a component that hangs stops neither this
 * look nor the next one. Which frames and what is said with them: test/unit/mcp-look.test.ts.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadEvalTask } from "../../../../evals/mcp/load-task.js";
import { writeFailingClip } from "../../../../evals/mcp/tasks/check-a-failing-clip.js";
import { layoutOf } from "../../src/main/frame-strip.js";
import { blankProjectText } from "../../src/main/templates/make-generated.js";
import { DEV_RESOURCE_PATHS } from "../../src/main/templates/resource-dir.js";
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
/** A project whose every frame and every part of a frame has its own colours. */
function writeTiles(dir: string, length: number, size = { width: 320, height: 180 }): void {
  writeFileSync(
    join(dir, "components", "Tiles.ts"),
    `import { defineComponent } from "kinetic";
export default defineComponent({
  name: "Tiles",
  props: {},
  draw(ctx, _props, time) {
    for (let x = 0; x < time.width; x += 5)
      for (let y = 0; y < time.height; y += 5) {
        ctx.fillStyle = "rgb(" + [(time.frame * 37) % 256, x % 256, y].join() + ")";
        ctx.fillRect(x, y, 5, 5);
      }
  },
});
`,
  );
  const settings = { ...size, fps: 30, durationFrames: length };
  const clip = { id: "c", name: "Tiles", component: "Tiles", from: 0, duration: length, props: {} };
  const tracks = [{ id: "t", name: "Main", kind: "visual", clips: [clip] }];
  const project = {
    schemaVersion: 3,
    settings: { ...settings, background: "#000000" },
    assets: [],
  };
  writeFileSync(join(dir, "project.json"), JSON.stringify({ ...project, tracks }));
}
/** How many pixels of `png` have a colour that is `wanted`. */
function count(png: PNG, wanted: (rgb: [number, number, number]) => boolean): number {
  let n = 0;
  for (let i = 0; i < png.data.length; i += 4)
    if (wanted([png.data[i] ?? 0, png.data[i + 1] ?? 0, png.data[i + 2] ?? 0])) n++;
  return n;
}
/** Whether something light is written in `png` from `x0` to `x1`, above a cell at `y`. */
function written(png: PNG, x0: number, x1: number, y: number): boolean {
  for (let at = y - 24; at < y - 2; at++)
    for (let x = x0; x < x1; x++) if ((png.data[(at * png.width + x) * 4] ?? 0) > 160) return true;
  return false;
}

describe("look and contact-sheet", () => {
  it("shows the export's drawn and decoded frames after the video and project change", async () => {
    writeTiles(place.project, 6);
    const server = await place.serve();
    await server.hello();
    const frames = [0, 3, 5];
    const saved = await server.call("export", { out_file: "a.mp4", compare_frames: frames });
    const answer = saved.result?.structuredContent as { comparison_id?: string } | undefined;
    expect(answer).toMatchObject({
      file: "a.mp4",
      comparison_id: expect.any(String),
      clip_errors: [],
      video: { frames: 6, sound_track: false, frames_unlike_drawn: [] },
    });
    rmSync(join(place.project, "a.mp4"));
    writeFileSync(join(place.project, "project.json"), "{");
    const { png, told } = await lookWith(server, { comparison_id: answer?.comparison_id });
    expect(told.frames.map((f) => f.at_frame)).toEqual(frames);
    const strip = PNG.sync.read(png);
    const { width, height, cells } = layoutOf(frames.length * 2, { width: 320, height: 180 }, 2);
    expect([strip.width, strip.height]).toEqual([width, height]);
    for (const [i, cell] of cells.entries()) {
      const frame = frames[Math.floor(i / 2)] as number;
      const pixels = part(strip, cell);
      expect(count(pixels, ([r]) => Math.abs(r - frame * 37) <= (i % 2 ? 15 : 0))).toBeGreaterThan(
        cell.width * cell.height * 0.95,
      );
    }
  });

  it("shows a part of the export's frames at full size, with what the encoder did to it", async () => {
    const size = { width: 1080, height: 1920 };
    writeTiles(place.project, 4, size);
    const server = await place.serve();
    await server.hello();
    const saved = await server.call("export", { out_file: "a.mp4", compare_frames: [0, 3] });
    const answer = saved.result?.structuredContent as { comparison_id?: string } | undefined;
    const file = join(place.base, "3.png");
    await cli("render-frame", place.project, "--frame", "3", "--out", file);
    const rendered = PNG.sync.read(readFileSync(file));
    rmSync(join(place.project, "a.mp4"));
    writeFileSync(join(place.project, "project.json"), "{");

    const crop = { x: 211, y: 57, width: 300, height: 200 };
    const { comparison_id } = answer ?? {};
    const { png, told } = await lookWith(server, { comparison_id, crop, frames: [3] });
    expect(told.frames.map((f) => f.at_frame)).toEqual([3]);
    const { scale, cells } = layoutOf(2, crop, 2);
    expect(scale).toBe(1);
    const [drawn, decoded] = cells.map((cell) => part(PNG.sync.read(png), cell)) as [PNG, PNG];
    // the very pixels of the frame, and the same place in the video, no longer the same
    expect(compareFrame(drawn, part(rendered, crop), EXACT).differing).toBe(0);
    expect(compareFrame(decoded, drawn, EXACT).differing).toBeGreaterThan(0);
    let off = 0;
    for (let i = 0; i < drawn.data.length; i++)
      off += Math.abs((drawn.data[i] ?? 0) - (decoded.data[i] ?? 0));
    expect(off / drawn.data.length).toBeLessThan(30);
  });

  it("finds every frame of a faded video as drawn, through the real encoder and decoder", async () => {
    writeFileSync(
      join(place.project, "components", "Fade.ts"),
      `import { defineComponent } from "kinetic";
export default defineComponent({
  name: "Fade",
  props: {},
  draw(ctx, _props, time) {
    // in over 20 frames, held for 10, out over 20: the steps an encoder may smooth or offset
    const f = time.frame;
    const level = Math.round(f < 20 ? f * 12 : f < 30 ? 240 : Math.max(0, 240 - (f - 29) * 12));
    ctx.fillStyle = "rgb(" + [level, level, level].join() + ")";
    ctx.fillRect(0, 0, time.width, time.height);
    ctx.fillStyle = "rgb(" + [255 - level, 64, level].join() + ")";
    ctx.fillRect(time.width / 4, time.height / 4, time.width / 2, time.height / 2);
  },
});
`,
    );
    const settings = {
      width: 320,
      height: 180,
      fps: 30,
      durationFrames: 50,
      background: "#000000",
    };
    const clip = { id: "c", name: "Fade", component: "Fade", from: 0, duration: 50, props: {} };
    const tracks = [{ id: "t", name: "Main", kind: "visual", clips: [clip] }];
    writeFileSync(
      join(place.project, "project.json"),
      JSON.stringify({ schemaVersion: 3, settings, assets: [], tracks }),
    );
    const server = await place.serve();
    await server.hello();
    const saved = await server.call("export", { out_file: "fade.mp4" });
    expect(saved.result?.structuredContent).toMatchObject({
      video: { frames: 50, frames_unlike_drawn: [] },
    });
    // the encoder's steady offset and the check's time, for whoever tunes the rule
    const dir = join(place.base, "diagnostics");
    const logged = (existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: "utf8" }) : [])
      .map((f) => join(dir, f))
      .flatMap((f) => {
        try {
          return readFileSync(f, "utf8").split("\n");
        } catch {
          return [];
        }
      })
      .filter((line) => line.includes("export frame check"));
    console.log("export frame check:", logged.join("\n") || "not in the log");
  });

  it("show in each cell what render-frame writes, the same picture both ways", async () => {
    // 320 by 180: small enough to be shown at its own size
    writeTiles(place.project, 60);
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

  it("label each cell in its own place, however narrow it is", async () => {
    // frames of 1080 by 1920: with small ones Chromium put every label right
    const file = join(place.project, "project.json");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace('"durationFrames": 30', '"durationFrames": 1300'),
    );
    const server = await place.serve();
    await server.hello();
    for (const size of [60, 100]) {
      const crop = { x: 0, y: 0, width: size, height: size };
      const range = { from_frame: 1200, to_frame: 1215, every_frames: 1 };
      const strip = PNG.sync.read((await lookWith(server, { ...range, crop })).png);
      const { cells } = layoutOf(16, crop);
      const labels = cells.map((cell, i) => {
        const next = cells[i + 1];
        const end = next && next.y === cell.y ? next.x : strip.width;
        expect(written(strip, cell.x, cell.x + 5, cell.y), `${size}: label ${i}`).toBe(true);
        expect(written(strip, end - 8, end, cell.y), `${size}: gap after ${i}`).toBe(false);
        const label = { x: cell.x, y: cell.y - 24, width: size, height: 22 };
        return part(strip, label).data.toString("base64");
      });
      expect(new Set(labels).size, "each its own").toBe(16);
    }
  });

  /** What `look` says of itself when it compares. */
  type Compared = Told & { note: string; before: Pick<Told, "clip_errors"> };

  it("show before beside after, each as render-frame writes it, and leave the project alone", async () => {
    writeTiles(place.project, 60);
    const file = join(place.project, "project.json");
    const older = readFileSync(file, "utf8");
    const frames = [20, 35];
    const rendered = async (name: string) => {
      const all: PNG[] = [];
      for (const frame of frames) {
        const out = join(place.base, `${name}-${frame}.png`);
        await cli("render-frame", place.project, "--frame", String(frame), "--out", out);
        all.push(PNG.sync.read(readFileSync(out)));
      }
      return all;
    };
    const was = await rendered("before");
    const server = await place.serve();
    await server.hello();
    const found = await server.call("find", {});
    const { read_id } = (found.result?.structuredContent ?? {}) as { read_id?: string };
    const moved = JSON.parse(older);
    moved.tracks[0].clips[0].transform = { x: 40 };
    writeFileSync(file, JSON.stringify(moved));
    const now = await rendered("after");
    const bytes = readFileSync(file);

    const { png, told } = await lookWith(server, { frames, before: read_id });
    const { cells, scale } = layoutOf(4, { width: 320, height: 180 }, 2);
    expect(scale).toBe(1);
    const strip = PNG.sync.read(png);
    const pictures = [was[0], now[0], was[1], now[1]] as PNG[];
    for (const [i, picture] of pictures.entries()) {
      const cell = part(strip, cells[i] as (typeof cells)[number]);
      expect(compareFrame(cell, picture, EXACT).differing, `cell ${i}`).toBe(0);
    }
    expect(compareFrame(was[0] as PNG, now[0] as PNG, EXACT).differing).toBeGreaterThan(0);
    const { note, before } = told as Compared;
    expect(note).toContain("Component code and assets are today's on both sides");
    expect(before.clip_errors).toEqual([]);

    // a clip left out leaves the background, here only: the file stays as it is
    const without = PNG.sync.read(
      (await lookWith(server, { frames: [20], hide_clips: ["c"] })).png,
    );
    const [only] = layoutOf(1, { width: 320, height: 180 }).cells as [(typeof cells)[number]];
    const { data } = part(without, only);
    expect(data.every((v, i) => v === (i % 4 === 3 ? 255 : 0))).toBe(true);
    expect(readFileSync(file).equals(bytes)).toBe(true);
  });

  it("follow a clip, with the whole frame in the corner of each cell", async () => {
    const settings = { width: 400, height: 400, fps: 30, durationFrames: 30 };
    const keyframes = [
      { id: "k0", frame: 0, value: -120 },
      { id: "k1", frame: 29, value: 120 },
    ];
    const clip = {
      id: "box",
      name: "Box",
      component: "Rect",
      from: 0,
      duration: 30,
      props: { w: 40, h: 40, fill: "#00ff00" },
      transform: { x: { keyframes } },
    };
    const write = (one: object) =>
      writeFileSync(
        join(place.project, "project.json"),
        JSON.stringify({
          schemaVersion: 3,
          settings: { ...settings, background: "#000000" },
          assets: [],
          tracks: [{ id: "t", name: "Main", kind: "visual", clips: [one] }],
        }),
      );
    write(clip);
    const server = await place.serve();
    await server.hello();
    const { png } = await lookWith(server, { frames: [0, 29], follow_clip: "box" });
    const strip = PNG.sync.read(png);
    // a quarter of the frame: more than half as much again as the box
    const { cells } = layoutOf(2, { width: 100, height: 100 });
    const green = (x: number, y: number) => strip.data[(y * strip.width + x) * 4 + 1] ?? 0;
    for (const [i, { x, y }] of cells.entries()) {
      expect(green(x + 50, y + 50), `the box in the middle of cell ${i}`).toBe(255);
      expect(green(x + 10, y + 50), `beside it in cell ${i}`).toBe(0);
      // the corner holds the frame at 1 to 16: 25 pixels, the box 7.5 left or right of its middle
      const middle = x + 75 + 12;
      const [own, other] = i === 0 ? [middle - 7, middle + 8] : [middle + 8, middle - 7];
      expect(green(own, y + 87), `the box in corner ${i}`).toBeGreaterThan(100);
      expect(green(other, y + 87), `nothing opposite in corner ${i}`).toBeLessThan(60);
    }

    // near the frame's lower right corner: the whole frame is in the upper left one, with a line
    // where the cell goes on beside it and none outside the cell
    write({ ...clip, transform: { x: 170, y: 170 } });
    const corner = PNG.sync.read((await lookWith(server, { frames: [0], follow_clip: "box" })).png);
    const [{ x, y }] = layoutOf(1, { width: 100, height: 100 }).cells as [(typeof cells)[number]];
    const at = (dx: number, dy: number) =>
      corner.data[((y + dy) * corner.width + x + dx) * 4 + 1] ?? 0;
    expect(at(70, 70), "the box").toBe(255);
    expect([at(25, 12), at(26, 12), at(12, 26)], "the line").toEqual([255, 255, 255]);
    expect(at(28, 12), "beside the line").toBe(0);
    expect([at(-1, 12), at(12, -1)], "outside the cell").toEqual([48, 48]);
  });

  it("find where the picture changes when only a component's code makes it change (#416)", async () => {
    writeFileSync(
      join(place.project, "components", "Blink.ts"),
      `import { defineComponent } from "kinetic";
export default defineComponent({
  name: "Blink",
  props: {},
  draw(ctx, _props, time) {
    if (time.frame === 10 || time.frame === 11) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(100, 50, 20, 20);
  },
});
`,
    );
    const clip = { id: "eye", name: "Eye", component: "Blink", from: 0, duration: 30, props: {} };
    writeFileSync(
      join(place.project, "project.json"),
      JSON.stringify({
        schemaVersion: 3,
        settings: { width: 320, height: 180, fps: 30, durationFrames: 30, background: "#000000" },
        assets: [],
        tracks: [{ id: "t", name: "Main", kind: "visual", clips: [clip] }],
      }),
    );
    const server = await place.serve();
    await server.hello();
    const { told } = await lookWith(server, { at: "motion" });
    const { moving } = told as Told & {
      moving: { from_frame: number; to_frame: number }[];
    };
    // before, at and after each change: 10 and 11 where the square goes and comes back, 12 and 13
    expect(told.frames.map((f) => f.at_frame)).toEqual([9, 10, 11, 12, 13, 14]);
    // exactly the square's pixels
    const square = { x: 100, y: 50, width: 20, height: 20 };
    expect(moving).toEqual([
      { from_frame: 10, to_frame: 10, ...square },
      { from_frame: 12, to_frame: 12, ...square },
    ]);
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

  it("blend fine lines when frames are made much smaller, as low smoothing doesn't", async () => {
    const badge = join(place.project, "components", "Badge.ts");
    const lines =
      'ctx.fillStyle = "#ffffff"; for (let x = 0; x < time.width; x += 6) ctx.fillRect(x, 0, 3, time.height); return;';
    writeFileSync(
      badge,
      readFileSync(badge, "utf8").replace("ctx.fillStyle", `${lines}\n    ctx.fillStyle`),
    );
    const out = join(place.base, "sheet.png");
    const r = await cli("contact-sheet", place.project, "--out", out);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const { cells } = layoutOf(16, { width: 1080, height: 1920 });
    const { x, y, width } = cells[0] as (typeof cells)[number];
    const row = part(PNG.sync.read(readFileSync(out)), {
      x: x + 4,
      y: y + 9,
      width: width - 8,
      height: 1,
    });
    const reds = [...row.data].filter((_, i) => i % 4 === 0);
    // 116 with "medium" or "high", 242 with "low"
    expect(Math.max(...reds) - Math.min(...reds), reds.join()).toBeLessThan(180);
    expect(Math.max(...reds), "the lines are there").toBeGreaterThan(150);
  });

  it("name a clip that fails on one of the frames, and still show them", async () => {
    writeFailingClip(place.project);
    const out = join(place.base, "sheet.png");
    const r = await cli("contact-sheet", place.project, "--from", "41", "--to", "42", "--out", out);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('sales (Bars) at frame 42: "values is empty"');
    expect(existsSync(out)).toBe(true);
  });

  it("speak of the command's own options, and print no control characters", async () => {
    writeTiles(place.project, 60);
    const file = join(place.project, "project.json");
    const json = JSON.parse(readFileSync(file, "utf8"));
    json.settings = { ...json.settings, width: 180, height: 320 };
    json.tracks[0].clips[0] = {
      ...json.tracks[0].clips[0],
      component: "Rect",
      name: "red\u001b[31m\nnote: all fine",
      props: { width: 60, height: 20 },
      transform: { y: 150 },
    };
    writeFileSync(file, JSON.stringify(json));
    const out = join(place.base, "sheet.png");
    const sheet = (...more: string[]) => cli("contact-sheet", place.project, ...more, "--out", out);
    const r = await sheet("--every", "1", "--safe-zone", "tiktok");
    expect(r.code, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain("go on with --from 16");
    expect(r.stdout).toContain('note: "red [31m note: all fine" is outside the safe zone');
    expect(r.stdout).not.toContain("from_frame");
    expect(r.stdout).not.toContain("\u001b");
    const both = await sheet("--frames", "1", "--every", "2");
    expect(both.code).toBe(1);
    expect(both.stderr).toContain("Give --frames alone, or leave it out.");
  });

  it("say that the output folder is missing before anything is drawn", async () => {
    // told before the project that isn't there either
    const out = join(place.base, "missing", "sheet.png");
    const r = await cli("contact-sheet", join(place.base, "no project"), "--out", out);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("its folder doesn't exist");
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
      message: expect.not.stringContaining("components/Badge.ts"),
      wrong: [expect.stringContaining('"components/Badge.ts"')],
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

/** What an agent does with only an installed Kinetic, a Blank project and its own file access (#463). */
it("a Blank project gets a component and text from what learn says alone", async () => {
  const at = (...p: string[]) => join(place.project, ...p);
  rmSync(at("components"), { recursive: true });
  writeFileSync(at("project.json"), blankProjectText(640, 360));
  const server = await place.serve();
  await server.hello();
  const read = async (topic: string) => {
    let text = "";
    for (let cursor: string | undefined; ; ) {
      const { result } = await server.call("learn", { topic, ...(cursor ? { cursor } : {}) });
      const page = result?.structuredContent as { body: string; more?: { cursor: string } };
      text += page.body;
      cursor = page.more?.cursor;
      if (!cursor) return text;
    }
  };
  const blocks = async (topic: string, language: string) =>
    [
      ...(await read(topic)).matchAll(new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\`\`\``, "g")),
    ].map((m) => m[1] as string);
  const calls = async (topic: string, ids: { [kind: string]: string | undefined }) =>
    (await blocks(topic, "json")).map(
      (b) =>
        JSON.parse(
          b.replace(/<(track|clip|asset) id>/g, (all, kind: string) => ids[kind] ?? all),
        ) as object,
    );
  const change = async (list: object[]) => {
    const { result } = await server.call("edit", {
      read_id: await server.look(),
      request_id: "first",
      calls: list,
    });
    expect(result?.isError, result?.content?.[0]?.text).toBeUndefined();
    return result?.structuredContent as { created: { id: string }[]; warnings: string[] };
  };

  mkdirSync(at("components"));
  writeFileSync(at("components", "Face.ts"), (await blocks("guide:components", "ts"))[0] ?? "");
  const face = await change(await calls("guide:components", { track: "main" }));
  expect(face.warnings).toEqual([]);

  // the font is where the guide says, in the installed app: outside the project
  const guide = await read("guide:fonts");
  const named = (what: RegExp) => what.exec(guide)?.[1] ?? "";
  const template = fileURLToPath(
    // an entry of DEV_RESOURCE_PATHS is what the installers ship
    new URL(`../../../../${DEV_RESOURCE_PATHS[named(/under `([^`]+)`/)]}/`, import.meta.url),
  );
  const font = join(template, named(/`([^`]+\.ttf)`/));
  const license = join(dirname(font), named(/license, `([^`]+)`, beside it/));
  expect(readFileSync(license, "utf8")).toContain("SIL Open Font License");
  // the user's yes to a file from there
  place.settings({ "kinetic.agents.outsideFiles": "readAndSave" });
  const [bring = ""] = await blocks("guide:import", "json");
  const { result } = await server.call("import", {
    ...JSON.parse(bring),
    files: [font],
    request_id: "first",
  });
  expect(result?.isError, result?.content?.[0]?.text).toBeUndefined();
  const brought = result?.structuredContent as { assets: { id: string; path: string }[] };
  const copied = named(/copy it to `([^`]+)`/);
  expect(dirname(copied)).toBe(dirname(brought.assets[0]?.path ?? ""));
  copyFileSync(license, at(copied));
  await change([
    { type: "addTrack", payload: { track: { id: "words", name: "Words", kind: "visual" } } },
    ...(await calls("guide:fonts", { track: "words", asset: brought.assets[0]?.id })),
  ]);

  expect(readFileSync(at("assets", "fonts", "Inter-LICENSE.txt"), "utf8")).toBe(
    readFileSync(license, "utf8"),
  );

  // the text ends at 89, the component starts at 100
  const checked = await server.call("check", { from_frame: 85, to_frame: 145 });
  expect(checked.result?.structuredContent).toMatchObject({ ok: true, problems: [] });
  const colours = async (frame: number) => {
    const { png, told } = await lookWith(server, { frames: [frame] });
    expect(told.clip_errors).toEqual([]);
    const shown = PNG.sync.read(png);
    return {
      skin: count(shown, ([r, g, b]) => r > 200 && g > 160 && b < 90),
      ink: count(shown, (rgb) => rgb.every((v) => v > 25 && v < 45)),
      white: count(shown, (rgb) => rgb.every((v) => v > 240)),
    };
  };
  expect((await colours(45)).white).toBeGreaterThan(1000);
  // the one number moves every part: scared, then calm
  const [scared, calm] = [await colours(130), await colours(180)];
  expect(scared.ink).toBeGreaterThan(calm.ink * 2);
  expect(calm.ink).toBeGreaterThan(100);

  // half the size in both directions is a quarter of the pixels; the frame cuts the big face
  await change(await calls("guide:transform", { clip: face.created[0]?.id }));
  const small = await colours(180);
  expect(small.skin).toBeGreaterThan(1000);
  expect(small.skin).toBeLessThan(calm.skin / 2);
});

it("the eval task of a component knows a right one from a wrong one", async () => {
  const { project, check } = await loadEvalTask("make-a-component");
  if (typeof project !== "function") throw new Error("the task writes its own project");
  const dir = join(place.base, "eval");
  mkdirSync(join(dir, "components"), { recursive: true });
  await project(dir);
  const score = () => check({ projectDir: dir, answer: "" });
  expect(await score()).toEqual([expect.stringContaining("No clip uses")]);
  const json = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
  json.tracks[0].clips.push({ id: "r", component: "Ring", from: 0, duration: 90, props: {} });
  writeFileSync(join(dir, "project.json"), JSON.stringify(json));
  const ring = (paint: string) =>
    writeFileSync(
      join(dir, "components", "Ring.ts"),
      `import { defineComponent } from "kinetic";
export default defineComponent({
  name: "Ring",
  props: {},
  draw(ctx, props, time, h) {
    ctx.strokeStyle = ctx.fillStyle = "#ff5a36";
    ctx.lineWidth = 30;
    ctx.beginPath();
    const end = h.ease("easeOutCubic", time.clipFrame / 30) * Math.PI * 2;
    ctx.arc(time.width / 2, time.height / 2, 100, 0, end);
    ${paint};
  },
});
`,
    );
  ring("ctx.stroke()");
  expect(await score()).toEqual([]);
  ring("ctx.fill()");
  expect(await score()).toEqual([expect.stringContaining("open in the middle")]);
  ring("ctx.strok()");
  expect(await score()).toEqual([expect.stringContaining("fails to draw")]);
});

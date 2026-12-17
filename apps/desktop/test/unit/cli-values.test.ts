/** `kinetic inspect --clip`: a clip's values at frames, for scripts. */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_COMPONENTS, resolveFrame } from "@kinetic/engine";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Diagnostics } from "../../src/diagnostics/index.js";
import { describeComponents } from "../../src/worker/describe-components.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

vi.mock("electron", () => ({ app: { getPath: () => "" } }));
vi.mock("../../src/main/render-host.js", () => ({
  RenderHost: {
    start: async () => ({
      gaveUp: false,
      close: async () => {},
      inspect: async () => ({ problems: [], components: describeComponents(BUILTIN_COMPONENTS) }),
    }),
  },
  RenderBlockedError: class extends Error {},
  NothingToExportError: class extends Error {},
}));
const { runCli } = await import("../../src/main/cli.js");

const keyframes = [
  { id: "k1", frame: 10, value: 80, easing: "easeOutQuad" },
  { id: "k2", frame: 30, value: 120 },
];
const PROJECT = {
  schemaVersion: 3,
  settings: { width: 64, height: 64, fps: 30, durationFrames: 40, background: "#000000" },
  assets: [],
  tracks: [
    {
      id: "t1",
      name: "Main",
      kind: "visual",
      clips: [
        {
          id: "title",
          name: "Title",
          component: "Text",
          from: 10,
          duration: 90,
          props: { text: "Hello", size: { keyframes } },
        },
      ],
    },
  ],
};

let dir = "";
let stdout = "";
let stderr = "";
beforeEach(() => {
  dir = realTempDir("kinetic-cli-values-");
  mkdirSync(join(dir, "components"));
  writeFileSync(join(dir, "project.json"), JSON.stringify(PROJECT));
  stdout = "";
  stderr = "";
  const into = (keep: (text: string) => void) =>
    ((text: unknown, done?: unknown) => {
      keep(String(text));
      if (typeof done === "function") done();
      return true;
    }) as typeof process.stdout.write;
  vi.spyOn(process.stdout, "write").mockImplementation(into((t) => (stdout += t)));
  vi.spyOn(process.stderr, "write").mockImplementation(into((t) => (stderr += t)));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const run = (...more: string[]) => {
  stdout = "";
  stderr = "";
  const diag = { log: () => {}, reportCrash: async () => undefined } as unknown as Diagnostics;
  return runCli(["inspect", dir, "--clip", ...more], diag);
};
const frames = () => JSON.parse(stdout).frames as { at_frame: number; props: object }[];
const atFrames = () => frames().map((f) => f.at_frame);

it("gives every value of each frame, as drawn", async () => {
  expect(await run("Title", "--json"), stderr).toBe(0);
  const said = JSON.parse(stdout);
  expect(said).toMatchObject({ ok: true, problems: [], clipErrors: [] });
  expect(said.clip).toMatchObject({ id: "title", from_frame: 10, to_frame: 99 });
  expect(said.note).toContain("inside a component's code");
  // the whole clip, as far as the video goes
  expect(atFrames()).toEqual(Array.from({ length: 30 }, (_, i) => 10 + i));
  for (const { at_frame, ...values } of frames()) {
    const [drawn] = resolveFrame(PROJECT as never, BUILTIN_COMPONENTS, at_frame).items;
    expect(values).toEqual({ props: drawn?.props, transform: drawn?.transform, modifiers: [] });
  }
});

it("takes frames, a range and every n-th frame of it", async () => {
  await run("title", "--frames", "12,30,12", "--json");
  expect(atFrames()).toEqual([12, 30]);
  await run("title", "--from", "20", "--to", "30", "--every", "4", "--json");
  expect(atFrames()).toEqual([20, 24, 28]);
  expect(await run("title", "--frames", "30")).toBe(0);
  expect(stdout).toMatch(/^frame 30: \{"props":\{.*"size":120/m);
});

it("refuses what doesn't fit, in the command's own words", async () => {
  expect(await run("title", "--frames", "5", "--json")).toBe(1);
  expect(JSON.parse(stdout)).toMatchObject({
    ok: false,
    refused: {
      code: "values.badFrame",
      field: "--frames",
      message: 'Frame 5 isn\'t one "Title" is drawn at: use frames 10 to 39.',
    },
  });
  // a range reaches outside the clip with either end, also where a step would skip that end
  for (const [frame, ...range] of [
    ["5", "--to", "5"],
    ["40", "--from", "10", "--to", "40", "--every", "4"],
    ["50", "--from", "50"],
  ]) {
    expect(await run("title", ...range, "--json"), range.join(" ")).toBe(1);
    expect(JSON.parse(stdout).error).toContain(`Frame ${frame} isn't one`);
  }
  expect(await run("titel")).toBe(1);
  expect(stderr).toContain("kinetic inspect");
  expect(stderr).toContain("title");
  expect(stderr).not.toContain("query");
  for (const wrong of [
    ["title", "--frames", "12", "--from", "10"],
    ["title", "--from", "30", "--to", "20"],
    ["title", "--every", "0"],
    ["title", "--frames", "a"],
  ])
    expect(await run(...wrong), wrong.join(" ")).toBe(2);
  const diag = { log: () => {} } as unknown as Diagnostics;
  expect(await runCli(["inspect", dir, "--frames", "12"], diag)).toBe(2);
});

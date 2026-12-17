/** What an export says about sound while it leaves it out (#480), and that nothing says so for
    longer than it is true. The tool's answer: mcp-export.test.ts. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { NO_SOUND_YET } from "@kinetic/engine";
import { getOperation } from "@kinetic/project";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Diagnostics } from "../../src/diagnostics/index.js";
import { CLI_COMMANDS } from "../../src/main/cli-commands.js";
import { exportTool } from "../../src/main/mcp/tools/export.js";
import { KINETIC_TOPICS } from "../../src/main/mcp/topics.js";

const at = vi.hoisted(() => ({ dir: "" }));
vi.mock("electron", () => ({ app: { getPath: () => at.dir } }));
vi.mock("../../src/main/render-host.js", () => ({
  RenderHost: {
    start: async () => ({
      gaveUp: false,
      close: async () => {},
      exportMp4: async () => ({ problems: [], clipErrors: [] }),
    }),
  },
  RenderBlockedError: class extends Error {},
  NothingToExportError: class extends Error {},
}));
const { runCli } = await import("../../src/main/cli.js");

let printed = "";
beforeEach(() => {
  at.dir = mkdtempSync(join(tmpdir(), "kinetic-export-sound-"));
  printed = "";
  const keep = (text: unknown, done?: unknown) => {
    printed += String(text);
    if (typeof done === "function") done();
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(keep as typeof process.stdout.write);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(at.dir, { recursive: true, force: true });
});

const run = async (sounds: number, ...more: string[]) => {
  writeFileSync(join(at.dir, "song.mp3"), "");
  const clips = Array.from({ length: sounds }, (_, i) => ({
    id: `a${i}`,
    asset: "song",
    from: i,
    duration: 1,
  }));
  writeFileSync(
    join(at.dir, "project.json"),
    JSON.stringify({
      schemaVersion: 3,
      settings: { width: 64, height: 64, fps: 30, durationFrames: 9, background: "#000000" },
      assets: [{ id: "song", type: "audio", path: "song.mp3" }],
      tracks: [{ id: "t1", name: "Sound", kind: "audio", clips }],
    }),
  );
  const diagnostics = { log: () => {} } as unknown as Diagnostics;
  return runCli(["export", at.dir, "--out", join(at.dir, "a.mp4"), ...more], diagnostics);
};

it("warns in text and in --json, and still exits 0", async () => {
  const warning = `${NO_SOUND_YET}: 3 audio clips are left out of the video.`;
  expect(await run(3)).toBe(0);
  expect(printed).toContain(`\nwarning: ${warning}\n`);
  printed = "";
  expect(await run(3, "--json")).toBe(0);
  expect(JSON.parse(printed.trim())).toMatchObject({
    type: "done",
    ok: true,
    problems: [],
    warnings: [warning],
  });
});

it("says nothing about a project without sound", async () => {
  expect(await run(0)).toBe(0);
  expect(printed).not.toContain("warning");
  printed = "";
  await run(0, "--json");
  expect(JSON.parse(printed.trim())).toMatchObject({ ok: true, warnings: [] });
});

it("is said where an export is described, and nothing tells an agent to export and listen", () => {
  const why = getOperation("setAudioClip")?.about?.verify.why;
  expect(CLI_COMMANDS.find((c) => c.name === "export")?.notes.join(" ")).toContain(NO_SOUND_YET);
  expect(exportTool.description).toContain(NO_SOUND_YET);
  expect(why).toContain(NO_SOUND_YET);
  expect(why).not.toMatch(/listen/);
  expect(KINETIC_TOPICS.find((t) => t.topic === "guide:editing")?.body()).toContain(NO_SOUND_YET);
});

it("is still true: once the encoder takes sound, export-sound.ts and its uses go (#435)", () => {
  const encoder = fileURLToPath(new URL("../../src/worker/encoder.ts", import.meta.url));
  expect(readFileSync(encoder, "utf8")).not.toMatch(/audio/i);
});

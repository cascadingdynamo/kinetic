/** The real command reads a generated WAV in a temporary project. Nothing is played. */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SOUND_RATE } from "@kinetic/engine";
import { expect, it } from "vitest";
import { soundCheckSchema } from "../../src/shared/sound-check.js";
import { beats } from "../helpers/beats.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { removeTestDir, runCli } from "./electron-harness.js";

it("measures the mix with a missing picture, then names the sound if it goes missing", async () => {
  const dir = realTempDir("kinetic-cli-measure-");
  try {
    const clip = { id: "c1", asset: "beat", from: 0, duration: 30, volume: 2 };
    const project = JSON.stringify({
      schemaVersion: 3,
      settings: { width: 64, height: 64, fps: 30, durationFrames: 60, background: "#000000" },
      assets: [
        { id: "picture", type: "image", path: "assets/gone.png" },
        { id: "beat", type: "audio", path: "assets/beat.wav" },
      ],
      tracks: [{ id: "t1", name: "Sound", kind: "audio", clips: [clip] }],
    });
    const file = join(dir, "assets", "beat.wav");
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "project.json"), project);
    writeFileSync(file, beats(1, SOUND_RATE, 2, 0.2).file);
    const measure = () => runCli(["measure-sound", ".", "--json"], { cwd: dir });
    const ok = await measure();
    expect(ok.code, ok.stderr).toBe(0);
    expect(soundCheckSchema.parse(JSON.parse(ok.stdout))).toMatchObject({
      frames: 60,
      fps: 30,
      sound: {
        clips: 1,
        loudness_lufs: expect.any(Number),
        true_peak: { frame: 0 },
        clipped: { stretches: [{ from_frame: 0, to_frame: 0 }] },
        silent: { stretches: [{ from_frame: 30, to_frame: 59 }] },
      },
    });
    rmSync(file);
    const bad = await measure();
    expect(bad.code, bad.stderr).toBe(1);
    expect(JSON.parse(bad.stdout)).toMatchObject({
      ok: false,
      problems: [{ code: "missing-asset-file", message: expect.stringContaining("beat.wav") }],
    });
    expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(project);
    expect(readdirSync(dir).sort()).toEqual(["assets", "project.json"]);
  } finally {
    removeTestDir(dir);
  }
});

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { SOUND_RATE } from "@kinetic/engine";
import { build } from "esbuild";
import type { Driver } from "./electron-harness.js";

/**
 * Decodes the sound of the video `out` in a hidden window of `driver`: the samples in each window,
 * counted as a player does, and where sound and picture end. With `fps`, every picture too:
 * `pictures` is how many come, each at a time of its own. A video of any length: the file is read
 * piece by piece. Its page is written in `dir`.
 */
export async function readSound(
  driver: Driver,
  { dir, out, fps }: { dir: string; out: string; fps?: number },
  windows: readonly (readonly [from: number, length: number])[],
) {
  const script = await build({
    bundle: true,
    write: false,
    platform: "browser",
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
import { ALL_FORMATS, AudioSampleSink, BlobSource, Input, VideoSampleSink } from "mediabunny";
const windows = ${JSON.stringify(windows)};
const fps = ${fps ?? 0};
window.result = (async () => {
  const file = await fetch(${JSON.stringify(pathToFileURL(out).href)});
  const input = new Input({ source: new BlobSource(await file.blob()), formats: ALL_FORMATS });
  const [video, track] = [await input.getPrimaryVideoTrack(), await input.getPrimaryAudioTrack()];
  if (!track) return { tracks: 1 };
  const found = [];
  for (const [from, length] of windows) {
    const sides = [new Float32Array(length), new Float32Array(length)];
    const sink = new AudioSampleSink(track);
    const to = (from + length) / ${SOUND_RATE};
    for await (const s of sink.samples(Math.max(0, from / ${SOUND_RATE} - 0.1), to)) {
      const at = Math.round(s.timestamp * ${SOUND_RATE}) - from;
      sides.forEach((side, planeIndex) => {
        const data = new Float32Array(s.numberOfFrames);
        s.copyTo(data, { planeIndex, format: "f32-planar" });
        for (let i = 0; i < data.length; i++)
          if (at + i >= 0 && at + i < length) side[at + i] = data[i];
      });
      s.close();
    }
    found.push(sides.map((side) => [...side]));
  }
  const pictures = new Set();
  if (fps)
    for await (const s of new VideoSampleSink(video).samples()) {
      const frame = Math.round(s.timestamp * fps);
      if (Math.abs(s.timestamp * fps - frame) < 0.01) pictures.add(frame);
      s.close();
    }
  return { tracks: 2, found, end: await track.computeDuration(),
    lead: -${SOUND_RATE} * (await track.getFirstTimestamp()),
    videoEnd: await video.computeDuration(), pictures: pictures.size };
})();`,
    },
  });
  writeFileSync(join(dir, "decode.js"), script.outputFiles[0]?.text ?? "");
  writeFileSync(join(dir, "decode.html"), '<script src="./decode.js"></script>');
  return driver.call<{
    tracks: number;
    found: number[][][];
    end: number;
    lead: number;
    videoEnd: number;
    pictures: number;
  }>({
    cmd: "test-video",
    page: pathToFileURL(join(dir, "decode.html")).href,
  });
}

import { joined, named, quoted, type Sentence, say } from "@kinetic/engine";
import type { SoundCheck } from "../shared/sound-check.js";
import { span } from "./mcp/tools/check.js";

/** The shared reading already has levels in tenths and inclusive frame numbers. */
export function soundText({ frames, fps, sound }: SoundCheck): Sentence {
  const length = say`${frames} frame${frames === 1 ? "" : "s"} at ${fps} fps`;
  if (!sound) return say`${length}. No audible clips.`;

  const { clips, loudness_lufs: loudness, true_peak: peak, clipped, silent, broken } = sound;
  const level = (n: number) => say`${n}${Number.isInteger(n) ? ".0" : ""}`;
  const ranges = ({ stretches }: typeof clipped) =>
    stretches.length
      ? joined(
          stretches.map(({ from_frame, to_frame }) => span(from_frame, to_frame)),
          ", ",
        )
      : say`none`;
  const lines = [say`${length}. ${clips} audio clip${clips === 1 ? "" : "s"}.`];
  if (peak) {
    lines.push(
      loudness === null
        ? say`Loudness unavailable. The mix is too short or too quiet.`
        : say`Loudness   ${level(loudness)} LUFS`,
      say`True peak  ${level(peak.dbtp)} dBTP at frame ${peak.frame}`,
    );
  } else lines.push(say`The mix is digital silence.`);
  lines.push(say`Clipped    ${ranges(clipped)}`, say`Silent     ${ranges(silent)}`);
  for (const { clip_id, clip_name, from_frame } of broken ?? [])
    lines.push(
      say`Clip ${quoted(clip_name)} (${named(clip_id)}) broke off and is silent from frame ${from_frame}.`,
    );
  return joined(lines, "\n");
}

/** Kinetic's words for a sound the Preview or an export can't read, as problems of its asset. */
import { quoted, type Sentence, say, shortened } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import type { SoundProblem } from "./sound-reader.js";
import { ownText } from "./strings/index.js";

/** Why a sound isn't heard, or from sample `at` of its `rate` on. `slow`: no answer for `seconds`. */
export interface SoundFailure {
  problem: SoundProblem;
  at?: number;
  rate?: number;
  seconds?: number;
}

function why({ problem, at = 0, rate = 1, seconds = 5 }: SoundFailure): Sentence {
  switch (problem) {
    case "missing":
      return say`its file is gone`;
    case "denied":
      return say`permission denied`;
    case "unavailable":
      return say`the file could no longer be read`;
    case "changed":
      return say`its file changed after the project was read`;
    case "slow":
      return say`its file hasn't answered for ${seconds} second${seconds === 1 ? "" : "s"}`;
    case "broken":
      return say`nothing can be read from second ${Math.floor((at / rate) * 10) / 10} on`;
    case "unreadable":
      return say`its file can't be read as a sound`;
  }
}

/**
 * `failures` by the name each asset has in `sources`. What main said of an asset's file already
 * (`known`) isn't said again.
 */
export function soundProblems(
  assets: readonly { id: string; path: string }[],
  sources: Readonly<Record<string, string>>,
  failures: ReadonlyMap<string, SoundFailure>,
  known: readonly Problem[],
): Problem[] {
  return assets.flatMap((asset, index): Problem[] => {
    const failure = failures.get(sources[asset.id] ?? "");
    if (!failure || known.some((p) => p.asset === asset.id)) return [];
    const { problem } = failure;
    const lost =
      problem === "missing" ||
      problem === "unreadable" ||
      problem === "denied" ||
      problem === "unavailable";
    return [
      {
        severity: lost ? "error" : "warning",
        code: problem === "missing" ? "missing-asset-file" : "unreadable-asset-file",
        message: say`The Preview can't play ${quoted(asset.path)}: ${why(failure)} (asset ${quoted(asset.id)})`,
        path: ["assets", index, "path"],
        asset: asset.id,
      },
    ];
  });
}

/** What helps when a sound stops an export or a measurement, for whoever reads it: a person, or an
    agent that `check` can't tell of a file that was slow or changed. */
const helps = (problem: SoundProblem, again: Sentence): Sentence => {
  switch (problem) {
    case "slow":
      return say`${again} once its drive answers`;
    case "changed":
      return again;
    case "missing":
      return say`put it back or import it anew`;
    case "denied":
      return say`restore read access and ${again}`;
    case "unavailable":
      return say`check that the file is available in the project folder and ${again}`;
    case "unreadable":
    case "broken":
      return say`replace it with one that plays`;
  }
};
const JOBS = {
  export: { cannot: say`The export can't use`, again: say`export again` },
  measure: { cannot: say`Measuring needs`, again: say`measure again` },
};

/** What stops an export or a measurement (`job`), by asset id, in the project's order, each with what
    helps. `seconds`: how long it waited for one that is `slow`. */
export const exportSoundProblems = (
  assets: readonly { id: string; path: string }[],
  sounds: ReadonlyMap<string, SoundProblem>,
  seconds: number,
  job: keyof typeof JOBS = "export",
): Problem[] =>
  assets.flatMap((asset, index): Problem[] => {
    const problem = sounds.get(asset.id);
    if (!problem) return [];
    return [
      {
        severity: "error",
        code: problem === "missing" ? "missing-asset-file" : "unreadable-asset-file",
        // names are cut, or a limit on the whole would cut off what helps
        message: say`${JOBS[job].cannot} ${shortened(say`${quoted(asset.path)}`, 100)} (asset ${shortened(say`${quoted(asset.id)}`, 60)}): ${why({ problem, seconds })}, so ${helps(problem, JOBS[job].again)}`,
        path: ["assets", index, "path"],
      },
    ];
  });

/** An export's warning when the try of the sound's encoder gave no answer. */
export const soundUnchecked = (): Sentence => ownText("export.soundUnchecked");
/** The same when the sound of the saved video couldn't be read back. */
export const soundNotRead = (): Sentence => ownText("export.soundNotRead");
/** What is wrong with the sound of a saved video, as it was read back. */
export const heardWarnings = ({
  silent,
  unlike,
}: {
  silent: boolean;
  unlike: readonly { first: number }[];
}): Sentence[] => [
  ...(silent ? [ownText("export.soundSilent")] : []),
  ...(unlike[0]
    ? [ownText("export.soundUnlike", { count: unlike.length, frame: unlike[0].first })]
    : []),
];

/** This computer has nothing to hear the Preview on. Its own words, as no asset is to blame. */
export const noOutputProblem = (): Problem => ({
  severity: "warning",
  code: "no-sound-output",
  message: say`The Preview played without sound: this computer had no working sound output. Connect one and press Play again`,
  path: [],
});

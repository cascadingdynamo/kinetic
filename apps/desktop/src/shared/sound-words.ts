/** Kinetic's words for a sound the Preview can't play, as problems of the project's asset. */
import { quoted, type Sentence, say } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import type { SoundProblem } from "./sound-reader.js";

/** Why a sound isn't heard, or from sample `at` of its `rate` on. `slow`: no answer so far. */
export interface SoundFailure {
  problem: SoundProblem | "slow";
  at?: number;
  rate?: number;
}

function why({ problem, at = 0, rate = 1 }: SoundFailure): Sentence {
  switch (problem) {
    case "missing":
      return say`its file is gone`;
    case "changed":
      return say`its file changed after the project was read`;
    case "slow":
      return say`its file hasn't answered for 5 seconds`;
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
    const lost = failure.problem === "missing" || failure.problem === "unreadable";
    return [
      {
        severity: lost ? "error" : "warning",
        code: failure.problem === "missing" ? "missing-asset-file" : "unreadable-asset-file",
        message: say`The Preview can't play ${quoted(asset.path)}: ${why(failure)} (asset ${quoted(asset.id)})`,
        path: ["assets", index, "path"],
        asset: asset.id,
      },
    ];
  });
}

/** This computer has nothing to hear the Preview on. Its own words, as no asset is to blame. */
export const noOutputProblem = (): Problem => ({
  severity: "warning",
  code: "no-sound-output",
  message: say`The Preview played without sound: this computer had no working sound output. Connect one and press Play again`,
  path: [],
});

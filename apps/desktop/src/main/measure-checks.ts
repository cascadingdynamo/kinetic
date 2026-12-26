import type { Problem, Project } from "@kinetic/project";
import { exportSoundProblems } from "../shared/sound-words.js";
import type { ExportSound } from "../worker/protocol.js";
import type { LoadedProject } from "./project-folder.js";

/** What only main can tell about a heard sound, and which files the page can still check. */
export function measureChecks(
  p: LoadedProject,
  project: Project,
  sound: ExportSound,
  problems: Problem[],
  seconds: number,
) {
  const heard = new Set(sound.items.map((item) => item.clipId));
  const used = new Set(sound.items.map((item) => item.asset));
  const inspect = new Set<number>();
  // The mix and its broken clips are named by id. Don't attribute a different clip's fault to one.
  const ambiguous = problems.filter(({ code, clipId, path }) => {
    if (code !== "duplicate-id") return false;
    if (path[0] === "assets" && typeof path[1] === "number")
      return used.has(project.assets[path[1]]?.id ?? "");
    return path[2] === "clips" && path[4] === "id" && clipId !== undefined && heard.has(clipId);
  });
  if (ambiguous.length > 0) return { known: ambiguous, inspect };

  const known = [
    ...problems.filter(
      ({ code, clipId = "" }) =>
        (code === "unknown-asset" || code === "asset-kind-mismatch") && heard.has(clipId),
    ),
    ...p.problems.filter(
      ({ severity, asset }) => severity === "error" && asset !== undefined && used.has(asset),
    ),
  ];
  // When the page can name all the failures, keep its advice on how to fix each one.
  if (known.every(({ code }) => code === "missing-asset-file")) return { known: [], inspect };
  const stalled = new Map<string, "slow">();
  for (const id of p.silentSounds ?? []) if (used.has(id)) stalled.set(id, "slow");
  known.push(...exportSoundProblems(project.assets, stalled, seconds, "measure"));
  project.assets.forEach(({ id, type }, index) => {
    if (type === "audio" && used.has(id) && p.assetFiles.has(id)) inspect.add(index);
  });
  return { known, inspect };
}

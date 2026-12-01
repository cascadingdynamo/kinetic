/**
 * The app is called Kinetic. Fails if its earlier working name (or the env var, global and font
 * prefixes derived from it) appears in any tracked file outside the history folders.
 * Runs as part of `npm run docs:check`.
 */
import { type Finding, formatFinding, git, isMain, readText } from "./lib.ts";

// Built from parts so this file does not match itself.
export const OLD_NAMES = new RegExp(
  [["video", "app"].join("-"), ["VIDEO", "APP"].join("_"), ["va", "font", ""].join("-")].join("|"),
);

/** History keeps the names it was written with. */
const EXEMPT = [
  /^docs\/(superpowers|decisions|archive)\//,
  /^\.superpowers\//,
  /^spikes\//,
  /(^|\/)CHANGELOG[^/]*$/i,
];

/** Links to history files may carry the old name in the file name. */
const HISTORY_PATH = /\S*superpowers\/[^\s)"'`\]]*/g;

export function checkNames(root: string): Finding[] {
  const files = git(root, "ls-files", "-z").split("\0").filter(Boolean);
  const found: Finding[] = [];
  for (const file of files) {
    if (EXEMPT.some((re) => re.test(file))) continue;
    let text: string;
    try {
      text = readText(root, file);
    } catch {
      continue; // deleted in the working tree
    }
    if (text.includes("\0")) continue; // binary
    text.split("\n").forEach((line, i) => {
      const m = line.replace(HISTORY_PATH, "").match(OLD_NAMES);
      if (m) {
        found.push({
          file,
          line: i + 1,
          problem: `old app name \`${m[0]}\`: the app is Kinetic (history folders are exempt)`,
        });
      }
    });
  }
  return found;
}

if (isMain(import.meta.url)) {
  const found = checkNames(process.cwd());
  for (const f of found) console.error(formatFinding(f));
  if (found.length > 0) {
    console.error(`names: ${found.length} problem(s)`);
    process.exit(1);
  }
  console.log("names: ok");
}

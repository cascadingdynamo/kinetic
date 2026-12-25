/**
 * An exit of a test app's GPU process that no test asked for. One kind is Electron's own fault (its
 * issue 31549): on Linux and Windows, while an off-screen window drawn in software changes size. Only
 * test apps have such windows, so a test lives through it. Every other exit fails the test.
 */

/** As the app's driver tells it (`tellGpuExits`, driver-start.ts). */
export interface GpuExit {
  /** An ISO time. */
  at: string;
  reason: string;
  exitCode: number;
  /** Since an off-screen window last changed size or went full screen; null if none did. */
  resizedMsAgo: number | null;
}

/**
 * How a failed check ends a process there, and how long after the change it may come: nearly three
 * times the longest that probes on GitHub's runners saw. Any failed check ends with these codes, so
 * a longer time would hide more. The Mac has no entry: Electron draws its off-screen windows
 * another way.
 */
const KNOWN: Partial<Record<NodeJS.Platform, { exitCode: number; withinMs: number }>> = {
  linux: { exitCode: 133, withinMs: 5000 }, // 18 exits, at most 1.8 s after
  win32: { exitCode: -2147483645, withinMs: 500 }, // 0x80000003; 28 exits, 75 to 181 ms after
};

/** Whether it is Electron's own fault. Pure. */
export function isKnownGpuExit(
  { exitCode, resizedMsAgo }: GpuExit,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const known = KNOWN[platform];
  return (
    known !== undefined &&
    exitCode === known.exitCode &&
    resizedMsAgo !== null &&
    resizedMsAgo <= known.withinMs
  );
}

const unknown: string[] = [];

/** Writes the known one as one line, to be counted in a log; keeps any other for the test. */
export function noteGpuExit(exit: GpuExit, file?: string): void {
  const { at, reason, exitCode, resizedMsAgo } = exit;
  const size =
    resizedMsAgo === null
      ? "an off-screen window never changed size"
      : `${resizedMsAgo} ms after an off-screen window last changed size`;
  const said = `${at}, ${reason}, code ${exitCode}, ${size}`;
  if (isKnownGpuExit(exit))
    process.stderr.write(`gpu exit: Electron's own fault, ${said} (${file})\n`);
  else unknown.push(said);
}

/** Fails the test that is ending (test-gate-setup.ts) with every exit that isn't the known one. */
export function failOnGpuExits(): void {
  const said = unknown.splice(0);
  if (said.length > 0)
    throw new Error(`the app's GPU process ended, and not by this test:\n${said.join("\n")}`);
}
